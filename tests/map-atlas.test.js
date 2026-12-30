import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { atlasAsset, atlasLocation, mapAtlas } from '../scripts/map-atlas.mjs';
import { buildPrefabProject, catalogue } from '../scripts/map-prefabs.mjs';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import sheet from '../素材库/地图图集.json' with {type:'json'};
import library from '../素材库/资源索引.json' with {type:'json'};
import inn from '../素材库/楼梯外观.json' with {type:'json'};
import city from '../素材库/百户朱漆楼梯.json' with {type:'json'};
import lamps from '../素材库/酒馆灯具.json' with {type:'json'};
import iron from '../素材库/锻铁烛台.json' with {type:'json'};
import votive from '../素材库/青焰供灯.json' with {type:'json'};
import stone from '../素材库/密室石门.json' with {type:'json'};
import gate from '../素材库/山隘升降闸.json' with {type:'json'};
import veil from '../素材库/神殿嵌石屏.json' with {type:'json'};
import scene from '../maps/frontier-tavern-inn/1.1.0/map-source.json' with {type:'json'};

const all=await mapAtlas();
const byId=new Map(all.assets.map(r=>[r.assetId,r]));

test('atlas preserves existing slots across source reorders, leaves room to append and uses the original frame',()=>{
  const ids=all.assets.map(r=>r.assetId);
  // The locked sequence contains identities only. Art, assignments and file paths can change.
  assert.equal(createHash('sha256').update(JSON.stringify(ids.slice(0,217))).digest('hex'),
    '337768412ad9d6c73d6922304db144d840d0181821e1c4a449b71a187589e315');
  assert.equal(ids.length,byId.size);
  for(const r of library.resources) assert.equal(byId.has(r.id),!r.id.startsWith('lanzhou-'),r.id);
  for(const r of all.assets) {
    assert.equal(atlasAsset('#'+r.seq),r.assetId);
    assert.equal(atlasAsset(r.page+' '+r.cell),r.assetId);
    assert.ok(sheet.shadow.profiles[r.proposal.shadowProfile]&&r.label);
    if (r.ruinAssetId) assert.ok(byId.has(r.ruinAssetId));
  }
  for(const [id,{seq,page,cell,framePx}] of Object.entries({...inn.assets,...city.assets}))
    assert.deepEqual(atlasLocation(id),{seq,page,cell,framePx});
  assert.deepEqual(atlasLocation('kit-stair-oak'),{seq:142,page:'M09',cell:'4-2',framePx:[448,1051,210,210]});
  assert.equal(atlasLocation('kit-stair-stone-down').seq,147);
  assert.equal(all.shadow.useForRules,false);
});

test('seven-map source pointers resolve independently of frozen package membership and derived images',()=>{
  const {summary,assets}=all;
  assert.equal(summary.archive440,104);
  assert.equal(summary.sourceAssets,107);
  assert.equal(summary.sourceReferences,961);
  const sources=new Map();
  for(const r of assets) for(const u of r.uses) {
    if (!sources.has(u.source)) sources.set(u.source,JSON.parse(readFileSync(new URL('../'+u.source,import.meta.url),'utf8')));
    for(const {pointer} of u.references) {
      const actual=pointer.slice(1).split('/').reduce((o,k)=>o[k.replaceAll('~1','/').replaceAll('~0','~')],sources.get(u.source));
      assert.equal(actual,r.assetId,pointer);
    }
  }
  assert.equal(sources.size,7);
  assert.equal(assets.flatMap(r=>r.uses.filter(u=>u.inArchive440)).length,273);
  const baked=byId.get('derived-inn-ruin-surface');
  assert.equal(baked.editor,'衍生图');
  assert.equal(baked.path,undefined);
  assert.deepEqual(baked.uses[0].references,[]);
  assert.deepEqual(assets.filter(r=>r.uses.some(u=>!u.inArchive440)).map(r=>r.seq),[163,166,170,177]);
});

test('every authoring recipe and all of its states resolve to the same artwork as the editor',async()=>{
  const recipes=await catalogue({atlas:true});
  for(const entry of await editorMaterials()) assert.equal('img-'+byId.get(entry.id).sha256,entry.imageId);
  for(const recipe of recipes) for(const {id,state,atlas} of recipe.art) {
    assert.deepEqual(atlas,atlasLocation(id));
    const ref=byId.get(id).recipes.find(r=>r.id===recipe.id&&r.slot===state);
    assert.ok(ref?.state,id);
    assert.deepEqual(ref.files,recipe.files);
  }
  assert.equal(byId.get('kit-lantern-off').recipes[0].state,'熄灭');
  assert.equal(byId.get('oak-leaf').recipes[0].state,'门扇');
  assert.equal(byId.get('kit-stair-rose-down').recipes[0].state,'上层回望');
  assert.equal(byId.get('oak-glass').recipes[0].state,'透光');
});

test('atlas mode matches exact coordinates or IDs, preserves adopted stairs and never substitutes mere proposals',async()=>{
  const ids=async query=>(await catalogue({atlas:true,query})).map(p=>p.id);
  assert.deepEqual(await ids('#001'),['cf-l4-banquet-table-long']);
  assert.deepEqual(await ids('m01  1-1'),await ids('#001'));
  assert.deepEqual(await ids('kit-stair-stone-down'),['kit-stair-stone']);
  assert.deepEqual(await ids('#014'),[inn.recipeId]);
  assert.deepEqual(await ids('#195'),['oak-door']);
  assert.deepEqual(await ids('#121'),['kit-lantern']);
  for(const q of ['#059','M09 4-20','#217','#999999','kit-stair-stone-do','oak-leaf-extra','第 14 户','   '])
    assert.deepEqual(await ids(q),[],q);
  assert.deepEqual(await catalogue({query:'#001'}),[]);
  assert.deepEqual(await catalogue({atlas:true,query:'#121',group:'门窗'}),[]);
  const hit=await mapAtlas({query:'tavern-2f-stairs'});
  assert.equal(hit.count,1);
  assert.equal(hit.assets[0].seq,14);
  assert.equal(hit.assets[0].appearance.assetId,'kit-stair-oak-down');
  assert.equal(hit.assets[0].uses[0].references[0].pointer,inn.slots.alternate.pointer);
  const active=await mapAtlas({map:inn.mapId,query:'#142'});
  assert.equal(active.assets[0].appearance.sourceId,inn.slots.texture.sourceId);
  assert.equal(active.summary.archive440,0);
  assert.equal(active.summary.sourceReferences,0);
  const chimney=await mapAtlas({map:inn.mapId,query:'tavern-roof-chimney'});
  assert.equal(chimney.count,1);
  assert.equal(chimney.assets[0].seq,12);
  assert.equal(chimney.assets[0].roof.matchesArchive,true);
  assert.equal(chimney.assets[0].roof.includesChimney,true);
  assert.equal((await mapAtlas({query:'tavern-2f-stairs-extra'})).count,0);
  await assert.rejects(mapAtlas({map:'frontier-tavern'}),/未找到地图/);
});

test('linked lamp companions keep their atlas slots and stay out of ordinary furniture placements',async()=>{
  const editor=await editorMaterials();
  for(const [id,lit,off,cell,x] of [
    ['cf-l4-nightstand-candle',9,218,'3-2',448],
    ['cf-l4-tavern-hearth-stone',11,219,'3-3',791],
  ]) {
    const {offId,pixels,sha256}=lamps.pairs[id],a=byId.get(id),b=byId.get(offId);
    assert.equal(a.seq,lit);
    assert.deepEqual(atlasLocation(offId),{seq:off,page:'M14',cell,framePx:[x,752,210,210]});
    assert.deepEqual(a.pixels,pixels);
    assert.deepEqual(b.pixels,pixels);
    assert.deepEqual(a.anchor,b.anchor);
    assert.equal(a.sha256,sha256);
    assert.notEqual(b.sha256,sha256);
    assert.equal(b.proposal.shadowProfile,a.proposal.shadowProfile);
    assert.deepEqual(b.uses,[]);
    assert.equal(b.editor,'配套');
    const companion=editor.find(e=>e.id===offId);
    assert.ok(companion.companion && !companion.prefabs);
    assert.equal(library.resources.find(e=>e.id===offId).defaultLight,undefined);
    for(const query of ['#'+String(lit).padStart(3,'0'),'#'+off,'M14 '+cell,offId]) {
      const recipes=await catalogue({query});
      assert.deepEqual(recipes.map(r=>r.id),[id]);
      assert.equal(recipes[0].art.find(r=>r.linkedLightOnly).id,offId);
      assert.deepEqual(Object.keys(recipes[0].files),['texture','ruin']);
    }
    const project=await buildPrefabProject({id:'editor-plain-prop',placements:[{preset:id,at:[5,5]}]});
    assert.deepEqual(project.objects.map(o=>o.kind),['ground']);
    assert.equal(project.objects[0].alternate,undefined);
    assert.equal(project.objects[0].texture,'img-'+sha256);
    assert.equal(project.images.some(r=>r.id===companion.imageId),false);
    await assert.rejects(buildPrefabProject({id:'editor-no-off-stamp',placements:[{preset:offId,at:[5,5]}]}),/未收录/);
  }
});

test('all eleven lights and decorations resolve two faces without inventing package or source references',async()=>{
  assert.equal(lamps.lights.length,11);
  assert.equal((await mapAtlas({map:lamps.mapId})).summary.lightPositions,11);
  assert.equal(all.summary.glowPositions,6);
  assert.deepEqual(new Set(lamps.lights.map(r=>r.lightId)),new Set(scene.lights.map(r=>r.id)));
  assert.equal(new Set(lamps.lights.map(r=>r.objectId)).size,11);
  for(const row of lamps.lights) {
    const {offId,archivePath}=lamps.pairs[row.assetId];
    const decor=scene.interiorDecors.find(o=>o.id===row.objectId);
    const light=scene.lights.find(o=>o.id===row.lightId);
    const glow=decor.kind==='candle-glow';
    assert.deepEqual([row.floorId,...row.pointMeters],[light.floorId,light.x,light.y]);
    assert.equal(decor.floorId,light.floorId);
    assert.equal(decor.assetId,glow?undefined:row.assetId);
    for(const query of [row.lightId,row.objectId]) {
      const {assets,summary}=await mapAtlas({map:lamps.mapId,query});
      assert.deepEqual(assets.map(x=>x.assetId),[row.assetId,offId]);
      for(const a of assets) assert.deepEqual(a.lightBindings,[{mapId:lamps.mapId,...row,offId,
        source:glow?'candle-glow':'archive-image',...(!glow&&{archivePath})}]);
      assert.equal(summary.lightPositions,1);
      assert.equal(summary.archive440,glow?0:1);
      if (glow) assert.equal(summary.sourceReferences,0);
      const recipes=await catalogue({atlas:true,query});
      assert.deepEqual(recipes.map(p=>p.id),[row.assetId]);
      assert.deepEqual(recipes[0].lightBindings,assets[0].lightBindings);
      assert.deepEqual(await catalogue({query}),recipes);
    }
  }
  for(const query of ['tavern-1f-t3-candle','tavern-1f-t3-light','tavern-2f-hall-glow-w-extra']){
    assert.equal((await mapAtlas({query})).count,0);
    assert.deepEqual(await catalogue({query}),[]);
  }
  // A supporting surface controls the draw order only. Looking up its ID must
  // not claim the candlestick or lantern as part of that object's artwork.
  const surfaces=lamps.lights.map(r=>r.surfaceId).filter(Boolean);
  assert.equal(surfaces.length,4);
  for (const query of surfaces) {
    assert.equal((await mapAtlas({query})).summary.lightPositions,0);
    assert.deepEqual(await catalogue({query}),[]);
  }
  assert.equal((await mapAtlas({map:'harbor-warehouse',query:'#218'})).count,1);
  assert.deepEqual((await mapAtlas({map:'harbor-warehouse',query:'#009'})).assets[0].lightBindings.map(l=>l.objectId),['flame-1']);
  assert.equal((await mapAtlas({query:lamps.lights[0].lightId+'-copy'})).count,0);
  const [copy]=await catalogue({query:'#218'});
  copy.lightBindings[0].pointMeters[0]=-100;
  assert.ok(lamps.lights[0].pointMeters[0]>0);
  assert.equal(all.summary.suggestedSets,1);
  assert.equal(all.summary.archive440OutsideEditor,56);
});

test('the two iron faces stay one recipe and use the same art on both maps',async()=>{
  const {assetId,offId}=iron;
  const a=byId.get(assetId),b=byId.get(offId);
  assert.equal(a.seq,5);
  assert.deepEqual(atlasLocation(offId),{seq:220,page:'M14',cell:'3-4',framePx:[1134,752,210,210]});
  assert.equal(a.sha256,iron.sha256);
  assert.notEqual(a.sha256,b.sha256);
  assert.deepEqual(a.anchor,b.anchor);
  assert.deepEqual(b.uses,[]);
  assert.deepEqual(a.uses.map(u=>[u.inArchive440,u.references.length]),[[true,5],[true,5]]);
  assert.equal(a.editor,'预制');
  assert.equal(b.editor,'配套');
  assert.equal(library.resources.find(r=>r.id===offId).defaultLight,undefined);
  for (const item of [a,b]) {
    assert.deepEqual(item.pixels,iron.pixels);
    assert.equal(item.proposal.status,'已补套');
    assert.equal(item.proposal.shadowProfile,iron.shadow.profile);
    assert.equal(item.lightBindings.length,10);
  }
  assert.equal(all.summary.lightPositions,54);
  assert.equal(all.summary.attachedPositions,39);
  assert.deepEqual(all.assets.filter(r=>r.proposal.status==='补套').map(r=>r.seq),[210]);
  assert.deepEqual((await mapAtlas({map:'石砌地牢墓穴',gaps:true})).gaps.map(g=>g.requestId),[]);
  for (const query of [assetId,offId,'#005','#220','M01 2-1','M14 3-4']) {
    const recipes=await catalogue({query});
    assert.deepEqual(recipes.map(r=>r.id),[assetId]);
    const [r]=recipes;
    assert.equal(r.item.kind,'light');
    assert.deepEqual(r.files,{texture:assetId,alternate:offId});
    assert.deepEqual(r.art.map(p=>p.atlas.seq),[5,220]);
    assert.deepEqual(r.lightBindings,a.lightBindings);
  }
  const cli=fileURLToPath(new URL('../scripts/map-prefabs.mjs',import.meta.url));
  const args=[cli,'--atlas','--map','地下神殿','--query','#220'];
  const [recipe]=JSON.parse(execFileSync(process.execPath,[...args,'--json'],{encoding:'utf8'}));
  assert.equal(recipe.lightBindings.length,5);
  assert.ok(recipe.lightBindings.every(l=>l.mapId==='underground-temple'&&l.rawBlocksMovement&&!l.blocksMovement));
  assert.match(execFileSync(process.execPath,args,{encoding:'utf8'}),/地下神殿.*原包声明挡移动.*L5 可通行/);
});

test('ten iron fixtures resolve exact feature and light IDs while thirteen votives remain separate',async()=>{
  for (const {mapId,lights,rawBlocksMovement,blocksMovement} of iron.packages) {
    const {data,runtimeData}=await buildStandardMapFromSource('maps/'+mapId);
    const attached=data.lights.filter(l=>l.fixtureAssetId===iron.assetId);
    assert.equal(attached.length,5);
    assert.equal(rawBlocksMovement,mapId==='underground-temple');
    assert.equal(blocksMovement,false);
    assert.deepEqual(new Set(attached.map(l=>l.id)),new Set(lights.map(l=>l.lightId)));
    const {assets,summary}=await mapAtlas({map:data.name});
    const temple=mapId==='underground-temple';
    assert.equal(summary.attachedPositions,temple?18:5);
    assert.deepEqual(assets.filter(r=>r.lightBindings?.length).map(r=>r.seq),temple?[5,102,220,231]:[5,220]);
    const listed=await catalogue({map:mapId});
    assert.deepEqual(listed.filter(r=>r.lightBindings).map(r=>[r.id,r.lightBindings.length]),
      temple?[[iron.assetId,5],[votive.assetId,13]]:[[iron.assetId,5]]);
    assert.ok(!listed.some(r=>r.id==='map-wall-metal')); // Only its generic rubble occurs here.
    for (const row of lights) {
      const feature=data.features.find(f=>f.id===row.objectId),light=attached.find(l=>l.id===row.lightId);
      const active=runtimeData.features.find(f=>f.id===row.objectId);
      assert.deepEqual([light.attachedFeatureId,light.floorId,light.x,light.y],[feature.id,row.floorId,...row.pointMeters]);
      assert.equal(feature.capabilities.navigation.blocks,rawBlocksMovement);
      assert.equal(active.layer,'L5');
      assert.equal(active.capabilities.navigation.blocks,blocksMovement);
      const [x,y,w,h]=row.rectMeters;
      assert.ok(feature.geometry.points.every(([px,py])=>[x,x+w].some(n=>Math.abs(n-px)<1e-6)&&
        [y,y+h].some(n=>Math.abs(n-py)<1e-6)));
      for(const query of [row.lightId,row.objectId]) {
        const hit=await mapAtlas({query});
        assert.deepEqual(hit.assets.map(r=>r.seq),[5,220]);
        assert.equal(hit.summary.attachedPositions,1);
        assert.equal(hit.summary.sourceReferences,1);
        assert.equal(hit.assets[0].uses[0].references[0].objectId,row.objectId);
        const recipes=await catalogue({query,atlas:true});
        assert.deepEqual(recipes.map(p=>p.id),[iron.assetId]);
        for(const r of [recipes[0],...hit.assets]) assert.deepEqual(r.lightBindings,[{...row,mapId,
          assetId:iron.assetId,offId:iron.offId,archivePath:iron.archivePath,source:'attached-feature',rawBlocksMovement,blocksMovement}]);
      }
    }
    const others=data.lights.filter(l=>l.fixtureAssetId!==iron.assetId);
    assert.equal(others.length,mapId==='underground-temple'?13:0);
    for (const l of others) for (const query of [l.id,l.attachedFeatureId]) {
      const [item,extra]=await catalogue({query,atlas:true});
      assert.equal(extra,undefined);
      assert.equal(item.id,votive.assetId);
      assert.deepEqual(item.lightBindings.map(r=>[r.objectId,r.lightId,r.pointMeters]),[[l.attachedFeatureId,l.id,[l.x,l.y]]]);
      const hit=await mapAtlas({query});
      assert.equal(hit.summary.attachedPositions,1);
      assert.deepEqual(hit.assets.map(r=>r.seq),[102,231]);
    }
  }
  for(const [map,query] of [['cave-entrance-dungeon','holder-1'],['underground-temple','dungeon-torch-mouth'],
    ['边境酒馆旅店','#220'],['地下神殿','holder-10'],['地下神殿','auto-light-holder-1-extra']]) {
    assert.equal((await mapAtlas({map,query})).count,0);
    assert.deepEqual(await catalogue({map,query,atlas:true}),[]);
  }
});

test('glow sites reuse existing candle and lantern pairs, with exact page, slot and ID lookup',async()=>{
  const tavern=await mapAtlas({map:lamps.mapId});
  assert.equal(tavern.summary.archive440,43);
  assert.equal(tavern.summary.sourceReferences,125);
  assert.equal(tavern.summary.sourceAssets,46);
  assert.equal(tavern.assets.length,55);
  for(const [id,seq,expected] of [
    ['kit-candles',108,['tavern-1f-t1-candle','tavern-1f-t2-candle','tavern-1f-t5-candle']],
    ['kit-lantern',120,['tavern-1f-bar-candle','tavern-2f-hall-glow-w','tavern-2f-hall-glow-e']],
  ]) {
    for(const [assetId,n] of [[id,seq],[id+'-off',seq+1]]) {
      const {page,cell}=atlasLocation(assetId);
      assert.equal(byId.get(assetId).seq,n);
      for(const query of [assetId,'#'+n,page+' '+cell]) {
        const {assets,summary}=await mapAtlas({map:inn.mapId,query});
        assert.deepEqual(assets.map(a=>a.assetId),[assetId]);
        assert.equal(summary.glowPositions,3);
        assert.deepEqual(assets[0].uses,[]);
        const recipes=await catalogue({query,map:inn.mapId});
        assert.deepEqual(recipes.map(r=>r.id),[id]);
        const [r]=recipes;
        assert.equal(r.item.kind,'light');
        assert.equal(r.unlit,undefined);
        assert.deepEqual(r.files,{texture:id,alternate:id+'-off'});
        assert.deepEqual(r.art.map(a=>a.atlas.seq),[seq,seq+1]);
        assert.deepEqual(r.lightBindings,assets[0].lightBindings);
        assert.deepEqual(new Set(r.lightBindings.map(l=>l.objectId)),new Set(expected));
        assert.ok(r.lightBindings.every(l=>l.source==='candle-glow'&&!l.archivePath));
      }
    }
  }
});

test('a single door recipe covers four images in three states, with exact ID, slot and map lookup',async()=>{
  const {closed,open,leaf,broken}=stone.states;
  const files={texture:closed,alternate:open,leaf,ruin:broken};
  assert.equal(all.summary.doorPositions,3);
  const dungeon=await mapAtlas({map:stone.mapId});
  assert.equal(dungeon.summary.archive440,37);
  assert.equal(dungeon.summary.sourceReferences,50);
  assert.equal(dungeon.summary.doorPositions,1);
  assert.deepEqual(dungeon.assets.filter(r=>r.doorBindings?.length).map(r=>r.seq),[221,222,223,224]);
  const binding={...stone,recipeId:closed};
  const art=[closed,open,leaf,broken].map(id=>byId.get(id));
  assert.equal(new Set(art.map(r=>r.sha256)).size,4);
  for(const [i,row] of art.entries()) {
    assert.deepEqual(atlasLocation(row.assetId),{seq:221+i,page:'M14',cell:'4-'+(i+1),framePx:[sheet.grid.x[i],1051,210,210]});
    assert.equal(row.editor,i?'配套':'预制');
    assert.deepEqual(row.uses,[]);
    assert.deepEqual(row.doorBindings,[binding]);
    assert.equal(row.recipes.length,1);
    assert.equal(row.recipes[0].state,['关闭','开启 · 门槛','开启 · 门扇','破坏 · 碎石'][i]);
    assert.deepEqual(row.recipes[0].files,files);
    for(const query of [row.assetId,'#'+row.seq,row.page+' '+row.cell]){
      const results=await catalogue({query});
      assert.deepEqual(results.map(r=>r.id),[closed]);
      assert.deepEqual(results[0].doorBindings,[binding]);
      assert.deepEqual(results[0].art.map(r=>r.atlas.seq),[221,222,223,224]);
      assert.deepEqual(results[0].files,files);
    }
    assert.deepEqual((await catalogue({map:stone.mapId,atlas:true,query:'#'+row.seq})).map(r=>r.id),[closed]);
    assert.equal((await mapAtlas({map:'地下神殿',query:row.assetId})).count,0);
  }
  assert.deepEqual((await catalogue({map:'石砌地牢墓穴',atlas:true,query:stone.objectId})).map(p=>p.id),[closed]);
  const cli=fileURLToPath(new URL('../scripts/map-prefabs.mjs',import.meta.url));
  const [selected]=JSON.parse(execFileSync(process.execPath,[cli,'--map',stone.mapId,'--query','#224','--json'],{encoding:'utf8'}));
  assert.deepEqual(selected.files,files);
  assert.deepEqual(selected.doorBindings,[binding]);
});

test('the crypt appearance links one registered opening, leaving the gate, host wall and other doors alone',async()=>{
  const {mapId,objectId,hostFeatureId,original}=stone;
  const {data}=await buildStandardMapFromSource('maps/'+mapId);
  const actual=data.features.find(f=>f.id===objectId);
  assert.equal(actual.interaction.hostFeatureId,hostFeatureId);
  assert.equal(actual.interaction.initialState.open,false);
  assert.deepEqual(actual.center,stone.pointMeters);
  assert.deepEqual(actual.destructible,{enabled:true,maxHp:40,material:'wood'});
  assert.equal(actual.capabilities.navigation.blockingHeightMeters,2.6);
  const result=await mapAtlas({query:objectId});
  assert.deepEqual(result.assets.map(a=>a.seq),[59,60,221,222,223,224]);
  assert.equal(result.summary.archive440,2);
  assert.equal(result.summary.sourceReferences,2);
  assert.equal(result.summary.doorPositions,1);
  for(const [i,originalFace] of [original.closed,original.open].entries()){
    const row=result.assets[i];
    assert.equal(row.assetId,originalFace.id);
    assert.equal(row.sha256,originalFace.sha256);
    assert.equal(actual.interaction[i?'openAsset':'closedAsset'],originalFace.archivePath);
    assert.deepEqual(row.uses.map(u=>u.id),[mapId]);
    assert.equal(row.uses[0].references[0].objectId,objectId);
    assert.equal(row.uses[0].references[0].field,i?'openAssetId':'assetId');
    assert.ok(byId.get(row.assetId).uses.length>1);
    assert.equal(byId.get(row.assetId).doorBindings,undefined);
    for (const query of [row.assetId,'#0'+row.seq]) assert.deepEqual(await catalogue({atlas:true,query}),[]);
  }
  assert.equal((await mapAtlas({query:hostFeatureId})).summary.doorPositions,0);
  const reused=new Set([original.closed,original.open].flatMap(face=>
    byId.get(face.id).uses.flatMap(u=>u.references.map(r=>r.objectId))));
  assert.equal(reused.size,12);
  for (const query of reused) {
    const recipes=await catalogue({atlas:true,query});
    assert.deepEqual(recipes.map(r=>r.id),[stone,gate,veil].filter(d=>query===d.objectId).map(d=>d.states.closed),query);
  }
  for(const query of [hostFeatureId,objectId+'-copy','kit-crypt-rubb'])assert.deepEqual(await catalogue({atlas:true,query}),[]);
  assert.deepEqual(await catalogue({atlas:true,map:inn.mapId,query:objectId}),[]);
  assert.equal((await mapAtlas({map:inn.mapId,query:objectId})).count,0);
  const [copy]=await catalogue({query:objectId});
  copy.doorBindings[0].pointMeters[0]=-1;
  assert.deepEqual(stone.pointMeters,[30.6,17]);
});

test('the portcullis is one 4.5 m lifting gate with fixed guides, no swinging leaves and three new atlas slots',async()=>{
  const {mapId,objectId,states:{closed,open,broken}}=gate;
  const files={texture:closed,alternate:open,ruin:broken};
  const art=[closed,open,broken].map(id=>byId.get(id));
  assert.equal(gate.lift,true);
  assert.equal(new Set(art.map(a=>a.sha256)).size,3);
  const binding={...gate,recipeId:closed};
  for(const [i,row] of art.entries()){
    assert.deepEqual(atlasLocation(row.assetId),{seq:225+i,page:'M15',cell:'1-'+(i+1),framePx:[sheet.grid.x[i],154,210,210]});
    assert.equal(row.editor,i?'配套':'预制');
    assert.deepEqual(row.pixels,gate.pixels[['closed','open','broken'][i]]);
    assert.deepEqual(row.uses,[]);
    assert.deepEqual(row.doorBindings,[binding]);
    assert.equal(row.recipes.length,1);
    assert.equal(row.recipes[0].state,['落下 · 栅闸','落下与抬起 · 导槽和上梁','破坏 · 残骸'][i]);
    assert.deepEqual(row.recipes[0].files,files);
    for(const query of [row.assetId,'#'+row.seq,row.page+' '+row.cell]){
      const recipes=await catalogue({query});
      assert.deepEqual(recipes.map(p=>p.id),[closed]);
      const [p]=recipes;
      assert.deepEqual([p.item.kind,p.item.lift,p.item.width,p.item.open],['door',true,4.5,false]);
      assert.deepEqual(p.files,files);
      assert.deepEqual(p.art.map(a=>a.atlas.seq),[225,226,227]);
      assert.deepEqual(p.doorBindings,[binding]);
    }
    assert.deepEqual((await catalogue({map:mapId,atlas:true,query:'#'+row.seq})).map(p=>p.id),[closed]);
    assert.equal((await mapAtlas({map:stone.mapId,query:row.assetId})).count,0);
  }
  const cli=fileURLToPath(new URL('../scripts/map-prefabs.mjs',import.meta.url));
  const selected=JSON.parse(execFileSync(process.execPath,[cli,'--map','山隘哨堡','--query',objectId,'--json'],{encoding:'utf8'}));
  assert.deepEqual(selected.map(s=>s.files),[files]);
  assert.deepEqual(selected[0].doorBindings,[binding]);
  const plan={id:'editor-lift-check',placements:[
    {id:'host',preset:'map-wall-stone',start:[3,12],end:[27,12],thickness:1.5},
    {id:'gate',preset:closed,wallId:'host',offset:12},
  ]};
  const p=await buildPrefabProject(plan),door=p.objects[1];
  assert.deepEqual([door.kind,door.width,door.lift,door.leaf],['door',4.5,true,undefined]);
  assert.deepEqual([door.texture,door.alternate,door.ruin],art.map(a=>'img-'+a.sha256));
  plan.placements[1].lift=false;
  await assert.rejects(buildPrefabProject(plan),/由预制编号确定/);
});

test('the fort door uses only its own two legacy pointers and three current images, with no aliases via a shared wood door',async()=>{
  const {mapId,objectId,hostFeatureId,original}=gate;
  const fort=await mapAtlas({map:'山隘哨堡'});
  assert.deepEqual([fort.count,fort.summary.archive440,fort.summary.sourceReferences,fort.summary.doorPositions],[55,47,243,1]);
  assert.deepEqual(fort.gaps.map(g=>g.requestId),[]);
  assert.deepEqual(fort.assets.filter(r=>r.doorBindings?.length).map(r=>r.seq),[225,226,227]);
  const {data}=await buildStandardMapFromSource('maps/'+mapId);
  const door=data.features.find(f=>f.id===objectId);
  assert.equal(door.interaction.hostFeatureId,hostFeatureId);
  assert.deepEqual(door.center,gate.pointMeters);
  assert.equal(door.interaction.initialState.open,false);
  assert.deepEqual(door.destructible,{enabled:true,maxHp:40,material:'wood'});
  assert.equal(door.capabilities.navigation.blockingHeightMeters,3);
  const result=await mapAtlas({query:objectId});
  assert.deepEqual(result.assets.map(a=>a.seq),[59,60,225,226,227]);
  assert.deepEqual([result.summary.archive440,result.summary.sourceReferences,result.summary.doorPositions],[2,2,1]);
  for(const [i,face] of [original.closed,original.open].entries()){
    const item=result.assets[i];
    assert.equal(item.assetId,face.id);
    assert.equal(item.sha256,face.sha256);
    assert.equal(door.interaction[i?'openAsset':'closedAsset'],face.archivePath);
    assert.deepEqual(item.uses.map(u=>u.id),[mapId]);
    assert.deepEqual(item.uses[0].references.map(p=>[p.objectId,p.field]),[[objectId,i?'openAssetId':'assetId']]);
  }
  for(const query of ['#059','#060',hostFeatureId,objectId+'-copy','kit-fort-guide','M15 1-4'])
    assert.deepEqual(await catalogue({atlas:true,map:mapId,query}),[],query);
  assert.deepEqual(await catalogue({map:stone.mapId,query:objectId}),[]);
  assert.deepEqual(await catalogue({map:mapId,query:stone.objectId}),[]);
  assert.equal((await mapAtlas({map:stone.mapId,query:objectId})).count,0);
  const [copy]=await catalogue({query:objectId});
  copy.doorBindings[0].pointMeters[0]=-1;
  assert.deepEqual(gate.pointMeters,[39.75,15.75]);
});

test('嵌石屏横跨 4.5 米，图集三格同套，旧护墙和木门只作为原包引用',async()=>{
  const {objectId,mapId,states:{closed,open,broken}}=veil;
  const match=await mapAtlas({query:objectId});
  assert.deepEqual(match.assets.map(r=>r.seq),[60,97,228,229,230]);
  assert.deepEqual([match.summary.sourceReferences,match.summary.doorPositions],[2,1]);
  const temple=await mapAtlas({map:mapId});
  assert.deepEqual(temple.gaps.map(g=>g.requestId),[]);
  assert.deepEqual(temple.assets.filter(a=>a.doorBindings?.length).map(a=>a.seq),[228,229,230]);
  for(const [i,face] of [veil.original.open,veil.original.closed].entries()){
    const row=match.assets[i];
    assert.equal(row.sha256,face.sha256);
    assert.equal(row.assetId,face.id);
    assert.deepEqual(row.uses[0].references.map(r=>[r.objectId,r.field]),[[objectId,i?'assetId':'openAssetId']]);
    assert.equal(byId.get(row.assetId).doorBindings,undefined);
  }
  const binding={...veil,recipeId:closed},art=match.assets.slice(2);
  assert.equal(new Set(art.map(a=>a.sha256)).size,3);
  for(const [i,row] of art.entries()){
    const [col,line]=[[4,1],[1,2],[2,2]][i];
    assert.deepEqual(atlasLocation(row.assetId),{seq:228+i,page:'M15',cell:line+'-'+col,
      framePx:[sheet.grid.x[col-1],sheet.grid.y[line-1],210,210]});
    assert.deepEqual(row.pixels,veil.pixels[['closed','open','broken'][i]]);
    assert.equal(row.editor,i?'配套':'预制');
    assert.deepEqual(row.doorBindings,[binding]);
    assert.equal(row.recipes[0].state,['关闭 · 日轮石屏','开合共用 · 莲纹滑轨','破坏 · 碎裂日轮'][i]);
    for(const query of [row.assetId,'#'+row.seq,row.page+' '+row.cell,objectId]){
      const hits=await catalogue({query,map:mapId,atlas:true});
      assert.deepEqual(hits.map(r=>r.id),[closed]);
      assert.deepEqual(hits[0].files,{texture:closed,alternate:open,ruin:broken});
      assert.deepEqual(hits[0].art.map(a=>a.atlas.seq),[228,229,230]);
      assert.deepEqual(hits[0].doorBindings,[binding]);
    }
  }
  for(const query of ['#097','#060',veil.hostFeatureId,'sanctum-east',objectId+'-copy'])
    assert.deepEqual(await catalogue({map:mapId,atlas:true,query}),[]);
  assert.deepEqual(await catalogue({map:gate.mapId,atlas:true,query:objectId}),[]);
  const plan={id:'editor-slide-check',placements:[
    {id:'host',preset:'map-wall-stone',start:[3,12],end:[27,12],thickness:1.5},
    {id:'screen',preset:closed,wallId:'host',offset:12},
  ]};
  const {objects:[,door]}=await buildPrefabProject(plan);
  assert.deepEqual([door.width,door.slide,door.lift,door.leaf],[4.5,true,undefined,undefined]);
  assert.deepEqual([door.texture,door.alternate,door.ruin],art.map(a=>'img-'+a.sha256));
  plan.placements[1].slide=false;
  await assert.rejects(buildPrefabProject(plan),/由预制编号确定/);
});

test('offline CLI distinguishes missing editor registration, proposed companion sets and unassigned trials',()=>{
  const cli=fileURLToPath(new URL('../scripts/map-atlas.mjs',import.meta.url));
  const data=execFileSync(process.execPath,[cli,'--map','边境酒馆旅店','--gaps','--json'],{encoding:'utf8'});
  assert.doesNotMatch(data,/base64|output\/|lanzhou-/);
  const {assets,gaps,summary}=JSON.parse(data);
  assert.equal(summary.archive440OutsideEditor,14);
  assert.equal(summary.outsideEditor,15);
  assert.equal(summary.suggestedSets,0);
  assert.ok(assets.every(a=>a.path&&a.uses.length===1&&a.uses[0].id===inn.mapId));
  assert.equal(assets.some(a=>[9,11,218,219].includes(a.seq)),false);
  assert.equal(assets.find(a=>a.seq===14).editor,'未入');
  assert.deepEqual(gaps.map(g=>g.requestId),[]);
  assert.ok(gaps.every(g=>g.assetId===null&&g.status==='待试配'));
});

test('青焰供灯按编号、坐标或灯位查到同一套明暗图。破坏图不生成灯',async()=>{
  const {assetId,offId,ruinAssetId,packages:[p]}=votive;
  const on=byId.get(assetId),off=byId.get(offId),ruin=byId.get(ruinAssetId);
  assert.equal(on.seq,102);
  assert.equal(on.ruinAssetId,ruinAssetId);
  assert.equal(on.sha256,votive.sha256);
  assert.notEqual(off.sha256,on.sha256);
  assert.equal(ruin.seq,89);
  assert.ok(!ruin.lightBindings);
  assert.deepEqual(off.uses,[]);
  assert.deepEqual(on.uses.map(u=>[u.id,u.inArchive440,u.references.length]),[[p.mapId,true,13]]);
  assert.equal(library.resources.find(r=>r.id===offId).defaultLight,undefined);
  assert.deepEqual(atlasLocation(offId),{seq:231,page:'M15',cell:'2-3',framePx:[791,453,210,210]});
  assert.deepEqual([on.editor,off.editor],['预制','配套']);
  for(const item of [on,off]){
    assert.deepEqual(item.pixels,[128,128]);
    assert.deepEqual(item.anchor,[.5,.5]);
    assert.equal(item.proposal.shadowProfile,'low');
    assert.equal(item.proposal.status,'已补套');
    assert.equal(item.lightBindings.length,13);
  }
  for(const query of ['#102','#231','M15 2-3',assetId,offId]){
    const [recipe,extra]=await catalogue({map:'地下神殿',query});
    assert.equal(extra,undefined);
    assert.deepEqual(recipe.files,{texture:assetId,alternate:offId});
    assert.deepEqual(recipe.lightBindings,on.lightBindings);
    assert.deepEqual(recipe.art.map(p=>p.atlas.seq),[102,231]);
    assert.deepEqual(recipe.item,{kind:'light',preset:'lamp',bright:3,dim:6,color:'#88efd7',mountHeight:.8,size:1.5,lit:true});
  }
  for(const q of ['#089','votive-0','auto-light-votive-14','auto-light-votive-1-extra'])
    assert.deepEqual(await catalogue({atlas:true,query:q}),[]);
  assert.equal((await mapAtlas({map:'石砌地牢墓穴',query:offId})).count,0);
  assert.ok(!(await mapAtlas({map:p.mapId,gaps:true})).gaps.some(g=>g.requestId==='gap-08'));
});

test('七图每盏灯只登记一套明暗图，保留独立光源和原附着关系',async()=>{
  const {STANDARD_BUNDLED_MAPS}=await import('../scripts/release-map.mjs');
  let total=0;
  for(const {id,sourceDir} of STANDARD_BUNDLED_MAPS){
    const {data}=await buildStandardMapFromSource(sourceDir);
    const rows=all.assets.flatMap(r=>(r.lightBindings||[]).filter(l=>l.mapId===id&&l.assetId===r.assetId));
    assert.equal(rows.length,data.lights.length);
    for(const l of data.lights){
      const [row,extra]=rows.filter(r=>r.lightId===l.id);
      assert.ok(row&&!extra,l.id);
      assert.deepEqual(row.pointMeters,[l.x,l.y]);
      assert.equal(row.floorId,l.floorId);
      if(l.attachedFeatureId)assert.deepEqual([row.objectId,row.assetId],[l.attachedFeatureId,l.fixtureAssetId]);
      else assert.notEqual(row.source,'attached-feature');
      assert.notEqual(byId.get(row.assetId).sha256,byId.get(row.offId).sha256);
      total++;
    }
  }
  assert.equal(total,54);
});

test('九组缺口均能查到素材，写实替换图保持原尺寸并区分原包引用',async()=>{
  const {default:finish}=await import('../素材库/七图外观.json',{with:{type:'json'}});
  assert.equal(sheet.completedSets.length,9);
  for(const set of sheet.completedSets)for(const n of set.seq)assert.ok(all.assets.some(r=>r.seq===n));
  for(const {id,original,size} of finish.art){
    const a=byId.get(id);
    assert.deepEqual(a.pixels,size);
    assert.ok(a.recipes.some(r=>r.id===id));
    if(original){
      assert.equal(byId.get(original).currentArt,id);
      assert.deepEqual(size,byId.get(original).pixels);
      assert.ok(a.replaces.length);
      assert.deepEqual(a.uses,[]);
    }
  }
});
