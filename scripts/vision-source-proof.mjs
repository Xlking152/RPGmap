import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify, isDeepStrictEqual } from 'node:util';
import path from 'node:path';

const execFileAsync = promisify(execFile);
const legacyInput = 'maps/lanzhou/runtime.json';
const studioInput = 'scripts/studio-catalogue.mjs';
const sourceFile = file => /\.(js|mjs)$/.test(file) || file === legacyInput;
const hash = text => createHash('sha256').update(text.replaceAll('\r\n', '\n')).digest('hex');
// Candidate releases have the same source-proof guarantees as stable releases.
const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

async function identity(root,studio) {
  const input = studio ? studioInput : legacyInput;
  const sourcePaths = ['src','deployment/local-server',input,...(studio ? ['scripts/map-studio'] : [])];
  const [head, tracked, deleted, packageText] = await Promise.all([
    execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: root }),
    execFileAsync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...sourcePaths], { cwd: root }),
    execFileAsync('git', ['ls-files', '--deleted', '-z', '--', ...sourcePaths], { cwd: root }),
    readFile(path.join(root, 'package.json'), 'utf8'),
  ]);
  const sourceCommit = head.stdout.trim(), version = JSON.parse(packageText).version;
  if (!/^[a-f0-9]{40}$/.test(sourceCommit) || !semver.test(version || '')) {
    throw new Error('Vision source identity is invalid');
  }
  const removed = new Set(deleted.stdout.split('\0').filter(Boolean));
  const files = tracked.stdout.split('\0').filter(file => sourceFile(file) && !removed.has(file)).sort();
  if (!files.includes('src/spatial/kernel.js') || !files.includes(input)
    || new Set(files).size !== files.length || files.some(file => !sourcePaths.some(base=>file===base||file.startsWith(base+'/'))
      || file.split('/').includes('..'))) throw new Error('Vision source file coverage is invalid');
  return { sourceCommit, version, files };
}

/** Dirty diagnostic sources are allowed; formal release cleanliness is checked by the caller. */
export async function captureVisionSourceProof(sourceRoot = process.cwd(), studio = false) {
  const root = path.resolve(sourceRoot), before = await identity(root,studio);
  const sourceFileHashes = Object.fromEntries(await Promise.all(before.files.map(async file => [file,
    hash(await readFile(path.join(root, file), 'utf8'))])));
  if (!isDeepStrictEqual(await identity(root,studio), before)) throw new Error('Vision source identity changed during capture');
  return { version: before.version, sourceCommit: before.sourceCommit, sourceHashEncoding: 'utf8-lf', sourceFileHashes };
}

export async function assertVisionSourceProofUnchanged(proof, sourceRoot = process.cwd(), studio = false) {
  if (!isDeepStrictEqual(await captureVisionSourceProof(sourceRoot,studio), proof)) {
    throw new Error('Vision source changed during measurement');
  }
}
