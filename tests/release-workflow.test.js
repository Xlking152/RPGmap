import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { verifyReleaseFiles } from '../scripts/test-release-installer.mjs';
import { selectBuild, verifyTestedInstaller } from '../scripts/release-run.mjs';

const workflow = readFileSync(new URL('../.github/workflows/desktop-build.yml', import.meta.url), 'utf8');
const publish = readFileSync(new URL('../.github/workflows/publish-desktop-release.yml', import.meta.url), 'utf8');
const workflows = readdirSync(new URL('../.github/workflows/', import.meta.url));
const upgradeDriver = readFileSync(new URL('../scripts/desktop-release-acceptance.ps1', import.meta.url), 'utf8');

test('explicit candidates and untrusted pull requests build the Windows desktop installer with the locked toolchain and existing gates', () => {
  assert.match(workflow, /pull_request:\s*\n\s*branches: \[main, develop\/v4\.0\.0\]/);
  assert.doesNotMatch(workflow, /RPGmap-Preview-|path: artifact\/desktop\/win-unpacked\//);
  assert.match(workflow, /Test the development branch unpacked application[\s\S]*--packaged/);
  assert.match(workflow, /windows-upgrade:\s+if: github.base_ref != 'develop\/v4\.0\.0'/);
  assert.match(workflow, /push:\s*\n\s*branches: \[main, v4\.5\.1, v4\.5\.5, v4\.6\.0\]/);
  const [routes, candidate] = workflow.split('\n  desktop-build:');
  assert.match(routes, /workflow_dispatch:[\s\S]*?repair_run:/);
  assert.match(routes, /node scripts\/ci-impact\.mjs daily/);
  assert.match(routes, /main-consistency:[\s\S]+node scripts\/ci-promotion\.mjs main/);
  assert.doesNotMatch(routes.split('  main-consistency:')[1], /npm test|npm run (?:build|package:desktop)/);
  assert.match(candidate, /github\.ref == 'refs\/heads\/v4\.5\.5'[\s\S]*?workflow_dispatch/);
  assert.match(candidate, /node scripts\/ci-impact\.mjs candidate/);
  assert.match(workflow, /windows-isolation:[\s\S]*?desktop-coexistence\.ps1/);
  for (const code of [workflow, publish]) assert.doesNotMatch(code, /\$\{\{[^}\n]*\}(?!\})/);
  assert.match(workflow, /runs-on: windows-latest/);
  for (const spec of [workflow, publish]) {
    assert.match(spec, /node-version: '24\.19\.0'/);
    assert.match(spec, /npm install --global npm@11\.17\.0/);
  }
  for (const command of ['npm ci --no-audit --no-fund', 'npm test', 'npm run test:mcp', 'npm run build', 'npm run check:bundle',
    'npm run package:desktop', 'npm run check:desktop',
    'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File ./tests/desktop-test-cleanup.ps1',
  ]) assert.ok(workflow.includes(command), command);
  assert.doesNotMatch(workflow, /npm run export:maps|--map=/);
  assert.equal((workflow.match(/npm audit --registry=https:\/\/registry\.npmjs\.org/g) || []).length, 2);
  assert.match(workflow, /desktop-release\.mjs assemble/);
  assert.match(workflow, /npm run check:desktop -- --installed=artifact\/desktop\/win-unpacked[\s\S]*desktop-installer-smoke\.ps1[\s\S]*desktop-release\.mjs assemble[\s\S]*npm run test:mcp:e2e -- --release artifact\/frozen\/delivery/);
  assert.match(workflow, /--receipt=artifact\/desktop-build-receipt\.json/);
  assert.match(workflow, /artifact\/frozen\//);
  assert.match(workflow, /artifact\/desktop-stage\//);
  assert.match(workflow, /desktop-installer-smoke\.ps1 -Installer/);
  assert.match(workflow, /desktop-browser-smoke\.mjs --affiliation-audit --expected-source=/);
  assert.match(workflow, /desktop-browser-smoke\.mjs --slab-drop-audit --expected-source=/);
  assert.match(workflow, /desktop-smoke\/evidence\/desktop-slab-drop\.json/);
  assert.match(workflow, /desktop-smoke\/evidence\/desktop-affiliation-audit\.json/);
  assert.match(workflow, /RPGMAP_SMOKE_EXPECTED_SOURCE_COMMIT: \$\{\{ github\.sha \}\}/);
  assert.match(workflow, /node scripts\/vision-mask-raster-check\.mjs/);
  assert.match(workflow, /RPGMAP_BENCHMARK_TMPDIR: \/dev\/shm/);
  assert.match(workflow, /npm run benchmark:lan -- --assert/);
  assert.match(workflow, /benchmark:lan -- --assert --package=release-files\/desktop-stage\/resources --output=artifact\/backend-local-gm\.json/);
  assert.doesNotMatch(workflow, /occlusion-lan-benchmark\.mjs|--multiplayer|continue-on-error/);
  assert.doesNotMatch(workflow, /gh release|contents: write|package:local-server|RPGmap-v\*\.zip/);
});

test('P8 verifies editor isolation and passes only the exported inn to the 4.3.0 upgrade machine', () => {
  const [build,upgrade] = workflow.split('\n  windows-upgrade:');
  assert.match(build,/RPGMAP_P8_INN_EXPORT: '1'[\s\S]+desktop-installer-smoke\.ps1/);
  assert.match(build,/externalRequests -ne 0.*unchangedWorldFiles -lt 1/);
  assert.match(build,/RPGmap-inn-\$\{\{ github.sha \}\}\s+path: artifact\/desktop-smoke\/evidence\/river-inn\.rpgmap\s+if-no-files-found: error/);
  assert.doesNotMatch(workflow,/\.rpgmap-project\.json/);
  assert.match(upgrade,/if: matrix.previous == '4.3.0'\s+uses: actions\/download-artifact@\w+\s+with:\s+name: RPGmap-inn-/);
  assert.match(upgrade,/RPGMAP_P8_INN_SHA256: \$\{\{ needs.desktop-build.outputs.inn_sha256 \}\}/);
  assert.match(upgrade,/riverInn.fingerprint -cne \$env:RPGMAP_P8_INN_FINGERPRINT/);
  assert.match(upgrade,/riverInn.sha256 -ne \$env:RPGMAP_P8_INN_SHA256/);
});

test('fresh Windows runners exercise fourteen upgrade paths against the exact release installer', () => {
  const upgrade = workflow.split('\n  windows-upgrade:')[1]?.split('\n  backend-gates:')[0];
  assert.ok(upgrade);
  for (const required of [
    'needs: desktop-build', 'runs-on: windows-latest', 'fail-fast: false',
    "previous: '4.5.0'", '6736432c519df500eb549ec45fbf6d9993503808',
    'RPGmap-Setup-4.5.0.exe', '0806bfeed3eeafe6147951684aa41491a5864d13305aaf2f3cb346a8fc43fd55',
    "previous: '4.4.1'", 'f3e6234d8adbe6a9f83a4c32915468c078ecb960',
    'RPGmap-Setup-4.4.1.exe', 'd9b64a5c8759ccf2135752ef238b2f047e2bd99a3ae7104dcf308a99b1ad0294',
    "previous: '4.4.0'", '2b0e60e89cbcd03b338fdf20e24d1faf5f1e18b6',
    'RPGmap-Setup-4.4.0.exe', '07b3453788a88909a632cdaad289510d711a32d2cf65a975c733407d6d9ada56',
    "previous: '4.3.0'", '6b4b20d5666bbaef5fde97dc54dcdafe69a2a191',
    'RPGmap-Setup-4.3.0.exe', '118d1f5693a82fc8d33a8eb2f85e4b56abd3339e1d93f189a9d078cfd98cf5fa',
    "previous: '3.7.0'", 'c4c71f27a9f3c764ac83071e61cc0a06ccda4342',
    "previous: '3.8.0'", 'c1313deb3b65835a11075a78fc25df5c0bb184e0',
    "previous: '3.8.1'", '54b53bb7a5ba4b7dd97869bac6cc8482a02f2732',
    "previous: '3.8.2'", 'be2c7796240c5392a09785ba50c12daeeb143c85',
    'ef63ceb2ab518771bb44c121c1bbc6c39936fc8fbb80d1ea5e60214eae659c6b',
    "previous: '4.0.0'", '63e415476b13ccae240f43077b5f52e594629025',
    'RPGmap-Setup-4.0.0.exe', '1983acce88d582f49b16e0486e501336ad0d123720173a66260a1f6b05948015',
    "previous: '4.0.1'", '5dbfb2de3263793be0bfea022940250a076b96df',
    'RPGmap-Setup-4.0.1.exe', '7216d5e7df859e461fece37900780a8e205004a9009d7e285bf0bdc4425f533c',
    "previous: '4.1.0'", '64cbffe73868d09a7ff64b31c7fbb23929857063',
    'RPGmap-Setup-4.1.0.exe', '4b71f5c916984a1ebfff878d830edb8cebe00c15c421607e4044cd535073ff6a',
    "previous: '4.2.0'", 'e8a75bcf48399f6c490f71f9ce231cc69a9f1568',
    'RPGmap-Setup-4.2.0.exe', '6512328361c8df8bd0dc44386fb95d18bc6a7b6de6bc437c4ea3a2a53ee3c774',
    "previous: '4.2.2'", '7b569c35da359c667c7eb19dbecef48f8ce296f5',
    'RPGmap-Setup-4.2.2.exe', '99ee34dd20af1f5f60fda291624a8e62b439ab21612c25599efbc15a1dc5490b',
    "previous: '4.2.1'", '27552f05155eda1a502056924f0bdfa1e5c70241',
    'RPGmap-Setup-4.2.1.exe', 'b0149e140f25836754b39afc97eb8ea457242eb6dc350f8c2b66940207e67906',
    'actions/download-artifact@', 'name: RPGmap-desktop-${{ github.sha }}',
    'desktop-release.mjs verify', '--stage=release-files/desktop-stage',
    'ref: ${{ matrix.commit }}', 'working-directory: previous', 'RPGMAP_SOURCE_COMMIT: ${{ matrix.commit }}',
    'previous/artifact/desktop-build-receipt.json', 'previous/artifact/desktop/RPGmap-Setup-3.7.0.exe',
    'https://github.com/Xlking152/RPGmap/releases/download/v${{ matrix.previous }}/RPGmap-Setup-${{ matrix.previous }}.exe',
    '4b699cb08842fc006e31986997b10efb6fa47a141579ddad238759955bba0c61',
    '22c16db4f26b16e37d263d0ac7932186905f2e5410b4979716fcb029f827d074',
    'ExpectedInstallerSha256 = $releaseReceipt.build.installer.sha256', 'ExpectedSourceCommit = $env:GITHUB_SHA',
    "ReleaseStage = 'release-files/desktop-stage'",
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
  assert.match(upgradeDriver, /Install-IntoTestDirectory \$Installer[\s\S]*verify-desktop-package\.mjs "--stage=\$ReleaseStage" "--installed=\$installDirectory"[\s\S]*Assert-FixtureHashes \$fixtureHashes/);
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
  assert.doesNotMatch(workflow, /release-map\.mjs|--map-version|-Map \$env:RPGMAP_MAP_FILE|--map=\$env:RPGMAP_MAP_FILE/);
  assert.doesNotMatch(publish, /releaseMapFor|MAP_FILE|MAP_LABEL/);
  assert.match(workflow, /Assemble the three release files using the tested installer/);
  assert.match(publish, /three-file asset allowlist mismatch/);
  assert.match(publish, /releaseFiles\(process\.env\.RELEASE_VERSION\)/);
  assert.match(publish, /release-files\/frozen\/delivery\/README\.md#使用说明\.md/);
  assert.match(publish, /\[\["README\.md","使用说明\.md"\]\]/);
  assert.doesNotMatch(workflow + publish, /(?:北宋兰州城|Lanzhou)-1\.1\.2\.rpgmap/);
});

test('one Windows installer supplies the tests and release without a second download archive', () => {
  assert.doesNotMatch(workflow, /RPGmap-test-|desktop-test-manifest|artifact\/test\/|tests\/desktop-test\.ps1/);
  const primary = workflow.split('\n  windows-upgrade:')[0];
  assert.equal(primary.match(/npm run package:desktop/g).length, 1);
  assert.match(primary, /--installer=artifact\/desktop\/RPGmap-Setup-\$version\.exe/);
  assert.match(primary, /--release artifact\/frozen\/delivery/);
  assert.match(primary, /name: RPGmap-mcp-\$\{\{ github\.sha \}\}/);
  const bat = readFileSync(new URL('../一键测试.bat', import.meta.url), 'utf8');
  assert.match(bat, /mcp-acceptance\.mjs --release/);
  assert.doesNotMatch(bat, /gh\.exe|desktop-test\.ps1|\.zip|npm ci/i);
});

test('release files are tested as supplied and mixed or changed files fail locally', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'rpgmap-release-check-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const hash = bytes => createHash('sha256').update(bytes).digest('hex');
  const name = 'RPGmap-Setup-4.1.0.exe';
  const exe = path.join(directory, name);
  const guide = path.join(directory, 'README.md');
  const sums = path.join(directory, 'SHA256SUMS.txt');
  await writeFile(exe, 'installer');
  await writeFile(guide, '说明');
  await writeFile(sums, hash('说明') + ' *README.md\n' + hash('installer') + ' *' + name + '\n');
  for (const source of [exe, directory]) {
    assert.deepEqual(await verifyReleaseFiles('4.1.0', source), { directory, name, bytes: 9, sha256: hash('installer') });
  }
  await assert.rejects(verifyReleaseFiles('4.1.1', exe), /请选择/);
  await writeFile(guide, '改动');
  await assert.rejects(verifyReleaseFiles('4.1.0', exe), /SHA 清单不匹配/);
  await writeFile(guide, '说明');
  await writeFile(exe, 'replaced');
  await assert.rejects(verifyReleaseFiles('4.1.0', exe), /SHA 清单不匹配/);
});

test('only the latest successful run of the exact push on main can be promoted', () => {
  const commit = 'a'.repeat(40);
  const run = { id: 1234, path: '.github/workflows/desktop-build.yml', event: 'push', head_branch: 'main',
    head_sha: commit, status: 'completed', conclusion: 'success' };
  assert.equal(selectBuild({ workflow_runs: [run] }, commit), run.id);
  assert.throws(() => selectBuild({ workflow_runs: [] }, commit));
  for (const change of [{ id: -1 }, { path: 'other.yml' }, { event: 'pull_request' }, { head_branch: 'develop' },
    { head_sha: 'b'.repeat(40) }, { status: 'in_progress' }, { conclusion: 'failure' }]) {
    assert.throws(() => selectBuild({ workflow_runs: [{ ...run, ...change }, run] }, commit));
  }
});

test('publication matches the installer bytes and commit to the successful release test report', () => {
  const commit = 'a'.repeat(40), version = '4.1.0';
  const installer = { file: 'RPGmap-Setup-4.1.0.exe', bytes: 1234, sha256: '2'.repeat(64) };
  const receipt = { version, sourceCommit: commit, sourceDirty: false, build: { installer } };
  const report = { mode: 'release', version, passed: true, dirty: false, commit, steps: [{ passed: true }],
    missing: [], installer: { ...installer, commit } };
  const verify = (r, proof = receipt) => verifyTestedInstaller(r, proof, version, commit);
  assert.equal(verify(report), installer.sha256);
  for (const change of [{ mode: 'packaged' }, { mode: 'source' }, { version: '4.0.0' }, { passed: false }, { dirty: true },
    { commit: 'b'.repeat(40) }, { missing: ['move_token'] }, { missing: '' }, { steps: [] },
    { steps: [{ passed: false }] }, { installer: null }]) {
    assert.throws(() => verify({ ...report, ...change }));
  }
  for (const change of [{ file: 'other.exe' }, { bytes: 123 }, { sha256: '3'.repeat(64) }, { commit: 'b'.repeat(40) }]) {
    assert.throws(() => verify({ ...report, installer: { ...report.installer, ...change } }));
  }
  assert.throws(() => verify(report, { ...receipt, sourceDirty: true }));
});

test('manual publication on main locates the build and checks the draft and live release without rebuilding', () => {
  assert.match(publish, /workflow_dispatch:/);
  assert.doesNotMatch(publish, /\n  (?:release|push|workflow_run|schedule):/);
  assert.match(publish, /if: github\.ref == 'refs\/heads\/main' && github\.event_name == 'workflow_dispatch'/);
  assert.doesNotMatch(publish, /inputs\.(?:commit|run_id|installer_sha256|accepted)/);
  assert.match(publish, /RELEASE_COMMIT: \$\{\{ github\.sha \}\}/);
  assert.match(publish, /test "\$RELEASE_TAG" = "v\$VERSION"/);
  assert.match(publish, /test "\$\(git rev-parse HEAD\)" = "\$RELEASE_COMMIT"/);
  assert.equal(publish.match(/git ls-remote origin refs\/heads\/main/g).length, 2);
  assert.match(publish, /desktop-build\.yml\/runs\?branch=main&event=push&head_sha=\$RELEASE_COMMIT&per_page=1/);
  assert.match(publish, /BUILD_RUN=\$\(node scripts\/release-run\.mjs select/);
  assert.match(publish, /gh run download "\$BUILD_RUN".*--name "RPGmap-main-\$RELEASE_COMMIT"/);
  assert.match(publish, /node scripts\/ci-promotion\.mjs publish/);
  const promotion = readFileSync(new URL('../scripts/ci-promotion.mjs', import.meta.url), 'utf8');
  assert.match(promotion, /\['desktop','release-files'\],\['mcp','report'\]/);
  assert.match(promotion, /await verifyDesktopRelease\(\{ version, commit, receipt,[\s\S]*directory: 'release-files\/frozen\/delivery'/);
  assert.match(publish, /TESTED_SHA256=\$\(node scripts\/release-run\.mjs verify report\/release\.json/);
  assert.match(publish, /"\$TESTED_SHA256" "release-files\/frozen\/delivery\/RPGmap-Setup-\$VERSION\.exe" \| sha256sum --check --strict/);
  assert.ok(publish.indexOf('sha256sum --check') < publish.indexOf('gh release create'));
  assert.ok(publish.indexOf('ci-promotion.mjs publish') < publish.indexOf('gh release create'));
  assert.match(publish, /--stage=release-files\/desktop-stage/);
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
  assert.deepEqual(workflows.sort(), ['desktop-build.yml', 'publish-desktop-release.yml']);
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
