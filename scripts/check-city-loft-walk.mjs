// Only the starting placement is a GM relocation. Each leg below goes
// through the browser's mouse handling and the host's movement authority.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import city from '../素材库/百户朱漆楼梯.json' with {type:'json'};
import {waitImages} from './p8-cases.mjs';
import {dragStair} from './stair-library-fixture.mjs';
import {captureLoft} from './check-city-loft-view.mjs';

const {texture:low,alternate:high}=city.slots;
const snapshot=b=>b.invoke(a=>{
  const s=a.world.getActiveScene(), center=a.map.getCenter();
  return {
    scene:s.id, map:s.mapPackage, events:s.sceneEvents, token:a.tokens.get('p8-0'),
    step:a.mapPackage.gridSizeMeters,
    view:{
      tool:a.getTool(), source:a.vision.getSource(),
      ids:a.selection.getSelectedTokenIds(), primary:a.selection.getPrimaryTokenId(),
      floor:a.floors.getActiveFloorId(), browsing:a.floors.isBrowsing(), roof:a.floors.getRoofMode(),
      center:[center.lng,a.mapPackage.height-center.lat], zoom:a.map.getZoom(),
    },
  };
});

export async function walkCityLoft(b,{rooms,out}={}) {
  const before=await snapshot(b), routes=[], issueStart=b.issues.length;
  assert.equal(before.map.id,city.mapId);
  assert.equal(before.step,1.5);
  try {
    for (const {lot,start,end} of city.instances) {
      await b.invoke(async(a,p)=>{
        a.setTool('pan');
        await a.tokens.reposition('p8-0',p);
        await a.vision.setSource('p8-0');
        a.floors.returnToActor();
      },{x:start[0],y:start[1],floorId:low.floorId,elevationMeters:low.elevationMeters});
      await b.view([end[0]-before.step/2,(start[1]+end[1])/2],5);
      await waitImages(b);
      const up=await dragStair(b,...end,high.floorId,high.elevationMeters);
      const west=await dragStair(b,end[0]-before.step,end[1],high.floorId,high.elevationMeters);
      const frame=out && await captureLoft(b,out,'west',rooms.find(room=>room.lot===lot));
      const back=await dragStair(b,...end,high.floorId,high.elevationMeters);
      const down=await dragStair(b,...start,low.floorId,low.elevationMeters);
      routes.push({lot,up,west,back,down,...(frame && {frame})});
    }
  } catch(error) {
    if (out) await b.screen(join(out,'walk-failed.png'));
    const {token:{x,y,floorId},view:{floor,tool}}=await snapshot(b);
    console.error('Walk stopped', {x,y,floorId,floor,tool,completed:routes.length}, b.issues);
    throw error;
  } finally {
    const {x,y,floorId,elevationMeters}=before.token;
    await b.invoke(async(a,original,position)=>{
      await a.tokens.reposition('p8-0',position);
      a.selection.replace(original.ids,original.primary);
      await a.vision.setSource(original.source);
      a.floors.setActiveFloor(original.floor,original.browsing);
      a.floors.setRoofMode(original.roof);
      a.setTool(original.tool);
      // Leaflet rounds short pans to whole pixels. Reset to the precise saved center.
      const [lng,y]=original.center;
      a.map.setView({lng,lat:a.mapPackage.height-y},original.zoom,{animate:false,reset:true});
    },before.view,{x,y,floorId,elevationMeters});
    await waitImages(b);
  }
  assert.deepEqual(await snapshot(b),before);
  assert.deepEqual(b.issues.slice(issueStart),[]);
  return routes;
}
