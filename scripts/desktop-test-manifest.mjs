import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { listPayloadFiles } from './build-desktop-runtime.mjs';
import { assertChecksumManifest, releaseFiles, verifyDesktopRelease } from './desktop-release.mjs';
import { verifyDesktopInstallation } from './verify-desktop-package.mjs';

// This download is internal to Actions. Keep the three public assets unchanged.
export async function buildTestManifest(directory, { version, sourceCommit, runId }) {
  if (typeof sourceCommit !== 'string' || !/^[a-f0-9]{40}$/.test(sourceCommit)
    || typeof runId !== 'string' || !/^[1-9][0-9]*$/.test(runId)
    || typeof version !== 'string' || !/^[34]\.\d+\.\d+$/.test(version)) {
    throw new Error('Invalid desktop test build identity.');
  }
  const names = await listPayloadFiles(directory);
  const installerFiles = releaseFiles(version).map(name => 'installer/' + name);
  if (JSON.stringify(names.filter(name => !name.startsWith('portable/'))) !== JSON.stringify(installerFiles)
    || !names.includes('portable/RPGmap.exe') || !names.includes('portable/resources/INSTALL-MANIFEST.json')) {
    throw new Error('Expected the three frozen installer files and a portable application.');
  }
  const installed = JSON.parse(await readFile(path.join(directory, 'portable/resources/INSTALL-MANIFEST.json'), 'utf8'));
  if (installed.appId !== 'org.rpgmap.desktop' || installed.version !== version
    || installed.source?.commit !== sourceCommit || installed.source.sourceDirty !== false) {
    throw new Error('Portable application and candidate identity differ.');
  }
  const files = [];
  for (const name of names) {
    const hash = createHash('sha256');
    let bytes = 0;
    for await (const chunk of createReadStream(path.join(directory, name))) {
      hash.update(chunk);
      bytes += chunk.length;
    }
    files.push({ path: name, bytes, sha256: hash.digest('hex') });
  }
  const installer = Object.fromEntries(files.filter(file => file.path.startsWith('installer/'))
    .map(file => [path.basename(file.path), file]));
  assertChecksumManifest(await readFile(path.join(directory, 'installer/SHA256SUMS.txt'), 'utf8'), installer);
  const installerSha256 = installer[`RPGmap-Setup-${version}.exe`].sha256;
  return { schemaVersion: 1, version, sourceCommit, runId, installerSha256, files };
}

export async function createTestArtifact({ artifactRoot = 'artifact', version, sourceCommit, runId }) {
  const directory = path.join(artifactRoot, 'test');
  const stage = path.join(artifactRoot, 'desktop-stage');
  const receipt = path.join(artifactRoot, 'frozen/evidence/desktop-release-receipt.json');
  await mkdir(directory);
  const copy = { recursive: true, force: false, errorOnExist: true };
  await cp(path.join(artifactRoot, 'frozen/delivery'), path.join(directory, 'installer'), copy);
  await cp(path.join(artifactRoot, 'desktop/win-unpacked'), path.join(directory, 'portable'), copy);
  const manifest = await buildTestManifest(directory, { version, sourceCommit, runId });
  await verifyDesktopRelease({ directory: path.join(directory, 'installer'), receipt, version, commit: sourceCommit, stage });
  await verifyDesktopInstallation(path.join(directory, 'portable'), stage);
  await writeFile(path.join(directory, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  return manifest;
}

if (import.meta.main) {
  const { version } = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
  const { installerSha256 } = await createTestArtifact({
    version, sourceCommit: process.env.GITHUB_SHA, runId: process.env.GITHUB_RUN_ID,
  });
  console.log(`RPGmap ${version}, installer SHA-256 ${installerSha256}`);
}
