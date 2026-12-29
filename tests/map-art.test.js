import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mapArt, materialImages } from '../src/render/map-art.js';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { inspectEditorImage } from '../src/map-editor/image-source.js';
import { fillMissingMaterials } from '../src/map-editor/materials.js';
import { newProject } from '../src/map-editor/project.js';
import { buildProjectArchive } from '../src/map-editor/export.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';

test('art references resolve to finite, static local images in the expected atlas layout', async () => {
  assert.equal(mapArt.fire,mapArt.fireWall);
  const atlas={edges:[768,640],impacts:[768,768]};
  for(const [key,url] of Object.entries(mapArt)){
    assert.equal(new URL(url).protocol,'file:');
    const {asset}=inspectEditorImage(await readFile(new URL(url)),'image/webp');
    assert.deepEqual([asset.width,asset.height],atlas[key] || [512,512]);
  }
});

test('warm images are shared, with neither speculative loads nor stale redraws on teardown', () => {
  const created=[];
  const Image=class { constructor() { created.push(this); } };
  let redraws=0;
  const layer=materialImages({defaultView:{Image}},()=>redraws++);
  assert.equal(created.length,0);
  assert.equal(layer.get('https://example.invalid/picture.webp'),null);
  assert.equal(created.length,0);
  assert.equal(layer.get('fire'),null);
  assert.equal(layer.get('fireWall'),null);
  assert.equal(created.length,1);
  Object.assign(created[0],{complete:true,naturalWidth:512}).onload();
  assert.equal(layer.get('fireWall'),created[0]);
  assert.equal(redraws,1);
  layer.get('ice');
  const delayed=created[1].onload;
  layer.clear();
  delayed();
  assert.equal(redraws,1);
  assert.equal(layer.get('ice'),null);
  Object.assign(created[2],{complete:true,naturalWidth:0});
  assert.equal(layer.get('ice'),null);
  assert.equal(created.length,3);
});

test('material matching embeds each needed wall strip once, preserving bespoke choices and original art', async () => {
  const store={library:editorMaterials,material:async e=>({...await editorMaterials(e.id),label:e.purpose})};
  const project=newProject();
  const custom=await editorMaterials('L4-05B');
  project.images=[{...custom,label:'手选木墙'}];
  project.objects=['stone','brick','wood','metal','wood','wood'].map((material,i)=>({
    id:'wall-'+i,kind:'wall',start:[1,2+3*i],end:[15,3+3*i],thickness:.5,material,
    ...(i===5?{texture:custom.id}:{}),
  }));
  const {patch,missing}=await fillMissingMaterials(project,store);
  assert.deepEqual(missing,[]);
  assert.equal(patch.objects[5].texture,custom.id);
  assert.equal(patch.objects[2].texture,patch.objects[4].texture);
  const archive=inspectMapArchive(await buildProjectArchive({...project,...patch}));
  for (const item of patch.objects.slice(0,4)) {
    const art=await editorMaterials('map-wall-'+item.material);
    assert.deepEqual([art.width,art.height],[768,192]);
    assert.equal(item.texture,art.id);
    assert.equal([...archive.files.keys()].filter(k=>k.includes(art.id)).length,1);
  }
  for (const [key,slot] of [['debris','rubble'],['bedrock','crater'],['ashlar','stoneWall'],['mire','difficult']]) {
    const actual=await editorMaterials('map-'+key);
    assert.equal(actual.data,(await readFile(new URL(mapArt[slot]))).toString('base64'));
    assert.ok(![...archive.files.keys()].some(k=>k.includes(actual.id)));
  }
  assert.equal(await editorMaterials('map-impacts'),null,'a decal atlas is not a paint material');
});
