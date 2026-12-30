import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {importScene,writeScene} from '../scripts/map-import.mjs';
import {buildStandardMapFromSource} from '../scripts/build-standard-map.mjs';
import {buildMapArchive,inspectMapArchive} from '../src/packages/map-archive.js';
import {translate} from '../src/map-editor/project.js';
import {editorMaterials} from '../deployment/local-server/map-materials.mjs';
import {MapPackageStore} from '../deployment/local-server/package-store.mjs';
import {installedMapView} from '../deployment/local-server/map-appearance.mjs';
import {matchesSceneSource,sceneStructure} from '../deployment/local-server/scene-inheritance.mjs';

const id='frontier-tavern-inn';
const chimney='data-interior-decor="tavern-roof-chimney"';
const tags=(svg,tag)=>svg.split(tag).length-1;

test('paired furniture move survives reinstall, preserves custom images and isolates the stair pair',async t=>{
  const root=await mkdtemp(join(tmpdir(),'inn-art-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const open=async()=>{
    const store=new MapPackageStore({root:join(root,'installed')});
    await store.initialize();
    return store;
  };
  const store=await open();
  const {project:p,dir}=await importScene(id);
  const baseline=await buildStandardMapFromSource(dir);
  const stool=p.objects.findIndex(o=>o.label==='tavern-1f-bar-stool-1');
  p.objects[stool]=translate(p.objects[stool],[-1.5,0]);
  const stone=await editorMaterials('kit-stair-stone');
  const cases=[];
  for(const n of [1,2,3]){
    p.version='1.1.'+n;
    if(n===2){
      p.images.push({...stone,label:'手改石阶'});
      const stair=p.objects.find(o=>o.label==='tavern-1f-stairs');
      stair.locked=false;
      stair.texture=stone.id;
    }
    if(n===3)p.objects[stool]=translate(p.objects[stool],[0,.25]);
    const out=join(root,p.version);
    const result=await writeScene(id,out,p);
    assert.ok(result.inherited);
    const bytes=await readFile(join(out,id+'-'+p.version+'.rpgmap'));
    assert.ok(bytes.equals(buildMapArchive(await buildStandardMapFromSource(out))));
    const raw=inspectMapArchive(bytes);
    assert.equal(sceneStructure(raw),sceneStructure(baseline));
    assert.ok(matchesSceneSource(raw));
    cases.push([n,await store.install(bytes)]);
    if(n===1){
      assert.ok(!matchesSceneSource({...raw,manifest:{...raw.manifest,appearanceSource:'0'.repeat(64)}}));
      assert.ok(!matchesSceneSource({...raw,data:{...raw.data,portals:[]}}));
      assert.ok(!matchesSceneSource({...raw,svg:raw.svg.replace('x="8.5" y="10.5"','x="9" y="10.5"')}));
      assert.ok(!matchesSceneSource({...raw,svg:raw.svg.replace('tavern-roof-chimney','private-roof')}));
    }
  }
  const reopened=await open();
  for(const [n,ref] of cases){
    const map=reopened.get(ref);
    const original=await installedMapView(map,ref,{original:true});
    const view=await installedMapView(map,ref);
    assert.equal(tags(original.svg,chimney),1);
    assert.equal(tags(view.svg,chimney),0);
    assert.equal(tags(view.svg,'data-lamp-for='),11);
    assert.equal(tags(view.svg,'data-landing-for='),n===1?2:0);
    assert.deepEqual(view.portals,original.portals);
    if(n>1){
      assert.ok(view.svg.includes(stone.id+'.webp'));
      assert.ok(view.svg.includes('l4_tavern_stairs_down.webp'));
    }
  }
});

test('six registered scenes preserve an edited decoration while other slots follow the library',async t=>{
  const {default:sheet}=await import('../素材库/七图外观.json',{with:{type:'json'}});
  const root=await mkdtemp(join(tmpdir(),'scene-art-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const store=new MapPackageStore({root:join(root,'store')});
  await store.initialize();
  const pin=await editorMaterials('p2-rope');
  assert.equal(sheet.packages.length,6);
  for(const row of sheet.packages){
    const id=row.mapId;
    const {project,report}=await importScene(id);
    const target=report.objects.find(o=>o.replaceable&&(id!=='harbor-warehouse'||o.assetId==='v4-l2-rope'));
    const k=project.objects.findIndex(o=>o.id===target.editorId);
    project.objects[k]={...translate(project.objects[k],[1.5,0]),texture:pin.id};
    project.images.push({...pin,label:'local'});
    project.version='1.0.9';
    const dir=join(root,id);
    assert.ok((await writeScene(id,dir,project)).inherited,id);
    const bytes=await readFile(join(dir,id+'-1.0.9.rpgmap'));
    assert.ok(bytes.equals(buildMapArchive(await buildStandardMapFromSource(dir))));
    const raw=inspectMapArchive(bytes);
    assert.ok(matchesSceneSource(raw));
    assert.ok(!matchesSceneSource({...raw,manifest:{...raw.manifest,appearanceSource:undefined}}));
    assert.ok(!matchesSceneSource({...raw,data:{...raw.data,gridSnap:'not-the-original'}}));
    assert.ok(!matchesSceneSource({...raw,svg:raw.svg.replace('data-decor-id="'+target.id+'"','data-decor-id="other"')}));
    const ref=await store.install(bytes);
    const map=store.get(ref);
    const original=await installedMapView(map,ref,{original:true});
    const view=await installedMapView(map,ref);
    assert.ok(!original.svg.includes('?skin='));
    if(id==='forest-ambush-bridge'){
      const dam=view.svg.split('id="feature-north-bank-dam"')[1].split('</g>')[0];
      assert.ok(dam.includes('fill="url(#north-bank-masonry)"'));
      assert.ok(!original.svg.includes('north-bank-masonry'));
    }
    if(id==='cave-entrance-dungeon'){
      const hill='l4_01a_climbable_hill_plateau.webp?skin=';
      assert.equal(tags(view.svg,hill+(await editorMaterials('p2-slope')).id),2);
      assert.equal(tags(view.svg,hill+(await editorMaterials('p2-hill')).id),1);
    }
    assert.equal(tags(view.svg,'data-lamp-for='),report.lights.length,id);
    assert.equal(tags(view.svg,'data-door-closed='),['cave-entrance-dungeon','mountain-pass-fort','underground-temple'].includes(id)?1:0);
    const local=svg=>svg.split('data-decor-id="'+target.id+'"')[1].split('/>')[0];
    assert.ok(local(view.svg).includes(pin.id+'.webp'));
    assert.equal(local(view.svg),local(original.svg));
    for(const key of row.ids){
      const art=sheet.art.find(a=>a.id===key);
      assert.ok(view.svg.includes(art.archivePath+'?skin='+(await editorMaterials(key)).id),id+' '+key);
    }
  }
});

test('inn runner replacement inherits official art but resizing the footprint does not',async t=>{
  const root=await mkdtemp(join(tmpdir(),'inn-runner-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {project:p}=await importScene(id);
  p.version='1.2.0';
  const runner=p.objects.find(o=>o.label==='tavern-2f-hall-runner');
  const texture=p.objects.find(o=>o.label==='tavern-2f-r201-rug').texture;
  assert.notEqual(runner.texture,texture);
  runner.texture=texture;
  const out=join(root,'runner');
  assert.ok((await writeScene(id,out,p)).inherited);
  const raw=inspectMapArchive(await readFile(join(out,id+'-'+p.version+'.rpgmap')));
  assert.ok(matchesSceneSource(raw));
  const svg=raw.svg.replace(/(data-interior-decor="tavern-2f-hall-runner"><image [^>]*width=")[\d.]+"/,'$1'+'20"');
  assert.notEqual(svg,raw.svg);
  assert.ok(!matchesSceneSource({...raw,svg}));
});
