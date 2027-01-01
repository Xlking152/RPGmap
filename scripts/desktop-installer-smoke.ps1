param(
  [string]$Installer = '',
  [string]$Map = ''
)
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$artifactRoot = Join-Path $taskRoot 'artifact'
$applicationVersion = (Get-Content -LiteralPath (Join-Path $taskRoot 'package.json') -Raw | ConvertFrom-Json).version
$installDirectory = [IO.Path]::GetFullPath((Join-Path $artifactRoot 'desktop-install-smoke/program'))
if (-not $installDirectory.StartsWith($artifactRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe test installation directory.' }
if (-not $Installer) { $Installer = Join-Path $artifactRoot ('desktop/RPGmap-Setup-' + $applicationVersion + '.exe') }
$Installer = (Resolve-Path -LiteralPath $Installer).Path
$explicitMap = $Map
if ($explicitMap) { $explicitMap = (Resolve-Path -LiteralPath $explicitMap).Path }
$builder = Join-Path $taskRoot 'desktop/builder.config.cjs'
$guid = node -p "require(process.argv[1]).nsis.guid" $builder
if ($LASTEXITCODE -ne 0 -or $guid -notmatch '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$') { throw 'Invalid NSIS GUID' }
$installKey = "HKCU:\Software\$guid"
$registryLeaf = "Software\Microsoft\Windows\CurrentVersion\Uninstall\$guid"
$uninstallKey = 'HKCU:\' + $registryLeaf
$registryKeys = @($installKey, $uninstallKey, ('HKLM:\' + $registryLeaf), "HKLM:\Software\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\$guid", "HKLM:\Software\$guid")
function Assert-RegisteredTarget {
  $location = (Get-ItemProperty -LiteralPath $installKey -ErrorAction Stop).InstallLocation
  $command = (Get-ItemProperty -LiteralPath $uninstallKey -ErrorAction Stop).UninstallString
  if (!$location -or [IO.Path]::GetFullPath($location).TrimEnd('\') -ne $installDirectory.TrimEnd('\') -or
      $command -notmatch ('^"' + [regex]::Escape($uninstaller) + '"(\s|$)')) { throw 'Unexpected RPGmap installation target.' }
}
foreach ($key in $registryKeys) { if (Test-Path -LiteralPath $key) { throw 'An RPGmap installation is already registered.' } }
$evidenceDirectory = Join-Path $artifactRoot 'desktop-smoke/evidence'
$dataDirectory = Join-Path $artifactRoot 'desktop-smoke/UserData'
$findings = [Collections.Generic.List[object]]::new()
$program = Join-Path $installDirectory 'RPGmap.exe'
$uninstaller = Join-Path $installDirectory 'Uninstall RPGmap.exe'

function Invoke-TestInstaller {
  $process = Start-Process -FilePath $Installer -ArgumentList @('/S', ('/D=' + $installDirectory)) -WindowStyle Hidden -Wait -PassThru
  if ($process.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $program)) { throw "Installer failed: $($process.ExitCode)" }
  Assert-RegisteredTarget
}
function Invoke-TestUninstaller {
  Assert-RegisteredTarget
  if (-not (Test-Path -LiteralPath $uninstaller)) { throw 'Test uninstaller missing.' }
  $process = Start-Process -FilePath $uninstaller -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
  if ($process.ExitCode -ne 0) { throw "Uninstaller failed: $($process.ExitCode)" }
  $deadline = [DateTime]::UtcNow.AddSeconds(60)
  do {
    $remaining = @($program, $installKey, $uninstallKey | Where-Object { Test-Path -LiteralPath $_ })
    if (-not $remaining.Count) { return }
    Start-Sleep -Milliseconds 250
  } while ([DateTime]::UtcNow -lt $deadline)
  throw ('Uninstaller left test program entries: ' + ($remaining -join ', '))
}
function Assert-Test([bool]$Condition, [string]$Name) {
  if (-not $Condition) { throw $Name }
  $findings.Add(@{ test = $Name; passed = $true })
}

Push-Location $taskRoot
try {
  New-Item -ItemType Directory -Path $evidenceDirectory -Force | Out-Null
  Remove-Item -LiteralPath (Join-Path $evidenceDirectory 'installer-smoke.json') -Force -ErrorAction SilentlyContinue
  Invoke-TestInstaller
  Assert-Test $true 'NSIS silent installation into the isolated program directory'
  $bundledMapsDir = Join-Path $installDirectory 'resources/bundled-maps'
  $hasBundledMaps = (Test-Path -LiteralPath $bundledMapsDir -PathType Container) -and (@(Get-ChildItem -LiteralPath $bundledMapsDir -Filter '*.rpgmap' -File).Count -gt 0)
  $browserArguments = @('scripts/desktop-browser-smoke.mjs', ('--exe=' + $program), ('--installer=' + $Installer))
  if ([version]($applicationVersion.Split('-')[0]) -ge [version]'4.4.0') {
    if (-not $hasBundledMaps) { throw 'The installed offline editor audit requires bundled maps.' }
    $browserArguments += '--editor-audit'
    if ($env:RPGMAP_P8_INN_EXPORT -eq '1') {
      $browserArguments += '--river-inn-export'
      $browserArguments += '--street-audit'
    }
    if ($env:RPGMAP_P8_INN_IMPORT -eq '1') {
      if ($env:RPGMAP_P8_INN_SHA256 -notmatch '^[a-fA-F0-9]{64}$') { throw 'Missing sender SHA-256 for the transferred map.' }
      $browserArguments += '--river-inn-import'
    }
  }
  if ($explicitMap) {
    $browserArguments += ('--map=' + $explicitMap)
  } elseif ($hasBundledMaps) {
    $browserArguments += '--verify-bundled-lifecycle'
  } else {
    $releaseMap = node (Join-Path $PSScriptRoot 'release-map.mjs') $applicationVersion | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or !$releaseMap.version) { throw 'No release map registered for this application.' }
    $mapCandidates = @((Join-Path $artifactRoot "content-packages/北宋兰州城-$($releaseMap.version).rpgmap"), (Join-Path $taskRoot "release/RPGmap-v$applicationVersion/$($releaseMap.filename)"))
    $fallbackMap = $mapCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    if (-not $fallbackMap) { throw 'No bundled or external release map package found. Supply -Map explicitly.' }
    $browserArguments += ('--map=' + (Resolve-Path -LiteralPath $fallbackMap).Path)
  }
  & node @browserArguments
  if ($LASTEXITCODE -ne 0) { throw 'Installed desktop browser smoke failed.' }
  if ($env:RPGMAP_ASSET_AUDIT -eq '1') {
    & node scripts/release-assets.mjs inspect
    if ($LASTEXITCODE -ne 0) { throw 'Installed release assets do not match the candidate.' }
  }
  $bundledContentFile = Join-Path $dataDirectory 'config/bundled-content.json'
  $bundledContentHash = $null
  if ($hasBundledMaps) {
    if (-not (Test-Path -LiteralPath $bundledContentFile -PathType Leaf)) { throw 'Bundled seed record config/bundled-content.json was not persisted.' }
    $bundledContentHash = (Get-FileHash -LiteralPath $bundledContentFile -Algorithm SHA256).Hash
  }
  $catalog = Get-Content -LiteralPath (Join-Path $dataDirectory 'config/catalog.json') -Raw | ConvertFrom-Json
  $worldFile = Join-Path $dataDirectory ('worlds/' + $catalog.activeWorldId + '/world.json')
  if (-not (Test-Path -LiteralPath $worldFile)) { throw 'The created World was not persisted.' }
  $worldHash = (Get-FileHash -LiteralPath $worldFile -Algorithm SHA256).Hash
  $usersFile = Join-Path $dataDirectory ('worlds/' + $catalog.activeWorldId + '/users.json')
  if (-not (Test-Path -LiteralPath $usersFile)) { throw 'The approved Player permissions were not persisted.' }
  $users = Get-Content -LiteralPath $usersFile -Raw | ConvertFrom-Json
  if (-not $users.users.Count) { throw 'The permissions fixture does not contain a Player.' }
  $usersHash = (Get-FileHash -LiteralPath $usersFile -Algorithm SHA256).Hash
  $contentHashes = @{}
  Get-ChildItem -LiteralPath (Join-Path $dataDirectory 'packages') -Recurse -File | ForEach-Object { $contentHashes[$_.FullName] = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash }
  $canary = Join-Path $installDirectory 'resources/app/assets/obsolete-program-canary.js'
  [IO.File]::WriteAllText($canary, 'old program file owned by the test manifest')
  [IO.File]::AppendAllText((Join-Path $installDirectory 'resources/PROGRAM-FILES.txt'), "resources\app\assets\obsolete-program-canary.js`r`n")
  $userNote = Join-Path $installDirectory 'KEEP-USER-NOTE.txt'
  [IO.File]::WriteAllText($userNote, 'Unmanaged file must survive update and uninstall.')
  $customMap = Join-Path $installDirectory 'resources/Lanzhou-1.1.5.rpgmap'
  if (-not (Test-Path -LiteralPath $customMap)) {
    [IO.File]::WriteAllText($customMap, 'Unregistered player map with a legacy filename.')
  }
  $customMapHash = (Get-FileHash -LiteralPath $customMap -Algorithm SHA256).Hash
  $recoveryRoot = Join-Path $env:LOCALAPPDATA 'RPGmap/ProgramRecovery'
  $previousRecovery = @(Get-ChildItem -LiteralPath $recoveryRoot -Directory -ErrorAction SilentlyContinue | ForEach-Object Name)
  Invoke-TestInstaller
  Assert-Test (-not (Test-Path -LiteralPath $canary)) 'Same-version update removes obsolete manifest-owned files'
  Assert-Test (Test-Path -LiteralPath $userNote) 'Same-version update preserves unmanaged program-directory files'
  Assert-Test ((Get-FileHash -LiteralPath $customMap -Algorithm SHA256).Hash -eq $customMapHash) 'Same-version update leaves unknown map bytes at the original legacy path'
  Assert-Test ((Get-FileHash -LiteralPath $worldFile -Algorithm SHA256).Hash -eq $worldHash) 'Same-version update preserves World bytes'
  Assert-Test ((Get-FileHash -LiteralPath $usersFile -Algorithm SHA256).Hash -eq $usersHash) 'Same-version update preserves approved Player permissions'
  foreach ($file in $contentHashes.Keys) { if (-not (Test-Path -LiteralPath $file) -or (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash -ne $contentHashes[$file]) { throw 'Installed content was changed by program update.' } }
  Assert-Test $true 'Same-version update preserves every installed content file hash'
  if ($bundledContentHash) {
    Assert-Test ((Test-Path -LiteralPath $bundledContentFile -PathType Leaf) -and (Get-FileHash -LiteralPath $bundledContentFile -Algorithm SHA256).Hash -eq $bundledContentHash) 'Same-version update preserves bundled-content seed record'
  }
  $newRecovery = @(Get-ChildItem -LiteralPath $recoveryRoot -Directory | Where-Object { $_.Name -notin $previousRecovery })
  Assert-Test ([bool]($newRecovery | Where-Object { Test-Path -LiteralPath (Join-Path $_.FullName 'resources/app/assets/obsolete-program-canary.js') })) 'Update makes a complete previous-program recovery copy before removal'
  Invoke-TestUninstaller
  Assert-Test (Test-Path -LiteralPath $userNote) 'Uninstall preserves unmanaged files'
  Assert-Test ((Get-FileHash -LiteralPath $customMap -Algorithm SHA256).Hash -eq $customMapHash) 'Uninstall preserves the unregistered player map'
  Assert-Test ((Get-FileHash -LiteralPath $worldFile -Algorithm SHA256).Hash -eq $worldHash) 'Uninstall preserves user World bytes'
  Assert-Test ((Get-FileHash -LiteralPath $usersFile -Algorithm SHA256).Hash -eq $usersHash) 'Uninstall preserves approved Player permissions'
  Invoke-TestInstaller
  & node scripts/desktop-browser-smoke.mjs ('--exe=' + $program) --reuse-data
  if ($LASTEXITCODE -ne 0) { throw 'Reinstalled desktop did not recover existing content.' }
  Assert-Test $true 'Reinstalled desktop reads the same installed map and active World'
  Assert-Test ((Get-FileHash -LiteralPath $usersFile -Algorithm SHA256).Hash -eq $usersHash) 'Reinstalled desktop preserves the same approved Player identities'
  Invoke-TestUninstaller
  Assert-Test $true 'Final test uninstall clears the temporary application registration'
  $record = @{ outcome = 'passed'; at = [DateTime]::UtcNow.ToString('o'); installer = $Installer; installerSha256 = (Get-FileHash -LiteralPath $Installer -Algorithm SHA256).Hash.ToLowerInvariant(); installDirectory = $installDirectory; dataDirectory = $dataDirectory; findings = $findings; limitations = @('Executed on the development Windows host, not a clean Windows VM.', 'Update uses the same application version; this is not a cross-version upgrade test.', 'An interrupted NSIS extraction and automatic program rollback were not tested.', 'System Node.js is used only to drive the test; the installed application runs its bundled Electron runtime.') }
  $record | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidenceDirectory 'installer-smoke.json') -Encoding utf8
  $findings | ConvertTo-Json -Depth 5
} catch {
  @{ outcome = 'failed'; at = [DateTime]::UtcNow.ToString('o'); installer = $Installer; installerSha256 = (Get-FileHash -LiteralPath $Installer -Algorithm SHA256).Hash.ToLowerInvariant(); findings = $findings; error = $_.Exception.Message } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidenceDirectory 'installer-smoke.json') -Encoding utf8
  throw
} finally { Pop-Location }
