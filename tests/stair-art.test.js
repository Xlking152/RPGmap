import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { stairPlacement, renderStairArt } from '../deployment/local-server/stair-art.mjs';
import { walkingRoute } from '../src/movement/support-route.js';
import { mapFileHash } from '../src/packages/map-archive.js';
import sheet from '../素材库/楼梯外观.json' with { type: 'json' };

const { portal:p, slots, art, assets } = sheet;
const close = (x,y) => assert.ok(Math.abs(x-y)<1e-8,`${x} ≠ ${y}`);

test('stair atlas numbers, source pixels, files and slot pointers remain traceable', async () => {
  const { resources } = JSON.parse(await readFile('素材库/'+sheet.index,'utf8'));
  const order = ['cf-l4-tavern-stairs-down','cf-l4-tavern-stairs-up','kit-stair-oak','kit-stair-oak-down'];
  assert.deepEqual(order.map(id=>assets[id].seq),[14,15,142,143]);
  for (const id of order) {
    const a=assets[id], entry=resources.find(r=>r.id===id);
    const index=a.seq-1, col=index%4, row=Math.floor(index%16/4);
    assert.equal(a.page,'M'+String(Math.floor(index/16)+1).padStart(2,'0'));
    assert.equal(a.cell,(row+1)+'-'+(col+1));
    assert.deepEqual(a.framePx,[105+343*col,154+299*row,210,210]);
    assert.deepEqual(a.pixels,[entry.width,entry.height]);
    assert.deepEqual(a.anchor,entry.anchor);
    assert.equal(mapFileHash(await readFile(entry.file)),entry.sha256);
    if(a.archivePath) assert.equal(a.sha256,entry.sha256);
  }
  for (const pkg of sheet.packages) {
    const source=JSON.parse(await readFile(pkg.source,'utf8'));
    assert.equal(source.id,sheet.mapId);
    assert.equal(source.version,pkg.version);
    for (const s of Object.values(slots)) {
      const [,field,n,asset]=s.pointer.split('/');
      const obj=source[field][n];
      assert.equal(obj[asset],s.sourceId);
      assert.deepEqual([obj.id,obj.floorId,obj.kind],[s.objectId,s.floorId,'stairs']);
      assert.deepEqual([obj.x,obj.y,obj.width,obj.height],s.rect);
      assert.equal(source.floors.find(f=>f.id===obj.floorId).baseElevationMeters,s.landing[2]);
    }
    const {wallId,gapMeters,fromHighMeters}=art.upperOpening;
    const wall=source.L4.find(o=>o.id===wallId);
    close(p.targetY-fromHighMeters,wall.y+wall.height+gapMeters);
    const bench=source.interiorDecors.find(o=>o.id==='tavern-1f-t1-bench-n');
    assert.ok(stairPlacement(sheet).end[1]<bench.y);
  }
});

test('oak landings meet the original portal and its default unmodified lane', async () => {
  const [low,high]=[slots.texture.landing,slots.alternate.landing];
  assert.deepEqual(low,[p.x,p.y,0]);
  assert.deepEqual(high,[p.targetX,p.targetY,p.targetElevationMeters]);
  assert.equal(p.radiusMeters,2.2);
  assert.equal('widthMeters' in p,false);
  const map=JSON.parse(await readFile(sheet.packages.find(r=>r.version==='1.1.0').source,'utf8'));
  const placement=stairPlacement(sheet);
  for (const [anchor,point] of [[art.lowAnchor,low],[art.highAnchor,high]]) {
    assert.equal(anchor[1],0.5);
    for (let i=0;i<2;i++) close(placement.start[i]+anchor[0]*(placement.end[i]-placement.start[i]),point[i]);
  }
  for (const sign of [-1,1]) for(const delta of [-0.01,0.01]) {
    const x=p.x+sign*(placement.width/2+delta);
    const route=walkingRoute(map,{}, {x,y:p.y,elevationMeters:0},[{x,y:p.targetY}],p.floorId,1);
    assert.equal(route.waypoints.at(-1).floorId,delta<0?p.targetFloorId:p.floorId);
  }
});

test('changing the flight direction keeps one south-east contact shadow outside both view transforms', () => {
  for(const [dx,dy,angle] of [[0,2.1,90],[2.1,0,0],[-2.1,0,180],[0,-2.1,-90]]) {
    const sample={...sheet,portal:{...p,targetX:p.x+dx,targetY:p.y+dy}};
    for (const slot of Object.keys(slots)) {
      const svg=renderStairArt(sample,slot,'sample.webp');
      assert.equal(svg.match(/<feDropShadow/g)?.length,1);
      const [,x,y]=svg.match(/<feDropShadow dx="([^"]+)" dy="([^"]+)"/);
      assert.ok(+x>0 && +y>0);
      close(x/y,0.78);
      assert.ok(svg.includes('rotate('+angle+')'));
      assert.ok(svg.indexOf('filter="url(')<svg.indexOf('transform="translate('));
      assert.equal(svg.includes('clip-path='),slot==='alternate');
    }
  }
});
