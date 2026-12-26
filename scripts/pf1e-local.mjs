import { readFile, mkdir, writeFile, rename, readdir, rm } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { isMainThread, parentPort, workerData } from 'node:worker_threads';
import path from 'node:path';
import { runChmImportCli } from './import-pf1e-chm.mjs';
import { distribution } from '../src/ruleset/source-defaults.js';
import { bundledBook, sourceBook } from './pf1e-book-resources.mjs';
const valid = id => typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id);
const json = async file => JSON.parse(await readFile(file,'utf8'));
async function state(root) {
  const active = await json(path.join(root,'active.json')).catch(e=>{
    if (e.code==='ENOENT') return {current:null};
    throw e;
  });
  for (const key of ['current','previous']) if (active[key]!=null && !valid(active[key])) throw new Error('资料库指针无效');
  return active;
}
async function collect(dir) {
  const all = new Set();
  for (const name of await readdir(dir).catch(()=>[])) {
    if (!name.endsWith('.json') || ['manifest.json','source-audit.json'].includes(name)) continue;
    const pack = await json(path.join(dir,name)).catch(()=>null);
    if (Array.isArray(pack?.items)) for (const item of pack.items) if (item?.id) all.add(item.id);
  }
  return all;
}
export async function changeBook({op,userDir,builtinDir,bundledDir,input,revision,extractedDir}) {
  const root = path.join(userDir,'.reference');
  const active = await state(root);
  await mkdir(root,{recursive:true});
  if (op==='preview') {
    const id = randomUUID();
    const folder=path.join(root,id), output=path.join(folder,'pf1e');
    try {
      const { book, starter, ids } = distribution ? await bundledBook(bundledDir) : {
        book: sourceBook(),
        starter: (await json(path.join(builtinDir,'pf1e','spells.json'))).items,
        ids: await collect(path.join(builtinDir,'pf1e')),
      };
      const argv=['--input='+input,'--output='+output];
      if (extractedDir) argv.push('--extracted-dir='+extractedDir);
      const manifest=await runChmImportCli(argv,{starter,book,quiet:true});
      if (manifest.audit.pages!==2140 || manifest.counts.spells<2000) throw new Error('原书数据不完整，导入已中止。');
      const incoming=await collect(output);
      const conflicts=values=>[...values].filter(v=>incoming.has(v)).length;
      const summary={revision:id,counts:manifest.counts,audit:manifest.audit,
        custom:conflicts(await collect(path.join(userDir,'pf1e'))),builtin:conflicts(ids),base:active.current};
      await writeFile(path.join(folder,'preview.json'),JSON.stringify(summary));
      return summary;
    } catch (e) { await rm(folder,{recursive:true,force:true}); throw e; }
  }
  if (op==='rollback') {
    if (!Object.hasOwn(active,'previous')) throw new Error('没有可以回退的本地规则书。');
    revision=active.previous;
  } else {
    if (!valid(revision) || !['apply','cancel'].includes(op) || [active.current,active.previous].includes(revision)) throw new Error('预览标识无效。');
    const preview=await json(path.join(root,revision,'preview.json'));
    if (preview.revision!==revision || preview.base!==active.current) throw new Error('资料库已经更改，请重新预览。');
    if (op==='cancel') {
      await rm(path.join(root,revision),{recursive:true,force:true});
      return {canceled:true};
    }
  }
  if (revision) {
    const dir=path.join(root,revision,'pf1e');
    const manifest=await json(path.join(dir,'manifest.json'));
    for (const entry of manifest.packs) {
      if (!/^[a-z0-9_-]+\.json$/i.test(entry.file)) throw new Error('资料文件名无效。');
      const check=await json(path.join(dir,entry.file));
      if (check.packId!==entry.packId || check.items.length!==entry.count) throw new Error('资料库损坏，未切换。');
    }
  }
  const tmp=path.join(root,randomUUID()+'.tmp');
  const next=op==='rollback'?{current:revision}:{current:revision,previous:active.current};
  await writeFile(tmp,JSON.stringify(next),{flag:'wx'});
  await rename(tmp,path.join(root,'active.json'));
  return next;
}
if (!isMainThread && workerData?.task==='pf1e-book') changeBook(workerData).then(
  result=>parentPort.postMessage({result}),
  error=>parentPort.postMessage({error:error.message})
);
