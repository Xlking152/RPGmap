import {execFileSync} from 'node:child_process';
import {readFile,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,dirname,join} from 'node:path';
import {verifyDesktopStage} from './verify-desktop-package.mjs';
import {inspectDevelopmentFile,developmentMaps} from './development-maps.mjs';

import {selectStage,assertCandidate} from './local-acceptance.mjs';

export async function currentStage(input) {
  const root=resolve(import.meta.dirname,'..');
  const defaults=selectStage(root,[]);
  const resources=await realpath(resolve(input ?? join(defaults.stage,'resources')));
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'});
  const head=git('rev-parse','HEAD').trim();
  const version=JSON.parse(await readFile(join(root,'package.json'),'utf8')).version;
  const info=await verifyDesktopStage(dirname(resources));
  assertCandidate(info,{version,commit:head},{channel:input==null ? defaults.channel : undefined});
  if(resources!==join(dirname(resources),'resources')||git('status','--porcelain').trim())
    throw Error('需要从当前干净提交构建的 desktop-stage，禁止使用残留程序或未提交构建。');
  const maps=[];
  for(const spec of developmentMaps) {
    const {sha256,inspected}=await inspectDevelopmentFile(join(resources,'bundled-maps'),spec);
    if(inspected.manifest.sourceCommit!==head)throw Error('地图提交不匹配 '+spec.id);
    maps.push({id:spec.id,version:spec.version,sha256});
  }
  const manifest=createHash('sha256').update(await readFile(join(dirname(resources),'INSTALL-MANIFEST.json'))).digest('hex');
  console.log(JSON.stringify({resources,version,head,manifest,maps}));
  return resources;
}
