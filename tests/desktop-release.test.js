import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { after, test } from 'node:test';
import { mkdtemp, mkdir, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assembleDesktopRelease, assertChecksumManifest, assertReleaseIdentity, releaseFiles, verifyDesktopRelease,
  LANZHOU_FINGERPRINT } from '../scripts/desktop-release.mjs';
import { buildMapArchive, inspectMapArchive, writeMapArchiveFiles } from '../src/packages/map-archive.js';
import { releaseMapFor, releaseMapsFor } from '../scripts/release-map.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const temporary = await mkdtemp(path.join(tmpdir(), 'rpgmap-desktop-release-'));
after(async () => {
  if (path.dirname(temporary) !== path.resolve(tmpdir()) || !path.basename(temporary).startsWith('rpgmap-desktop-release-')) throw new Error('Unexpected temporary directory');
  await rm(temporary, { recursive: true, force: true });
});
execFileSync(process.execPath, ['scripts/export-map-packages.mjs', '--all-bundled', '--map-version', '1.2.0', '--out', path.join(temporary, 'export')], { cwd: root, windowsHide: true, stdio: 'pipe' });
const mapBytes = await readFile(path.join(temporary, 'export', '北宋兰州城-1.2.0.rpgmap'));
const extraBundledBytes = new Map();
for (const entry of releaseMapsFor('3.7.0').slice(1)) {
  extraBundledBytes.set(entry.filename, await readFile(path.join(temporary, 'export', entry.localized)));
}
let sequence = 0;

async function fixture(version = '3.7.0', mapContent = mapBytes) {
  const directory = path.join(temporary, String(++sequence));
  const stage = path.join(directory, 'stage');
  const commit = sourceCommit;
  const source = { app: 'RPGmap', version, releaseTag: `v${version}`, commit, sourceDirty: false,
    worldSchema: 4, operationSchema: 4, statusSchema: 4, accessSchema: 4, occlusionSchema: 1, mapArchiveFormat: 1 };
  const versionParts = /^(\d+)\.(\d+)\.(\d+)/.exec(String(version || ''));
  const vMaj = Number(versionParts?.[1] || 0), vMin = Number(versionParts?.[2] || 0), vPat = Number(versionParts?.[3] || 0);
  const requiresMcp = Boolean(versionParts) && (vMaj > 3 || (vMaj === 3 && vMin >= 2));
  const requiresCompendium = Boolean(versionParts) && (vMaj > 3 || (vMaj === 3 && (vMin > 6 || (vMin === 6 && vPat >= 1))));
  const bundledFilename = releaseMapFor(version).filename;
  const sources = {
    'application/desktop/main.cjs': "'use strict';",
    'application/desktop/preload.cjs': "'use strict';",
    'application/desktop/runtime-paths.cjs': "'use strict';",
    'application/package.json': JSON.stringify({ version, main: 'desktop/main.cjs' }),
    'resources/app/index.html': '<!doctype html><html></html>',
    'resources/server/server.mjs': 'export const server = true;',
    'resources/server/exploration-worker.mjs': 'export const worker = true;',
    'resources/server/VERSION.json': JSON.stringify(source),
    ...(requiresMcp ? {
      'resources/mcp/package.json': JSON.stringify({ name: 'rpgmap-mcp', version: '1.0.0', type: 'module' }),
      'resources/mcp/index.mjs': 'export const mcp = true;',
      'resources/mcp/README.md': '# rpgmap-mcp\n',
      'resources/mcp/src/runtime.mjs': 'export const runtime = true;',
      'resources/mcp/src/http-handler.mjs': 'export const handler = true;',
      'resources/mcp/src/stdio.mjs': 'export const stdio = true;',
    } : {}),
    ...(requiresCompendium ? {
      'resources/bundled-compendium/pf1e/classes.json': '[]',
      'resources/bundled-compendium/pf1e/archetypes.json': '[]',
      'resources/bundled-compendium/pf1e/spells.json': '[]',
      'resources/bundled-compendium/pf1e/actions.json': '[]',
      'resources/bundled-compendium/pf1e/items.json': '[]',
      'resources/bundled-compendium/pf1e/features.json': '[]',
      'resources/bundled-compendium/pf1e/actors.json': '[]',
      'resources/bundled-compendium/pf1e/monsters.json': '[]',
      'resources/bundled-compendium/infinite-horror/actions.json': '[]',
    } : {}),
    [`resources/bundled-maps/${bundledFilename}`]: mapContent,
    ...Object.fromEntries(releaseMapsFor(version).slice(1).map(entry => [
      `resources/bundled-maps/${entry.filename}`,
      extraBundledBytes.get(entry.filename),
    ])),
  };
  const files = {};
  for (const [name, content] of Object.entries(sources).sort()) {
    const bytes = Buffer.isBuffer(content) ? content : Buffer.from(content);
    await mkdir(path.dirname(path.join(stage, name)), { recursive: true });
    await writeFile(path.join(stage, name), bytes);
    files[name] = { bytes: bytes.length, sha256: hash(bytes) };
  }
  const manifest = Buffer.from(JSON.stringify({ format: 1, appId: 'org.rpgmap.desktop', version,
    source, files }));
  await writeFile(path.join(stage, 'INSTALL-MANIFEST.json'), manifest);
  const installer = path.join(directory, 'installer.exe');
  const instructions = path.join(directory, 'instructions.md'), receipt = path.join(directory, 'build.json');
  const installerBytes = Buffer.from('test installer identity');
  const build = { schemaVersion: 1, version, sourceCommit: commit, sourceDirty: false,
    installer: { file: `RPGmap-Setup-${version}.exe`, bytes: installerBytes.length, sha256: hash(installerBytes) },
    stage: { version, sourceCommit: commit, sourceDirty: false, verified: true, installManifestSha256: hash(manifest) },
    checks: { desktopStage: 'passed', desktopInstallation: 'passed' } };
  await Promise.all([writeFile(installer, installerBytes), writeFile(instructions, `# RPGmap v${version}\n安装后开箱即用。\n`),
    writeFile(receipt, JSON.stringify(build))]);
  return { directory, installer, instructions, receipt, stage, version, commit,
    bundledMapPath: path.join(stage, 'resources', 'bundled-maps', bundledFilename),
    output: path.join(directory, 'delivery'), frozenReceipt: path.join(directory, 'freeze.json'), build };
}
const verify = f => verifyDesktopRelease({ ...f, directory: f.output, receipt: f.frozenReceipt });

test('the desktop release-map CLI and verifier agree on pinned packages and reject unknown versions', () => {
  for (const appVersion of ['3.1.0', '3.1.0-rc.2', '3.2.0', '3.2.0-rc.1', '3.3.0', '3.3.0-rc.1']) {
    const output = execFileSync(process.execPath, ['scripts/release-map.mjs', appVersion], { cwd: root, windowsHide: true, encoding: 'utf8' });
    assert.deepEqual(JSON.parse(output), releaseMapFor(appVersion));
  }
  for (const unknown of ['3.0.0', '3.1.1', '3.2.1', '3.3.1']) {
    assert.throws(() => releaseMapFor(unknown), /未登记/);
  }
  assert.equal(releaseMapsFor('3.6.1').length, 1);
  assert.equal(releaseMapsFor('3.6.1')[0].filename, 'Lanzhou-1.1.5.rpgmap');
  assert.equal(releaseMapsFor('3.7.0').length, 5);
  assert.deepEqual(releaseMapsFor('3.7.0').map(item => item.filename), [
    'Lanzhou-1.2.0.rpgmap',
    'FrontierTavernInn-1.0.1.rpgmap',
    'ForestAmbushBridge-1.0.1.rpgmap',
    'AncientRuinsCamp-1.0.1.rpgmap',
    'CaveEntranceDungeon-1.0.1.rpgmap',
  ]);
});

test('3.7.0 freezes three official files and records bundled Lanzhou 1.2.0 from stage', async () => {
  const map = releaseMapFor('3.7.0');
  const dest = path.join(temporary, 'city-export-370');
  execFileSync(process.execPath, ['scripts/export-map-packages.mjs', '--out', dest, '--map-version', map.version], { cwd: root, windowsHide: true, stdio: 'pipe' });
  const f = await fixture('3.7.0', await readFile(path.join(dest, map.localized)));
  const receipt = await assembleDesktopRelease(f);
  assert.equal(receipt.bundledMap.version, '1.2.0');
  assert.equal(receipt.bundledMap.fingerprint, map.fingerprint);
  assert.equal(receipt.bundledMaps.length, 5);
  assert.deepEqual((await readdir(f.output)).sort(), ['README.md', 'RPGmap-Setup-3.7.0.exe', 'SHA256SUMS.txt']);
  assert.deepEqual(await verify(f), receipt);
});

test('the assembler rejects a wrong bundled map version inside stage', async () => {
  const map = releaseMapFor('3.7.0');
  assert.equal(map.localized, '北宋兰州城-1.2.0.rpgmap');
  const inspected = inspectMapArchive(mapBytes);
  const wrongArchive = buildMapArchive({
    data: { ...structuredClone(inspected.data), version: '1.1.2' },
    svg: inspected.svg,
    assets: new Map([...inspected.files].filter(([name]) => !['manifest.json', 'map.json', 'map.svg'].includes(name))),
    metadata: { sourceCommit },
  });
  const wrongVersion = await fixture('3.7.0', wrongArchive);
  await assert.rejects(assembleDesktopRelease(wrongVersion), /地图身份/);
});

test('the official assembler freezes exactly three files and checksums cover the other two', async () => {
  const f = await fixture();
  const result = await assembleDesktopRelease(f);
  assert.deepEqual((await readdir(f.output)).sort(), ['README.md', 'RPGmap-Setup-3.7.0.exe', 'SHA256SUMS.txt']);
  assert.equal(result.bundledMap.fingerprint, releaseMapFor('3.7.0').fingerprint);
  assert.equal(LANZHOU_FINGERPRINT, '6b4c7c7fe7bf2a09fcb4d2ab147c3046f70c1b5ec47ae07f3b8ff07f324a78b3');
  assert.equal(result.sourceCommit, sourceCommit);
  assert.deepEqual(await verify(f), result);
  const checksums = await readFile(path.join(f.output, 'SHA256SUMS.txt'), 'utf8');
  assert.equal(checksums.trim().split('\n').length, 2);
  for (const filename of ['README.md', 'RPGmap-Setup-3.7.0.exe']) {
    assert.ok(checksums.includes(`${hash(await readFile(path.join(f.output, filename)))} *${filename}\n`));
  }
});

test('release verification rejects byte replacement, additional assets and forged checksum entries', async () => {
  const f = await fixture(); await assembleDesktopRelease(f);
  const original = await readFile(path.join(f.output, 'README.md'));
  await writeFile(path.join(f.output, 'README.md'), 'substituted instructions');
  await assert.rejects(verify(f), /交付文件已变化/);
  await writeFile(path.join(f.output, 'README.md'), original);
  await writeFile(path.join(f.output, '验收报告.md'), 'not a release asset');
  await assert.rejects(verify(f), /恰好为三个/);
  const records = { 'a.exe': { sha256: 'a'.repeat(64) }, 'README.md': { sha256: 'c'.repeat(64) } };
  assert.throws(() => assertChecksumManifest(`${'a'.repeat(64)} *../a.exe\n`, records), /格式无效/);
  assert.throws(() => assertChecksumManifest(`${'a'.repeat(64)} *a.exe\n${'a'.repeat(64)} *a.exe\n`, records), /文件重复/);
  assert.throws(() => assertChecksumManifest(`${'a'.repeat(64)} *a.exe\n`, records), /另外两个/);
});

test('a clean source identity and verified installation are mandatory, with no cross-version receipt reuse', async () => {
  const f = await fixture();
  for (const change of [b => b.sourceDirty = true, b => b.sourceCommit = 'a'.repeat(40), b => b.version = '3.3.1',
    b => b.stage.sourceDirty = true, b => b.checks.desktopInstallation = 'failed', b => b.installer.file = '../installer.exe']) {
    const modified = structuredClone(f.build); change(modified);
    assert.throws(() => assertReleaseIdentity(modified, f), /不匹配|无效|缺少/);
  }
  assert.throws(() => releaseFiles('3.0.0/../../bad'), /应用版本/);
  await writeFile(f.installer, 'different executable');
  await assert.rejects(assembleDesktopRelease(f), /安装器与构建收据不匹配/);
});

test('bundled stage map cannot substitute another source commit or a second map version', async () => {
  const inspected = inspectMapArchive(mapBytes);
  for (const mutate of [m => m.sourceCommit = 'a'.repeat(40), m => m.version = '2.0.0']) {
    const files = new Map(inspected.files), manifest = structuredClone(inspected.manifest); mutate(manifest);
    files.set('manifest.json', Buffer.from(JSON.stringify(manifest)));
    const f = await fixture('3.7.0', writeMapArchiveFiles(files));
    await assert.rejects(assembleDesktopRelease(f), /地图身份|Map identity|version|版本/);
  }
});

test('stage mutation and old files in an assembly directory prevent publication', async () => {
  const f = await fixture();
  await writeFile(path.join(f.stage, 'resources/server/server.mjs'), 'changed code');
  await assert.rejects(assembleDesktopRelease(f), /文件校验失败/);
  const f2 = await fixture();
  await assembleDesktopRelease(f2);
  await writeFile(f2.bundledMapPath, 'tampered archive');
  await assert.rejects(verify(f2), /文件校验失败/);
  const g = await fixture(); await mkdir(g.output); await writeFile(path.join(g.output, 'old.zip'), 'legacy');
  await assert.rejects(assembleDesktopRelease(g), /汇总目录必须为空/);
  assert.deepEqual(await readdir(g.output), ['old.zip']);
});

test('a receipt cannot be added as a fourth asset and symbolic-link assets are rejected', async t => {
  const f = await fixture();
  await assert.rejects(assembleDesktopRelease({ ...f, frozenReceipt: path.join(f.output, 'receipt.json') }), /第四个/);
  await assembleDesktopRelease(f);
  const target = path.join(f.output, 'README.md');
  await rm(target);
  try { await symlink(f.instructions, target, 'file'); } catch (error) {
    if (['EPERM', 'EACCES'].includes(error.code)) { t.diagnostic('OS does not allow file symlinks; path and allowlist cases still exercised.'); return; }
    throw error;
  }
  await assert.rejects(verify(f), /链接/);
});
