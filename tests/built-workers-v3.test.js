import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { build } from 'vite';
import { computeFogExplorationAsync } from '../src/vision/fog.js';
import { computeFogExplorationDeltaAsync } from '../src/vision/exploration-delta.js';
import { computeVisibilityRows } from '../src/vision/visibility.js';
import { normalizeVisionOccluder } from '../src/spatial/kernel.js';
import { stripUnusedLeafletRasterCss } from '../vite.config.js';
import { verifyCityClient } from '../scripts/verify-city-client.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const bridge = `const {parentPort,workerData}=require('node:worker_threads');
  globalThis.self={postMessage:data=>parentPort.postMessage(data)};
  (async()=>{const context=await import(workerData.recipeSource);
    const recipe=context.currentWorldValidationRecipe();
    await import(workerData.url);
    parentPort.on('message',data=>Promise.resolve(self.onmessage({data})).catch(error=>{throw error}));
    parentPort.postMessage({ready:true,recipe,unchanged:context.currentWorldValidationRecipe()===recipe});})();`;

function receive(worker, message = undefined) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('Compiled Worker response timed out')), 10000);
    const onMessage = value => finish(null, value), onError = error => finish(error);
    function finish(error, value) {
      clearTimeout(timer); worker.off('message', onMessage); worker.off('error', onError);
      if (error) reject(error); else resolve(value);
    }
    worker.once('message', onMessage); worker.once('error', onError);
    if (message !== undefined) worker.postMessage(message);
  });
}

test('hosted Worker uses pure modules, executes without DOM, and retains vision behavior', async t => {
  const output = await mkdtemp(path.join(tmpdir(), 'rpgmap-worker-bundle-'));
  assert.equal(path.dirname(output), path.resolve(tmpdir()));
  assert.ok(path.basename(output).startsWith('rpgmap-worker-bundle-'));
  t.after(() => rm(output, { recursive: true, force: true }));
  function inspectMovementBundle() {
    return {
      name: 'verify-movement-authority-boundary',
      generateBundle(_, bundle) {
        const chunks = Object.values(bundle).filter(item => item.type === 'chunk');
        const sources = chunks.flatMap(chunk => Object.keys(chunk.modules || {})).map(id => id.replaceAll('\\', '/'));
        const nonDice3dSources = chunks
          .filter(chunk => chunk.name !== 'dice-3d-engine')
          .flatMap(chunk => Object.keys(chunk.modules || {}))
          .map(id => id.replaceAll('\\', '/'));
        assert.ok(sources.some(id => id.endsWith('/src/movement/token-runtime.js')), 'movement must ship in the hosted runtime');
        assert.ok(sources.some(id => id.includes('/node_modules/leaflet/')), 'hosted client must include the 2D map');
        assert.deepEqual(sources.filter(id => /\/maps\/lanzhou-25d\/|\/map-25d-switcher\.js$/.test(id)), [],
          'the hosted client may not include the retired renderer');
        assert.deepEqual(nonDice3dSources.filter(id => /\/node_modules\/(?:three|cannon-es)\//.test(id)), [],
          'three and cannon-es must stay isolated inside the async dice-3d-engine chunk');
        assert.equal(sources.some(id => id.endsWith('/src/movement/legacy-writes.js')), false,
          'production never loads the legacy snapshot writer');
      },
    };
  }
  await build({ root, configFile: path.join(root, 'vite.config.js'), logLevel: 'silent', plugins: [inspectMovementBundle()], build: { outDir: output } });
  await verifyCityClient(output);
  const manifest = JSON.parse(await readFile(path.join(output, '.vite/manifest.json'), 'utf8'));
  const hostData = Object.values(manifest).find(entry => entry.file.startsWith('assets/rules-catalogues-'));
  const tables = JSON.parse(await readFile(path.join(output,hostData.file),'utf8'));
  assert.deepEqual(Object.keys(tables),['SEMANTIC_ICON_MAP']);
  assert.deepEqual(tables.SEMANTIC_ICON_MAP,(await import('../src/ui/icon-catalog.js')).SEMANTIC_ICON_MAP);
  const sprite = Object.values(manifest).find(entry => entry.file.startsWith('assets/controls-'))?.file;
  assert.ok(sprite, 'the built controls must share an SVG sprite');
  const svg = await readFile(path.join(output, sprite), 'utf8');
  assert.match(svg, /<symbol id="Eye"[^>]*><path/);
  assert.match(svg, /<symbol id="CircleDot"/);
  const shaders = Object.values(manifest).find(entry => entry.file.startsWith('assets/dice-shaders-'))?.file;
  assert.ok(shaders);
  const chunks = JSON.parse(await readFile(path.join(output, shaders), 'utf8'));
  assert.ok(chunks.length > 100 && chunks.every(s => typeof s === 'string' && s.length));
  const diceFile = Object.values(manifest).find(entry => entry.name === 'dice-3d-engine').file;
  assert.ok((await readFile(path.join(output, diceFile), 'utf8')).includes(path.basename(shaders)));
  const common = Object.entries(manifest).find(([, entry]) => entry.name === 'worker-runtime-core');
  assert.ok(common, 'both realms must refer to one emitted pure runtime file');
  const staticRecords = (key, recordsManifest = manifest) => {
    const records = new Map();
    function visit(next) {
      if (records.has(next)) return;
      const record = recordsManifest[next]; assert.ok(record, `Missing dependency ${next}`);
      records.set(next, record); for (const imported of record.imports || []) visit(imported);
    }
    visit(key); return records;
  };
  for (const key of ['src/app/desktop-setup.js','src/runtime/hosted-map-runtime.js',
    'src/ui/portal-controls.js','src/ui/floor-controls.js']) {
    const eager = [...staticRecords(key).values()].map(entry => entry.name);
    const lazy = ['dice-3d-engine','lazy-runtime-tools','compendium-browser','rule-card-editor','card-reader','compendium-items'];
    if (key.includes('desktop-setup')) lazy.push('map-runtime-core','worker-runtime-core','map-editor','map-geometry');
    for (const name of lazy) {
      assert.ok(Object.values(manifest).some(entry => entry.name === name), 'missing chunk ' + name);
      assert.ok(!eager.includes(name), key + ' must not statically load ' + name);
    }
  }
  const editorKey = Object.keys(manifest).find(key => manifest[key].name === 'map-editor' && manifest[key].file.endsWith('.js'));
  const editor = [...staticRecords(editorKey).values()].map(e => e.name);
  assert.ok(editor.includes('map-geometry'));
  assert.ok(editor.includes('map-field-tools'));
  const importer = [...staticRecords('src/actions/ui/json-import.js').values()].map(e=>e.name);
  assert.ok(importer.includes('card-reader') && importer.includes('compendium-items'));
  for (const name of ['worker-runtime-core','map-runtime-core','lazy-runtime-tools']) {
    assert.ok(!editor.includes(name), 'editor should not boot ' + name);
  }
  assert.equal(manifest['src/app/world-validation-worker.js'], undefined, 'server-hosted persistence must not carry the offline save Worker');
  for (const key of ['src/vision/worker.js']) {
    const records = staticRecords(key);
    assert.ok(records.has(common[0]), 'each Worker must use the same pure runtime');
    for (const [dependency, record] of records) {
      assert.notEqual(dependency, 'index.html');
      assert.notEqual(record.name, 'map-runtime-core');
      assert.notEqual(record.name, 'desktop-setup');
      assert.equal((record.css || []).length, 0);
    }
  }
  for (const [, record] of staticRecords('index.html')) {
    assert.notEqual(record.name, 'worker-runtime-core', 'initial page must not load computation');
    assert.notEqual(record.name, 'map-runtime-core', 'initial page must not load game UI');
  }

  const entryCss = async key => {
    const files = [...new Set([...staticRecords(key).values()].flatMap(entry => entry.css || []))];
    return (await Promise.all(files.map(file => readFile(path.join(output, file), 'utf8')))).join('\n');
  };
  const setupKey = manifest['index.html'].dynamicImports.find(key => manifest[key].name === 'desktop-setup');
  assert.ok(setupKey, 'setup must be reachable from the initial page');
  assert.ok((await entryCss(setupKey)).includes('.setup-page'), 'the actual setup entry must load its layout');
  const css = await entryCss('src/runtime/hosted-map-runtime.js');
  for (const selector of ['.leaflet-tooltip', '.leaflet-control-zoom', '.leaflet-marker-icon']) {
    assert.ok(css.includes(selector), `Active UI style ${selector} was removed`);
  }
  assert.ok(!css.includes('.leaflet-popup-content'), 'unused Leaflet popup CSS must not ship');

  async function start(key, directory = output, recordsManifest = manifest) {
    const worker = new Worker(bridge, { eval: true, workerData: { url: pathToFileURL(path.join(directory, recordsManifest[key].file)).href,
      recipeSource: new URL('../src/app/world-validation-context.js', import.meta.url).href } });
    t.after(() => worker.terminate());
    const ready = await receive(worker); assert.equal(ready.ready, true);
    assert.equal(ready.unchanged, true, 'compiled modules must not change platform authority tables');
    assert.ok(ready.recipe);
    // Node's test runner installs a different Error.prepareStackTrace table.
    // Use the unmodified realm's source recipe to compare compiled behavior.
    return { worker, recipe: ready.recipe };
  }

  const { worker: vision } = await start('src/vision/worker.js');
  const map = { width: 100, height: 80, metersPerUnit: 1 };
  const occluders = [normalizeVisionOccluder({ id: 'wall', polygon: [[25, 0], [27, 0], [27, 80], [25, 80]], blockingHeightMeters: 4 })];
  const input = { map, occluders, lights: [], partyId: 'party', lineOfSightEnabled: true,
    payload: { x: 10, y: 35, radiusMeters: 35, elevationMeters: 1 } };
  const first = await receive(vision, { id: 1, input });
  assert.equal(first.error, undefined);
  assert.deepEqual(first.result, await computeFogExplorationAsync(input));
  const source = { x: 10, y: 35, elevationMeters: 1, rangeMeters: 35, preciseRangeMeters: 35, vagueRangeMeters: 40 };
  const visible = await receive(vision, { id: 2, input: { kind: 'visibility', source, ignoresOcclusion: false, continuous: true } });
  assert.equal(visible.error, undefined);
  assert.deepEqual(visible.result, computeVisibilityRows({ map, occluders, lights: [], source, ignoresOcclusion: false, continuous: true }));
  const deltaInput = { ...input, explorationDelta: true, exploredRows: first.result.exploredByParty.party.rows,
    payload: { ...input.payload, radiusMeters: 40 } };
  const delta = await receive(vision, { id: 3, input: deltaInput });
  assert.equal(delta.error, undefined);
  assert.deepEqual(delta.result, await computeFogExplorationDeltaAsync(deltaInput));
});

test('optional Leaflet styles are retained automatically when their controls are used', async t => {
  const source = await mkdtemp(path.join(tmpdir(), 'rpgmap-css-guard-'));
  assert.equal(path.dirname(source), path.resolve(tmpdir()));
  assert.ok(path.basename(source).startsWith('rpgmap-css-guard-'));
  t.after(() => rm(source, { recursive: true, force: true }));
  const cssPath = path.join(root, 'node_modules/leaflet/dist/leaflet.css');
  const css = await readFile(cssPath, 'utf8');
  const plugin = stripUnusedLeafletRasterCss({ sourceDirectory: source });
  const transformed = () => plugin.transform.handler(css, cssPath).code;
  await writeFile(path.join(source, 'app.js'), 'L.map(element, {attributionControl: false}); L.tooltip();');
  plugin.buildStart();
  const without = transformed();
  for (const selector of ['.leaflet-tooltip', '.leaflet-control-zoom', '.leaflet-marker-icon']) {
    assert.ok(without.includes(selector), `Active selector ${selector} must survive`);
  }
  for (const selector of ['.leaflet-popup-content', '.leaflet-control-layers', '.leaflet-control-scale', '.leaflet-control-attribution', '.leaflet-default-icon-path']) {
    assert.equal(without.includes(selector), false);
  }
  await writeFile(path.join(source, 'app.js'), `L.map(element, {attributionControl: true});
    L.popup().openOn(map); L.control.layers().addTo(map); L.control.scale().addTo(map); L.marker([1,2]).addTo(map);`);
  plugin.buildStart();
  const withControls = transformed();
  for (const selector of ['.leaflet-popup-content', '.leaflet-control-layers', '.leaflet-control-scale', '.leaflet-control-attribution', '.leaflet-default-icon-path']) {
    assert.ok(withControls.includes(selector), `Newly used ${selector} must keep its styles`);
  }
  assert.notEqual(withControls, without, 'control changes must change CSS before content hashing');
  const customPng = 'p{background-image:url(data:image/png;base64,aGVsbG8=)}';
  assert.equal(plugin.generateBundle, undefined, 'application PNG backgrounds must not be deleted after CSS hashing');
  assert.equal(plugin.transform.handler(customPng, path.join(source, 'application.css')), undefined);
});
