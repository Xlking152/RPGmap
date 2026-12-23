import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildMapArchive, inspectMapArchive } from '../src/packages/map-archive.js';
import { buildStandardMapFromSource } from './build-standard-map.mjs';
import { validateMapSource } from './validate-map-source.mjs';
import { drawMapPreview, renderCanvas } from './v4-map-canvas.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const index = JSON.parse(await readFile(path.join(root, '素材库/资源索引.json'), 'utf8'));
const assets = new Map(index.resources.map(r => [r.id, r]));
const floorId = 'L4-1';
const step = 1.5;
const full = [0, 0, 60, 42];
const rect = (x,y,w,h) => [[x,y],[x+w,y],[x+w,y+h],[x,y+h]];
const wallStone = 'v4-l4-parapet', wallWood = 'L4-05B';
const flags = 'v4-l2-banner', stairs = 'v4-l2-threshold';
const chest = 'cf-l4-chest-ironbound', barrels = 'L4-05F', torch = 'v4-l4-beacon';
const crates = 'v4-l4-freight', bales = 'v4-l4-tarpaulin', capstan = 'v4-l4-capstan';
const jade = 'v4-l4-lotus', lamp = 'v4-l4-votive';
const names = {
  'harbor-warehouse': ['港口仓库', 'HarborWarehouse'],
  'mountain-pass-fort': ['山隘哨堡', 'MountainPassFort'],
  'underground-temple': ['地下神殿', 'UndergroundTemple'],
};

function board(id, ground, ambientMode, floorName) {
  const source = {
    id, name: names[id][0], version: '1.0.0', theme: 'classic-fantasy',
    gridCols: 40, gridRows: 28, gridSizeMeters: step, pixelsPerGrid: 128, initialView: full,
    lighting: { ambientMode, defaultMaxVisionMeters: 24 },
    floors: [{ id: floorId, name: floorName, floorIndex: 0, baseElevationMeters: 0 }],
    decals: {
      craterBase: 'L0-crater-base-deep', fire: 'L1-rim-fire-embers', bludgeoning: 'L1-rim-bludgeoning-cracks',
      force: 'L1-rim-force-rift', acid: 'L1-rim-acid-scorch', cold: 'L1-rim-cold-frost',
      rubbleStone: 'L3-rubble-irregular-stone', rubbleWood: 'L3-rubble-irregular-wood',
    },
    L0: {assetId: 'L0-01'}, L1: {assetId: ground === 'L2-01' ? 'L1-01' : 'L1-02'},
    L2: {assetId: ground, patches: [], waterBodies: [], decorations: []},
    L3: {assetId: 'L3-02', variants: ['L3-03', 'L3-04']}, terrainElevationZones: [], L4: [],
    viewpoints: [{id:'overview', name:'全图', bounds:full}], spawnPoints: [],
  };
  function patch(id, assetId, polygon, feather = false) {
    source.L2.patches.push({id, assetId, polygon, feather});
  }
  function water(id, name, polygon) {
    source.L2.waterBodies.push({id, name, polygon, assetId:'L2-04', isWater:true, waterLevelMeters:0});
  }
  // Lay feathered shore and grass decals on actual boundary tangents. Split
  // long reaches so every painted clump stays in scale with the playable grid.
  function edging(key, polygon) {
    for (const [i,[x,y]] of polygon.slice(0,-1).entries()) {
      const [x2,y2] = polygon[i+1];
      if ((x===x2 && (x===0 || x===60)) || (y===y2 && (y===0 || y===42))) continue;
      const dx=x2-x, dy=y2-y, dist=Math.hypot(dx,dy);
      const count=Math.ceil(dist/5.5);
      const width=dist/count*1.26, height=width/4;
      const round=v=>Number(v.toFixed(3));
      for (let n=0;n<count;n++) {
        const t=(n+.5)/count;
        decor(key,round(x+t*dx-width/2),round(y+t*dy-height/2),round(width),round(height),round(Math.atan2(dy,dx)*180/Math.PI));
      }
    }
  }
  function elevation(id, name, elevationMeters, polygon) {
    source.terrainElevationZones.push({id,name,kind:elevationMeters < 0 ? 'depression' : 'hill',elevationMeters,polygon});
  }
  function decor(assetId, x,y,width,height, rotation = 0, opacity = .96) {
    if (!assets.has(assetId)) throw new Error('Unknown decoration ' + assetId);
    const group = source.L2.decorations;
    group.push({id: 'detail-' + (group.length+1), assetId,x,y,width,height,rotation,opacity});
  }
  function scatter(key, positions, opacity) {
    for(const [x,y,w,h,rotation] of positions) decor('v4-l2-' + key,x,y,w,h,rotation,opacity);
  }
  function put(id, name, assetId, x,y,width,height, options = {}) {
    const entry = assets.get(assetId);
    if (!entry) throw new Error('Unknown object ' + assetId);
    const [w,h] = entry.gridSpan || entry.gridSize;
    const category = entry.bridgeOverWater ? 'bridge' : 'prop';
    const item = {id,name,category,assetId,material:entry.material, floorId, x,y,
      width:width ?? step*w, height:height ?? step*h,
      blocksMovement:entry.blocksMovement, blocksVision:entry.blocksVision,
      blockingHeightMeters:Number((entry.blockingHeightFt*.3).toFixed(3)),
      ...(entry.ruinAssetId ? {ruinAssetId:entry.ruinAssetId, ruinStyle:entry.ruinAssetId} : {}),
      ...(entry.bridgeOverWater ? {bridgeOverWater:true} : {}),
      ...options};
    source.L4.push(item);
    return item;
  }
  function series(prefix, name, key, boxes, options = {}) {
    boxes.forEach(([x,y,w,h,rotation],i) => put(prefix+'-'+(i+1), name+'·'+(i+1), key, x,y,w,h,
      {...options, ...(rotation ? {rotation} : {})}));
  }
  function wall(id, name, x, y, w, h, material = wallStone, height = 3.6) {
    return put(id,name,material,x,y,w,h,{category:'wall',blocksMovement:true,blocksVision:true,
      blockingHeightMeters:height,material:material===wallWood?'wood':'stone'});
  }
  function door(host,id,name,x,y,width,height,assetId = 'L4-05C') {
    host.doors ||= [];
    host.doors.push({id,name,assetId,openAssetId:'L4-05D',x,y,width,height,floorId,open:false,blockingHeightMeters:3});
  }
  function spawn(id,name,x,y,facingDeg,elevationMeters=0) {
    source.spawnPoints.push({id:'spawn_'+id,name,label:name,floorId,x,y,elevationMeters,
      facingDeg,radiusMeters:4.5,defaultFormation:'compact'});
  }
  function view(id,name,bounds) { source.viewpoints.push({id,name,bounds}); }
  return {source,patch,water,elevation,edging,decor,scatter,put,series,wall,door,spawn,view};
}

function harbor() {
  const {source,patch,water,elevation,decor,scatter,series,wall,door,spawn,view} =
    board('harbor-warehouse','v4-l2-quay','dim','盐港码头');
  patch('upper-road','L2-02',[[0,0],[37,0],[32,2],[22,3.5],[11,3],[8,12],[0,15]],true);
  patch('trade-road','L2-02',[[0,26],[6,27],[9,31],[21,31.5],[28,35],[40,33],[41,40],[26,38],[13,37],[0,40]],true);
  patch('freight-floor','cf-l4-wood-plank-floor',rect(11,5,23,23));
  patch('customs-paving','se-l2-song-interior-brick-floor',rect(1,30,12.5,11.5));
  patch('counting-room','v4-l2-basalt',rect(11,5,10,8));
  water('tidal-basin','盐港潮池',rect(40.5,0,19.5,42));
  elevation('dry-slip','旧船坞',-1.5,[[34.8,36],[38,34.5],[40.4,35.2],[40.4,42],[34.5,42]]);
  wall('harbor-breakwater','低矮拦潮堤',39.5,34.5,1,7.5,'L4-05A',1.3);
  wall('north-quay','北岸系船石堤',39.5,0,1,6,'L4-05A',1.2);
  wall('sea-wall','港池石堤',39.5,12,1,10.5,'L4-05A',1.4);
  series('jetty','木桩栈桥','v4-l4-wharf',[[39,6],[39,27]]);
  source.navigation = { bridgeFeatureIds: ['jetty-1','jetty-2'] };
  series('cutter','泊船','v4-l4-cutter',[[42,10.5,12,4.5],[54.75,15,4.5,12]],{category:'obstacle'});
  series('lighter','载货驳船','v4-l4-lighter',[[42,32.25,12,4.5,180]],{category:'obstacle'});
  scatter('wake',[[42,12.7,12,4],[43,15,13,4.3],[46,21,13,4.3,90],[43,31,15,5],[40.7,35.2,12,4],[52,8,7,2.4]]);
  series('bollard','系缆绞盘',capstan,[[35.25,2.25],[35.25,23.25],[20.25,38.25]]);
  scatter('kelp',[[40.75,.5,9,4],[52,1,7,3],[41,22.5,7.5,3],[50,18,4,2],[49,37.5,10,4],[42.5,37,6,3]]);
  scatter('rope',[[36.5,6.5,2,2],[35.4,26.5,2.7,2.7],[47.8,7,3,3],[18,37,3.3,3.3],[43,27.5,2.5,2.5]]);
  scatter('dust',[[2,7,7,5],[11,31,10,8],[22,19,9,7],[34,12,6,4],[26,31,8,7],[15,11,8,6],[38,25,7,6]]);
  decor(stairs,10,17,3,3.5);
  decor(stairs,32,17,3,3.5);
  decor(stairs,22.5,28.5,4.5,2.25);
  decor('cf-l4-tavern-rug-crimson',13.1,6.8,6.4,3.6);
  const west = wall('warehouse-west','仓房西墙',10.5,4.5,1.5,12,wallWood);
  door(west,'harbor-west-gate','称量间大门',10.5,16.5,1.5,4.5);
  wall('warehouse-west-end','仓房西山墙',10.5,21,1.5,7.5,wallWood);
  const east = wall('warehouse-east','仓房东墙',33,4.5,1.5,12,wallWood);
  door(east,'harbor-east-gate','临水货门',33,16.5,1.5,4.5);
  wall('warehouse-east-end','仓房东山墙',33,21,1.5,7.5,wallWood);
  wall('warehouse-north','盐仓北墙',12,4.5,21,1.5,wallWood);
  const south = wall('warehouse-south','盐仓南墙',12,27,10.5,1.5,wallWood);
  door(south,'harbor-yard-gate','卸货场侧门',22.5,27,4.5,1.5);
  wall('warehouse-south-end','盐仓南墙东段',27,27,6,1.5,wallWood);
  wall('office-return','账房隔扇',20.25,6,.85,6,wallWood,2.5);
  wall('office-screen','账房护栏',12,12,4.5,1,wallWood,1.2);
  series('desk','抄写台','cf-l4-desk-alchemist',[[12.75,6.45,4,2]]);
  series('vault','商会金库',chest,[[18,6.75]]);
  series('casks','盐渍木桶',barrels,[[12.3,13.7,2.5,2.6],[16,23,2.6,2.7],[29,6.3,2.8,2.9],
    [29.5,22.5,3.1,3.1],[1.2,1,3.9,4],[30.7,37.5,3,3],[1,30.5,3,3]],{blocksMovement:true,blocksVision:false,blockingHeightMeters:1.3});
  series('tarp','蓝帆布货垛',bales,[[22.5,6.5],[27,12.75],[13,21],[2.5,36.5],[25,37.5],[1,6.5]]);
  series('goods','松木货箱',crates,[[22.5,12.75],[19.25,22.5],[26.25,21.5],[13.5,36],[7.5,37.5],
    [7,3.75],[.75,24],[36,11.5],[50.25,27.75]]);
  series('spices','香料货篮','v4-l4-spices',[[29.25,31.5],[6,27.5],[15.75,13.5],[7.5,31.5]]);
  series('brazier','航标铜灯',torch,[[38,5.25],[38,30.75],[12.5,25],[21.75,9.75],[31,16.5],[5,33.75],[8.25,13.5]]);
  series('flame','淬油台灯','cf-l4-nightstand-candle',[[12.45,9.75]]);
  spawn('quay_entry','西门货车道',5.25,18.75,90);
  spawn('harbor_watch','北堤巡逻道',27,2.25,180);
  spawn('dock_yard','南侧卸货场',21,33,0);
  spawn('night_landing','北栈桥桥头',50.25,8.25,270);
  view('warehouse','盐仓账房',[9,2,36,30]);
  view('tidal-docks','临水泊位',[32,2,60,39]);
  return source;
}

function pass() {
  const {source,patch,water,elevation,edging,decor,scatter,series,wall,door,spawn,view} =
    board('mountain-pass-fort','L2-01','bright','寒溪山隘');
  patch('pass-road','L2-02',[[0,12.4],[6,12.8],[12,12.2],[16,13.1],[21,13],[27,13.6],[42,12.6],
    [42,19.4],[25,17.8],[18,18.9],[9,18.1],[0,19.4]],true);
  patch('edge-trail','L2-02',[[10,16],[13.5,16],[15,22],[14.2,26],[17.5,31],[26,31],
    [31,32],[37.5,31.4],[47,30.6],[49,23],[54,23],[51,33.8],[43,35.7],[35,34.2],
    [26,34.9],[16,34],[13,31],[10.5,25],[11.2,20]],true);
  patch('fort-plaza','v4-l2-quay',rect(39.5,3.75,19,22.5));
  patch('guardhouse-floor','cf-l4-wood-plank-floor',rect(40.5,4.5,16.5,7.5));
  patch('winch-landing','v4-l2-quay',[[51,27],[60,27],[60,34.5],[56,35],[51,33.5]]);
  elevation('eastern-spur','东岸石堡高台',3,[[38.7,1.2],[60,0],[60,35.9],[54,36.2],[46,33.7],[42,31.2],
    [37.2,27],[36.9,22],[37.5,17],[37.4,11.6],[36,8]]);
  elevation('west-shelf','西高崖',2,[[1,2],[17.5,.8],[21,6.6],[18.7,9],[12,10.3],[5,9.4],[0,6.5]]);
  elevation('floodplain','旧河道',-1.5,[[15.3,37],[20.5,36],[21.6,41.8],[15.4,42],[13.9,40]]);
  water('pass-river','寒溪',[[26.4,0],[25.2,4.5],[25.5,8.1],[24.5,12.8],[24.8,18.7],[21.8,22.4],
    [20.5,25],[21.2,28],[22.8,32],[21.8,37],[22.1,42],[30,42],[28.9,35.3],[29.9,30.4],
    [28,25.8],[28.6,23.5],[33,19.8],[34.5,15.1],[33.4,11],[34.7,5],[35.5,0]]);
  edging('v4-l2-grass',source.L2.patches[0].polygon.slice(0,5));
  edging('v4-l2-grass',[[0,19.4],[9,18.1],[10.5,18.1]]);
  edging('v4-l2-shore',source.L2.waterBodies[0].polygon);
  scatter('wake',[[24,9,10,3.4],[21,19,12,4,128],[21.6,29,8,2.7]]);
  wall('ford-weir','南滩护岸',20.5,36,1.1,5.5,'L4-05A',1.4);
  series('bridge','石拱主桥','L4-03B',[[22.5,13.5,15,4.5]],{category:'bridge',bridgeOverWater:true,blocksMovement:false,blocksVision:false});
  series('catwalk','猎户木桥','L4-03A',[[19.5,31.5,13.5,3]],{category:'bridge',bridgeOverWater:true,blocksMovement:false,blocksVision:false});
  source.navigation = { bridgeFeatureIds: ['bridge-1','catwalk-1'] };
  decor(stairs,37.5,14,1.5,3.5);
  decor(stairs,48,27,6,3);
  decor(flags,43.5,11.6,3,7.5,0,.87);
  decor(flags,52.5,11.6,3,7.5,0,.87);
  scatter('scree',[[.4,8.3,6.5,4,13],[9,8,7,5],[14,16.6,8,5],[1,23,10,7],[17,29.1,6,5],
    [31,33.2,6,5],[37,26.5,7,4],[41,1,7.5,4],[34,8.6,5.5,4],[44.7,21,6.5,5],[48.5,34,8,5],[7,35,7.5,5]]);
  scatter('dust',[[2,13,9,6],[14,12,8,6],[38,10,11,9],[43,22,7,5],[38,30,10,7]]);
  const gatehouse = wall('west-rampart','西侧垛墙',39,3,1.5,10.5);
  door(gatehouse,'fort-portcullis','正面升降闸',39,13.5,1.5,4.5);
  wall('west-bastion','西南角堡',39,18,1.5,9);
  wall('north-rampart','高台北墙',40.5,3,16.5,1.5);
  wall('east-rampart','高台东墙',57,3,1.5,24);
  wall('south-rampart','南侧垛墙',40.5,25.5,7.5,1.5);
  wall('south-stub','南侧垛墙东段',54,25.5,3,1.5);
  wall('arsenal-left','军械库矮墙',40.5,10.5,6,1,'L4-05A',1.3);
  wall('arsenal-right','军械库矮墙',52.5,10.5,4.5,1,'L4-05A',1.3);
  series('arms','备战兵器架','cf-l4-weapon-rack',[[45,4.8],[49.5,4.8]]);
  series('chest','军饷箱',chest,[[53.6,5.25],[55.2,5.25]]);
  series('ballista','重弩','v4-l4-mangonel',[[40.7,4.75],[40.7,20.5]]);
  series('gear','升降闸绞盘',capstan,[[55.5,30]]);
  series('oil','灯油桶',barrels,[[53.5,21,3,3],[45.75,21,2.7,2.7],[55.5,35,3,3]],{blocksVision:false,blockingHeightMeters:1.5});
  series('rations','军需箱',crates,[[49,20.5],[43,28.5],[2,20.25]]);
  series('signal','哨堡烽火',torch,[[38,11.5],[38,18.3],[46.5,9],[51,9],[46.5,23.9],[54,24],[34.5,29.25],[18.75,29.25]]);
  series('ridge','断层岩脊','L4-01B',[[.2,.4,11,6.25],[13.2,.3,10.2,5.7],[.5,27,10,5.5],
    [30,36.9,9,5],[40.5,36.1,10.1,5.6],[34.7,21.3,3.5,6.3]],{category:'obstacle',material:'cliff',
      blocksVision:true,blocksMovement:true,blockingHeightMeters:5,ruinAssetId:'L3-04'});
  series('rock','巨石掩体','L4-01C',[[2,8,6.2,3.2],[17,8.5,5.8,3.1],[15.25,23.3,4.5,2.4],[4.6,36,6,3.1],
    [30.3,26.4,5.1,2.7],[36.2,36.8,3.8,2.1],[17,18.9,4.9,2.5]],{category:'obstacle',material:'cliff',
      blocksMovement:true,blocksVision:true,blockingHeightMeters:2.7,ruinAssetId:'L3-04'});
  series('fir','高山冷杉','L4-04C',[[.4,5.1,4.3,4.3],[7,4.5,4.7,4.7],[10,1.7,3.6,3.6],
    [14.2,5,3.8,3.8],[20.6,5.5,3.4,3.4],[.15,24.1,4.6,4.6],[5.25,20,5,5],[6.7,24.5,3.4,3.4],
    [1.2,32.6,3.9,3.9],[9.2,33.4,3.8,3.8],[.3,37.4,4.5,4.5],[34.5,1.2,4.2,4.2],
    [30.7,22.1,3.7,3.7],[37,28.3,3.3,3.3],[50.3,36.6,5.3,5.3],[56,38.25,3.5,3.5]],
    {category:'vegetation',blockingHeightMeters:7.5,ruinAssetId:'L3-03'});
  for(const [x,y,w] of [[4,5,3.4],[13,9,2.7],[9,19,2.3],[14,27.5,2.5],[2,33,2.7],[11.8,37,3],
    [32,21,2.7],[39,36,3.2],[35.5,5.8,2.7],[51,34.2,2.3],[15,36,2]]) decor('L4-04F',x,y,w,w*.9,24);
  spawn('mountain_path','西侧山道',6.75,15.75,90);
  spawn('fort_court','堡中操场',49.5,15.75,270,3);
  spawn('south_path','南侧猎径',39,33.75,270);
  view('gorge','寒溪双桥',[16,6,40,39]);
  view('stronghold','高台哨堡',[34,0,60,33]);
  return source;
}

function sanctuary() {
  const {source,patch,elevation,decor,scatter,series,wall,door,spawn,view} =
    board('underground-temple','L2-03','dark','日轮地宫');
  patch('cloister','v4-l2-basalt',rect(1.5,1.5,57,39));
  patch('inner-temple','se-l2-song-interior-brick-floor',rect(13.5,13,43.5,16));
  patch('chancel','v4-l2-quay',rect(37.5,13,19.5,16));
  patch('secret-gallery','L2-03',rect(14.25,2.5,21,10));
  patch('ossuary','L2-03',rect(3,29,26,10));
  elevation('raised-dais','主殿祭台',1.5,rect(39,13.5,16.5,15));
  elevation('sunken-reliquary','下沉圣龛',-1.5,rect(18,4.5,12,6));
  decor(stairs,36,17.7,3.3,6.6);
  decor(stairs,23,9,6,3);
  decor(stairs,4.8,16.5,4.5,9);
  decor(flags,9.75,17.25,3,7.5);
  for (const x of [15,21,27,33]) decor('v4-l2-procession',x,20.25,6,1.5);
  decor(flags,48.75,3,3.6,9);
  decor(flags,43.5,30,3.6,9);
  scatter('dust',[[3.5,11,9,6],[14,16,9,6],[25,11,8,5],[29,24,7,5],[45,15,10,6],
    [4,31,8,6],[15,32,8,6],[29,34,7,5],[51,33,7,6],[26.5,4,7,6]]);
  scatter('scree',[[2,2,7,5],[9,8,5.5,4],[10,25,6,5],[4.5,32.4,8,6],[17,32.2,9,6],
    [25,29,6,4],[51,35,5.4,4],[31,5,6.2,4],[53,3,4,3]]);
  // The galleries are physically connected; the only way through the
  // north screen without operating the panel is to destroy a stone segment.
  wall('north-enclosure','北殿外墙',1.5,1.5,57,1.5);
  wall('south-enclosure','南殿外墙',1.5,39,57,1.5);
  wall('west-enclosure','西殿外墙',1.5,3,1.5,36);
  wall('east-enclosure','东殿外墙',57,3,1.5,36);
  wall('ante-west','前殿北翼',3,12,6,1.5);
  wall('ante-return','前殿石屏',13.5,3,1.5,15);
  wall('ante-south','前殿南翼',13.5,24,1.5,6);
  wall('south-west','南廊短墙',3,28.5,3,1.5);
  wall('crypt-west','藏室东墙',33,3,1.5,9);
  const north = wall('sanctum-north','北殿雕墙',15,12,9,1.5);
  door(north,'temple-veil','北廊石屏',24,12,4.5,1.5,wallStone);
  wall('sanctum-east','北殿回廊',28.5,12,18,1.5);
  wall('sanctum-end','北殿东翼',52.5,12,4.5,1.5);
  wall('ossuary-a','南殿西侧回廊',10.5,28.5,3,1.5);
  wall('ossuary-b','南殿遗骨廊',15,28.5,12,1.5);
  wall('ossuary-c','南殿东侧回廊',33,28.5,9,1.5);
  wall('ossuary-d','南殿侧室',48,28.5,9,1.5);
  wall('vault-a','圣物库隔墙',36,30,1.5,4);
  wall('vault-b','圣物库隔墙',36,37.5,1.5,1.5);
  series('arch','莲柱',jade,[[16.5,14.25],[16.5,24.75],[24,14.25],[24,24.75],[33,14.25],[33,24.75],
    [39,14.25],[39,24.75],[51,14.25],[51,24.75],[36,4.5],[43,7.5],[40,34.5],[51,31.5]]);
  series('disk','日轮星盘','v4-l4-sunwheel',[[40.5,16.5]]);
  series('rosette','嵌铜石板','v4-l4-rosette',[[18,19.5],[24,19.5],[30,19.5],[18,5.25],[27,5.25],[51,19.5]]);
  series('votive','青焰灯',lamp,[[16,17.75],[16,22.75],[27.75,14.25],[27.75,26.25],[39,17.25],[39,23.25],
    [52.5,17.25],[52.5,23.25],[17,9.5],[30,5.5],[44,34.5],[8.5,8.25],[5.25,25.5]]);
  series('holder','祭祀烛架','cf-l4-candelabra-torch',[[5,14.25],[38.5,7.2],[54.5,9],[21.5,34.5],[54.5,36.5]]);
  series('relics','圣物匣',chest,[[21,4.5],[22.5,4.5],[24,4.5],[47.25,36.5],[50,36.5]]);
  series('relic-books','经卷架','cf-l4-bookshelf-oak',[[37.5,3.25],[41.2,3.25],[52.5,3.25],[5.1,3.25]]);
  series('shrine','青铜祭桌','cf-l4-desk-alchemist',[[54,18,2.4,4.8],[18.75,35.75,4.5,2.25],[14.25,35.7,4.5,2.25]]);
  series('fallen','坍塌石柱','L4-02D',[[4,30.5,6.2,3.9],[14.25,30.5,4.8,3],[28,35.75,5,3.15],
    [38.75,30.5,4.5,2.8],[4,6,4.3,2.7]],{category:'obstacle',blockingHeightMeters:1.5,blocksVision:false,ruinAssetId:'L3-04'});
  series('broken','断柱残基','L4-02C',[[10,5,3,3],[11,33,2.8,2.8],[24,31.6,3.4,3.4],[53.5,5.5,2.5,2.5]],
    {category:'obstacle',blockingHeightMeters:1.4,blocksVision:false,ruinAssetId:'L3-04'});
  spawn('temple_entry','西殿石阶',7.5,21,90);
  spawn('north_gallery','北侧回廊',49.5,7.5,180);
  spawn('sun_dais','日轮祭坛',48.75,16.5,270,1.5);
  spawn('side_gallery','南侧遗骨廊',30,32.25,0);
  view('altar','日轮主殿',[34,11,59,31]);
  view('gallery','北侧石廊',[12,0,36,17]);
  return source;
}

export const boards = [harbor(), pass(), sanctuary()];
export function sourceText(data) {
  // One line per placed object keeps future hand reviews and diffs local.
  const arrays = new Set(['L4','patches','decorations','waterBodies','terrainElevationZones','viewpoints','spawnPoints']);
  return JSON.stringify(data, (key,value) => arrays.has(key)
    ? value.map(item=>'@JSON@'+JSON.stringify(item)) : value, 2)
    .replace(/"@JSON@(?:[^"\\]|\\.)*"/g, value => JSON.parse(value).slice(6)) + '\n';
}
async function run() {
  const args = process.argv.slice(2);
  const check = args.includes('--check'), render = args.includes('--render');
  const dest = args.includes('--out') ? path.resolve(args[args.indexOf('--out')+1]) : path.join(root,'output/v4-tactical');
  if (!check || render) await mkdir(dest,{ recursive:true });
  for (const source of boards) {
    const dir = path.join(root,'maps', source.id);
    const file = path.join(dir, 'map-source.json');
    if (check) {
      if ((await readFile(file,'utf8')).replaceAll('\r\n','\n') !== sourceText(source)) throw new Error('Stale map source ' + source.id);
    } else {
      await mkdir(dir,{ recursive:true });
      await writeFile(file,sourceText(source));
    }
    const built = await buildStandardMapFromSource(dir, {assetIndex:index});
    const report = validateMapSource({...built, assetIndex:index, options:{ minPartySlots:6 }});
    if (!report.ok || report.warnings.length) throw new Error(JSON.stringify(report,null,2));
    const bytes = buildMapArchive({ ...built, metadata: {author:'RPGmap'} });
    const {fingerprint} = inspectMapArchive(bytes);
    const filename = names[source.id][1]+'-'+source.version+'.rpgmap';
    if (!check) await writeFile(path.join(dest,filename),bytes);
    console.log(JSON.stringify({id:source.id,name:source.name,filename,fingerprint,bytes:bytes.length,...report.stats,lights:built.data.lights.length}));
    if (render) {
      const lookup = Object.fromEntries([...built.assets].map(([name,buf]) => [name,buf.toString('base64')]));
      const png = await renderCanvas(drawMapPreview,{svg:built.svg,assets:lookup});
      await writeFile(path.join(dest,source.id+'.png'),Buffer.from(png,'base64'));
    }
  }
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await run();
