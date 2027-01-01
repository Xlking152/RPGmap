# Only on a fresh, hosted Windows VM. No user installation is a test fixture.
$ErrorActionPreference = 'Stop'
if ($env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or $env:RUNNER_OS -ne 'Windows' -or
    $env:GITHUB_ACTIONS -ne 'true' -or $env:GITHUB_JOB -ne 'windows-isolation') {
  throw 'Requires the hosted isolation job.'
}
$stable = Join-Path $env:RUNNER_TEMP 'RPGmap-acceptance'
$development = Join-Path $env:LOCALAPPDATA 'Programs\RPGmapDev'
$stableData = Join-Path $env:LOCALAPPDATA 'RPGmap'
$devData = Join-Path $env:LOCALAPPDATA 'RPGmapDev'
$stableKey = 'HKCU:\Software\9e8c3f1a-5b42-4d7e-9c1f-7a82e0b4d510'
$devKey = 'HKCU:\Software\c681bbf1-ce04-49d2-b2a5-2b48b937693d'
foreach ($item in @($stable,$development,$stableData,$devData,$stableKey,$devKey)) {
  if (Test-Path -LiteralPath $item) { throw 'Not a clean Windows runner.' }
}
if (Get-Process -Name RPGmap,RPGmapDev -ErrorAction SilentlyContinue) { throw 'Unexpected active desktop.' }
function Invoke-Setup($file, $parameters) {
  $result = Start-Process -FilePath $file -ArgumentList $parameters -WindowStyle Hidden -Wait -PassThru
  if ($result.ExitCode -ne 0) { throw "Setup failed: $file" }
}
function Confirm-Installation($key, $folder, $id) {
  $actual = (Get-ItemProperty -LiteralPath $key).InstallLocation
  if (!$actual -or $actual.TrimEnd('\') -ne $folder) { throw 'Registration changed.' }
  $manifest = Get-Content -Raw -LiteralPath "$folder\resources\INSTALL-MANIFEST.json" | ConvertFrom-Json
  if ($manifest.appId -ne $id -or $manifest.source.commit -ne $env:GITHUB_SHA) { throw 'Unexpected channel or commit.' }
}
function Wait-DesktopReady($program, $profile, $discovery) {
  $until = [DateTime]::UtcNow.AddSeconds(90)
  while ([DateTime]::UtcNow -lt $until) {
    if ($program.HasExited) { throw 'Existing desktop took the new launch.' }
    if ((Test-Path -LiteralPath "$profile\UserData\config\last-successful-program.json") -and
        (Test-Path -LiteralPath "$discovery\runtime-endpoint.json")) {
      $record = Get-Content -Raw -LiteralPath "$discovery\runtime-endpoint.json" | ConvertFrom-Json
      $installed = Get-Content -Raw -LiteralPath "$discovery\install-manifest.json" | ConvertFrom-Json
      if ($installed.exePath -ne $program.Path -or $installed.userDataDir -ne $record.userDataDir) { throw 'Discovery collision.' }
      if ($record.userDataDir -ne "$profile\UserData" -or $record.url -notmatch '^http://127\.0\.0\.1:[1-9]\d*$') {
        throw 'Data or listener is not isolated.'
      }
      Invoke-WebRequest -Uri ($record.url + '/setup') -TimeoutSec 10 | Out-Null
      return $record
    }
    Start-Sleep -Milliseconds 250
  }
  throw 'Startup timed out.'
}
$version = (Get-Content -Raw package.json | ConvertFrom-Json).version
Invoke-Setup "release-files\frozen\delivery\RPGmap-Setup-$version.exe" @('/S', "/D=$stable")
Confirm-Installation $stableKey $stable 'org.rpgmap.desktop'
$env:RPGMAP_PORT = '0'
$first = Start-Process -FilePath "$stable\RPGmap.exe" -WindowStyle Hidden -PassThru
$a = Wait-DesktopReady $first $stableData $stableData
# Deliberately offer the wrong target. The dev installer must ignore it.
Invoke-Setup "artifact\dev\desktop\RPGmapDev-Setup-$version.exe" @('/S', "/D=$stable")
Confirm-Installation $devKey $development 'org.rpgmap.desktop.dev'
$env:RPGMAP_DATA_DIR = "$stableData\UserData"
$env:RPGMAP_DISCOVERY_DIR = $stableData
$env:RPGMAP_PORT = ([uri]$a.url).Port
$second = Start-Process -FilePath "$development\RPGmapDev.exe" -WindowStyle Hidden -PassThru
$b = Wait-DesktopReady $second $devData "$devData\discovery"
if ($first.HasExited -or $a.pid -eq $b.pid -or $a.url -eq $b.url) { throw 'Process or port collision.' }
Remove-Item Env:RPGMAP_PORT,Env:RPGMAP_DATA_DIR,Env:RPGMAP_DISCOVERY_DIR
Invoke-Setup "$development\RPGmapDev.exe" '--rpgmap-exit-existing'
if (!$second.WaitForExit(30000)) { throw 'Development shutdown failed.' }
Invoke-Setup "$development\Uninstall RPGmapDev.exe" '/S'
Confirm-Installation $stableKey $stable 'org.rpgmap.desktop'
$c = Wait-DesktopReady $first $stableData $stableData
if ($c.pid -ne $a.pid -or $c.url -ne $a.url -or (Test-Path -LiteralPath $devKey)) { throw 'Stable service or registry affected.' }
Invoke-Setup "$stable\RPGmap.exe" '--rpgmap-exit-existing'
if (!$first.WaitForExit(30000)) { throw 'Stable shutdown failed.' }
Invoke-Setup "$stable\Uninstall RPGmap.exe" '/S'
Write-Output "Independent NSIS registration, process, service, data, update target and removal passed for $env:GITHUB_SHA"
