import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import sheet from '../素材库/楼梯外观.json' with { type: 'json' };
import { installedMapView, mapAppearance } from '../deployment/local-server/map-appearance.mjs';
import roof from '../素材库/酒馆屋顶.json' with {type:'json'};
import lamps from '../素材库/酒馆灯具.json' with {type:'json'};
import { editorMaterials } from '../deployment/local-server/map-materials.mjs';
import { buildStandardMapFromSource } from '../scripts/build-standard-map.mjs';
import { prepareMapPackage } from '../src/map-package/contract.js';
import { buildMapArchive, inspectMapArchive, mapArchiveAssetUrl, rewriteMapArchiveResources } from '../src/packages/map-archive.js';

function installed(archive, base) {
  const { manifest, fingerprint } = archive;
  return prepareMapPackage({ ...rewriteMapArchiveResources(archive, manifest, base), manifest, fingerprint },
    { source: 'installed-map-package' });
}
// One historical distribution and one current map assembled in memory.
const legacy = inspectMapArchive(await readFile(new URL('../resources/bundled-maps/边境酒馆旅店-1.0.1.rpgmap', import.meta.url)));
const standard = await buildStandardMapFromSource('maps/frontier-tavern-inn/1.1.0');
const current = inspectMapArchive(buildMapArchive({ ...standard, metadata: { author: 'RPGmap' } }));
const map = installed(current);
const ids = Object.values(sheet.slots).map(slot => slot.assetId);

const candle='cf-l4-nightstand-candle', fire='cf-l4-tavern-hearth-stone';
const lampTag='data-lamp-for="';
const lampCount=view=>view.svg.split(lampTag).length-1;

async function checkLampTextures(view,source=editorMaterials) {
  for (const [id,pair] of Object.entries(lamps.pairs)) {
    const [lit,off]=await Promise.all([source(id),source(pair.offId)]);
    const rows=lamps.lights.filter(row=>row.assetId===id);
    const original=pair.archivePath && mapArchiveAssetUrl(view,pair.archivePath);
    const frames=[lit,off].map((image,i)=>{
      if (i===0 && original && image.id==='img-'+pair.sha256) return original;
      const url='data:image/webp;base64,'+image.data;
      assert.equal(view.svg.split(url).length-1,1,id+' must embed each replacement only once');
      return rows.length>1?'#inn-'+image.id:url;
    });
    for (const {objectId,lightId,floorId,pointMeters,rectMeters:[x,y]} of rows) {
      const light=view.lights.find(l=>l.id===lightId);
      assert.deepEqual([light.floorId,light.x,light.y],[floorId,...pointMeters]);
      const node=view.svg.split('<g data-interior-decor="'+objectId+'"')[1].split('</g></g></g>')[0];
      assert.ok(node.includes(lampTag+lightId+'" data-lamp-at="'+[floorId,...pointMeters].join()+'"'));
      const parts=node.split('</g><g display="none">');
      assert.equal(parts.length,2);
      frames.forEach((href,i)=>{
        assert.ok(parts[i].includes('href="'+href+'"'),lightId+' frame '+i);
        assert.ok(parts[i].includes(' x="'+x+'" y="'+y+'"'));
        assert.equal(parts[i].includes('std-hearth-glow'),id===fire && i===0);
        assert.equal(parts[i].includes('std-candle-glow-'),pair.source==='candle-glow' && i===0);
        assert.ok(!parts[i].includes('r="0.11"'));
        if (pair.source==='candle-glow') assert.ok(parts[i].includes('filter="url(#inn-'+id+'-contact)"'));
      });
    }
  }
}

test('both historical inns attach two art states to all eleven existing light IDs', async ()=>{
  for (const archive of [legacy,current]) {
    const base=installed(archive);
    const text=base.svg;
    const original=await installedMapView(base,base,{original:true});
    const v=await installedMapView(base,base);
    assert.equal(v.createSvg(),v.svg);
    assert.ok(v.svg!==text && original.svg===text && base.svg===text);
    assert.equal(lampCount(original),0);
    assert.equal(lampCount(v),11);
    assert.strictEqual(v.lights,base.lights);
    assert.equal(v.lights.length,11);
    assert.equal(v.lights.some(l=>l.id==='tavern-1f-t3-candle'),false);
    const spare=decor(text,'tavern-1f-t3-candle');
    assert.ok(spare.includes('r="0.11"') && v.svg.includes(spare));
    assert.ok(text.includes('decor-hearth-fire') && !v.svg.includes('decor-hearth-fire'));
    await checkLampTextures(v);
    assert.equal(archive.svg.includes(lampTag),false);
  }
});

async function fixtures(){
  const rows=structuredClone(await editorMaterials());
  const entries=Object.fromEntries(rows.map(r=>[r.id,r]));
  const images={};
  for(const id of Object.entries(lamps.pairs).flatMap(([id,p])=>[id,p.offId]))
    images[id]=structuredClone(await editorMaterials(id));
  const materials=async id=>id?(id in images?images[id]:editorMaterials(id)):rows;
  return {rows,entries,images,materials};
}

test('missing or inconsistent candle states preserve that family and do not disable hearth, roof or stairs',async ()=>{
  const offId=lamps.pairs[candle].offId;
  for (const damage of [
    s=>{s.images[offId]=null;},
    s=>{s.rows.push(s.entries[offId]);},
    s=>{s.entries[candle].prefabs[0].unlit=fire;},
    s=>{s.entries[candle].prefabs[0].item.kind='light';},
    s=>{s.entries[offId].companion=false;},
    s=>{s.entries[offId].imageId=s.images[candle].id;s.images[offId]=s.images[candle];},
    s=>{s.images[offId].data+='" onload="';},
    s=>{s.images[offId].width++;},
    s=>{s.images[offId].type='image/svg+xml';},
    s=>{s.images[candle].data='invalid';},
  ]) {
    const source=await fixtures();
    damage(source);
    const v=await installedMapView(map,map,source);
    assert.equal(lampCount(v),7);
    assert.ok(v.svg.includes(lampTag+'tavern-1f-hearth-light"') && !v.svg.includes('decor-hearth-fire'));
    assert.ok(v.svg.includes('data-landing-for=') && !v.svg.includes('tavern-roof-chimney'));
    assert.ok(!v.svg.includes('onload='));
  }
  const source=await fixtures();
  source.images[lamps.pairs[fire].offId]=null;
  const v=await installedMapView(map,map,source);
  assert.equal(lampCount(v),10);
  assert.ok(v.svg.includes('decor-hearth-fire') && v.svg.includes('std-hearth-glow-1'));
  const offline=await installedMapView(map,map,{materials:async id=>{
    if (ids.includes(id)) throw Error('Damaged stairs');
    return source.materials(id);
  }});
  assert.equal(lampCount(offline),10);
  assert.ok(!offline.svg.includes('data-landing-for='));
});

test('unverified light and decor matches cannot acquire an unrelated light switch',async ()=>{
  const edit=(id,patch)=>({...map,lights:map.lights.map(l=>l.id===id?{...l,...patch}:l)});
  for (const m of [
    edit('tavern-1f-hearth-light',{x:20}),
    edit('tavern-1f-hearth-light',{floorId:'L4-2'}),
    edit('tavern-1f-hearth-light',{attachedFeatureId:'unrelated'}),
    {...map,lights:[...map.lights,map.lights.find(l=>l.id==='tavern-1f-hearth-light')]},
    {...map,svg:map.svg.replace('decor-hearth-fire','private-fire')},
    {...map,svg:map.svg.replace('tavern-1f-wood-floor','private-floor')},
    {...map,svg:map.svg.replace('std-hearth-glow-1)"','no-glow)"')},
    {...map,manifest:{...map.manifest,files:map.manifest.files.filter(f=>f.path!==lamps.pairs[fire].archivePath)}},
  ]) {
    const v=await installedMapView(m,m);
    assert.equal(lampCount(v),10);
    assert.ok(!v.svg.includes(lampTag+'tavern-1f-hearth-light"'));
    assert.ok(v.svg.includes('data-decor-id="'+(m.svg.includes('private-fire')?'private-fire':'decor-hearth-fire')+'"'));
  }
  const privateArt=standard.svg.replace('decor-hearth-fire','my-fire');
  const custom=installed(inspectMapArchive(buildMapArchive({...standard,svg:privateArt,metadata:{author:'RPGmap'}})));
  assert.notEqual(custom.fingerprint,map.fingerprint);
  assert.strictEqual(await installedMapView(custom,custom),custom);
  const mismatch=await installedMapView(map,{...map,fingerprint:'1'.repeat(64)});
  assert.strictEqual(mismatch,map);
});

test('a verified replacement texture updates every old room without changing the stored art or the original view',async ()=>{
  const s=await fixtures(),id=lamps.pairs[candle].offId;
  const before=await installedMapView(map,map);
  // Both frames of this test-only pair are 256 x 256, like the original.
  const alternate=await editorMaterials('kit-campfire-off');
  s.images[id]=alternate;
  s.entries[id].imageId=alternate.id;
  for (const m of [installed(legacy),map]) {
    const v=await installedMapView(m,m,s);
    assert.equal(lampCount(v),11);
    await checkLampTextures(v,s.materials);
    assert.ok((await installedMapView(m,m,{...s,original:true})).svg===m.svg);
  }
  const lit=await editorMaterials('kit-campfire');
  s.images[candle]=lit;
  s.entries[candle].imageId=lit.id;
  for (const m of [installed(legacy),map]) {
    const next=await installedMapView(m,m,s);
    assert.equal(lampCount(next),11);
    await checkLampTextures(next,s.materials);
    assert.ok((await installedMapView(m,m,{...s,original:true})).svg===m.svg);
  }
  assert.strictEqual(await installedMapView(map,map),before);
});

function decor(svg,id) {
  const start=svg.indexOf('<g data-interior-decor="'+id+'"');
  assert.ok(start>=0,id);
  return svg.slice(start,svg.indexOf('</g>',start)+4);
}

test('glow-only decorations are lifted over their own tables on the first floor and stay under the roof',async ()=>{
  for(const archive of [legacy,current]){
    const source=installed(archive);
    const {svg}=await installedMapView(source,source);
    const floor=svg.indexOf('<g id="layer-floor-L4-1"');
    const upstairs=svg.indexOf('<g id="layer-floor-L4-2"');
    const walls=svg.indexOf('<g id="layer-l4"');
    const roof=svg.indexOf('<g id="layer-floor-L4-roof"');
    assert.ok(upstairs>0 && upstairs<walls && walls<floor && floor<roof);
    assert.equal(svg.split('id="layer-floor-L4-1"').length,2);
    assert.equal(svg.split('id="inn-arm"').length,2);
    assert.equal(svg.split('href="#inn-arm"').length,3);
    assert.equal(svg.split('clip-path="url(#inn-corridor)"').length,3);
    assert.ok(svg.includes('<clipPath id="inn-corridor"><polygon points="6.8,12.25 29.2,12.25 29.2,14.2 21.4,14.2 21.4,18.7 6.8,18.7"/></clipPath>'));
    assert.ok(svg.includes('<clipPath id="inn-hearth-floor"><rect x="6.8" y="6.8" width="22.4" height="11.9"/></clipPath>'));
    assert.ok(svg.includes('<g clip-path="url(#inn-hearth-floor)"><circle'));
    const catalogue=await editorMaterials();
    for (const r of lamps.lights.filter(r=>lamps.pairs[r.assetId].source==='candle-glow')) {
      const [x,y,w,h]=r.rectMeters;
      const recipe=catalogue.find(a=>a.id===r.assetId).prefabs[0];
      assert.deepEqual([w,h],[recipe.item.size,recipe.item.size]);
      // The physical bar light was near the right edge of the worktop.
      // Its image is centred on the counter. Leave the light itself in place.
      const cx=r.surfaceId==='tavern-counter'?source.features.find(f=>f.id===r.surfaceId).center[0]:r.pointMeters[0];
      assert.ok(Math.abs(x+w/2-cx)<1e-8 && Math.abs(y+h/2-r.pointMeters[1])<1e-8);
      assert.ok(decor(source.svg,r.objectId).includes('r="0.11"'));
      const marker='data-interior-decor="'+r.objectId+'"';
      const idx=svg.indexOf(marker);
      assert.equal(idx,svg.lastIndexOf(marker));
      if (r.surfaceId) {
        const table=svg.indexOf('data-feature-id="'+r.surfaceId+'"');
        assert.ok(table>walls && table<floor && floor<idx && idx<roof);
      } else {
        assert.ok(idx>upstairs && idx<walls);
        const [bx,by]=r.bracketMeters;
        assert.equal(bx,r.pointMeters[0]);
        assert.ok(svg.includes('<use href="#inn-arm" x="'+bx+'" y="'+by+'" pointer-events="none"/><g '+marker));
      }
    }
  }
  const noHallWall={...map,features:map.features.filter(f=>f.id!==lamps.corridor.wall)};
  const noMount=await installedMapView(noHallWall,noHallWall);
  assert.ok(!noMount.svg.includes('id="inn-arm"') && !noMount.svg.includes('id="inn-corridor"'));
  assert.ok(noMount.svg.includes(decor(map.svg,'tavern-2f-hall-glow-e')));
});

test('an unverified dot, light, surface, or recipe leaves original artwork in the affected family',async ()=>{
  const row=lamps.lights.find(r=>r.lightId==='tavern-1f-t2-light');
  const group=decor(map.svg,row.objectId);
  const changed=group.replace('r="0.11"','r="0.15"');
  for(const m of [
    {...map,svg:map.svg.replace(group,changed)},
    {...map,svg:map.svg.replace(group,group+group)},
    {...map,svg:map.svg.replace('data-feature-id="tavern-table-2"','data-feature-id="my-table"')},
    {...map,features:map.features.filter(f=>f.id!==row.surfaceId)},
    {...map,lights:map.lights.map(l=>l.id===row.lightId?{...l,x:l.x+.25}:l)},
    {...map,lights:map.lights.map(l=>l.id===row.lightId?{...l,floorId:'L4-2'}:l)},
    {...map,lights:map.lights.map(l=>l.id===row.lightId?{...l,attachedFeatureId:row.surfaceId}:l)},
  ]){
    const v=await installedMapView(m,m);
    assert.equal(lampCount(v),8);
    assert.ok(v.svg.includes(decor(m.svg,row.objectId)));
    assert.ok(!v.svg.includes('inn-kit-candles-contact'));
    assert.ok(v.svg.includes(lampTag+'tavern-1f-bar-light"'));
  }
  for (const damage of [
    s=>{s.images['kit-lantern-off']=null;},
    s=>{s.entries['kit-lantern'].prefabs[0].files.alternate='kit-candles-off';},
    s=>{s.entries['kit-lantern'].prefabs[0].item.kind='ground';},
    s=>{s.images['kit-lantern'].height++;},
    s=>{s.images['kit-lantern-off'].data=s.images['kit-candles-off'].data;},
  ]) {
    const s=await fixtures();
    damage(s);
    const v=await installedMapView(map,map,s);
    assert.equal(lampCount(v),8);
    assert.ok(v.svg.includes(lampTag+row.lightId+'"'));
    assert.ok(v.svg.includes('data-landing-for='));
    for(const r of lamps.lights.filter(l=>l.assetId==='kit-lantern'))
      assert.ok(v.svg.includes(decor(map.svg,r.objectId)));
  }
  const edited=installed(inspectMapArchive(buildMapArchive({...standard,svg:standard.svg.replace(group,changed)})));
  assert.notEqual(edited.fingerprint,map.fingerprint);
  assert.strictEqual(await installedMapView(edited,edited),edited);
});

test('changing a light recipe image once reaches all uses on both floors without changing the old archives',async ()=>{
  const s=await fixtures();
  const before=await installedMapView(map,map);
  for (const [id,other] of [['kit-candles-off','kit-torch-off'],['kit-lantern','kit-palace']]) {
    const image=await editorMaterials(other);
    s.images[id]=image;
    s.entries[id].imageId=image.id;
    for (const m of [installed(legacy),map]) {
      const v=await installedMapView(m,m,s);
      assert.equal(lampCount(v),11);
      assert.equal(v.svg.split('href="#inn-'+image.id+'"').length-1,3);
      await checkLampTextures(v,s.materials);
      assert.ok((await installedMapView(m,m,{...s,original:true})).svg===m.svg);
    }
  }
  assert.strictEqual(await installedMapView(map,map),before);
});

test('official roof presents one chimney and four indoor controls without altering the installed map', async () => {
  for (const archive of [legacy,current]) {
    const base = installed(archive), originalSvg = base.svg;
    const ref = {id:base.id,version:base.version,fingerprint:base.fingerprint};
    const view = await installedMapView(base,ref);
    const old = await installedMapView(base,ref,{original:true});
    assert.equal(old.svg,originalSvg);
    assert.equal(view.createSvg(),view.svg);
    assert.strictEqual(view,await installedMapView(base,ref));
    assert.deepEqual(view.features,old.features);
    assert.equal(base.features.some(f=>f.interiorZoneId),false);
    const rooms = ['nw','nc','ne','se'].map(s=>'tavern-2f-room-'+s+'-door');
    assert.deepEqual(view.features,base.features.map(f=>rooms.includes(f.id)?{...f,interiorZoneId:roof.zoneId}:f));
    assert.equal(view.features.filter(f=>f.interiorZoneId===roof.zoneId).length,4);
    const stairs = await mapAppearance(base,ref);
    const ornament = /<g data-interior-decor="tavern-roof-chimney"[^>]*><rect [^>]*\/><rect [^>]*\/><\/g>/;
    assert.match(originalSvg,ornament);
    assert.equal(view.svg,stairs.svg.replace(ornament,''));
    assert.ok(view.svg.includes(mapArchiveAssetUrl(base,roof.archivePath)));
    assert.ok(!view.svg.includes(roof.duplicate.objectId));
    assert.equal(base.svg,originalSvg);
    for (const k of Object.keys(base)) if (!['features','svg','createSvg'].includes(k)) assert.strictEqual(base[k],view[k],k);
    // Missing stair material may roll back the stair pair, not the independent roof correction.
    const noKit = await installedMapView(base,ref,{materials:async()=>[]});
    assert.equal(noKit.svg,originalSvg.replace(ornament,''));
    const changed = {...base,svg:base.svg.replace('x="18.6" y="7" width="2"','x="18.5" y="7" width="2"')};
    assert.notEqual(changed.svg,base.svg);
    assert.match((await installedMapView(changed,ref)).svg,ornament);
    const foreign = {...base,fingerprint:'1'.repeat(64)};
    assert.strictEqual(await installedMapView(foreign,foreign),foreign);
    assert.strictEqual(await installedMapView(base,foreign),base);
    assert.strictEqual(await installedMapView(base,{...ref,version:'9.0.0'}),base);
  }
});

async function library() {
  const rows = structuredClone((await editorMaterials()).filter(row => ids.includes(row.id)));
  const images = {};
  for (const id of ids) images[id] = structuredClone(await editorMaterials(id));
  return { rows, images, materials: async id => id ? images[id] : rows };
}

test('both official inn receipts present paired stair art without changing the package or game data', async () => {
  for (const archive of [legacy, current]) {
    const base = installed(archive), ref = { id: base.id, version: base.version };
    assert.equal(base.fingerprint, sheet.packages.find(row => row.version === ref.version).fingerprint);
    const original = base.svg;
    const [view, parallel] = await Promise.all([mapAppearance(base, ref), mapAppearance(base, ref)]);
    assert.ok(view !== base && view === parallel);
    assert.equal(view.createSvg(), view.svg);
    for (const key of Object.keys(base)) if (!['svg', 'createSvg'].includes(key)) assert.equal(view[key], base[key], key);
    for (const { sourceId, assetId, objectId } of Object.values(sheet.slots)) {
      const url = mapArchiveAssetUrl(base, sheet.assets[sourceId].archivePath);
      assert.ok(original.includes(url) && !view.svg.includes(url));
      assert.ok(view.svg.includes(`data-interior-decor="${objectId}"`));
      assert.ok(view.svg.includes('data:image/webp;base64,' + (await editorMaterials(assetId)).data));
    }
    assert.equal(view.svg.split('data-landing-for="stair:' + sheet.portal.id + '"').length, 3);
    assert.ok(await mapAppearance(base, ref, { original: true }) === base);
    assert.ok(await mapAppearance(base, ref) === view);
    assert.equal(base.createSvg(), original);
    assert.equal(base.svg, original);
    assert.equal(archive.files.get('map.svg').toString(), archive.svg);
  }
});

test('custom maps, mixed slots, non-default URLs, rule changes and compatible aliases never consult the library', async () => {
  let calls = 0;
  const materials = () => { calls++; throw Error('Unexpected lookup'); };
  const { archivePath } = sheet.assets[sheet.slots.alternate.sourceId];
  const custom = installed(inspectMapArchive(buildMapArchive({ ...standard, metadata: { author: 'Other' } })));
  assert.notEqual(custom.fingerprint, map.fingerprint);
  const altered = [
    custom, installed(current, '/other'), { ...map, source: 'editor' },
    { ...map, version: '1.0.1' },
    { ...map, svg: map.svg.replace(archivePath, 'assets/private.webp') },
    { ...map, svg: map.svg.replace('tavern-2f-stairs', 'my-stairs') },
    { ...map, svg: map.svg.replace('</svg>', '<g data-interior-decor="tavern-2f-stairs"/></svg>') },
    { ...map, svg: map.svg.replace('tavern-1f-stairs"', 'tavern-1f-stairs" transform="scale(2)"') },
    { ...map, manifest: { ...map.manifest, files: map.manifest.files.map(row =>
      row.path === archivePath ? { ...row, sha256: '0'.repeat(64) } : row) } },
    ...[{ radiusMeters: 3 }, { targetX: 11 }, { bidirectional: false }, { locked: true }, { widthMeters: 1.2 }]
      .map(change => ({ ...map, portals: [{ ...sheet.portal, ...change }] })),
  ];
  for (const candidate of altered) assert.ok(await mapAppearance(candidate, candidate, { materials }) === candidate);
  assert.ok(await mapAppearance(map, { id: map.id, version: '1.0.0' }, { materials }) === map);
  assert.ok(await mapAppearance(map, map, { materials, original: true }) === map);
  assert.equal(calls, 0);
});

test('a mutable descriptor cannot retain a cached projection after a custom edit', async () => {
  const draft = { ...map };
  assert.ok(await mapAppearance(draft, draft) !== draft);
  draft.svg = draft.svg.replace('tavern-2f-stairs', 'my-stairs');
  assert.ok(await mapAppearance(draft, draft) === draft);
});

test('a missing companion, invalid recipe, image identity, bytes, type or dimensions roll back both slots', async () => {
  const [up, down] = ids;
  for (const damage of [
    ({ images }) => { delete images[down]; },
    ({ rows }) => { rows.push(rows.find(row => row.id === down)); },
    ({ rows }) => { rows.find(r => r.id === up).prefabs[0].files.alternate = up; },
    ({ rows }) => { rows.find(r => r.id === down).imageId = 'img-unknown'; },
    ({ rows, images }) => { images[down] = images[up]; rows.find(r => r.id === down).imageId = images[up].id; },
    ({ images }) => { images[down].data = images[up].data; },
    ({ images }) => { images[up].data += '" onload="'; },
    ({ images }) => { images[down].type = 'image/svg+xml'; },
    ({ images }) => { images[down].width--; },
    ({ rows }) => { rows.find(r => r.id === up).height--; },
    source => { source.materials = async () => { throw Error('Offline'); }; },
  ]) {
    const source = await library();
    damage(source);
    assert.ok(await mapAppearance(map, map, source) === map);
  }
});

test('editing only one picture in an otherwise official archive keeps the entire author pair', async () => {
  const key = sheet.assets[sheet.slots.alternate.sourceId].archivePath;
  const assets = new Map(standard.assets);
  assets.set(key, Buffer.from((await editorMaterials('kit-stair-stone-down')).data, 'base64'));
  const changed = installed(inspectMapArchive(buildMapArchive({ ...standard, assets, metadata:{author:'RPGmap'} })));
  assert.notEqual(changed.fingerprint,map.fingerprint);
  assert.equal(changed.svg,map.svg);
  assert.ok(await mapAppearance(changed,changed) === changed);
});

test('one new library image reaches both old maps, retaining the verified companion', async () => {
  const source = await library();
  const changed = sheet.slots.texture.assetId, retained = sheet.slots.alternate.assetId;
  const image = await editorMaterials('kit-stair-rose');
  source.images[changed] = image;
  source.rows.find(r=>r.id===changed).imageId=image.id;
  for (const base of [map, installed(legacy)]) {
    const view = await mapAppearance(base,base,source);
    assert.ok(view.svg.includes(image.data) && view.svg.includes(source.images[retained].data));
    assert.ok(!view.svg.includes((await editorMaterials(changed)).data));
  }
});

test('a library revision changes both images for both versions without pinning target hashes or polluting the default cache', async () => {
  const source = await library();
  const before = await mapAppearance(map, map);
  for (const id of ids) {
    const next = await editorMaterials(id.replace('oak', 'rose'));
    source.images[id] = next;
    source.rows.find(row => row.id === id).imageId = next.id;
  }
  for (const base of [map, installed(legacy)]) {
    const view = await mapAppearance(base, base, source);
    for (const id of ids) {
      assert.ok(view.svg.includes(source.images[id].data));
      assert.ok(!view.svg.includes((await editorMaterials(id)).data));
    }
  }
  assert.ok(await mapAppearance(map, map) === before);
});
