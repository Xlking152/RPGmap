import test from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {inspectCityRoads} from '../scripts/city-road-materials.mjs';

// Use the same standalone function source passed to the desktop debugger.
const inspect = runInNewContext('('+inspectCityRoads+')',{URL});
function fixture({solid=false,missing=false,decode=true,pack='m7-layout-capital'}={}) {
  const location = {href:'https://example.test/table#play'};
  const paint = 'url("https://example.test/table#paving")';
  const style = {visibility:'visible',opacity:'1',strokeWidth:'4px',strokeOpacity:'1'};
  const size = {baseVal:{value:24}};
  const image = {width:size,height:size,style,href:{baseVal:'/api/packages/maps/'+pack+'/0.4.0/files/assets/stone.webp'}};
  const pattern = {id:'paving',width:size,height:size,querySelector:()=>image};
  const path = (name,stroke,outside=false)=>({
    style:{...style,stroke},closest:()=>outside,getAttribute:()=>name,
  });
  const lanes = Array.from({length:missing?73:74},(_,i)=>path('entrance-'+i,solid?'rgb(3, 4, 5)':paint));
  const roads = [...Array.from({length:4},()=>path('road country',solid?'rgb(6, 7, 8)':paint,true)),
    ...Array.from({length:6},()=>path('road major','url(#paving)'))];
  const view = {location,getComputedStyle:el=>el.style,Image:class {
    naturalWidth=512;
    naturalHeight=512;
    complete=true;
    async decode() { if (!decode) throw Error('invalid image'); }
  }};
  return {ownerDocument:{defaultView:view},querySelectorAll:selector=>
    selector==='pattern[id]'?[pattern]:selector.startsWith('path')?lanes:roads};
}

test('all three groups resolve their actual patterns and decode one shared city image',async()=>{
  const report = await inspect(fixture());
  assert.equal(report.ok,true);
  assert.equal(report.images.length,1);
  assert.deepEqual(Object.values(report.groups).map(g=>g.textured),[74,4,6]);
});

test('unused image definitions do not disguise plain entrances and outside roads',async()=>{
  const result = await inspect(fixture({solid:true}));
  assert.equal(result.ok,false);
  assert.equal(result.groups.lanes.solid,74);
  assert.equal(result.groups.outside.solid,4);
  assert.equal(result.groups.city.textured,6);
});

test('missing paths, broken images and other map packages do not pass',async()=>{
  for (const [options,reason] of [[{missing:true},/found 73/],[{decode:false},/decode failed/],[{pack:'lanzhou-region'},/not a packaged/]]) {
    const result = await inspect(fixture(options));
    assert.equal(result.ok,false);
    assert.match(result.errors.join(' '),reason);
  }
});
