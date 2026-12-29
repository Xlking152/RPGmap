import test from 'node:test';
import assert from 'node:assert/strict';
import {newProject,validateProject,rectangle} from '../src/map-editor/project.js';
import {inspectDesign} from '../src/map-editor/design-check.js';
import {capacity} from '../src/map-editor/blueprint-check.js';
import {buildProjectArchive} from '../src/map-editor/export.js';
import {inspectMapArchive,buildMapArchive} from '../src/packages/map-archive.js';
import {inspectEditorImage} from '../src/map-editor/image-source.js';
const lights=Array.from({length:513},(_,i)=>({id:'lamp-'+i,kind:'light',preset:'lamp',bright:1,dim:2,lit:true,color:'#ffffff',at:[1+i%32,1+Math.floor(i/32)]}));
const make=objects=>({...newProject(),objects:[{id:'entry',kind:'spawn',at:[19.5,21],radius:2.4},...objects]});

test('P8 limits: 512 real lights, 513 rejected by design, export and archive even without fields',async()=>{
  const full=make(lights.slice(0,512)),over=make(lights);
  assert.equal(capacity(full).lights,512);
  assert.ok(!inspectDesign(full).issues.some(i=>i.blocking));
  const pkg=inspectMapArchive(await buildProjectArchive(full));
  assert.equal(pkg.data.lights.length,512);
  assert.ok(inspectDesign(over).issues.some(i=>i.blocking&&/512/.test(i.message)));
  await assert.rejects(buildProjectArchive(over),/512/);
  const assets=new Map([...pkg.files].filter(([k])=>k.startsWith('assets/')));
  const data={...pkg.data,lights:[...pkg.data.lights,{...pkg.data.lights[0],id:'extra'}]};
  delete data.openingFields;
  const pack=()=>inspectMapArchive(buildMapArchive({data,svg:pkg.svg,assets}));
  assert.throws(pack,/Too many map lights/);
  data.openingFields=[];
  assert.throws(pack,/Too many map lights/);
});

test('P8 limits: 2,000 editor objects and 64 independently indexed images',()=>{
  const cells=Array.from({length:2000},(_,i)=>{
    const x=i%50*.5,y=Math.floor(i/50)*.5;
    return {kind:'ground',id:'tile-'+i,terrain:'paving',points:rectangle([x,y],[x+.5,y+.5])};
  });
  const images=Array.from({length:65},(_,i)=>({label:'底图-'+i,...inspectEditorImage(Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="65" height="65"><rect width="65" height="'+(i+1)+'"/></svg>')).asset}));
  const p=validateProject({...make(cells.slice(0,-1)),images:images.slice(0,-1)});
  assert.equal(capacity(p).objects,2000);
  assert.equal(capacity(p).images,64);
  assert.throws(()=>validateProject({...p,images}),/64/);
  assert.throws(()=>validateProject(make(cells)),/2,000/);
});

test('P8 limits: packages preserve the separate 20,000 feature ceiling',async()=>{
  const pkg=inspectMapArchive(await buildProjectArchive(make(lights.slice(0,1))));
  const assets=new Map([...pkg.files].filter(([k])=>k.startsWith('assets/')));
  const {destructible,capabilities,ruinStyle,...base}=pkg.data.features[0];
  const features=Array.from({length:20000},(_,i)=>({...base,id:'lamp-'+i}));
  const pack=()=>inspectMapArchive(buildMapArchive({data:{...pkg.data,features},svg:pkg.svg,assets}));
  assert.equal(pack().data.features.length,20000);
  features.push({...base,id:'lamp-overflow'});
  assert.throws(pack,/20000 features/);
});
