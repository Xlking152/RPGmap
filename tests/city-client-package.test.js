import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { verifyCityClient } from '../scripts/verify-city-client.mjs';

test('desktop staging requires the lazy 2D room and refuses retired renderer code and assets', async t => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'rpgmap-city-client-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(path.join(dir, '.vite'));
  const view = 'src/runtime/hosted-map-runtime.js';
  const entry = { file: 'index.js', isEntry: true, dynamicImports: [view] };
  const chunk = { file: 'view.js', isDynamicEntry: true, css: ['view.css'] };
  const check = async (start, partial) => {
    await writeFile(path.join(dir, '.vite/manifest.json'), JSON.stringify({ 'index.html': start, ...partial }));
    return verifyCityClient(dir);
  };
  await Promise.all(['index.js', 'view.js', 'view.css'].map(f => writeFile(path.join(dir, f), '')));
  await check(entry, { [view]: chunk });
  await assert.rejects(check(entry, {}), /missing its lazy map runtime/);
  await assert.rejects(check({ ...entry, dynamicImports: [] }, { [view]: chunk }), /on demand/);
  await assert.rejects(check({ ...entry, imports: [view] }, { [view]: chunk }), /outside the initial page/);
  await assert.rejects(check(entry, { [view]: { ...chunk, css: ['absent.css'] } }), { code: 'ENOENT' });
  await assert.rejects(check(entry, { [view]: { ...chunk, assets: ['architecture.glb'] } }), /retired renderer/);
  await assert.rejects(check(entry, { [view]: chunk, 'maps/lanzhou-25d/game-view.js': chunk }), /retired renderer/);
  await writeFile(path.join(dir, 'game-view-12345678.js'), '');
  await assert.rejects(check(entry, { [view]: chunk }), /retired renderer/);
});
