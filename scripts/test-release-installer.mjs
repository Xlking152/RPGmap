import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { copyFile, lstat, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { assertChecksumManifest } from './desktop-release.mjs';
import { assertDesktopPayloadPath, verifyDesktopInstallation } from './verify-desktop-package.mjs';
import { root } from './mcp-test-runtime.mjs';

const invoke = promisify(execFile);
const sha256 = async file => {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file)) hash.update(bytes);
  return hash.digest('hex');
};

export async function verifyReleaseFiles(version, input) {
  const name = 'RPGmap-Setup-' + version + '.exe';
  const selected = input ? path.resolve(input) : path.join(root, 'release', 'RPGmap-v' + version);
  const info = await lstat(selected).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    throw new Error('找不到正式安装包。请把同版三件套放在一起，将安装器拖到「一键测试.bat」上。');
  });
  const directory = info.isDirectory() ? selected : path.dirname(selected);
  if (!info.isDirectory() && path.basename(selected) !== name) throw new Error('请选择 ' + name);
  const files = {};
  for (const filename of [name, 'README.md', 'SHA256SUMS.txt']) {
    const file = path.join(directory, filename);
    const item = await lstat(file);
    if (!item.isFile() || item.size <= 0 || item.size > (filename === name ? 1024 ** 3 : 1024 ** 2)) {
      throw new Error('文件无效 ' + filename);
    }
    files[filename] = { bytes: item.size, sha256: await sha256(file) };
  }
  assertChecksumManifest(await readFile(path.join(directory, 'SHA256SUMS.txt'), 'utf8'), files);
  return { directory, name, ...files[name] };
}

export async function extractReleaseProgram(delivery, work, version) {
  if (process.platform !== 'win32') throw new Error('安装器测试需要 Windows 和 7-Zip。');
  const bin = [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)
    .map(dir => path.join(dir, '7-Zip', '7z.exe')).find(existsSync) || '7z.exe';
  async function seven(...args) {
    try {
      const { stdout } = await invoke(bin, [...args, '-sccUTF-8', '-bd'], {
        cwd: work, windowsHide: true, timeout: 120000, maxBuffer: 4 * 1024 ** 2,
      });
      return stdout;
    } catch (error) {
      if (error.code === 'ENOENT') throw new Error('需要完整版 7-Zip 才能解包安装器。日常回归可使用一键MCP测试。');
      throw error;
    }
  }
  // Test the exact signed-off bytes in private storage, never launch NSIS or change the registry.
  const copy = path.join(work, delivery.name);
  await copyFile(path.join(delivery.directory, delivery.name), copy);
  assert.equal(await sha256(copy), delivery.sha256, '校验后安装器发生变化');
  await seven('e', '-y', copy, '$PLUGINSDIR\\app-64.7z');
  const archive = path.join(work, 'app-64.7z');
  assert.ok((await stat(archive)).size > 0);
  const entries = await seven('l', '-slt', '-ba', archive);
  const paths = [...entries.matchAll(/^Path = (.+)$/gm)].map(match => match[1]);
  if (!paths.includes('RPGmap.exe') || paths.some(file => path.isAbsolute(file) ||
    file.includes(':') || file.split(/[\\/]/).some(part => !part || part === '.' || part === '..')) ||
    /^(?:Symbolic Link|Hard Link) = /m.test(entries)) throw new Error('安装器内的文件路径无效');
  const program = path.join(work, 'program');
  await seven('x', '-y', '-o' + program, archive);
  const resources = path.join(program, 'resources');
  const manifest = JSON.parse(await readFile(path.join(resources, 'INSTALL-MANIFEST.json'), 'utf8'));
  assert.equal(manifest.format, 1);
  assert.equal(manifest.appId, 'org.rpgmap.desktop');
  assert.equal(manifest.version, version);
  assert.equal(manifest.source.version, version);
  assert.equal(manifest.source.sourceDirty, false);
  assert.match(manifest.source.commit, /^[0-9a-f]{40}$/);
  for (const key of Object.keys(manifest.files)) assertDesktopPayloadPath(key);
  await verifyDesktopInstallation(program, resources);
  return { resources, commit: manifest.source.commit };
}
