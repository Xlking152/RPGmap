import path from 'node:path';
import { open } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import config from '../desktop/builder.config.cjs';
import { retryDesktopFileLock } from './desktop-file-lock.mjs';
import { verifyDesktopInstallation } from './verify-desktop-package.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

// Development is a separate NSIS product, including the upgrade and uninstall identity.
export function desktopConfig(development) {
  if (!development) return config;
  return {
    ...config, appId: 'org.rpgmap.desktop.dev', productName: 'RPGmapDev', executableName: 'RPGmapDev',
    win: { ...config.win, artifactName: 'RPGmapDev-Setup-${version}.${ext}' },
    nsis: { ...config.nsis, guid: 'c681bbf1-ce04-49d2-b2a5-2b48b937693d',
      include: 'desktop/development.nsh', oneClick: true, allowToChangeInstallationDirectory: false, runAfterFinish: false },
  };
}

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
  const { afterPack, extraResources, ...options } = desktopConfig(stage.version.channel === 'development');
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
        const executable = path.join(context.appOutDir, options.executableName + '.exe');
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
  const installer = built.find(item => path.basename(item) === options.executableName + '-Setup-' + stage.version.version + '.exe');
  if (!directoryOnly && !installer) throw new Error('未生成 NSIS 安装器。');
  return { installation, installer };
}
