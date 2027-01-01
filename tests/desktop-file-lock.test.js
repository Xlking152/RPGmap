import assert from 'node:assert/strict';
import test from 'node:test';
import { retryDesktopFileLock } from '../scripts/desktop-file-lock.mjs';

test('desktop build tolerates Windows file locks but limits retries', async () => {
  for (const failure of [
    Object.assign(new Error('rename'), { code: 'EPERM' }),
    Object.assign(new Error('open'), { code: 'EBUSY' }),
    Object.assign(new Error('unknown error'), { code: 'UNKNOWN', syscall: 'open', path: 'artifact/desktop/win-unpacked/RPGmap.exe' }),
    Object.assign(new Error('development executable locked'), { code: 'UNKNOWN', syscall: 'open', path: 'artifact/dev/desktop/win-unpacked/RPGmapDev.exe' }),
    new Error('open artifact/desktop/win-unpacked/RPGmap.exe: Access is denied.'),
  ]) {
    const delays = [];
    const options = { platform: 'win32', pause: ms => delays.push(ms) };
    const result = await retryDesktopFileLock(async () => {
      if (delays.length < 2) throw failure;
      return 'verified';
    }, options);
    assert.equal(result, 'verified');
    assert.deepEqual(delays, [250, 500]);
    delays.length = 0;
    await assert.rejects(retryDesktopFileLock(() => { throw failure; }, options), failure);
    assert.deepEqual(delays, [250, 500, 1000]);
  }
});

test('desktop build fails immediately on verification errors and unrelated platforms', async () => {
  const pause = () => assert.fail('unexpected retry');
  for (const [platform, code] of [['linux', 'EPERM'], ['win32', 'ENOENT'], ['win32', 'UNKNOWN'], ['win32', 'invalid_checksum']]) {
    const failure = Object.assign(new Error('RPGmap.exe verification failed'), { code });
    await assert.rejects(retryDesktopFileLock(() => { throw failure; }, { platform, pause }), failure);
  }
});
