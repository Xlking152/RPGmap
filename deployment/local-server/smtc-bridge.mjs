import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const VALID_ACTIONS = new Set(['playPause', 'next', 'previous']);

const PS_QUERY_SCRIPT = `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$asyncOp = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
$manager = $asTask.MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]).Invoke($null, @($asyncOp)).GetAwaiter().GetResult()
$session = $manager.GetCurrentSession()
if (-not $session) { '{"supported":true,"active":false}'; exit 0 }
$propsOp = $session.TryGetMediaPropertiesAsync()
$props = $asTask.MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties]).Invoke($null, @($propsOp)).GetAwaiter().GetResult()
$info = $session.GetPlaybackInfo()
@{
  supported = $true
  active = $true
  title = [string]$props.Title
  artist = [string]$props.Artist
  appId = [string]$session.SourceAppUserModelId
  status = [string]$info.PlaybackStatus
} | ConvertTo-Json -Compress
`.trim();

function buildControlScript(action) {
  const methodMap = {
    playPause: 'TryTogglePlayPauseAsync',
    next: 'TrySkipNextAsync',
    previous: 'TrySkipPreviousAsync',
  };
  const method = methodMap[action];
  return `
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$asyncOp = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
$manager = $asTask.MakeGenericMethod([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]).Invoke($null, @($asyncOp)).GetAwaiter().GetResult()
$session = $manager.GetCurrentSession()
if (-not $session) { '{"supported":true,"active":false,"ok":false}'; exit 0 }
$op = $session.${method}()
$ok = $asTask.MakeGenericMethod([bool]).Invoke($null, @($op)).GetAwaiter().GetResult()
@{ supported = $true; active = $true; ok = [bool]$ok; action = '${action}' } | ConvertTo-Json -Compress
`.trim();
}

export function createSmtcBridge({ platform = process.platform, runner = execFileAsync } = {}) {
  const isWindows = platform === 'win32';

  async function getStatus() {
    if (!isWindows) {
      return { supported: false, active: false, reason: 'platform_unsupported' };
    }
    try {
      const { stdout } = await runner('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', PS_QUERY_SCRIPT], {
        timeout: 4000,
        windowsHide: true,
      });
      const parsed = JSON.parse(String(stdout || '').trim() || '{}');
      return {
        supported: parsed.supported !== false,
        active: Boolean(parsed.active),
        title: String(parsed.title || ''),
        artist: String(parsed.artist || ''),
        appId: String(parsed.appId || ''),
        status: String(parsed.status || 'Unknown'),
      };
    } catch {
      return { supported: false, active: false, reason: 'smtc_unavailable' };
    }
  }

  async function control(action) {
    const clean = String(action || '').trim();
    if (!VALID_ACTIONS.has(clean)) {
      return { ok: false, supported: isWindows, error: 'invalid_action' };
    }
    if (!isWindows) {
      return { ok: false, supported: false, reason: 'platform_unsupported' };
    }
    try {
      const { stdout } = await runner('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', buildControlScript(clean)], {
        timeout: 4000,
        windowsHide: true,
      });
      const parsed = JSON.parse(String(stdout || '').trim() || '{}');
      return {
        ok: Boolean(parsed.ok),
        supported: parsed.supported !== false,
        active: Boolean(parsed.active),
        action: clean,
      };
    } catch {
      return { ok: false, supported: false, reason: 'smtc_unavailable' };
    }
  }

  return { getStatus, control };
}
