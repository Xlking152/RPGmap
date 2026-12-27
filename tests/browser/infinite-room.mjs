import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { build } from 'vite';
import { ruleBoundary } from '../../scripts/rule-boundary.mjs';
import { inspectRulesetArchive } from '../../deployment/local-server/ruleset-store.mjs';
import { MapPackageStore } from '../../deployment/local-server/package-store.mjs';
import { buildMapArchive } from '../../src/packages/map-archive.js';
import { createMinimalReferencePackage } from '../../maps/minimal/package.js';
import { createInitialState } from '../../src/engine/state.js';
import { createWorldV2FromRuntimeState, projectWorldV2ToRuntimeState } from '../../src/world/model.js';
import { infiniteHorrorRuleset as ruleset } from '../../src/rulesets/infinite-horror/index.js';
import { parseActorSheets } from '../../src/entities/xlsx-importer.js';
import { createActorFromImport, addFormToActor } from '../../src/entities/model.js';
import { withCardWorlds } from '../helpers/card-worlds.js';

async function seed(root) {
  const id = 'legacy-infinite';
  const maps = await new MapPackageStore({ root: join(root, 'packages', 'maps') }).initialize();
  const mapPackage = maps.get(await maps.install(buildMapArchive({ data: createMinimalReferencePackage() })));
  const sheet = values => ({ cells: new Map(Object.entries(values)), images: [] });
  const imported = parseActorSheets({ fileName: '旧角色（常态）.xlsx', overview: sheet({}),
    detailed: sheet({ C1: '旧角色', M1: 9, M3: 14, M5: 20, N22: 6 }) }, { ruleset });
  const actor = createActorFromImport(imported, { id: 'scout', formId: 'a', ruleset });
  addFormToActor(actor, imported, { id: 'b', name: '第二形态', ruleset });
  const initial = createInitialState(mapPackage);
  initial.preferences.entitySystem = { actors: [actor], tokens: [
    { id: 'tok-scout', actorId: actor.id, actorLink: true, placement: 'map', x: 3, y: 3 },
  ] };
  const world = createWorldV2FromRuntimeState(initial, { worldId: id, worldName: id, mapPackage, ruleset });
  const state = projectWorldV2ToRuntimeState(initial, world, { mapPackage, ruleset });
  const old = { id: ruleset.id, version: '1.0.0' };
  Object.assign(state.preferences.worldV2, { schemaVersion: 2, ruleset: old });
  const snapshot = { schemaVersion: 1, revision: 7, worldId: id, state };
  const dir = join(root, 'worlds', id);
  await mkdir(dir, { recursive: true });
  await mkdir(join(root, 'config'), { recursive: true });
  await writeFile(join(dir, 'world.json'), JSON.stringify(snapshot));
  await writeFile(join(root, 'config', 'catalog.json'), JSON.stringify({ schemaVersion: 1,
    activeWorldId: id, worlds: [{ id, name: id, ruleset: old }] }));
  return { dir, snapshot };
}

async function exercise({ gmSecret, reference }) {
  const wait = async fn => {
    const until = performance.now() + 10000;
    while (performance.now() < until) {
      const result = fn();
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('Infinite room not ready ' + document.body.innerText.slice(0, 160));
  };
  const api = await wait(() => document.querySelector('#app')?.rpgMapApp?.multiplayer && document.querySelector('#app').rpgMapApp);
  await api.multiplayer.connect({ name: '主持人', requestedRole: 'gm', gmSecret });
  await wait(() => api.multiplayer.getStatus().connected && api.tokens.get('tok-scout'));
  const { metadata, id, version } = api.ruleset;
  if (api.multiplayer.getStatus().session.role !== 'gm' || id !== reference.id || version !== reference.version
    || !metadata.bundled || metadata.packageFingerprint !== reference.fingerprint) throw Error('Expected verified bundled GM room');
  const entry = '/api/packages/rulesets/' + id + '/' + version + '/content/' + reference.fingerprint + '/files/entry.mjs';
  const requests = performance.getEntriesByType('resource').map(item => new URL(item.name).pathname);
  if (!requests.includes(entry) || requests.some(url => url.startsWith('/api/packages/rulesets/pf1e/'))) throw Error('Wrong rule requests');
  const actor = () => api.world.get().actors.find(item => item.id === 'scout');
  if (actor().system.currentFormId !== 'b' || actor().system.runtime.resources.stamina.current !== 14) throw Error('Lost legacy form');
  api.selection.replace(['tok-scout']);
  const pick = async selector => (await wait(()=>document.querySelector(selector+':not(:disabled)'))).click();
  await pick('[data-compendium-browser-tool]');
  await pick('[data-cb-folder=skills]');
  const library = document.querySelector('[data-compendium-browser]');
  if (!library.querySelector('[data-cb-ruleset-badge]').textContent.includes('无限恐怖') ||
    library.querySelectorAll('[data-cb-item-id]').length!==11 ||
    library.querySelector('[data-cb-filter=spellClass]')) throw Error('Wrong skill directory');
  await pick('[data-cb-item-id=medicine]');
  await wait(()=>library.querySelector('.cb-info .cb-art')?.naturalWidth===128);
  await wait(()=>library.querySelector('.cb-related')?.textContent.includes('PF1e'));
  const beforeRead=JSON.stringify(actor().system);
  await pick('[data-cb-card-detail]');
  const page='.rc-book[open] ';
  await wait(()=>document.querySelector(page+'.rb-hero img')?.naturalWidth===128);
  await pick(page+'[data-rb-tab=actor]');
  const application=document.querySelector(page+'.rb-page').textContent;
  if (!application.includes('当前形态') || /1d20|法术位/.test(application)) throw Error('Wrong ruleset in skill preview');
  await pick(page+'[data-rb-tab=settings]');
  if (document.querySelector(page+'[data-rb=copy]')) throw Error('Unsupported library copy');
  await pick(page+'[data-rb-tab=origin]');
  if (JSON.stringify(actor().system)!==beforeRead) throw Error('Reading a skill changed the actor');
  await pick(page+'[data-rb=grant]');
  await pick('[data-cb-cancel]');
  const learned = id => actor().system.forms.find(form=>form.id===id).checks.skills.some(s=>s.id==='medicine');
  if (learned('a') || learned('b')) throw Error('Cancelling a library preview wrote a skill');
  await pick('[data-cb-grant]');
  await pick('dialog[open] [data-cb-confirm]');
  await wait(()=>{
    const confirm=document.querySelector('dialog[open] [data-cb-confirm]');
    if (confirm?.disabled && !document.querySelector('dialog[open] [data-cb-cancel]')?.disabled)
      throw Error(confirm.closest('dialog').innerText);
    return learned('b');
  });
  if (learned('a') || actor().system.runtime.resources.stamina.current!==14) throw Error('Learning changed another form or stamina');
  await pick('[data-cb-close]');
  const beforeSheet=JSON.stringify(actor().system);
  await api.entities.openToken('tok-scout', 'checks');
  await wait(() => document.querySelector('.entity-sheet')?.textContent.includes('旧角色'));
  if (document.querySelectorAll('.jc-pool [data-check-state]').length<11 ||
      document.querySelector('.jr-top [data-sheet-level-up]') ||
      !document.querySelector('.jc-row[data-skill-id=medicine] .jc-locked')) throw Error('Horror base skill rows or zero pool');
  await pick('.jc-row[data-skill-id=medicine] .jc-locked');
  await pick('.jc-detail [data-sheet-detail=skills]');
  await pick(page+'[data-rb-tab=actor]');
  if (!document.querySelector(page+'.rb-page').innerText.includes('无可用骰池')) throw Error('Zero pool absent from skill reader');
  await pick(page+'[data-rb=close]');
  if (JSON.stringify(actor().system)!==beforeSheet) throw Error('Reading a skill changed form data');
  await pick('.entity-sheet [data-sheet-tab=overview]');
  const runtime = operation => ({ type: 'actor.runtime.perform', payload: { actorId: 'scout', operation } });
  await api.world.performOperations([runtime({ type: 'variant.set', variantId: 'a' }),
    runtime({ type: 'resource.set-current', resourceId: 'stamina', value: 7 })], { source: 'legacy-test' });
  await wait(() => actor().system.currentFormId === 'a' && actor().system.runtime.resources.stamina.current === 7);
  const { title, id: mapId, version: mapVersion } = api.mapPackage;
  return { state: api.exportState(), mapPackage: { id: mapId, version: mapVersion, title }, entry };
}

// Hosted saves belong to the server. A separate, ephemeral page tests a real
// standalone module Worker without injecting a persistence path into the app.
async function validateInChrome({ send, evaluate, origin, entry, reference, state, mapPackage }) {
  const output = await build({ configFile: false, publicDir: false, logLevel: 'error', plugins: [ruleBoundary()],
    worker: { format: 'es', plugins: () => [ruleBoundary()] },
    build: { write: false, target: 'esnext', modulePreload: false,
      rollupOptions: { input: resolve('tests/browser/infinite-worker.js') } } });
  const files = new Map([output].flat().flatMap(bundle => bundle.output.map(file => ['/' + file.fileName, file])));
  const driver = [...files].find(([, file]) => file.isEntry)[0];
  const routes = new Set(['/api/packages/rulesets/' + reference.id + '/' + reference.version, entry]);
  const workerRequests = [];
  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'GET' || req.headers.host !== '127.0.0.1:' + server.address().port) return res.writeHead(403).end();
      res.setHeader('Cache-Control', 'no-store');
      if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' })
        .end('<!doctype html><script type="module" src="' + driver + '"></script>');
      const file = files.get(req.url);
      if (file) return res.writeHead(200, { 'Content-Type': 'text/javascript' }).end(file.code || file.source);
      if (!routes.has(req.url)) return res.writeHead(404).end();
      const upstream = await fetch(origin + req.url, { redirect: 'error' });
      if (!upstream.ok) throw Error('Package unavailable');
      if (req.headers.referer?.includes('/world-validation-worker-')) workerRequests.push(req.url);
      res.writeHead(200, { 'Content-Type': upstream.headers.get('Content-Type') }).end(Buffer.from(await upstream.arrayBuffer()));
    } catch { res.writeHead(502).end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    await send('Page.navigate', { url: 'http://127.0.0.1:' + server.address().port + '/' });
    const result = await evaluate(`(async input => {
      for (let i = 0; i < 100 && !window.checkExport; ++i) await new Promise(r => setTimeout(r, 50));
      return window.checkExport(input);
    })(${JSON.stringify({ reference, state, mapPackage })})`);
    assert.deepEqual(new Set(workerRequests), routes, 'Worker must request both the rule receipt and fingerprinted entry');
    return result;
  } finally {
    await send('Page.navigate', { url: 'about:blank' });
    server.closeAllConnections();
    server.close();
  }
}

export async function checkInfiniteRoom({ resources, send, evaluate }) {
  const { id, version } = ruleset;
  const archive = await readFile(join(resources, 'bundled-rules', id + '-' + version + '.rpgrules'));
  const reference = { id, version, fingerprint: inspectRulesetArchive(archive).fingerprint };
  await withCardWorlds(async ({ activate, dir, snapshot }) => {
    const { origin, gmSecret } = await activate();
    const backups = join(dir, 'backups');
    const upgrades = (await readdir(backups)).filter(name => name.startsWith('upgrade-'));
    assert.equal(upgrades.length, 1);
    const before = await readFile(join(backups, upgrades[0], 'before', 'world.json'), 'utf8');
    assert.deepEqual(JSON.parse(before), JSON.parse(JSON.stringify(snapshot)));
    await send('Page.navigate', { url: origin + '/' });
    const exported = await evaluate('(' + exercise.toString() + ')(' + JSON.stringify({ gmSecret, reference }) + ')');
    const worker = await validateInChrome({ origin, send, evaluate, reference, ...exported });
    const restored = await (await activate()).gm.world();
    assert.equal(restored.schemaVersion, 4);
    assert.equal(restored.actors[0].system.currentFormId, 'a');
    assert.equal(restored.actors[0].system.runtime.resources.stamina.current, 7);
    const forms = restored.actors[0].system.forms;
    assert.deepEqual(forms.filter(f=>f.checks.skills.some(s=>s.id==='medicine')).map(f=>f.id), ['b']);
    console.log(JSON.stringify({ legacy: 'schema 2 / 1.0.0', ...reference, worker, restored: 'schema 4 / a / 7', backup: true }));
  }, { resources, seed });
}
