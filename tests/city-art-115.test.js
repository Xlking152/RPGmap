import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { inspectMapArchive, rewriteMapArchiveResources } from '../src/packages/map-archive.js';
import { advanceStreetActor, createStreetCast, makeStreetRoute, streetPose } from '../src/render/street-life.js';
import { createCityAmbience } from '../maps/lanzhou/city-life.js';
import { MapPackageStore } from '../deployment/local-server/package-store.mjs';

const run = promisify(execFile);
const root = path.resolve(import.meta.dirname, '..');

test('quarter art adds transparent props without changing previous city art, gameplay, routes or viewpoints', async t => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-quarters-'));
  t.after(() => rm(out, { recursive: true, force: true }));
  async function load(version) {
    await run(process.execPath, ['scripts/export-map-packages.mjs', '--out', out, '--map-version', version],
      { cwd: root, windowsHide: true });
    return inspectMapArchive(await readFile(path.join(out, `北宋兰州城-${version}.rpgmap`)));
  }
  const old = await load('1.1.4');
  assert.equal(old.fingerprint, '91a7eb42da7d0e2a6b050f4fd30d6da2a17563ba42ee13bd0dd4f349b70e69e6');
  assert.equal(old.files.has('preview.webp'), false);
  assert.doesNotMatch(old.svg, /assets\/quarters\//);
  const city = await load('1.1.5');
  assert.equal(city.fingerprint, '6b4c7c7fe7bf2a09fcb4d2ab147c3046f70c1b5ec47ae07f3b8ff07f324a78b3');
  assert.deepEqual(city.data, { ...old.data, version: '1.1.5' });
  for (const [file, bytes] of old.files) {
    if (file.startsWith('assets/')) assert.ok(bytes.equals(city.files.get(file)), file);
  }
  const map = rewriteMapArchiveResources(city, city.manifest);
  const cover = await readFile(path.join(root, 'maps/lanzhou/art/cover-115.webp'));
  assert.equal(cover.subarray(8,12).toString(), 'WEBP');
  assert.ok(cover.equals(city.files.get('preview.webp')));
  const store = new MapPackageStore({ root: path.join(out, 'installed') });
  const installed = await store.install(await readFile(path.join(out, '北宋兰州城-1.1.5.rpgmap')));
  assert.equal(installed.previewUrl, `/api/packages/maps/${map.id}/1.1.5/files/preview.webp`);
  assert.equal(store.list()[0].previewUrl, installed.previewUrl);
  assert.ok(cover.equals(await readFile(store.file(installed, 'preview.webp'))));
  const additions = [...city.files.keys()].filter(file => file.startsWith('assets/') && !old.files.has(file));
  assert.equal(additions.length, 32);
  assert.doesNotMatch(map.svg, /NaN|undefined|__RPGMAP_ASSET_|\.glb\b/);
  for (const group of ['watch','market','court','camp','trades','home','quay','wild']) {
    const files = additions.filter(name => name.startsWith('assets/quarters/' + group + '-'));
    assert.equal(files.length, 4);
    for (const file of files) {
      const bytes = city.files.get(file);
      assert.equal(bytes.subarray(8, 16).toString(), 'WEBPVP8X');
      assert.ok(bytes[20] & 0x10, 'Alpha channel: ' + file);
      assert.ok(map.svg.includes(`/api/packages/maps/${map.id}/1.1.5/files/${file}`), file);
    }
  }
  // Restrict the lookup to the owning feature: its masks must remove the
  // decorations too, including when the eastern field is cut around a road.
  for (const [id, group] of [['gate-north','watch'],['gate-west','watch'],['gate-east','watch'],['gate-south','watch'],
    ['yamen-main-hall','court'],['chenghuang-temple-compound','court'],['barracks-03','camp'],
    ['granary-02','trades'],['stable-02','trades'],['workshop-01','trades'],['market-shop-02','market'],
    ['residence-15','home'],['field-east-river','wild']]) {
    const start = city.svg.indexOf(`<g id="feature-${id}"`);
    assert.notEqual(start, -1, id);
    const tags = city.svg.slice(start).matchAll(/<g\b[^>]*>|<\/g>/g);
    let depth = 0, found = false;
    for (const [tag] of tags) {
      if (tag.includes(`data-quarter="${group}"`)) found = true;
      depth += tag === '</g>' ? -1 : 1;
      if (!depth) break;
    }
    assert.equal(depth, 0, id);
    assert.ok(found, id);
  }
});

test('stopped walkers glance and turn in place while carts keep facing down the lane', () => {
  const route = makeStreetRoute({points:[[0,0],[4,0],[10,0]], stops:[1]});
  const walker = { route, cart:false, at:3, speed:1, lane:1, dir:1, id:1, pauseAt:30 };
  const cart = { ...walker, cart:true };
  for (const actor of [walker,cart]) {
    const arrival = advanceStreetActor(actor,1,[],1);
    const wait = actor.delay;
    const glance = advanceStreetActor(actor,wait/2,[],1);
    assert.equal(glance.x,arrival.x);
    assert.equal(glance.y,arrival.y);
    assert.equal(glance.angle === arrival.angle,actor.cart);
    assert.deepEqual(advanceStreetActor(actor,wait/2,[],1),arrival);
    actor.at = 10;
    const before = advanceStreetActor(actor,.1,[],1);
    const halfway = advanceStreetActor(actor,.75,[],1);
    assert.equal(halfway.x,before.x);
    assert.equal(halfway.y,before.y);
    assert.equal(Math.abs(halfway.angle - before.angle),Math.PI/2);
    assert.deepEqual(advanceStreetActor(actor,.75,[],1),streetPose(route,10,-1,1));
    assert.equal(advanceStreetActor(actor,1,[],1).x,9);
  }
});

test('conversation turns ease out without new route points and closing barriers still hide paused figures', () => {
  const actor = createStreetCast(createCityAmbience(),'city').find(item => item.talking);
  const forward = streetPose(actor.route,actor.at,actor.dir,actor.lane);
  const duration = actor.delay;
  const talking = advanceStreetActor(actor,duration*.5,[],1);
  const leaving = advanceStreetActor(actor,duration*.4,[],1);
  assert.ok(talking.angle < leaving.angle && leaving.angle < forward.angle);
  assert.deepEqual([leaving.x,leaving.y],[forward.x,forward.y]);
  const {x,y} = leaving;
  const polygon = [[x-1,y-1],[x+1,y-1],[x+1,y+1],[x-1,y+1]];
  assert.equal(advanceStreetActor(actor,.1,[polygon],1),null);
  assert.equal(actor.talking,false);
});
