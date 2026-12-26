import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRulesetArchive, inspectRulesetArchive } from '../deployment/local-server/ruleset-manifest.mjs';
import { inspectContentPackage } from '../deployment/local-server/package-inspection.mjs';
import { packageContentFingerprint, writeMapArchiveFiles } from '../src/packages/map-archive.js';

const ruleset = { id: 'island', version: '2.0.0', title: '群岛' };
const entry = 'throw Error("preflight must never import me"); export default {}';
const archive = (metadata = {}, files = {}, source = entry) => buildRulesetArchive({ ruleset, metadata, files, entry: source });
const dependencies = [{ id: 'tide', version: '1.0.0', fingerprint: 'a'.repeat(64) }, { id: 'coral', version: '2.1' }];
const migrations = [{ from: '1.0.0', to: ruleset.version }];
const ui = 'assets/ui.json';
const resources = { 波浪: 'assets/波浪 图.svg', theme: 'assets/skin.css' };
const uiConfig = { tabs: [{ id: 'waves', label: '波浪', icon: '波浪' }], compact: true };
const metadata = { dependencies, migrations, ui, resources };
const files = { [ui]: JSON.stringify(uiConfig), [resources.波浪]: '<svg></svg>', [resources.theme]: '.wave { color: blue }' };

test('format 1 without extensions keeps its manifest and original immutable content fingerprint', () => {
  const bytes = archive();
  const inspected = inspectRulesetArchive(bytes);
  const original = JSON.parse(inspected.files.get('manifest.json'));
  assert.deepEqual(inspected.manifest, original);
  assert.equal(inspected.fingerprint, packageContentFingerprint(original, inspected.files));
  assert.equal(original.formatVersion, 1);
  assert.equal(original.apiVersion, 1);
  for (const name of ['dependencies', 'resources', 'migrations', 'ui']) assert.ok(!Object.hasOwn(original, name));
  for (const result of [inspected, inspectContentPackage('ruleset', bytes)]) {
    assert.deepEqual(result.dependencies, []);
    assert.deepEqual(result.resources, {});
    assert.deepEqual(result.migrations, []);
  }
  assert.equal(inspected.uiConfig, null);
  assert.equal(inspectContentPackage('ruleset', bytes).ui, null);
});

test('static inspection checks exact dependencies, resources, UI and migration declarations without running the entry', () => {
  const bytes = archive(metadata, files);
  const inspected = inspectRulesetArchive(bytes);
  const preview = inspectContentPackage('ruleset', bytes);
  for (const result of [inspected, preview]) {
    assert.deepEqual(result.dependencies, dependencies);
    assert.deepEqual(result.resources, resources);
    assert.deepEqual(result.migrations, migrations);
    assert.equal(result.fingerprint, inspected.fingerprint);
  }
  assert.equal(preview.ui, ui);
  assert.deepEqual(inspected.uiConfig, uiConfig);
  assert.ok(!Object.hasOwn(preview, 'uiConfig'));
  assert.equal(preview.compatibility.rulesetApiVersion, 1);
  for (const property of Object.keys(metadata)) {
    const other = { ...metadata };
    delete other[property];
    assert.notEqual(inspectRulesetArchive(archive(other, files)).fingerprint, inspected.fingerprint, property);
  }
  inspected.files.set(ui, Buffer.from('{}'));
  assert.throws(() => inspectRulesetArchive(writeMapArchiveFiles(inspected.files)), { code: 'ruleset_archive_corrupt' });
});

test('invalid, ambiguous and executable dependency or migration declarations fail closed', () => {
  const [first] = dependencies, [step] = migrations;
  for (const invalid of [null, {}, [null], [first, first], [{ id: ruleset.id, version: ruleset.version }],
    [{ id: first.id }], [{ version: first.version }], [{ ...first, optional: true }], [{ ...first, fingerprint: 'bad' }],
    ...['^1.2.3', '1.*', '1.x', '1.x.x', 'latest', '../1', 1].map(version => [{ ...first, version }])]) {
    assert.throws(() => archive({ dependencies: invalid }), JSON.stringify(invalid));
  }
  for (const invalid of [null, {}, [null], [step, step], [{ from: '1', to: '1' }], [{ from: '*' }], [{ from: '1' }],
    [{ ...step, script: 'entry.mjs' }], [{ ...step, run: 'import("remote")' }]]) {
    assert.throws(() => archive({ migrations: invalid }), JSON.stringify(invalid));
  }
});

test('resources and UI must use registered static files and safe, finite JSON objects', () => {
  for (const invalid of [null, [], { '': ui }, { 'bad/name': ui }, { icon: 'assets/missing.svg' }, { icon: '../theme.css' },
    { icon: 'manifest.json' }, { icon: 'entry.mjs' }, { icon: 'https://example.invalid/image.gif' }]) {
    assert.throws(() => archive({ resources: invalid }, files), JSON.stringify(invalid));
  }
  for (const invalid of [null, {}, resources.波浪, 'assets/missing.json', 'entry.mjs', 'manifest.json']) {
    assert.throws(() => archive({ ui: invalid }, files), JSON.stringify(invalid));
  }
  for (const invalid of ['[]', 'null', '{', '{"__proto__":{}}', '{"tabs":[{"constructor":{}}]}', '{"n":1e999}',
    '{"tabs":[{"onClick":"go()"}]}', '{"script":"entry.mjs"}', '{"code":"go()"}', '{"permissions":"gm"}',
    '{"label":"<script>alert(0)</script>"}',
    '{"label":"<img src=x onerror=go()>"}', '{"href":"javascript:go()"}', Buffer.from([0xff])]) {
    assert.throws(() => archive({ ui }, { [ui]: invalid }));
  }
  assert.throws(() => archive({}, { 'assets/vector.SVG': '<svg><script></script></svg>' }), { code: 'map_archive_svg_unsafe' });
});

test('preflight parses relative ESM edges, literal lazy imports and re-exports in every declared module', () => {
  const source = [
    'import { info } from "./modules/data.mjs";',
    'export * from "./modules/nested/view.mjs";',
    'export const load = () => import("./modules/data.mjs");',
    'export const alt = () => import(`./modules/data.mjs`);',
    'const text = "import(\'unavailable\')"; // import "../example.mjs"',
    'const pattern = /import\\(.*\\)/; const origin = import.meta.url;',
    entry,
  ].join('\n');
  const modules = {
    'modules/data.mjs': 'export const info = {};',
    'modules/nested/view.mjs': 'export { info } from "../data.mjs";',
  };
  assert.doesNotThrow(() => archive({}, modules, source));
  for (const invalid of [
    'import "./modules/missing.mjs"', 'export * from "../entry.mjs"', 'export { x } from "file:///x.mjs"',
    'import "node:fs"', 'import "pkg"', 'import "https://example.invalid/r.mjs"', 'import("/entry.mjs")',
    'import(/* lazy */ "./modules/data.mjs?version=2")', 'import("//example.invalid/x.mjs")',
    'import("data:text/javascript,export default {}")', 'import("./%2e%2e/x.mjs")', 'import("./modules/data.mjs#x")',
    'import(name)', 'import("./modules/" + id)', 'import(`./modules/${id}.mjs`)',
    'function f() { return `lazy: ${import("not-local")}`; }', 'export function {',
  ]) {
    assert.throws(() => archive({}, modules, invalid), { code: 'ruleset_module_invalid' }, invalid);
  }
  assert.throws(() => archive({}, { ...modules, 'modules/unused.mjs': 'import "../../outside.mjs"' }, source),
    { code: 'ruleset_module_invalid' });
});
