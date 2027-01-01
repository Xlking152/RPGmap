import {parseArgs} from 'node:util';
import {mkdir,readFile,stat,writeFile,realpath} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {mapFileHash} from '../../src/packages/map-archive.js';
import {PROJECT_BYTES} from '../../src/map-editor/project.js';
import {buildMap} from './build.mjs';
import {openLibrary,slug} from './library.mjs';

const {values:v}=parseArgs({options:{pack:{type:'string'},map:{type:'string'},all:{type:'boolean'},out:{type:'string'},
  version:{type:'string'},part:{type:'string'},apply:{type:'string'}}});
if (!v.out||!!v.map===!!v.all||(v.all&&(v.apply||v.version))||(v.part&&!v.apply))
  throw Error('指定 --map 编号 或 --all，并用 --out 指定新目录。手改请用 --apply 工程 [--part 区块] --version 新版本。');
const library=await openLibrary(undefined,{pack:v.pack});
const ids=v.all?['ancient-ruins-camp','cave-entrance-dungeon','forest-ambush-bridge','frontier-tavern-inn',
  'harbor-warehouse','mountain-pass-fort','underground-temple','lanzhou-region','m7-layout-capital']:[slug(v.map)];
const out=resolve(v.out);
const edits=new Map();
if (v.apply) {
  if ((await stat(v.apply)).size>PROJECT_BYTES) throw Error('工程超过 32 MiB');
  if (!v.version) throw Error('请为手改指定新版本');
  edits.set(slug(v.part??v.map),JSON.parse(await readFile(v.apply,'utf8')));
}
const maps=[];
for (const id of ids) {
  const {bytes,spec,designs,archive}=await buildMap(id,{library,edits,version:v.version});
  for (const [key,edit] of edits) designs.set(key,edit);
  const version=archive.manifest.version;
  const filename=id+'-'+version+'.rpgmap';
  const projects=[...designs].map(([key,p])=>[slug(key)+'.rpgmap-project.json',
    JSON.stringify(spec.type==='scene'?{...p,version}:p)+'\n']);
  if (projects.some(([,value])=>Buffer.byteLength(value)>PROJECT_BYTES)) throw Error('工程超过 32 MiB');
  maps.push({bytes,projects,record:{id,version,filename,sha256:mapFileHash(bytes),fingerprint:archive.fingerprint,
    projects:projects.map(([f])=>id+'/'+f)}});
}
if (await realpath(resolve(out,'..'))!==resolve(out,'..')) throw Error('请选择普通目录下的新目录。');
await mkdir(out);
for (const {record,bytes,projects} of maps) {
  await writeFile(join(out,record.filename),bytes,{flag:'wx'});
  await mkdir(join(out,record.id));
  for (const [name,value] of projects) await writeFile(join(out,record.id,name),value,{flag:'wx'});
  console.log(record.filename,record.fingerprint);
}
await writeFile(join(out,'catalog.json'),JSON.stringify({pack:library.pack,revision:library.revision,maps:maps.map(m=>m.record)},null,2)+'\n',{flag:'wx'});
