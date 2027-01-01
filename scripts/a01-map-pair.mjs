import assert from 'node:assert/strict';
import {join} from 'node:path';
import {withLocalGM} from './p8-chrome.mjs';
import {editScene} from './p8-cases.mjs';

const [baseline,final,dir]=process.argv.slice(2);
for(const resources of [baseline,final]){
  for(const [file,featureId,wallId,x,y] of [
    ['inn/frontier-tavern-inn-1.2.0','tavern-win-south-west','tavern-wall-south-west',11.4,19.05],
    ['east/editor-lanzhou-east','shutter','south',24,14.55]
  ])await withLocalGM({resources,mapFile:join(dir,file+'.rpgmap'),headless:true},async b=>{
    await b.view([x,y],5);
    await b.invoke(a=>a.floors.setRoofMode('reveal-interior'));
    const shutter=shuttered=>b.invoke(async(a,featureId,shuttered)=>{
      try{
        await a.world.performOperations([{type:'scene.window.shutter',payload:{
          featureId,shuttered,sceneId:a.world.getActiveScene().id}}]);
        return 'ok';
      }catch(e){return e.code||e.message;}
    },featureId,shuttered);
    assert.equal(await shutter(false),'ok');
    await editScene(b,{version:4,mode:'breach',scope:'one',featureId:wallId,floorId:'L4-1',
      origin:{x,y},shape:'polygon',points:[[x-2.5,y-1],[x+2.5,y-1],[x+2.5,y+1],[x-2.5,y+1]]},'compare');
    const result=await shutter(true);
    console.log(resources,file,featureId,result);
    if(resources===baseline)assert.equal(result,'ok');
    else assert.match(result,/invalid_window|Invalid window/);
  });
}
