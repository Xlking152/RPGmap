import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { randomUUID } from 'node:crypto';
import { readIndex, bookLines, scanSpells, scanBook } from '../scripts/pf1e-source.mjs';
import { changeBook } from '../scripts/pf1e-local.mjs';
import { auditBook } from '../scripts/pf1e-audit.mjs';
import { createCompendiumStore } from '../deployment/local-server/compendium-store.mjs';
const html = '<script>学派</script><p><a name="spell-test"></a><s>测试</s> (Te<span>st</span>)</p>'+
  '<table><tr><td>学派</td><td>塑能系 [火]</td></tr></table><p>环位&nbsp;法师/术士 3，吟游诗人 2</p>'+
  '<p>距离 中距</p><p>豁免 反射；法术抗力 否</p><p>不会自动处理 99d6 伤害。</p>';
test('class lists keep unchained ranks separate, stop at PFS notes, and support abbreviated spell blocks',async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),'pf1e-lists-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  await writeFile(path.join(dir,'page_248.html'),'<p>1环法术</p><p>测试(Test)</p><p>PFS不可用法术如下:</p><p>另一项(Another Test)</p>');
  await writeFile(path.join(dir,'toc.hhc'),'<ul><param name="Name" value="召唤师"><ul><param name="Name" value="法术列表"><param name="Local" value="page_248.html"></ul></ul>');
  await writeFile(path.join(dir,'spells.html'),html+'<p>另一项(Another Test)</p><p>环位 召唤师 2</p>');
  const {spells}=await scanBook(dir);
  assert.equal(spells[0].spellLevels.解放召唤师,1);
  assert.equal(spells[1].spellLevels.召唤师,2);
  assert.equal(spells[1].spellLevels.解放召唤师,undefined);
  assert.ok(spells[1].pfsNote);
  const scan=await scanBook(dir);
  const audit=auditBook(scan,{spells,items:[{id:'gear-example',name:'补给'}]});
  assert.equal(audit.summary.byStatus['spell-list'],1);
  assert.equal(audit.summary.byStatus.parsed,1);
  assert.equal(audit.summary.collisions,0);
  assert.equal(audit.summary.application,1);
  assert.equal(audit.summary.missingSource,0);
  assert.equal(auditBook(scan,{spells,other:[spells[0]]}).summary.collisions,1);
});
test('PF1e preserves TOC sections, anchors, separate class rings and PFS hints without generating actions', () => {
  const links=readIndex('<ul><param name="Name" value="书"><ul><param name="Name" value="测试"><param name="Local" value="s%20p.html#spell-test"></ul></ul>');
  assert.deepEqual(links,[{title:'测试',trail:['书'],file:'s p.html',anchor:'spell-test'}]);
  const [item]=scanSpells(bookLines(html),'s p.html','书');
  assert.deepEqual(item.spellLevels,{法师:3,术士:3,吟游诗人:2});
  assert.equal(item.sourceAnchor,'spell-test');
  assert.equal(item.name,'测试');
  assert.equal(item.spellResistance,'否');
  assert.ok(item.pfsNote);
  assert.equal(item.automation,'manual');
  assert.equal(item.effects,undefined);
});
test('PF1e import revisions remain private, searchable and reversible',async t=>{
  const userDir=await mkdtemp(path.join(os.tmpdir(),'pf1e-source-'));
  t.after(()=>rm(userDir,{force:true,recursive:true}));
  await writeFile(path.join(userDir,'sample.html'),html);
  const {spells}=await scanBook(userDir,[{name:'测试',id:'old-name'}]);
  assert.equal(spells[0].id,'old-name');
  const revision=randomUUID();
  const root=path.join(userDir,'.reference',revision);
  const output=path.join(root,'pf1e');
  await mkdir(output,{recursive:true});
  const pack=JSON.parse(await readFile(new URL('../packs/pf1e/spells.json',import.meta.url),'utf8'));
  pack.items=spells;
  pack.packId='local-preview';
  await writeFile(path.join(output,'preview.json'),JSON.stringify(pack));
  await writeFile(path.join(output,'manifest.json'),JSON.stringify({packs:[{file:'preview.json',packId:pack.packId,count:1}]}));
  await writeFile(path.join(root,'preview.json'),JSON.stringify({revision,base:null}));
  const service=createCompendiumStore({userDir,builtinDir:null,authenticate:req=>req.authorized});
  async function count(authorized){
    let records;
    await service.handle({url:'/api/compendiums/search?rulesetId=pf1e&q=test&spellLevel=3',authorized},{},(_res,status,data)=>{
      assert.equal(status,200); records=data.total;
    });
    return records;
  }
  await assert.rejects(changeBook({userDir,op:'apply',revision:'../fake'}));
  assert.equal(await count(true),0);
  await changeBook({userDir,op:'apply',revision});
  assert.equal(await count(true),1);
  assert.equal(await count(false),0);
  await changeBook({userDir,op:'rollback'});
  assert.equal(await count(true),0);
  await assert.rejects(changeBook({userDir,op:'rollback'}));
  await changeBook({userDir,op:'apply',revision});
  const another=async()=>{
    const id=randomUUID(), folder=path.join(userDir,'.reference',id);
    await mkdir(path.join(folder,'pf1e'),{recursive:true});
    await writeFile(path.join(folder,'preview.json'),JSON.stringify({revision:id,base:revision}));
    for (const name of ['preview.json','manifest.json']) {
      await writeFile(path.join(folder,'pf1e',name),await readFile(path.join(output,name)));
    }
    return id;
  };
  const canceled=await another();
  await changeBook({userDir,op:'cancel',revision:canceled});
  await assert.rejects(changeBook({userDir,op:'apply',revision:canceled}));
  const newer=await another();
  const stale=await another();
  assert.deepEqual(await changeBook({userDir,op:'apply',revision:newer}),{current:newer,previous:revision});
  await assert.rejects(changeBook({userDir,op:'apply',revision:stale}),/重新预览/);
  assert.equal(await count(false),0);
  assert.deepEqual(await changeBook({userDir,op:'rollback'}),{current:revision});
  assert.equal(await count(true),1);
  await assert.rejects(changeBook({userDir,op:'rollback'}));
});
