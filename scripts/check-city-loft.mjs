// End-to-end GM regression for one master edit. Run against a private P8
// sample or its saved stone-stair derivative, never a live data directory.
import assert from 'node:assert/strict';
import {cp,mkdir,readFile,readdir,realpath,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {isDeepStrictEqual,parseArgs} from 'node:util';
import {withLocalGM} from './p8-chrome.mjs';
import {alternateLibrary} from './stair-library-fixture.mjs';
import {images,fileHash,readFloor,state} from './city-gm-fixture.mjs';
import {verifyCityEditor} from './check-city-stair-editor.mjs';
import {syncCityStair} from './check-city-stair-sync.mjs';
import {editCityLoft,editLoftOverride} from './check-city-loft-editor.mjs';
import {syncCityLoft} from './check-city-loft-sync.mjs';
import {loftRooms,inspectLofts} from './check-city-loft-view.mjs';
import {walkCityLoft} from './check-city-loft-walk.mjs';
import {editLoftBed,updateCityLoft,updateLoftBeds} from './map-city-loft.mjs';
import {buildProjectArchive} from '../src/map-editor/export.js';
import {buildMapArchive,inspectMapArchive,mapFileHash} from '../src/packages/map-archive.js';
import {designVersion} from '../deployment/local-server/design-files.mjs';
import {blueprintRequest} from '../src/map-editor/blueprint.js';
import {translate} from '../src/map-editor/project.js';
import city from '../素材库/百户朱漆楼梯.json' with {type:'json'};
import loft from '../素材库/百户夹楼.json' with {type:'json'};

const str={type:'string'},bool={type:'boolean'};
const {values:{resources,sample,project,out,snapshot,override=false,original}}=parseArgs({options:{
  resources:str,sample:str,project:str,out:str,snapshot:bool,override:bool,original:str}});
assert.ok(resources&&sample&&project&&out&&(!original||override),
  'node scripts/check-city-loft.mjs --resources RESOURCES --sample P8_GM_COPY --project CITY_PROJECT --out NEW_DIR [--snapshot] [--override [--original P8_UNEDITED_COPY]]');
const seed=await realpath(sample);
const unedited=original && await realpath(original);
const file=name=>path.resolve(out,name);
const json=async target=>JSON.parse(await readFile(target,'utf8'));
const save=(name,value)=>writeFile(file(name),JSON.stringify(value)+'\n',{flag:'wx'});
const archive=async (root,ref)=>inspectMapArchive(await readFile(path.join(root,'packages/maps',ref.id,ref.version,'package.rpgmap')));
const dir=path.join(await realpath(path.dirname(file('.'))),path.basename(file('.')));
for(const root of [seed,unedited].filter(Boolean)){
  const catalog=await json(path.join(root,'config/catalog.json'));
  assert.deepEqual(catalog.worlds.map(w=>w.name),['P8 本机回归']);
  const stock=await archive(root,{id:city.mapId,version:city.packages[0].version});
  assert.equal(stock.fingerprint,city.packages[0].fingerprint);
  const relative=path.relative(root,dir);
  assert.ok(relative.startsWith('..'+path.sep)||path.isAbsolute(relative),'Keep evidence outside the source');
}
const catalogue=path.join(resources,'server/editor-materials.json');
const {lot,masterMove,localMove}=loft.override;
const manual=city.instances.find(i=>i.lot===lot).objectId;
const gm={resources,width:1520,height:1000,headless:true};
const inventoryOf=async root=>{
  const entries=await readdir(root,{recursive:true,withFileTypes:true});
  const files=entries.filter(e=>e.isFile()).map(e=>path.join(e.parentPath,e.name)).sort();
  return Promise.all(files.map(fileHash));
};
const inventory=async()=>({campaign:await inventoryOf(seed),...(unedited && {original:await inventoryOf(unedited)}),
  project:await fileHash(project),catalogue:await fileHash(catalogue),source:await fileHash('素材库/资源索引.json')});
const input=await json(project);
const local=override?editLoftBed(input):input,oldRooms=loftRooms(local);
const {project:expected,report,conflict}=override?updateLoftBeds(local):updateCityLoft(input);
const rooms=loftRooms(expected),ownBed=rooms.find(r=>r.lot===lot).bed;
const beds=rooms.filter(r=>!override || r.lot!==lot).map(r=>r.bed);
assert.deepEqual(report.changes.map(c=>c.id).sort(),[manual,...(override?[ownBed]:[])].sort());
assert.deepEqual(report.changes.find(c=>c.id===manual).fields,['texture','alternate']);
assert.deepEqual(new Set(report.updates.map(o=>o.id)),new Set(beds));
if(override)assert.deepEqual([conflict.id,conflict.field],[ownBed,'points']);
const rows=await json(catalogue);
const rose=images(rows,city.recipeId),stone=images(rows,'kit-stair-stone');
const stockArt={stock:rose,stone};
const stem=override?'city100-override':'city100-loft';
const projectFile=file(stem+'.rpgmap-project.json'),mapFile=file(stem+'.rpgmap');
const localFile=file('city100-local.rpgmap-project.json');

function checkAdoption(before,after,exported,from,to,ids,move) {
  const a=before.manifest.composition,c=after.manifest.composition;
  assert.ok(isDeepStrictEqual(a.layout.objects,from.objects));
  assert.ok(isDeepStrictEqual(c.layout,{...a.layout,objects:to.objects}));
  assert.equal(a.adopted[manual],city.normalizedLoft.priorArtVersion);
  const owners={...a.owners},adopted={...a.adopted};
  for (const id of ids) {
    owners[id]=exported.manifest.composition.owners[id];
    adopted[id]=to.version;
  }
  assert.deepEqual(c.owners,owners);
  assert.deepEqual(c.adopted,adopted);
  assert.equal(c.sceneRevision,true);
  assert.equal(after.svg===exported.svg,true);
  const features=before.data.features.map(f=>{
    if (!ids.includes(f.id)) return f;
    const {points}=translate({kind:'ground',points:f.geometry.points},move);
    const center=f.center.map((n,i)=>+(n+move[i]).toFixed(6));
    return {...f,geometry:{...f.geometry,points},center};
  });
  assert.ok(isDeepStrictEqual(after.data,{...before.data,version:after.data.version,features}));
  assert.ok(isDeepStrictEqual(after.data,{...exported.data,version:after.data.version}));
  return {unchanged:from.objects.length-ids.length,portals:after.data.portals.length,
    moved:ids.length,adopted,exportedMatches:true};
}

// Compare the asset actually decoded on each floor and the visible bed
// rectangle separately. A resampled screenshot can differ outside the room.
function compareRooms(before,after,ids) {
  assert.equal(before.length,after.length);
  for (const [i,row] of after.entries()) {
    const old=before[i];
    assert.equal(row.bed,old.bed);
    assert.deepEqual(row.lower,old.lower);
    assert.deepEqual(row.upper,old.upper);
    assert.equal(!isDeepStrictEqual(row.box,old.box),ids.includes(row.bed),row.bed);
    if(ids.includes(row.bed))assert.notEqual(row.frame.sha256,old.frame.sha256);
  }
}

// Undoing the first-ever adoption creates a scene edition even when every
// object is back at its original position. Rebuild the exact expected bytes
// from the untouched package, including that mandatory scene receipt.
async function restoredStock(root,ref) {
  const {manifest,data,svg,files}=await archive(root,ref);
  const composition={...manifest.composition,sceneRevision:true};
  const version=designVersion(composition,data,svg);
  const assets=new Map([...files].filter(([file])=>file.startsWith('assets/')));
  const bytes=buildMapArchive({data:{...data,version},svg,assets,metadata:{composition}});
  return {archive:mapFileHash(bytes),ref:{id:ref.id,version,fingerprint:inspectMapArchive(bytes).fingerprint}};
}

// Start a second isolated host directly from the older campaign, without
// carrying over the individual 1.0.3 adoption or any other review history.
async function skipIntermediate(config,sampleData,revised,reference) {
  const first=sampleData===unedited;
  const batch={out,beds:rooms.map(r=>r.bed),stair:first?manual:undefined,prefix:first?'v1-':'v2-'};
  return withLocalGM({...config,sampleData},async other=>{
    const before=await state(other);
    assert.equal(before.revision,first?103:105);
    const pair=async()=>[await readFloor(other,'texture'),await readFloor(other,'alternate')];
    const origin=await pair();
    for (const [index,side] of ['texture','alternate'].entries()) {
      for (const row of city.instances) {
        const art=origin[index][row.objectId],follow=first||row.objectId!==manual;
        assert.equal(art.linked,follow);
        assert.equal(art.hash,(follow?revised.stock:stone)[side]);
      }
    }
    const change=await syncCityLoft(other,{...batch,projectFile});
    const after=await state(other);
    assert.deepEqual(after.hashes,before.hashes);
    assert.deepEqual(await inspectLofts(other,rooms,revised),reference.applied);
    await other.enter({mapArt:'original'});
    assert.deepEqual(await inspectLofts(other,rooms,{...stockArt,moved:true}),reference.fallback);
    assert.deepEqual(await state(other),after);
    const undo=await syncCityLoft(other,{...batch,undo:change.id});
    const restored=await state(other);
    const expected=first?await restoredStock(sampleData,before.ref):before;
    assert.deepEqual(restored.ref,expected.ref);
    assert.equal(restored.archive,expected.archive);
    assert.deepEqual(restored.hashes,before.hashes);
    assert.deepEqual([restored.world,restored.scene,restored.revision],[before.world,before.scene,before.revision+2]);
    if(!first)assert.equal(restored.identity,before.identity);
    assert.deepEqual(await pair(),origin);
    assert.deepEqual(other.issues,[]);
    console.log('Direct',before.revision,change.preview.status,'and undo verified');
    return {before,change,after,undo,restored};
  });
}

async function probeLibrary(b,saved,after) {
  // Keep the temporary colour substitution under the disposable GM root.
  const {target,changed}=await alternateLibrary(path.join(b.root,'library'),resources,city,'kit-stair-oak');
  const oak=images(changed,city.recipeId);
  assert.deepEqual(oak,images(changed,'kit-stair-oak'));
  for (const slot of Object.keys(rose)) assert.equal(new Set([oak[slot],rose[slot],stone[slot]]).size,3);
  const config={...gm,resources:target};
  const revised={stock:oak,stone,linked:true,moved:true};
  const campaign=await withLocalGM({...config,sampleData:saved},async other=>{
    assert.deepEqual(await state(other),after);
    const applied=await inspectLofts(other,rooms,revised);
    await other.enter({mapArt:'original'});
    const fallback=await inspectLofts(other,rooms,{...stockArt,moved:true});
    assert.deepEqual(await state(other),after);
    return {applied,fallback};
  });
  const direct=await withLocalGM({...config,mapFile},other=>inspectLofts(other,rooms,revised));
  assert.deepEqual(direct,campaign.applied);
  const editor=await verifyCityEditor({resources:target,projectFile,out,prefix:'loft',manualId:manual});
  const {lower,upper,following,protected:kept}=editor;
  for(const row of direct) assert.deepEqual([lower[row.stair],upper[row.stair]],[row.lower.hash,row.upper.hash]);
  assert.equal(await fileHash(editor.projectFile),await fileHash(projectFile));
  if(override)campaign.fromV2=await skipIntermediate(config,seed,revised,campaign);
  if(unedited)campaign.fromV1=await skipIntermediate(config,unedited,revised,campaign);
  return {...campaign,oak,following,kept,exportedMatches:true,editorMatches:true,byteIdentical:true};
}

async function run(b,editor,exported) {
  const data=path.join(b.root,'data');
  const r={editor,chrome:b.version};
  const start=await state(b);
  if(override) {
    assert.equal(start.revision,105);
    const source=await archive(data,start.ref);
    assert.ok(isDeepStrictEqual(source.manifest.composition.layout.objects,input.objects));
    r.start=start;
    r.original=await inspectLofts(b,loftRooms(input),{...stockArt,moved:true,shots:'initial',out});
    r.single=await syncCityLoft(b,{projectFile:localFile,beds:[ownBed],out,prefix:'local-'});
    const interim=inspectMapArchive(await buildProjectArchive(await json(localFile)));
    r.singleVerified=checkAdoption(source,await archive(data,r.single.after),interim,input,local,[ownBed],localMove);
    console.log('Single edit',r.single.preview.status,r.single.after.version);
  } else if (start.revision===103) r.manual=await syncCityStair(b,{projectFile:project,objectId:manual});
  r.before=await state(b);
  assert.equal(r.before.revision,override?106:104);
  assert.deepEqual(r.before.hashes,start.hashes);
  const before=await archive(data,r.before.ref);
  assert.ok(isDeepStrictEqual(before.manifest.composition.layout.objects,local.objects));
  r.prior=await inspectLofts(b,oldRooms,{...stockArt,moved:override,shots:'before',out});
  if(override)compareRooms(r.original,r.prior,[ownBed]);
  r.change=await syncCityLoft(b,{projectFile,beds,out});
  r.after=await state(b);
  assert.deepEqual(r.after.hashes,r.before.hashes);
  assert.equal(r.after.revision,r.before.revision+1);
  assert.deepEqual(r.after.ref,r.change.after);
  r.verified=checkAdoption(before,await archive(data,r.after.ref),exported,local,expected,beds,override?masterMove:loft.move);
  r.current=await inspectLofts(b,rooms,{...stockArt,moved:true,shots:'after',out});
  compareRooms(r.prior,r.current,beds);
  if(override)assert.equal(r.verified.adopted[ownBed],local.version);
  assert.deepEqual(await state(b),r.after);
  console.log('GM confirmed and reloaded',r.change.preview.status,r.after.ref.version);
  const saved=snapshot?file('gm-copy'):data;
  if(snapshot)await cp(data,saved,{recursive:true,force:false,errorOnExist:true});
  r.walk=await withLocalGM({...gm,sampleData:saved},other=>walkCityLoft(other,{rooms,out}));
  r.library=await probeLibrary(b,saved,r.after);
  assert.deepEqual(r.library.fallback,r.current.map(({frame,...row})=>row));
  console.log('Library',r.library.following,'linked',r.library.kept,'local');
  r.undo=await syncCityLoft(b,{out,beds,undo:r.change.id});
  const undone=await state(b);
  assert.deepEqual({...undone,revision:r.before.revision},r.before);
  assert.deepEqual(await inspectLofts(b,oldRooms,{...stockArt,moved:override}),r.prior.map(({frame,...row})=>row));
  if(override) {
    r.undoSingle=await syncCityLoft(b,{out,beds:[ownBed],undo:r.single.id,prefix:'local-'});
    assert.deepEqual({...await state(b),revision:start.revision},start);
    assert.deepEqual(await inspectLofts(b,loftRooms(input),{...stockArt,moved:true}),
      r.original.map(({frame,...row})=>row));
  }
  assert.deepEqual(b.issues,[]);
  return r;
}

await mkdir(out);
const inputs=await inventory();
let result;
try {
  const edit=override?editLoftOverride:editCityLoft;
  const editor=await edit({resources,projectFile:project,out,local,expected});
  const exported=inspectMapArchive(await readFile(mapFile));
  assert.equal(exported.fingerprint,editor.fingerprint);
  const {blueprintId}=loft;
  const version=override?loft.override.version:loft.version;
  const {bundle}=blueprintRequest(await json(projectFile),{action:'export',blueprintId,version});
  await save(blueprintId+'-v'+version+'.rpgmap-blueprint.json',bundle);
  console.log('Editor',editor.summary,editor.fingerprint);
  result=await withLocalGM({...gm,sampleData:seed},b=>run(b,editor,exported));
} finally {
  assert.deepEqual(await inventory(),inputs,'Source data changed');
}
await save('report.json',{...result,inputs});
console.log('OK',result.chrome,'unchanged campaign files',inputs.campaign.length);
