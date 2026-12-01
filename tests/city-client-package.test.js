import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { verifyCityClient } from '../scripts/verify-city-client.mjs';

test('desktop staging requires the release renderer and its lazy dependencies', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-city-client-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, '.vite'));
  const view = 'maps/lanzhou-25d/game-view.js';
  const entry = { file: 'index.js', isEntry: true, dynamicImports: [view] };
  const chunk = { file: 'view.js', isDynamicEntry: true, css: ['view.css'] };
  const check = async (start, partial) => {
    await writeFile(path.join(dir, '.vite/manifest.json'), JSON.stringify({ 'index.html': start, ...partial }));
    return verifyCityClient(dir);
  };
  await Promise.all(['index.js', 'view.js', 'view.css'].map(f => writeFile(path.join(dir, f), '')));
  await check(entry, { [view]: chunk });
  await assert.rejects(check(entry, {}), /missing its lazy city view/);
  await assert.rejects(check({ ...entry, dynamicImports: [] }, { [view]: chunk }), /on demand/);
  await assert.rejects(check({ ...entry, imports: [view] }, { [view]: chunk }), /outside the initial page/);
  await assert.rejects(check(entry, { [view]: { ...chunk, css: ['absent.css'] } }), { code: 'ENOENT' });
  await assert.rejects(check(entry, { [view]: { ...chunk, assets: ['architecture.glb'] } }), /installed map/);
});
