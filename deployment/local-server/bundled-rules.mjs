import { lstat, readFile } from 'node:fs/promises';
import path from 'node:path';
import { indexArchiveFiles, mapFileHash } from '../../src/packages/map-archive.js';
import { allowedFile, failure, readRulesetDirectory, readUi, key, reference } from './ruleset-manifest.mjs';

// Distribution receipts are compiled into the server. A same-named file in
// user storage (including one marked builtIn in its own JS) is never a seed.
export async function openDistribution(directory, receipt, assetBase) {
  const ref = reference(receipt);
  const filename = ref.id + '-' + ref.version + '.rpgrules';
  if (receipt.filename !== filename || !directory) throw failure('预置规则路径无效');
  const archive = path.join(directory, filename);
  const identity = async () => {
    const stat = await lstat(archive, {bigint:true});
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size !== BigInt(receipt.size)) throw failure('预置规则文件无效');
    return [stat.dev,stat.ino,stat.size,stat.ctimeNs,stat.mtimeNs].join('/');
  };
  async function verifyArchive() {
    const before = await identity();
    const bytes = await readFile(archive);
    if (mapFileHash(bytes) !== receipt.sha256 || await identity() !== before) throw failure('预置规则完整性校验失败');
    return { bytes, stamp:before };
  }
  let checking;
  const verify = () => checking ??= verifyArchive().finally(() => { checking = null; });
  // Only the selected distribution needs its bytes. The immutable receipt
  // comes from a build that ran the complete archive and JS inspection.
  await identity();
  let verified;
  const base = `${assetBase}/${ref.id}/${ref.version}/content/${receipt.fingerprint}/files/`;
  const record = {
    verify, fingerprint: receipt.fingerprint, pending: null, cardPacks: [],
    metadata: Object.freeze({ ...ref, title:receipt.title, apiVersion:1, bundled:true, builtIn:true,
      fingerprint:receipt.fingerprint, dependencies:[], resources:receipt.resources,
      assetBase:base, entryUrl:base + 'entry.mjs' }),
    async open({ assetOnly = false } = {}) {
      if (assetOnly && verified && await identity() === verified) return;
      const { bytes, stamp } = await verify();
      if (verified) { verified = stamp; return; }
      const index = indexArchiveFiles(bytes, { validateFile:allowedFile });
      const checked = readRulesetDirectory(index.get('manifest.json').read());
      if (key(checked.manifest) !== key(ref) || checked.fingerprint !== receipt.fingerprint ||
        checked.dependencies.length || checked.manifest.cardPacks?.length || checked.manifest.sourceCommit !== receipt.sourceCommit ||
        checked.files.size !== index.size || checked.manifest.files.some(file => index.get(file.path)?.size !== file.size)) {
        throw failure('预置规则与发行登记不符');
      }
      // Keep a compressed, authenticated snapshot. Every read returns a new
      // buffer and checks its length, ZIP CRC and the manifest's digest.
      const payloads = {
        has: name => index.has(name),
        get(name) {
          const payload = index.get(name).read();
          if (mapFileHash(payload) !== checked.files.get(name)) throw failure('预置规则资源校验失败');
          return payload;
        },
      };
      const uiConfig = readUi(checked.manifest, payloads, checked.files);
      record.manifest = checked.manifest;
      record.payloads = payloads;
      record.metadata = Object.freeze({ ...record.metadata, resources:checked.resources,
        uiConfig, ui:checked.manifest.ui ?? null });
      verified = stamp;
    },
  };
  return record;
}

export function importDistribution(record) {
  // The exporter rejects static and dynamic imports. Reuse the exact verified
  // bytes served to the browser without extracting executable files to user storage.
  const source = record.payloads.get(record.manifest.entry).toString('base64');
  return import('data:text/javascript;base64,' + source + '#' + record.fingerprint);
}
