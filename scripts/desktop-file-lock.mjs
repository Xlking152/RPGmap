import { setTimeout as wait } from 'node:timers/promises';

// Windows scanners briefly lock the freshly renamed Electron executable.
// Keep this confined to reproducible build output, never live UserData.
export async function retryDesktopFileLock(task, { platform = process.platform, pause = wait } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await task();
    } catch (error) {
      const message = [error.message, error.stderr].join('\n');
      const locked = ['EPERM', 'EBUSY', 'EACCES'].includes(error.code)
        || (error.code === 'UNKNOWN' && error.syscall === 'open' && /[\\/]win-unpacked[\\/]RPGmap(?:Dev)?\.exe$/i.test(error.path))
        || /(?:open|rename|unlink) [^\r\n]*RPGmap(?:Dev)?\.exe[^\r\n]*(?:access is denied|being used by another process|拒绝访问|另一程序正在使用)/i.test(message);
      if (platform !== 'win32' || !locked || attempt >= 3) throw error;
      await pause(250 * 2 ** attempt);
    }
  }
}
