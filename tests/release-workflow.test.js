import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildTestManifest } from '../scripts/desktop-test-manifest.mjs';

const candidate = readFileSync(new URL('../.github/workflows/desktop-candidate.yml', import.meta.url), 'utf8');
const publish = readFileSync(new URL('../.github/workflows/publish-desktop-release.yml', import.meta.url), 'utf8');
const workflows = readdirSync(new URL('../.github/workflows/', import.meta.url));
const upgradeDriver = readFileSync(new URL('../scripts/desktop-release-acceptance.ps1', import.meta.url), 'utf8');

test('main and pull requests build the Windows desktop candidate with the locked toolchain and existing gates', () => {
  assert.match(candidate, /pull_request:\s*\n\s*branches: \[main, develop\/v4\.0\.0\]/);
  assert.match(candidate, /Retain the isolated Windows preview\s+if: github.base_ref == 'develop\/v4\.0\.0'/);
  assert.match(candidate, /windows-upgrade:\s+if: github.base_ref != 'develop\/v4\.0\.0'/);
  assert.match(candidate, /push:\s*\n\s*branches: \[main\]/);
  assert.match(candidate, /runs-on: windows-latest/);
  for (const workflow of [candidate, publish]) {
    assert.match(workflow, /node-version: '24\.19\.0'/);
    assert.match(workflow, /npm install --global npm@11\.17\.0/);
  }
  for (const command of ['npm ci --no-audit --no-fund', 'npm test', 'npm run test:mcp', 'npm run build', 'npm run check:bundle',
    'npm run package:desktop', 'npm run check:desktop',
    'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ./tests/desktop-test.ps1',
    'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ./tests/desktop-test-cleanup.ps1',
  ]) assert.ok(candidate.includes(command), command);
  assert.doesNotMatch(candidate, /npm run export:maps|--map=/);
  assert.equal((candidate.match(/npm audit --registry=https:\/\/registry\.npmjs\.org/g) || []).length, 2);
  assert.match(candidate, /desktop-release\.mjs assemble/);
  assert.match(candidate, /npm run check:desktop -- --installed=artifact\/desktop\/win-unpacked[\s\S]*npm run test:mcp:e2e -- --packaged[\s\S]*path: artifact\/mcp-acceptance\/packaged\.json[\s\S]*desktop-release\.mjs assemble/);
  assert.match(candidate, /--receipt=artifact\/desktop-build-receipt\.json/);
  assert.match(candidate, /artifact\/frozen\//);
  assert.match(candidate, /artifact\/desktop-stage\//);
  assert.match(candidate, /desktop-installer-smoke\.ps1 -Installer/);
  assert.match(candidate, /desktop-browser-smoke\.mjs --affiliation-audit --expected-source=/);
  assert.match(candidate, /desktop-browser-smoke\.mjs --slab-drop-audit --expected-source=/);
  assert.match(candidate, /desktop-smoke\/evidence\/desktop-slab-drop\.json/);
  assert.match(candidate, /desktop-smoke\/evidence\/desktop-affiliation-audit\.json/);
  assert.match(candidate, /RPGMAP_SMOKE_EXPECTED_SOURCE_COMMIT: \$\{\{ github\.sha \}\}/);
  assert.match(candidate, /node scripts\/vision-mask-raster-check\.mjs/);
  assert.match(candidate, /RPGMAP_BENCHMARK_TMPDIR: \/dev\/shm/);
  assert.match(candidate, /npm run benchmark:lan -- --assert/);
  assert.match(candidate, /benchmark:lan -- --assert --package=candidate\/desktop-stage\/resources --output=artifact\/backend-local-gm\.json/);
  assert.doesNotMatch(candidate, /occlusion-lan-benchmark\.mjs|--multiplayer|continue-on-error/);
  assert.doesNotMatch(candidate, /gh release|contents: write|package:local-server|RPGmap-v\*\.zip/);
});

test('fresh Windows runners exercise all six upgrade paths against the exact frozen candidate', () => {
  const upgrade = candidate.split('\n  windows-upgrade:')[1]?.split('\n  backend-gates:')[0];
  assert.ok(upgrade);
  for (const required of [
    'needs: desktop-candidate', 'runs-on: windows-latest', 'fail-fast: false',
    "previous: '3.7.0'", 'c4c71f27a9f3c764ac83071e61cc0a06ccda4342',
    "previous: '3.8.0'", 'c1313deb3b65835a11075a78fc25df5c0bb184e0',
    "previous: '3.8.1'", '54b53bb7a5ba4b7dd97869bac6cc8482a02f2732',
    "previous: '3.8.2'", 'be2c7796240c5392a09785ba50c12daeeb143c85',
    'ef63ceb2ab518771bb44c121c1bbc6c39936fc8fbb80d1ea5e60214eae659c6b',
    "previous: '4.0.0'", '63e415476b13ccae240f43077b5f52e594629025',
    'RPGmap-Setup-4.0.0.exe', '1983acce88d582f49b16e0486e501336ad0d123720173a66260a1f6b05948015',
    "previous: '4.0.1'", '5dbfb2de3263793be0bfea022940250a076b96df',
    'RPGmap-Setup-4.0.1.exe', '7216d5e7df859e461fece37900780a8e205004a9009d7e285bf0bdc4425f533c',
    'actions/download-artifact@', 'name: RPGmap-desktop-${{ github.sha }}',
    'desktop-release.mjs verify', '--stage=candidate/desktop-stage',
    'ref: ${{ matrix.commit }}', 'working-directory: previous', 'RPGMAP_SOURCE_COMMIT: ${{ matrix.commit }}',
    'previous/artifact/desktop-build-receipt.json', 'previous/artifact/desktop/RPGmap-Setup-3.7.0.exe',
    'https://github.com/Xlking152/RPGmap/releases/download/v${{ matrix.previous }}/RPGmap-Setup-${{ matrix.previous }}.exe',
    '4b699cb08842fc006e31986997b10efb6fa47a141579ddad238759955bba0c61',
    '22c16db4f26b16e37d263d0ac7932186905f2e5410b4979716fcb029f827d074',
    'ExpectedInstallerSha256 = $candidate.build.installer.sha256', 'ExpectedSourceCommit = $env:GITHUB_SHA',
    "CandidateStage = 'candidate/desktop-stage'",
    'PreviousInstallerSha256 = $previousHash', 'PreviousSourceCommit = $env:PREVIOUS_COMMIT',
    'desktop-release-acceptance.ps1 @upgrade', 'RPGmap-upgrade-${{ matrix.previous }}-${{ github.sha }}',
  ]) assert.ok(upgrade.includes(required), required);
  assert.doesNotMatch(upgrade, /github\.event\.(?:before|head_commit)/);
  assert.equal(upgrade.match(/npm run package:desktop/g)?.length, 1);
  const upload = upgrade.split('uses: actions/upload-artifact@')[1];
  assert.match(upload, /path: artifact\/desktop-smoke\/evidence\/upgrade-summary\.json/);
  assert.doesNotMatch(upload, /UserData|\.log|desktop-release-acceptance\.json|\.png/);
  assert.match(upgradeDriver, /if \(\$LegacyDirectory\) \{\s*if \(-not \$UnpackedExecutable\)/);
  assert.match(upgradeDriver, /Assert-FileHash \$PreviousInstaller \$PreviousInstallerSha256[\s\S]*Install-IntoTestDirectory \$PreviousInstaller/);
  assert.match(upgradeDriver, /Install-IntoTestDirectory \$Installer[\s\S]*verify-desktop-package\.mjs "--stage=\$CandidateStage" "--installed=\$installDirectory"[\s\S]*Assert-FixtureHashes \$fixtureHashes/);
  assert.match(upgradeDriver, /Assert-FixtureHashes \$fixtureHashes[\s\S]*--reuse-data[\s\S]*--exercise-input[\s\S]*--verify-upgrade-fixture[\s\S]*Assert-PackageHashes \$fixturePackageHashes/);
  const summary = upgradeDriver.split('$summary = @{')[1].split('$summary |')[0];
  assert.doesNotMatch(summary, /\.error|\.Exception|\$fixtureUsers|\$dataDirectory|\$installDirectory/);
});

test('the Windows upgrade driver allows new maps only after startup and rejects changed or missing package bytes', t => {
  if (process.platform !== 'win32') {
    t.diagnostic('The Windows upgrade jobs execute the PowerShell assertions.');
    return;
  }
  // Exercise only these two pure checks, without invoking NSIS or accessing the registry.
  const checks = upgradeDriver.slice(upgradeDriver.indexOf('function Assert-PackageHashes'), upgradeDriver.indexOf('Push-Location $taskRoot'));
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', String.raw`
    $ErrorActionPreference = 'Stop'
    ${checks}
    function Get-PackageHashes { return $observed }
    function Get-FixtureHashes { return $observed }
    function Assert-Rejected([scriptblock]$Run) {
      try { & $Run } catch { return }
      throw 'Expected integrity check to fail'
    }
    $original = @{ 'packages\maps\tavern\1.0.0\package.rpgmap' = 'original-hash' }
    $observed = $original.Clone()
    Assert-FixtureHashes $original
    $observed['packages\maps\tavern\1.0.1\package.rpgmap'] = 'new-map'
    Assert-PackageHashes $original 'changed'
    Assert-Rejected { Assert-FixtureHashes $original }
    $observed['packages\maps\tavern\1.0.0\package.rpgmap'] = 'substitute'
    Assert-Rejected { Assert-PackageHashes $original 'changed' }
    $observed.Remove('packages\maps\tavern\1.0.0\package.rpgmap')
    Assert-Rejected { Assert-PackageHashes $original 'missing' }
    $observed = $original.Clone()
    $observed['packages\rulesets\extra.js'] = 'unrelated'
    Assert-Rejected { Assert-PackageHashes $original 'unexpected' }
  `], { cwd: fileURLToPath(new URL('..', import.meta.url)), windowsHide: true });
});

test('Windows smoke, assembly and publication use the three-file bundled release contract', () => {
  assert.doesNotMatch(candidate, /release-map\.mjs|--map-version|-Map \$env:RPGMAP_MAP_FILE|--map=\$env:RPGMAP_MAP_FILE/);
  assert.doesNotMatch(publish, /releaseMapFor|MAP_FILE|MAP_LABEL/);
  assert.match(candidate, /Freeze three-file candidate/);
  assert.match(publish, /three-file asset allowlist mismatch/);
  assert.match(publish, /releaseFiles\(process\.env\.RELEASE_VERSION\)/);
  assert.match(publish, /candidate\/frozen\/delivery\/README\.md#使用说明\.md/);
  assert.match(publish, /\[\["README\.md","使用说明\.md"\]\]/);
  assert.doesNotMatch(candidate + publish, /(?:北宋兰州城|Lanzhou)-1\.1\.2\.rpgmap/);
});

test('only main pushes upload a separate test download after the frozen delivery is assembled', () => {
  const testDownload = candidate.slice(candidate.indexOf('      - name: Prepare local tests'), candidate.indexOf('      - name: Retain the isolated Windows preview'));
  assert.equal((testDownload.match(/if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/main'/g) || []).length, 2);
  assert.ok(candidate.indexOf('desktop-release.mjs assemble') < candidate.indexOf('node scripts/desktop-test-manifest.mjs'));
  assert.match(testDownload, /name: RPGmap-test-\$\{\{ github\.sha \}\}\s+path: artifact\/test\//);
  assert.doesNotMatch(testDownload, /desktop-stage|evidence|UserData/);
});

test('the local test manifest binds both program trees and detects substituted or mixed builds', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'rpgmap-test-manifest-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const identity = { version: '4.1.0', sourceCommit: 'a'.repeat(40), runId: '1234' };
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const fixtures = {
    'installer/RPGmap-Setup-4.1.0.exe': 'installer',
    'installer/README.md': '说明',
    'installer/SHA256SUMS.txt': `${digest('说明')} *README.md\n${digest('installer')} *RPGmap-Setup-4.1.0.exe\n`,
    'portable/RPGmap.exe': 'executable',
    'portable/resources/INSTALL-MANIFEST.json': JSON.stringify({
      appId: 'org.rpgmap.desktop', version: identity.version,
      source: { commit: identity.sourceCommit, sourceDirty: false },
    }),
  };
  for (const [name, bytes] of Object.entries(fixtures)) {
    const file = path.join(directory, name);
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, bytes);
  }
  assert.deepEqual(await buildTestManifest(directory, identity), {
    schemaVersion: 1, ...identity, installerSha256: digest('installer'),
    files: Object.keys(fixtures).sort().map(name => ({
      path: name, bytes: Buffer.byteLength(fixtures[name]), sha256: digest(fixtures[name]),
    })),
  });
  await assert.rejects(buildTestManifest(directory, { ...identity, runId: 'not-a-run' }), /identity/);
  await assert.rejects(buildTestManifest(directory, { ...identity, sourceCommit: 'b'.repeat(40) }), /identity differ/);
  await writeFile(path.join(directory, 'installer/RPGmap-Setup-4.1.0.exe'), 'other');
  await assert.rejects(buildTestManifest(directory, identity), /SHA 清单不匹配/);
  await writeFile(path.join(directory, 'installer/extra.zip'), 'extra');
  await assert.rejects(buildTestManifest(directory, identity), /three frozen installer files/);
});

test('only manual acceptance on main can publish the tested installer from a successful exact-commit run', () => {
  assert.match(publish, /workflow_dispatch:/);
  assert.doesNotMatch(publish, /\n  (?:release|push|workflow_run|schedule):/);
  assert.match(publish, /if: github\.ref == 'refs\/heads\/main' && github\.event_name == 'workflow_dispatch'/);
  assert.match(publish, /accepted:[^]*?type: boolean\s+default: false/);
  assert.match(publish, /ACCEPTED: \$\{\{ inputs\.accepted \}\}/);
  assert.match(publish, /\[\[ "\$ACCEPTED" == true \]\] \|\| .*exit 1/);
  assert.match(publish, /TESTED_SHA256: \$\{\{ inputs\.installer_sha256 \}\}/);
  assert.match(publish, /"\$TESTED_SHA256" =~ \^\[a-f0-9\]\{64\}\$/);
  assert.match(publish, /"\$TESTED_SHA256" "candidate\/frozen\/delivery\/RPGmap-Setup-\$VERSION\.exe" \| sha256sum --check --strict/);
  assert.ok(publish.indexOf('sha256sum --check') < publish.indexOf('gh release create'));
  assert.match(publish, /test "\$GITHUB_SHA" = "\$RELEASE_COMMIT"/);
  assert.match(publish, /\^\[a-f0-9\]\{40\}\$/);
  assert.match(publish, /test "\$\(git rev-parse HEAD\)" = "\$RELEASE_COMMIT"/);
  for (const field of ['head_sha', 'head_branch', 'event', 'status', 'conclusion', 'path']) assert.ok(publish.includes(`r.${field}`));
  assert.match(publish, /r\.path!=="\.github\/workflows\/desktop-candidate\.yml"/);
  assert.match(publish, /gh run download "\$CANDIDATE_RUN"/);
  assert.match(publish, /--name "RPGmap-desktop-\$RELEASE_COMMIT"/);
  assert.match(publish, /desktop-release\.mjs verify[^\n]+--directory=candidate\/frozen\/delivery/);
  assert.match(publish, /--stage=candidate\/desktop-stage/);
  assert.match(publish, /r\.assets\.map\(a=>a\.name\)\.sort\(\)/);
  assert.match(publish, /desktop-release\.mjs verify[^\n]+--directory=downloaded-draft/);
  assert.match(publish, /desktop-release\.mjs verify[^\n]+--directory=downloaded-release/);
  assert.match(publish, /gh release edit[^\n]+--draft=false --latest/);
  assert.doesNotMatch(publish, /npm run build|package:desktop|export:maps|package:local-server|unzip|\.zip/);
});

test('retired tag and ZIP workflows cannot publish a competing v3 release', () => {
  for (const retired of ['multiplayer-test-package.yml', 'publish-local-candidate.yml', 'publish-local-server-release.yml']) {
    assert.equal(workflows.includes(retired), false, retired);
  }
  assert.deepEqual(workflows.sort(), ['desktop-candidate.yml', 'publish-desktop-release.yml']);
});

test('deferring browser latency leaves the original runtime performance assertions intact', () => {
  const browser = readFileSync(new URL('../scripts/browser-performance-benchmark.mjs', import.meta.url), 'utf8');
  const lan = readFileSync(new URL('../scripts/lan-performance-benchmark.mjs', import.meta.url), 'utf8');
  const support = readFileSync(new URL('../scripts/lan-benchmark-support.mjs', import.meta.url), 'utf8');
  assert.match(browser, /!withinMillisecondsBudget\(input\.p95, 16\.7\)/);
  assert.match(browser, /session\.diagnostics\.averageFps < 58 \|\| frame\.p95 > 20/);
  assert.match(browser, /recoveredMs > 13_000/);
  assert.match(lan, /ackMeasurement\[type\]\.p95Ms > 60/);
  assert.match(lan, /measurement\[type\]\.p95Ms > 60/);
  assert.match(lan, /moveBytes\.requestMax > 4096 \|\| moveBytes\.responseMax > 4096/);
  assert.match(support, /process\.env\.RPGMAP_BENCHMARK_TMPDIR/);
  assert.match(lan, /PLAYER_COUNT = process\.argv\.includes\('--multiplayer'\) \? 6 : 0/);
  assert.match(lan, /players\.length \? players\.map\(player => player\.socket\) : \[gm\.socket\]/);
  assert.match(browser, /RPGMAP_BENCHMARK_BROWSER \|\| 'chrome'/);
  assert.match(browser, /RPGMAP_BROWSER_BENCHMARK_SESSIONS\) \|\| 1/);
  const largeRange = readFileSync(new URL('../scripts/occlusion-lan-benchmark.mjs', import.meta.url), 'utf8');
  assert.match(largeRange, /result\.movementAck\.p95Ms > 60 \|\| result\.allClientFanout\.p95Ms > 60/);
});

test('hosted LAN regression still speaks the current protocol', () => {
  const source = readFileSync(new URL('../scripts/lan-vision-smoke.mjs', import.meta.url), 'utf8');
  assert.match(source, /operationSchema: WORLD_OPERATION_SCHEMA_VERSION/);
  assert.match(source, /statusSchema: STATUS_SCHEMA_VERSION/);
  assert.match(source, /accessSchema: ACCESS_SCHEMA_VERSION/);
  assert.match(source, /type: 'world\.snapshot\.request'/);
  assert.doesNotMatch(source, /type: 'world\.request'/);
});
