import { readFile, writeFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { buildDesktopRuntime } from './build-desktop-runtime.mjs';
import { verifyDesktopStage } from './verify-desktop-package.mjs';
import { buildWindowsDesktop } from './build-windows-desktop.mjs';
import { retryDesktopFileLock } from './desktop-file-lock.mjs';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (process.platform !== 'win32') throw new Error('Windows 安装器必须在 Windows 上生成。');
const development = !process.argv.includes('--release');
if (!development && (process.env.GITHUB_ACTIONS !== 'true' || process.env.GITHUB_JOB !== 'desktop-build' ||
    !/^[0-9a-f]{40}$/.test(process.env.RPGMAP_SOURCE_COMMIT || ''))) {
  throw Error('正式安装器只在桌面候选流水线构建。');
}
const stageOnly = process.argv.includes('--stage-only');
const sourceStatus = () => execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim();
if (!development && !stageOnly && sourceStatus()) throw new Error('正式桌面构建需要干净的已提交源码。');
const receiptPath = path.join(root, 'artifact', 'desktop-build-receipt.json');
if (!development && !stageOnly) await rm(receiptPath, { force: true });
const stage = await buildDesktopRuntime({ development, stageRoot: development ? path.join(root, 'artifact/dev/desktop-stage') : undefined, buildClient: !process.argv.includes('--skip-client-build') });
await verifyDesktopStage(stage.stageRoot);
if (stageOnly) {
  console.log(`桌面程序载荷已验证：${stage.stageRoot}`);
} else {
  // Electron 44 separates the npm package from its runtime download. Prepare
  // that package's exact, checksum-verified runtime after a fresh npm ci.
  execFileSync(process.execPath, [require.resolve('electron/install.js')], { cwd: root, stdio: 'inherit', windowsHide: true });
  const directoryOnly = process.argv.includes('--dir') || /^4\.\d+\.\d+-rc\./.test(stage.version.version);
  const { installation, installer } = await buildWindowsDesktop(stage, { directoryOnly });
  if (development) console.log('独立开发版（不可发行）', installer || installation);
  else if (!directoryOnly) {
    if (sourceStatus() || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim() !== stage.version.commit) throw new Error('打包期间源码发生改变，不能冻结产物。');
    const digest = bytes => createHash('sha256').update(bytes).digest('hex');
    const bytes = await retryDesktopFileLock(() => readFile(installer));
    const receipt = {
      schemaVersion: 1, version: stage.version.version, sourceCommit: stage.version.commit, sourceDirty: false,
      installer: { file: path.basename(installer), sha256: digest(bytes), bytes: bytes.length },
      stage: { installManifestSha256: digest(await readFile(path.join(stage.stageRoot, 'INSTALL-MANIFEST.json'))),
        verified: true, version: stage.version.version, sourceCommit: stage.version.commit, sourceDirty: false },
      installation: { executableSha256: digest(await retryDesktopFileLock(() => readFile(path.join(installation, 'RPGmap.exe')))) },
      checks: { desktopStage: 'passed', desktopInstallation: 'passed' },
    };
    await writeFile(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`);
    console.log(JSON.stringify({ installer, receipt: receiptPath, ...receipt }, null, 2));
  }
}
