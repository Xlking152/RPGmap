import path from 'node:path';
import { open } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import config from '../desktop/builder.config.cjs';
import { retryDesktopFileLock } from './desktop-file-lock.mjs';
import { verifyDesktopInstallation } from './verify-desktop-package.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

// Official and local builds use the same Electron files, NSIS recipe and verification.
// Keep the unpacked application next to its own desktop-stage directory.
export async function buildWindowsDesktop(stage, { directoryOnly = false } = {}) {
  if (process.platform !== 'win32') throw new Error('Windows 安装器必须在 Windows 上生成。');
  const parent = path.dirname(stage.stageRoot);
  const base = path.relative(root, parent).replaceAll('\\', '/');
  if (path.basename(stage.stageRoot) !== 'desktop-stage' || !/^artifact(?:\/|$)/.test(base)) {
    throw new Error('桌面程序只能在项目 artifact 内打包。');
  }
  const stagePath = source => source.replace(/^artifact\//, base + '/');
  const { build, Platform, Arch } = await import('electron-builder');
  const { afterPack, extraResources, ...options } = config;
  // electron-builder normalizes its file filters in place. A retry needs a fresh copy.
  const built = await retryDesktopFileLock(() => build({
    projectDir: root,
    targets: Platform.WINDOWS.createTarget(directoryOnly ? 'dir' : 'nsis', Arch.x64),
    publish: 'never',
    config: {
      ...structuredClone(options),
      afterPack: async context => {
        await afterPack(context);
        // Wait for the newly renamed executable to be writable before editing version resources.
        const executable = path.join(context.appOutDir, 'RPGmap.exe');
        const handle = await retryDesktopFileLock(() => open(executable, 'r+'));
        await handle.close();
      },
      electronVersion: stage.version.electron,
      electronDist: path.join(root, 'node_modules', 'electron', 'dist'),
      directories: { ...config.directories, app: base + '/desktop-stage/application', output: base + '/desktop' },
      extraResources: structuredClone(extraResources).map(entry => ({ ...entry, from: stagePath(entry.from) })),
    },
  }));
  const installation = path.join(parent, 'desktop', 'win-unpacked');
  await retryDesktopFileLock(() => verifyDesktopInstallation(installation, stage.stageRoot));
  const installer = built.find(item => /RPGmap-Setup-.+\.exe$/.test(item));
  if (!directoryOnly && !installer) throw new Error('未生成 NSIS 安装器。');
  return { installation, installer };
}
