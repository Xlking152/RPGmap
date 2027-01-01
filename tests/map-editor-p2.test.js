import test from 'node:test';
import assert from 'node:assert/strict';
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { brushPoints, checkStroke, moveHandle, paintPath, snapEdge, snapPoint, wallSegments } from '../src/map-editor/brush.js';
import { calibrateImage, fitImage, frameCorners, frameOnMap, onImage, onMap, snapToImage } from '../src/map-editor/calibration.js';
import { wallFromRectangle } from '../src/map-editor/background.js';
import { newProject, rectangle, editHistory, translate, validateProject, doorOffset, alongWall } from '../src/map-editor/project.js';
import { joinWalls, splitWall, transformObjects, changeTerrain } from '../src/map-editor/objects.js';
import { combineContours, containsPoint, contours, simpleRegions } from '../src/map-editor/regions.js';
import { inspectEditorImage, projectResources } from '../src/map-editor/image-source.js';
import { imageStore, usedImages } from '../src/map-editor/assets.js';
import { fillMissingMaterials } from '../src/map-editor/materials.js';
import { textureLayout } from '../src/map-editor/layout.js';
import { projectMapSource, buildProjectArchive } from '../src/map-editor/export.js';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { inspectMapArchive } from '../src/packages/map-archive.js';
import { validateMapSource } from '../scripts/validate-map-source.mjs';
import { pointInPolygon, polygonArea } from '../src/engine/geometry.js';
import { environmentArea } from '../src/scene/environment.js';
import { commitProgressiveDamageEvent, commitRestoreEvent, deriveSceneState, undoLastSceneEvent } from '../src/engine/state.js';
import { sceneVisionContext } from '../src/vision/context.js';
import { inspectLineOfSight } from '../src/spatial/kernel.js';
import { createMovementAuthority } from '../src/movement/authority.js';
import { inspectableFeaturesAtPoint } from '../src/engine/feature-selection.js';
import { terrainElevationAt } from '../src/elevation/model.js';
import { createNavigationGrid, NAVIGATION_CELL_FLAGS as flags } from '../src/engine/navigation.js';
import { publicTriggerAreas } from '../src/ui/scene-triggers.js';

const grid = newProject().grid;
const box = (x,y,w,h) => rectangle([x,y],[x+w,y+h]);
const ground = (id,terrain,points,extra) => ({ kind:'ground',id,terrain,points,...extra });
const wall = { id:'west',kind:'wall',start:[3,13],end:[27,13],thickness:.8,material:'stone' };
const door = { id:'door',kind:'door',wallId:wall.id,offset:6.75,width:1.5,open:false };
const windowUnit = { ...door,kind:'window',id:'window',offset:17.25 };
const frame = body => Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="720" height="480" viewBox="0 0 360 240">'+body+'</svg>');
const sample = frame('<g transform="translate(30 40)"><g id="group" transform="scale(2)"><rect id="front" x="0" y="43" width="120" height="4" fill="#971728"/></g></g>');
const base = inspectEditorImage(sample);
const image = { ...base.asset,label:'小院平面图' };
const layer = { id:'yard',scope:'outside',assetId:image.id,locked:true,...fitImage(image,[36,24]) };
const illustrated = (art = image) => ({
  ...newProject(), images:[art], backgrounds:[{...layer,assetId:art.id,...fitImage(art,[36,24])}],
  objects:[{...wall,look:'trace',backdrop:layer.id},door,windowUnit],
});
async function archive(project) {
  const clone = JSON.parse(JSON.stringify(project));
  const result = inspectMapArchive(await buildProjectArchive(project));
  assert.deepEqual(project,clone);
  const checked = validateMapSource({data:result.data,svg:result.svg,assets:result.files});
  assert.ok(checked.ok,JSON.stringify(checked.errors));
  return { ...result,map:prepareMapPackage({...result.data,svg:result.svg}) };
}
const approx = (actual,expected,eps = 1e-6) => assert.ok(Math.abs(actual-expected) <= eps,actual+' vs '+expected);
const approxPoint = (a,b) => a.forEach((v,i) => approx(v,b[i]));

test('P2 metric brushes keep widths, counted edges, nonrectangular bounds and a correctable original stroke', () => {
  const points = [[3,3],[6,7]];
  const square = brushPoints('square',points,grid);
  assert.equal(polygonArea(square),16);
  const circle = brushPoints('circle',points,grid);
  const cone = brushPoints('sector',points,grid,{angle:90});
  approx(polygonArea(circle),Math.PI*25,.25);
  approx(polygonArea(cone),Math.PI*25/4,.06);
  assert.equal(wallSegments(circle,'stone',.25).length,circle.length);
  assert.equal(wallSegments(square,'stone',.25,false).length,3);
  const raw = Array.from({length:900},(_,i) => [2+i*.02,3+(i%2)*.01]);
  assert.equal(brushPoints('pen',raw,grid,{tolerance:.05}).length,2);
  assert.equal(raw.length,900);
  assert.throws(() => checkStroke(raw,grid,false),/512/);
  assert.throws(() => checkStroke([[0,0],[2,2],[0,2],[2,0]],grid,true),/交/);
  assert.throws(() => checkStroke(circle,grid,true),/越界|边界/);
  const road = { ...ground('road','road',[]), ...paintPath([[3,3],[9,3],[9,9],[3,9],[3,3]],1) };
  validateProject({...newProject(),objects:[road]});
  assert.equal(containsPoint(road,[5,5]),false);
  assert.equal(containsPoint(road,[5,3.48]),true);
  assert.equal(containsPoint(road,[5,3.52]),false);
});

test('P2 a concave patch, subtracted courtyard and detached island retain actual empty areas on export', async () => {
  const original = ground('square','grass',[[1,1],[15,1],[15,8],[7,8],[7,12],[1,12]]);
  const cut = combineContours(original,'subtract',box(2,3,2,4));
  const extended = combineContours(cut,'add',box(18,4,4,4));
  const trimmed = combineContours(extended,'intersect',box(0,0,20,12));
  const polygons = simpleRegions(trimmed);
  approx(polygonArea(contours(trimmed)),122);
  assert.equal(polygons.length,3);
  for (const [point,covered] of [[[3,4],false],[[8,9],false],[[3,10],true],[[19,5],true],[[21,6],false]]) {
    assert.equal(containsPoint(trimmed,point),covered);
    assert.equal(polygons.some(p => pointInPolygon(point,p)),covered);
  }
  const { map } = await archive({...newProject(),objects:[trimmed]});
  assert.equal(map.features.length,3);
  assert.ok(map.features.every(o => o.regionId === original.id));
  assert.throws(() => combineContours(cut,'subtract',box(0,0,20,20)),/空/);
  for (const changes of [{holes:[box(10,9,3,2)]},{islands:[[]]},{holes:[box(2,2,2,2),box(3,3,1,4)]}]) {
    assert.throws(() => validateProject({...newProject(),objects:[{...original,...changes}]}));
  }
});

test('P2 editable handles, host splits, copies, locking and multi-object undo do not rebind old doors', () => {
  const tile = ground('slate','paving',box(5,5,6,3));
  const history = editHistory({...newProject(),objects:[wall,door,windowUnit,tile]});
  const selection = new Set([wall.id,tile.id]);
  const copy = transformObjects(history.project,selection,'copy',[3,3]);
  history.apply({objects:copy.objects});
  const [parallel,door2,window2,tile2] = copy.objects.slice(4);
  assert.equal(copy.ids.size,4);
  assert.deepEqual(parallel.start,[6,16]);
  assert.equal(door2.wallId,parallel.id);
  assert.equal(window2.wallId,parallel.id);
  assert.notEqual(tile2.id,tile.id);
  history.replace({...door2,open:true});
  assert.equal(history.project.objects[1].open,false);
  history.undo(); history.undo();
  assert.equal(history.project.objects.length,4);
  history.apply(splitWall(history.project,wall,12));
  const second = history.project.objects[1];
  assert.equal(history.project.objects[3].wallId,second.id);
  assert.deepEqual(alongWall(second,history.project.objects[3].offset),[20.25,13]);
  history.apply(joinWalls(history.project,new Set([wall.id,second.id])));
  assert.deepEqual(history.project.objects,[wall,door,windowUnit,tile]);
  assert.throws(() => history.apply(splitWall(history.project,history.project.objects[0],6.75)),/墙端/);
  const edited = moveHandle(tile,{part:0,ring:0,index:1,edge:true},[2,0]);
  assert.deepEqual(edited.points,box(5,5,8,3));
  assert.equal(moveHandle(tile,{part:0,ring:0,index:1},null,true).points.length,3);
  history.replace({...door,locked:true});
  assert.throws(() => transformObjects(history.project,selection,'move',[1,1]),/锁/);
  assert.deepEqual(snapEdge([3.03,13.03],[wall],.2),wall.start);
  assert.deepEqual(snapEdge([5.5,13.1],[wall],.2),[5.5,13]);
});

test('P2 transformed SVG groups, viewport origins, thin-wall extraction and pixel snapping agree', () => {
  const [shape] = base.candidates;
  assert.equal(shape.label,'group / front');
  const points = shape.points.map(p => onMap(layer,p));
  assert.deepEqual(points,box(3,12.6,24,.8));
  assert.deepEqual(wallFromRectangle(points),{points:[wall.end,wall.start],closed:false,thickness:.8});
  const noisy = calibrateImage(layer,[3.000001,13],[27,13.000001],24,'horizontal');
  assert.deepEqual(frameOnMap(noisy,image,grid),{layer,grid});
  const fractional = calibrateImage(layer,[3.01,13],[27.01,13],12,'horizontal');
  approxPoint(onMap(fractional,[60.2,260]),[3.01,13]);
  assert.equal(wallFromRectangle(box(0,0,10,10)),undefined);
  const rotated = inspectEditorImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200" viewBox="10 10 100 50"><g transform="translate(50 0) rotate(90)"><path d="M10 10h12v6Z"/></g></svg>'));
  assert.deepEqual(rotated.candidates[0].points.map(p => p.map(Math.round)),[[60,50],[60,74],[48,74]]);
  const tilted = { ...layer,...fitImage(image,[36,24],28) };
  for (const pixel of [[0,0],[0,480],[720,480],[720,0],[10,120]]) {
    const spot = onMap(tilted,pixel);
    approxPoint(onImage(tilted,spot),pixel);
    approxPoint(snapToImage(tilted,onMap(tilted,pixel.map(n => n+.4))),spot);
  }
  const a = onMap(tilted,[100,60]), b = onMap(tilted,[600,60]);
  const fixed = calibrateImage(tilted,a,b,25,'horizontal');
  approx(fixed.unit,.05); approx(fixed.angle,0);
  approxPoint(onMap(fixed,[100,60]),a);
  const framed = frameOnMap(fixed,image,grid);
  for (const [x,y] of frameCorners(framed.layer,image)) {
    assert.ok(x >= -1e-6 && y >= -1e-6 && x <= framed.grid.cols*grid.meters+1e-6 && y <= framed.grid.rows*grid.meters+1e-6);
  }
  assert.throws(() => calibrateImage(tilted,a,a,2),/不同/);
  assert.throws(() => frameOnMap({...layer,unit:5},image,grid),/256/);
  for (const meters of [1.5,2]) {
    const p = { ...layer,unit:meters/128,angle:90 };
    const delta = snapPoint([.001,meters/128],{pixel:true,layer:p,step:meters},true);
    approxPoint(delta,[0,meters/128]);
    const snap = onMap(p,[32,16]);
    for (const zoom of [1,4,32]) {
      approxPoint(snapPoint(snap,{pixel:true,layer:p,zoom,step:meters,gridVisible:zoom>1}),snap);
    }
    const anchor = alongWall(wall,doorOffset(wall,[8.3,13.1],{...grid,meters}));
    approx(anchor[0]/meters % 1,.5);
  }
});

test('P2 only decodable resources with verified names and static, bounded SVG enter the preview', async () => {
  const invalid = [
    '<script>alert(1)</script>', '<g onclick="bad"/>', '<animate attributeName="x"/>',
    '<rect fill="url(#missing)"/>', '<rect style="fill:url(https://example.com/a.png)"/>',
    '<image href="data:image/png;base64,abcd"/>', '<use href="#front"/>', '<g xml:base="file:///"/>',
    '<g transform="matrix(1 1)"/>','<svg width="2" height="2"></svg>',
    '<g><rect></g>', '<rect id="a"/><path id="a"/>', '<g><foreignObject/></g>', '<style>.x{color:red}</style>',
    '<path style="stroke:u\\72l(abc)"/>','<g xmlns:other="http://example.org/"/>',
  ];
  for (const body of invalid) assert.throws(() => inspectEditorImage(frame(body)),undefined,body);
  assert.throws(() => inspectEditorImage(Buffer.from('<!DOCTYPE svg>'+sample)),/文档类型/);
  assert.throws(() => inspectEditorImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9999" height="5000"></svg>')),/8192/);
  assert.throws(() => inspectEditorImage(sample,'image/png'),/不一致/);
  assert.throws(() => inspectEditorImage(Buffer.from([137,80,78,71])),/损坏/);
  assert.throws(() => inspectEditorImage(Buffer.alloc(10*1024*1024+1)),/10 MiB/);
  const safe = inspectEditorImage(frame('<defs><linearGradient id="h"><stop offset="0" stop-color="#fff"/></linearGradient></defs><rect style="fill:url(#h)" width="240" height="20"/>'));
  assert.equal(safe.candidates.length,1);
  const p = illustrated();
  const forged = {...image,width:721};
  assert.throws(() => validateProject({...p,images:[]}),/缺少/);
  assert.throws(() => validateProject({...p,images:[image,image]}),/重复/);
  assert.throws(() => validateProject({...p,backgrounds:[]}),/底图/);
  assert.throws(() => projectResources({...p,images:[forged]}),/不一致/);
  await assert.rejects(archive({...p,images:[{...image,data:frame(invalid[0]).toString('base64')}]}));
  let inspected = 0;
  const images = imageStore(async (route,{body}) => {
    assert.equal(route,'/api/manage/maps/inspect-image');
    inspected++;
    return Response.json(inspectEditorImage(body));
  });
  await assert.rejects(images.restore({...p,images:[forged]}),/不一致/);
  assert.equal(inspected,1);
  assert.equal(images.url(image.id),undefined);
  images.close();
});

test('P2 material palette, deduplication, map-space anchors, inside/outside artwork and regional rubble', async () => {
  const list = await editorMaterials();
  for (const layer of ['L0','L1','L2','L4']) assert.ok(list.some(entry => entry.layer === layer));
  assert.equal(await editorMaterials('../README.md'),null);
  const add = async id => ({...await editorMaterials(id),label:id});
  const [road,ruin,crater,unused] = await Promise.all(['v4-l2-basalt','l1-paving','L0-01','L2-04'].map(add));
  const p = illustrated();
  p.images.push(road,ruin,crater,unused);
  p.backgrounds.push({...layer,scope:'inside',id:'room',unit:.01,x:4,y:5,angle:45});
  p.finishes = {surface:road.id,crater:crater.id};
  p.objects.push(ground('paving','paving',box(2,3,8,5),{texture:road.id,tileSize:2,tileAngle:25,tileOrigin:[4,5]}),
    ground('indoor','ruinZone',box(3,3,5,4),{ruin:ruin.id}));
  p.objects[0] = translate({...wall,look:'slice',backdrop:layer.id,underlay:road.id},[0,2]);
  assert.equal(usedImages(p).length,4);
  const { map,svg,files } = await archive(p);
  assert.deepEqual(map.artworkPlanes.map(p => p.scope),['outside','inside']);
  assert.equal(map.artworkPlanes[0].path,map.artworkPlanes[1].path);
  for (const o of usedImages(p)) assert.equal([...files.keys()].filter(k => k.includes(o.id)).length,1);
  assert.ok(![...files.keys()].some(k => k.includes(unused.id)));
  assert.match(svg,/patternTransform="translate\(4 5\) rotate\(25\)"/);
  assert.match(svg,/href="#art-plane-yard" transform="translate\(0 2\)"/);
  assert.match(svg,/id="editor-substrate"/);
  assert.match(svg,/id="standard-l3-ruin"[^>]*width="36"/);
  assert.match(map.artAssets.craterL0,new RegExp(crater.id));
  assert.ok(!JSON.stringify(map).includes('小院平面图'));
  assert.ok(!map.features.some(f => f.id === 'indoor'));
  await assert.rejects(buildProjectArchive({...newProject(),objects:[ground('bad','ruinZone',box(0,0,2,2))]}),/指定/);
});

function probeSegment(map, [x, y], [targetX, targetY], floorId, featureStates, events = []) {
  const elevationMeters = map.floors?.find(floor => floor.id === floorId)?.baseElevationMeters || 0;
  const token = { id: 'scout', actorId: 'pc', floorId, placement: 'map', x, y, elevationMeters, diameterMeters: 1 };
  const scene = { id: 'room', mapPackage: { id: map.id, version: map.version }, tokens: [token],
    lighting: { ambientMode: 'bright' }, sceneEvents: events, featureStates };
  const world = { activeSceneId: scene.id, scenes: [scene], actors: [] };
  const { occluders } = sceneVisionContext(map, scene, null, { floorId: token.floorId });
  const path = createMovementAuthority(() => map)({ state: { preferences: { worldV2: world } }, world, scene,
    token, origin: token, waypoints: [{ x: targetX, y: targetY, elevationMeters }], capabilities: { canMove: true } });
  const sight = inspectLineOfSight({ from: { x, y, elevationMeters: elevationMeters + 1.5 },
    to: { x: targetX, y: targetY, elevationMeters: elevationMeters + 1.5 },
    occluders, metersPerUnit: 1 });
  return { walk: path.valid, see: sight.clear };
}
const blocked = { walk: false, see: false };
const pass = { walk: true, see: true };

function destroy(map,x,y,sceneEvents = []) {
  const area = environmentArea({origin:{x,y},shape:'circle',mode:'to_rubble',floorId:'L4-1',
    layers:1,distance:1.5,width:3,angle:60,heading:0,depth:1,residue:'fire'},map,'env-test');
  return commitProgressiveDamageEvent({sceneEvents},area,map.features,null,map).state;
}

test('P2 PNG and SVG wall markup open only the actual breach for both movement and vision, also after replay and repair', async () => {
  const png = inspectEditorImage(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64')).asset;
  for (const art of [image,{...png,label:'位图'}]) {
    const p = illustrated(art);
    const {map} = await archive(p);
    const cross = (x,state,openings = {}) => probeSegment(map,[x,14.5],[x,11.5],'L4-1',openings,state?.sceneEvents);
    assert.deepEqual(cross(15),blocked);
    assert.deepEqual(cross(9.75),blocked);
    assert.deepEqual(cross(9.75,null,{door:{open:true}}),pass);
    assert.deepEqual(cross(20.25,null,{window:{shuttered:false}}),{walk:false,see:true});
    const damaged = JSON.parse(JSON.stringify(destroy(map,15,13)));
    assert.deepEqual(cross(15,damaged),pass);
    assert.deepEqual(cross(12,damaged),blocked);
    assert.deepEqual(cross(18,damaged),blocked);
    const repaired = commitRestoreEvent(damaged,[wall.id]);
    assert.deepEqual(cross(15,repaired),blocked);
    const derived = deriveSceneState(repaired.sceneEvents);
    assert.equal(derived.l1Regions.length,1);
    assert.deepEqual(derived.damagedFeatureIds,[]);
    assert.deepEqual(cross(15,undoLastSceneEvent(repaired)),pass);
    assert.deepEqual(cross(15,destroy(map,15,13,repaired.sceneEvents)),pass);
  }
});

test('P2 exposed mud, independent overlay, reordering, rubble and selected repair retain their own footprints', async () => {
  const mud = ground('mud','mud',box(3,2,14,12));
  const road = ground('road','paving',box(3,6,14,4));
  const other = ground('other','paving',box(23,3,6,4));
  const overlay = ground('special','difficult',box(3,6,3,4));
  const p = {...newProject(),objects:[mud,overlay,road,other]};
  const {map} = await archive(p);
  const zonesAt = (x,y) => map.difficultTerrainZones.filter(o => pointInPolygon([x,y],o.polygon)).length;
  assert.equal(zonesAt(10,3),1);
  assert.equal(zonesAt(10,8),0);
  assert.equal(zonesAt(4,8),1);
  const nav = createNavigationGrid(map);
  // The current navigation bit for all difficult surfaces is named crater.
  assert.ok(nav.cellFlags({x:4,y:8}) & flags.crater);
  assert.equal(nav.cellFlags({x:10,y:8}) & flags.crater,0);
  assert.equal(inspectableFeaturesAtPoint({x:10,y:8},map.features)[0].id,road.id);
  const reversed = projectMapSource({...p,objects:[road,mud,other]});
  assert.equal(reversed.L2.patches[1].difficultTerrain,true);
  const prior = destroy(map,25,5);
  const damaged = destroy(map,10,8,prior.sceneEvents);
  assert.deepEqual(deriveSceneState(damaged.sceneEvents).damagedFeatureIds,['mud','other','road']);
  const fixed = commitRestoreEvent(damaged,[road.id]);
  assert.deepEqual(deriveSceneState(fixed.sceneEvents).damagedFeatureIds,['mud','other']);
});

test('P2 heights, pond bed, bridge, tree trunk, table, spawn and public trigger template follow map semantics', async () => {
  const p = newProject();
  p.objects.push(
    ground('hill','hill',box(2,2,5,6),{elevation:3}),ground('basin','depression',box(2,10,5,6),{elevation:-1}),
    ground('water','pond',box(12,2,8,18),{waterLevel:.5,elevation:-2}),
    ground('bridge','bridge',box(10,9,12,3)),ground('oak','tree',box(24,3,6,6),{trunk:1}),
    ground('table','table',box(24,13,6,4)),{id:'arrival',kind:'spawn',at:[8,20],radius:2},
    ground('letter','trigger',box(5,18,3,4),{note:'来客请叩门。'}));
  const {map} = await archive(p);
  assert.equal(terrainElevationAt({x:4,y:4},map),3);
  assert.equal(terrainElevationAt({x:4,y:11},map),-1);
  assert.equal(terrainElevationAt({x:15,y:4},map),-2);
  assert.equal(map.liquidBodies[0].waterLevelMeters,.5);
  const nav = createNavigationGrid(map);
  assert.ok(nav.cellFlags({x:14,y:5}) & flags.water);
  assert.ok(nav.cellFlags({x:14,y:5}) & flags.blocked);
  assert.equal(nav.cellFlags({x:14,y:10}) & flags.blocked,0);
  assert.equal(map.spawnPoints[0].radiusMeters,2);
  assert.deepEqual(map.navigation.bridgeFeatureIds,['bridge']);
  const cross = (x,y,y2) => probeSegment(map,[x,y],[x,y2],'L4-1',{});
  assert.deepEqual(cross(27,4,8),blocked);
  assert.deepEqual(cross(25,4,8),pass);
  assert.deepEqual(cross(27,12,18),pass);
  assert.equal(map.features.find(o=>o.id==='table').layer,'L5');
  assert.equal(map.triggers,undefined);
  const [template] = map.publicTriggerAreas;
  template.effects = [{type:'damage',amount:900}];
  assert.deepEqual(publicTriggerAreas(map),[{name:'触发区',text:'来客请叩门。',rect:{x1:5,y1:18,x2:8,y2:22}}]);
  assert.deepEqual(publicTriggerAreas({publicTriggerAreas:[{rect:null},'bad']}),[]);
  assert.throws(() => validateProject({...p,objects:[{...p.objects[2],elevation:2}]}),/池底/);
  assert.throws(() => validateProject({...p,objects:[ground('t','trigger',[[1,2],[2,2],[2,5]])]}),/矩形/);
  assert.equal(changeTerrain(p.objects[2],'hill').waterLevel,undefined);
});

test('P2 restoring a host alone leaves a destroyed opening clear, including through the printed wall', async () => {
  const {map,svg} = await archive(illustrated());
  const broken = destroy(map,9.75,13);
  const rebuilt = commitRestoreEvent(broken,[wall.id]);
  const cross = x => probeSegment(map,[x,14.5],[x,11.5],'L4-1',{},rebuilt.sceneEvents);
  assert.deepEqual(cross(9.75),pass);
  assert.deepEqual(cross(12),blocked);
  assert.match(svg,/id="art-openings-\d+"[^>]*><path d="M[^"]+ZM[^"]+ZM[^"]+Z" clip-rule="evenodd"/);
});

test('P2 matching materials preserves locked or hand-painted choices and maps a single image across all islands', async () => {
  const store = {library:editorMaterials,material:async e => ({...await editorMaterials(e.id),label:e.id})};
  const p = illustrated();
  const a = ground('a','grass',box(1,1,2,2));
  const b = combineContours({...a,id:'b'},'add',box(7,2,4,4));
  p.objects.push(a,b,{...a,id:'c',locked:true},{...a,id:'d',texture:image.id},
    {...wall,id:'metal',start:[3,16],end:[27,16],material:'metal'});
  const { patch, missing } = await fillMissingMaterials(p,store);
  const [traced,,,first,second,locked,manual,metal] = patch.objects;
  assert.equal(traced.texture,undefined);
  assert.ok(traced.ruin);
  assert.ok(first.texture && first.ruin);
  assert.equal(first.texture,second.texture);
  assert.equal(patch.images.filter(o => o.id === first.texture).length,1);
  assert.equal(locked.texture,undefined);
  assert.equal(locked.ruin,undefined);
  assert.equal(manual.texture,image.id);
  assert.equal(metal.texture,(await editorMaterials('map-wall-metal')).id);
  assert.deepEqual(missing,[]);
  const legacy = { ...store, library:async () => (await editorMaterials()).filter(e => e.id!=='map-wall-metal') };
  const fallback = await fillMissingMaterials(p,legacy);
  assert.equal(fallback.patch.objects.at(-1).texture,undefined);
  assert.deepEqual(fallback.missing,['map-wall-metal']);
  assert.deepEqual(textureLayout({...b,textureMode:'cover'},image,1.5),
    {x:1,y:1,width:10,height:5,preserveAspectRatio:'xMidYMid slice'});
  assert.equal(textureLayout({...wall,end:[3,20]},image,1.5).patternTransform,'translate(3.4 13) rotate(90)');
  assert.equal((await fillMissingMaterials({...p,...patch},store)).changed,0);
  await archive({...p,...patch});
});

test('P2 image history counts shared resources once, keeps the previous large edit and releases unreachable branches', () => {
  // Synthetic dimensions exercise history accounting without allocating bitmaps.
  const pair = i => [i,i+1].map(n => ({...image,id:'img-'+String(n).padStart(64,'0'),width:5120,height:4096}));
  const first = pair(1), second = pair(3), third = pair(5);
  const history = editHistory({...newProject(),images:first});
  for (let i=0;i<10;i++) history.apply({name:'步骤'+i});
  history.apply({images:second});
  assert.equal(history.imageIds().size,4);
  history.undo();
  assert.equal(history.project.images,first);
  history.redo();
  history.markSaved();
  history.apply({images:third});
  assert.equal(history.imageIds().size,4);
  assert.ok(!history.imageIds().has(first[0].id));
  history.undo();
  assert.equal(history.canUndo,false);
  assert.equal(history.dirty,false);
  history.apply({name:'替换后'});
  assert.equal(history.canRedo,false);
  assert.equal(history.imageIds().size,2);
  assert.equal(history.dirty,true);
  history.undo();
  assert.equal(history.dirty,false);
});

import {editorCanvas} from '../src/map-editor/canvas.js';

test('empty window click warns without writing, short wall copy rotates, splits, joins, reloads and deletes independently',async t=>{
  const oldDocument=globalThis.document,oldPoint=globalThis.DOMPoint;
  t.after(()=>{globalThis.document=oldDocument;globalThis.DOMPoint=oldPoint});
  const handlers={};
  globalThis.document={createElementNS:()=>({setAttribute(){},append(){},replaceChildren(){},focus(){},
    getScreenCTM:()=>({inverse:()=>({})}),addEventListener:(type,fn)=>{handlers[type]=fn}})};
  globalThis.DOMPoint=class{constructor(x,y){this.x=x;this.y=y}matrixTransform(){return this}};
  const short={...wall,start:[3,6],end:[9,6]};
  const history=editHistory({...newProject(),objects:[short]});
  let warning='',tool='window';
  editorCanvas({read:()=>({project:history.project,stage:'edit',tool,openingWidth:1.5}),
    status:text=>{warning=text},edit:fn=>fn(history),
    add:(h,item)=>h.apply({objects:[...h.project.objects,item]})});
  handlers.pointerdown({clientX:20,clientY:14,isPrimary:true,button:0,altKey:true});
  assert.match(warning,/墙/);assert.equal(history.project.objects.length,1);
  tool='door';
  handlers.pointerdown({clientX:5,clientY:6,isPrimary:true,button:0,altKey:true});
  const leaf=history.project.objects[1];
  assert.equal(leaf.wallId,wall.id);assert.equal(leaf.offset,2);
  const copy=transformObjects(history.project,new Set([wall.id]),'copy',[9,3]);
  history.apply({objects:copy.objects});
  for(const action of ['rotate','move'])history.apply(transformObjects(history.project,copy.ids,action,[1,1]));
  const [, ,w,d]=history.project.objects;
  assert.equal(w.start[0],w.end[0]);assert.equal(d.wallId,w.id);
  assert.throws(()=>history.apply(splitWall(history.project,w,2)),/墙端/);
  history.apply(splitWall(history.project,w,4));
  history.apply(joinWalls(history.project,new Set([w.id,history.project.objects[3].id])));
  const bytes=await buildProjectArchive(validateProject(JSON.parse(JSON.stringify(history.project))));
  const {data}=inspectMapArchive(bytes);
  for(const item of [leaf,d])assert.equal(data.features.find(f=>f.id===item.id).interaction.hostFeatureId,item.wallId);
  history.apply(transformObjects(history.project,new Set([w.id]),'delete'));
  assert.deepEqual(history.project.objects.map(o=>o.id),['west',leaf.id]);
  history.undo();assert.equal(history.project.objects.at(-1).wallId,w.id);
});
