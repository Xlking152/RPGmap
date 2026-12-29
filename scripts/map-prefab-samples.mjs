// Reproducible editor examples, independent of the eight bundled maps.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { rectangle } from '../src/map-editor/project.js';
import { exportPrefabPlan } from './map-prefabs.mjs';

const fill=(preset,points,other={})=>({preset,points,...other});
const rect=(preset,a,b,other)=>fill(preset,rectangle(a,b),other);
const at=(preset,x,y,other={})=>({preset,at:[x,y],...other});
const wall=(preset,id,start,end,other={})=>({preset,id,start,end,...other});
const stamp=(preset,...centres)=>centres.map(p=>at(preset,...p));
const entry=(x,y)=>at('spawn',x,y,{id:'entry',radius:3.5,label:'驻足处'});

function camp() {
  return {
    id:'editor-p55-camp',name:'松溪营地',theme:'neutral-nature',surface:'L2-01',
    placements:[
      fill('L2-02',[[0,10.5],[6,11],[10,9.9],[14,10.5],[18,11.6],[22,11.6],[26,11.4],[31,10.65],
        [36,8.4],[36,11.1],[32,13],[27,14.2],[18,13.9],[12,13.5],[7,13.6],[0,12.6]],{feather:true}),
      fill('kit-sand',[[7,6],[11,5],[15,6.4],[16,10],[12.2,12.7],[8,11.8],[6,9]],{feather:true}),
      fill('kit-marsh',[[24,15],[25,15.6],[27.7,16.1],[28.6,19.3],[26.8,21.5],[23,21]],{feather:true}),
      fill('L2-04',[[16,0],[20.7,0],[20,3.5],[21.8,6.6],[24.1,9.5],[24,14.1],[25.75,17.4],[24.6,21],[22.5,24],
        [18,24],[19.8,20.5],[21,18.2],[19.75,15.4],[19.8,10.6],[17,7],[15.5,3]],{id:'creek'}),
      at('L4-03A',21.8,12.75,{id:'crossing'}),
      at('kit-tent',6,6.4),at('kit-pavilion',12.95,4.75),at('kit-campfire',11,9.75,{id:'fire'}),
      at('kit-logs',8.7,9.3),at('L4-05F',15.4,8.3),at('v4-l4-freight',5.25,8.6),
      ...stamp('L4-04A',[3,2.6],[15.5,19.7],[32.8,18.4],[27.5,3.25]),
      ...stamp('L4-04B',[3,20.8],[11.5,21.4],[32.2,4.4]),
      ...stamp('L4-04C',[2.55,16.7],[6,18.9],[22.7,2.2],[30,21.8]),
      at('kit-snag',28,7.2),at('kit-stumps',12.8,16.5),
      ...stamp('L4-04E',[5,3.6],[3.2,8.4],[8.5,20],[16.9,16.45],[34.5,6.2],[33.8,14.9]),
      ...stamp('kit-flowers',[5.7,15.4],[14.9,14.7],[31.7,7.75],[29.5,16.8]),
      ...stamp('kit-fern',[6.5,3.2],[14.8,1.8],[24.1,5.2],[29.5,6.4],[17.5,22.3]),
      ...stamp('kit-reeds',[15.75,5.4],[18.7,9.75],[24.4,10.2],[19.8,15.8],[25.5,16],[25.35,20],[23.7,22.5]),
      ...stamp('kit-rock',[19.25,5.5],[25,8.5],[18.65,17.2],[27.7,19.7],[4.2,17.2]),
      at('L4-02D',33.2,21.55),at('L4-02C',34.1,12.85),entry(3.75,11.25),
    ],
  };
}

function inn(east) {
  const upper={floorId:'upper'}, floor=east?'floor-song':'floor-oak';
  const masonry=east?'kit-slate':'map-wall-stone', timber=east?'kit-beam':'map-wall-wood';
  const door=east?'kit-song-door':'kit-iron-door', win=east?'kit-song-shutters':'kit-iron-shutters';
  const lamp=east?'kit-palace':'kit-lantern';
  const walls=(key,type,opts)=>[
    wall(type,key+'-north',[6,3],[27,3],opts),wall(type,key+'-south',[6,16.5],[27,16.5],opts),
    wall(type,key+'-west',[6,3],[6,16.5],opts),wall(type,key+'-east',[27,3],[27,16.5],opts),
  ];
  return {
    id:east?'editor-p55-court':'editor-p55-inn', name:east?'青瓦小院':'铜灯旅店',
    theme:east?'song-east':'classic-fantasy',surface:'L2-01',
    floors:[{id:'L4-1',n:1,height:3},{id:'upper',n:2,height:3}],
    placements:[
      rect(east?'se-l2-song-interior-brick-floor':'v4-l2-basalt',[13.5,16.5],[18,24],{feather:true}),
      rect(east?'v4-l2-quay':'L2-02',[0,20.7],[36,23.7],{feather:true}),
      rect(floor,[6,3],[27,16.5],{id:'hall'}),
      rect(floor,[6,3],[30,16.5],{id:'loft',...upper}),
      rect(east?'se-l4-song-roof-grey-tile-cutout':'cf-l4-tavern-roof-cutout',[5.7,2.7],[27.3,16.8],{id:'roof'}),
      ...walls('hall',masonry),...walls('loft',timber,upper),
      {preset:door,id:'gate',wallId:'hall-south',offset:9.75},
      {preset:win,id:'shutter',wallId:'hall-south',offset:15.75},
      {preset:win,id:'street',wallId:'hall-south',offset:5.25,open:true},
      {preset:win,id:'garden',wallId:'hall-east',offset:5.25},
      {preset:door,id:'gallery',wallId:'loft-east',offset:8.25,...upper},
      {preset:win,id:'upper-window',wallId:'loft-east',offset:3.75,...upper},
      {preset:east?'kit-stair-rose':'kit-stair-oak',id:'stairs',start:[9.75,6.75],end:[15.75,6.75],width:2.25},
      at(lamp,8,4.35),at(lamp,13.8,17.35),at(lamp,17.75,17.35),at(lamp,16.1,4.25,upper),
      ...stamp('L4-04D',[5.4,18],[7.3,18.5],[24.25,18],[26.4,18.5]),
      at('L4-04A',3,4.5),at('L4-04B',32.3,3.75),at('L4-04C',2.6,17.5),
      ...stamp('kit-flowers',[9.5,18],[22,18.4],[3.2,15],[32.1,8.2]),
      ...(east ? oriental() : fantasy()),entry(15.75,20.25),
    ],
  };
}

function oriental() {
  const up={floorId:'upper'};
  return [
    at('se-l4-song-tea-counter',11.6,12.6),at('se-l4-song-wardrobe-bookshelf',8.6,10.1),
    at('se-l4-song-baxian-table',21.65,10.5),at('se-l4-song-baxian-table',22.2,5.3),
    at('kit-coals',18.55,11.3),at('se-l4-song-screen-altar',18.4,4.3),
    at('se-l4-song-woven-mat-round',12.25,12.4,up),at('se-l4-song-screen-altar',12.2,9.9,up),
    at('se-l4-song-bed-carved',23.25,6.25,up),at('se-l4-song-wardrobe-bookshelf',21,14.7,up),
    at('se-l4-song-baxian-table',20.4,10.6,up),at('kit-palace',24.6,14.5,up),
    fill('L2-04',[[28.55,11.8],[31.1,10],[34,10.6],[35.1,14.8],[33.2,18.7],[29.5,17.4],[28.6,15.3]],{id:'fishpond'}),
    at('kit-rock',29.5,11.6),at('kit-reeds',30.3,16.9),at('kit-reeds',34.45,13.9),
    at('kit-fern',4,7.4),at('kit-rock',3.5,12.6),at('L4-04F',3.2,10.5),
    wall('kit-slate','screen',[10,19.5],[12.7,19.5]),wall('kit-slate','screen-east',[18.9,19.5],[21.6,19.5]),
  ];
}

function fantasy() {
  const up={floorId:'upper'};
  return [
    at('cf-l4-tavern-bar-counter',11,10.6),at('cf-l4-tavern-hearth-stone',22.5,4.25),
    at('kit-torch',24.5,4.25),at('L4-05F',7.55,8.7),
    ...stamp('cf-l4-tavern-stool-wood',[9.75,12],[11.25,12],[12.75,12]),
    at('cf-l4-tavern-rug-crimson',21.75,10.4),at('cf-l4-banquet-table-long',21.75,10.4),
    ...stamp('cf-l4-tavern-stool-wood',[20.25,9],[21.75,9],[23.25,9],[20.25,11.8],[21.75,11.8],[23.25,11.8]),
    at('kit-candles',21.75,10.45),at('cf-l4-weapon-rack',8,15.3),
    at('cf-l4-bed-single-inn',10,12.25,up),at('cf-l4-bed-single-inn',13.5,12.25,up),
    at('cf-l4-nightstand-candle',11.75,11.6,up),at('cf-l4-bookshelf-oak',12.25,4.2,up),
    at('cf-l4-bed-double-noble',23.25,6.3,up),at('cf-l4-chest-ironbound',25.25,6.5,up),
    at('cf-l4-desk-alchemist',23,14.3,up),at('cf-l4-fur-rug-bear',21.5,10.5,up),at('kit-lantern',24.9,14.1,up),
    at('v4-l4-freight',29,11),at('v4-l4-spices',30.8,11.2),at('L4-05F',31,13.1),
    rect('field-oil',[30.5,15.75],[33.8,18.2],{id:'spill'}),at('kit-logs',29,17),
    at('kit-tent',3.35,10.65),at('kit-snag',33.6,7.65),
  ];
}

export const samplePlans=()=>[camp(),inn(false),inn(true)];

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const out=process.argv[2];
  if (!out) throw Error('请指定输出目录。');
  await mkdir(out,{recursive:true});
  for (const plan of samplePlans()) {
    await writeFile(join(out,plan.id+'.plan.json'),JSON.stringify(plan,null,2),{flag:'wx'});
    console.log(JSON.stringify(await exportPrefabPlan(plan,out)));
  }
}
