// Check the actual two-floor artwork in Chrome, including the box where
// the actor emerges. A successful drag alone cannot detect a passable bed.
import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {readFloor,sha} from './city-gm-fixture.mjs';
import {waitImages} from './p8-cases.mjs';
import city from '../素材库/百户朱漆楼梯.json' with {type:'json'};
import loft from '../素材库/百户夹楼.json' with {type:'json'};

export function loftRooms(project) {
  const byId=new Map(project.objects.map(o=>[o.id,o]));
  return city.instances.map(({lot,objectId,ownerId,end})=>{
    const {anchor,mapping}=project.instances.find(i=>i.id===ownerId);
    const bed=byId.get(mapping[loft.sourceId]),stair=byId.get(mapping[loft.landing]);
    assert.equal(stair.id,objectId);
    assert.deepEqual(stair.end,end);
    assert.equal(bed.floorId,loft.floorId);
    return {lot,anchor,bed:bed.id,texture:bed.texture,points:bed.points,stair:objectId,end};
  });
}

export async function captureLoft(b,out,label,{lot,anchor:[x,y]}) {
  const center=[x+6,y+4.275];
  await b.view(center,5);
  await waitImages(b);
  const [cx,cy]=await b.invoke((a,[x,y])=>{
    const pos=a.map.latLngToContainerPoint({lng:x,lat:a.mapPackage.height-y});
    const r=a.map.getContainer().getBoundingClientRect();
    return [Math.round(r.x+pos.x),Math.round(r.y+pos.y)];
  },center);
  const clip={x:cx-204,y:cy-148,width:408,height:296,scale:2};
  // Keep every room lossless so a change outside the room cannot affect
  // the pixels in the bed or landing when the screenshot is compressed.
  const {data}=await b.send('Page.captureScreenshot',{format:'png',clip,captureBeyondViewport:false});
  const file=label+'-'+lot+'.png',bytes=Buffer.from(data,'base64');
  await writeFile(join(out,file),bytes,{flag:'wx'});
  return {file,sha256:sha(bytes)};
}

export async function inspectLofts(b,rooms,{stock,stone,linked=false,moved=false,shots,out}) {
  const lower=await readFloor(b,'texture'),upper=await readFloor(b,'alternate');
  const placed=await b.invoke(async (a,rooms)=>{
    const results={},scale=2**a.map.getZoom(),images=new Map();
    for(const {bed,stair} of rooms) {
      const nodes=document.querySelectorAll('#map [data-feature-id="'+bed+'"] image');
      const landing=document.querySelector('#map [data-landing-for="'+stair+'"] :is(image,use)');
      if(nodes.length!==1 || !landing)throw Error('Missing or duplicate fixture '+bed);
      const [node]=nodes,url=node.href.baseVal;
      await node.decode();
      if(!images.has(url)) {
        const digest=await crypto.subtle.digest('SHA-256',await (await fetch(url)).arrayBuffer());
        images.set(url,'img-'+Array.from(new Uint8Array(digest),c=>c.toString(16).padStart(2,'0')).join(''));
      }
      const r=node.getBoundingClientRect(),s=landing.getBoundingClientRect();
      if(!r.width||!r.height||!s.width||!s.height)throw Error('Hidden '+bed);
      const overlap=r.left<s.right&&r.right>s.left&&r.top<s.bottom&&r.bottom>s.top;
      results[bed]={texture:images.get(url),overlap,gap:+((s.left-r.right)/scale).toFixed(3),
        box:['x','y','width','height'].map(k=>+Number(node.getAttribute(k)).toFixed(6))};
    }
    return results;
  },rooms);
  const rows=[];
  for(const room of rooms) {
    const {lot,stair,bed,points,texture,end}=room;
    const art=lot===14?stone:stock;
    assert.deepEqual([lower[stair].hash,upper[stair].hash],[art.texture,art.alternate],stair);
    assert.deepEqual([lower[stair].linked,upper[stair].linked],Array(2).fill(linked && lot!==14));
    const {box,overlap,gap,texture:shown}=placed[bed];
    assert.equal(shown,texture);
    assert.deepEqual(box,[...points[0],3,2.25]);
    assert.equal(overlap,!moved,bed);
    if(moved) {
      const expected=end[0]-city.shape.width/2-Math.max(...points.map(p=>p[0]));
      assert.equal(gap,+expected.toFixed(3),bed);
      assert.ok(gap>0 && end[0]-1.5-.5>box[0]+box[2],bed+' intrudes into the west exit square');
    }
    const row={lot,bed,stair,end,box,overlap,gap,lower:lower[stair],upper:upper[stair]};
    if(shots)row.frame=await captureLoft(b,out,shots,room);
    rows.push(row);
  }
  assert.deepEqual(b.issues,[]);
  return rows;
}
