param(
  [Parameter(Mandatory)][string]$Installer,
  [string]$Map = '',
  [Parameter(Mandatory)][string]$ExpectedInstallerSha256,
  [Parameter(Mandatory)][string]$ExpectedSourceCommit,
  [Parameter(Mandatory)][string]$PreviousInstaller,
  [Parameter(Mandatory)][string]$PreviousInstallerSha256,
  [Parameter(Mandatory)][string]$PreviousSourceCommit,
  [string]$ExpectedPreviousVersion = '',
  [string]$ReleaseStage = '',
  [string]$UnpackedExecutable = '',
  [string]$LegacyDirectory = '',
  [string]$MinimalMap = ''
)
$ErrorActionPreference = 'Stop'
$taskRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$artifactRoot = Join-Path $taskRoot 'artifact'
$installDirectory = [IO.Path]::GetFullPath((Join-Path $artifactRoot 'desktop-install-smoke/program'))
$program = Join-Path $installDirectory 'RPGmap.exe'
$uninstaller = Join-Path $installDirectory 'Uninstall RPGmap.exe'
$dataDirectory = Join-Path $artifactRoot 'desktop-smoke/UserData'
$evidenceDirectory = Join-Path $artifactRoot 'desktop-smoke/evidence'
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
$findings = [Collections.Generic.List[object]]::new()
$previousExpectedSource = $env:RPGMAP_SMOKE_EXPECTED_SOURCE_COMMIT
$testInstallationStarted = $false
$testOwnsRegistration = $false
$completed = $false
$currentApplicationVersion = (Get-Content -LiteralPath (Join-Path $taskRoot 'package.json') -Raw | ConvertFrom-Json).version
$previousApplicationVersion = $null
$fixtureHashes = @{}
$fixturePackageHashes = @{}
$hostedWindows = $env:RUNNER_ENVIRONMENT -eq 'github-hosted' -and $env:RUNNER_OS -eq 'Windows'

function Assert-Acceptance([bool]$Condition, [string]$Description) {
  if (-not $Condition) { throw $Description }
  $findings.Add(@{ test = $Description; passed = $true })
}
function Assert-NoOtherDesktop {
  if (@(Get-Process -Name RPGmap -ErrorAction SilentlyContinue).Count) { throw 'An existing RPGmap process must remain untouched. Close it normally before running the isolated acceptance.' }
}
function Assert-OwnedDirectory {
  if (-not $installDirectory.StartsWith($artifactRoot + [IO.Path]::DirectorySeparatorChar, [StringComparison]::OrdinalIgnoreCase)) { throw 'Unsafe test installation target.' }
  foreach ($directory in @($artifactRoot, (Join-Path $artifactRoot 'desktop-install-smoke'), $installDirectory)) {
    if ((Test-Path -LiteralPath $directory) -and ((Get-Item -LiteralPath $directory -Force).Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'The acceptance program directory cannot follow a junction or symlink.' }
  }
}
function Assert-FileHash([string]$File, [string]$Expected) {
  if ($Expected -notmatch '^[0-9a-fA-F]{64}$') { throw 'A frozen SHA-256 is required.' }
  if ((Get-FileHash -LiteralPath $File -Algorithm SHA256).Hash -ne $Expected) { throw 'Installer bytes differ from the supplied frozen SHA-256.' }
}
function Assert-InstalledSource([string]$Commit, [string]$Version) {
  $manifest = Get-Content -LiteralPath (Join-Path $installDirectory 'resources/INSTALL-MANIFEST.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  if ($manifest.appId -ne 'org.rpgmap.desktop' -or $manifest.source.commit -ne $Commit -or
      $manifest.source.sourceDirty -ne $false -or $manifest.version -ne $manifest.source.version -or
      ($Version -and $manifest.version -ne $Version)) { throw 'Unexpected installed version or source commit.' }
  return $manifest.version
}
function Install-IntoTestDirectory([string]$File) {
  Assert-NoOtherDesktop
  Assert-OwnedDirectory
  $process = Start-Process -FilePath $File -ArgumentList @('/S', ('/D=' + $installDirectory)) -WindowStyle Hidden -Wait -PassThru
  if ($process.ExitCode -ne 0 -or -not (Test-Path -LiteralPath $program)) { throw 'NSIS could not install the release payload into the test directory.' }
  Assert-RegisteredTarget
  $script:testInstallationStarted = $true
}
function Remove-OwnedInstallation {
  Assert-NoOtherDesktop
  Assert-OwnedDirectory
  if (Test-Path -LiteralPath $uninstallKey) {
    $registration = Get-ItemProperty -LiteralPath $uninstallKey
    if ($registration.InstallLocation -and [IO.Path]::GetFullPath($registration.InstallLocation).TrimEnd('\') -ne $installDirectory.TrimEnd('\')) {
      throw 'Refusing cleanup: the current registry entry belongs to another installation.'
    }
    $registeredUninstaller = $null
    $uninstallCommand = [string]$registration.UninstallString
    if ($uninstallCommand -match '^"([^"]+)"(?:\s|$)') { $registeredUninstaller = $Matches[1] }
    elseif ($uninstallCommand -match '^(.+?\.exe)(?:\s|$)') { $registeredUninstaller = $Matches[1] }
    if (-not $registeredUninstaller -or [IO.Path]::GetFullPath($registeredUninstaller) -ne $uninstaller) {
      throw 'Refusing cleanup: the registered uninstaller does not belong to the verified test directory.'
    }
  }
  if (Test-Path -LiteralPath $uninstaller) {
    $process = Start-Process -FilePath $uninstaller -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
    if ($process.ExitCode -ne 0) { throw 'The test uninstaller did not finish normally.' }
    $deadline = [DateTime]::UtcNow.AddSeconds(60)
    while (((Test-Path -LiteralPath $program) -or (Test-Path -LiteralPath $installKey) -or (Test-Path -LiteralPath $uninstallKey)) -and [DateTime]::UtcNow -lt $deadline) { Start-Sleep -Milliseconds 250 }
  }
  $remaining = @($program, $installKey, $uninstallKey | Where-Object { Test-Path -LiteralPath $_ })
  if ($remaining.Count) { throw ('Temporary test installation was not cleared: ' + ($remaining -join ', ')) }
  $script:testInstallationStarted = $false
}
function Invoke-BrowserAcceptance([string]$Executable, [string]$Commit, [string[]]$ExtraArguments) {
  $env:RPGMAP_SMOKE_EXPECTED_SOURCE_COMMIT = $Commit
  $arguments = @('scripts/desktop-browser-smoke.mjs', ('--exe=' + $Executable), ('--expected-source=' + $Commit)) + $ExtraArguments
  & node @arguments
  if ($LASTEXITCODE -ne 0) { throw 'Frozen executable browser acceptance failed; its failure evidence is preserved.' }
}
function Get-FixtureHashes {
  $hashes = @{}
  foreach ($directory in @((Join-Path $dataDirectory 'worlds'), (Join-Path $dataDirectory 'packages'))) {
    Get-ChildItem -LiteralPath $directory -Recurse -File | ForEach-Object {
      $relative = $_.FullName.Substring($dataDirectory.Length + 1)
      $hashes[$relative] = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
    }
  }
  foreach ($relative in @('config/catalog.json', 'config/bundled-content.json')) {
    $file = Join-Path $dataDirectory $relative
    if ($relative -eq 'config/catalog.json' -or (Test-Path -LiteralPath $file)) {
      $hashes[$relative] = (Get-FileHash -LiteralPath $file -Algorithm SHA256).Hash
    }
  }
  return $hashes
}
function Get-PackageHashes {
  $hashes = @{}
  $packagesDirectory = Join-Path $dataDirectory 'packages'
  if (Test-Path -LiteralPath $packagesDirectory -PathType Container) {
    Get-ChildItem -LiteralPath $packagesDirectory -Recurse -File | ForEach-Object {
      $relative = $_.FullName.Substring($dataDirectory.Length + 1)
      $hashes[$relative] = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
    }
  }
  return $hashes
}
function Assert-PackageHashes([hashtable]$Before, [string]$Message) {
  $after = Get-PackageHashes
  # First launch can seed new map IDs and versions alongside the old ones.
  foreach ($file in $Before.Keys) { if ($after[$file] -ne $Before[$file]) { throw $Message } }
  foreach ($file in $after.Keys) {
    if (-not $Before.ContainsKey($file) -and $file -notmatch '^packages[\\/]maps[\\/]') {
      throw 'Unexpected non-map package added during runtime upgrade.'
    }
  }
}
function Assert-FixtureHashes([hashtable]$Before) {
  $after = Get-FixtureHashes
  if ($Before.Count -ne $after.Count) { throw 'Cross-version installer changed the fixture file set.' }
  foreach ($file in $Before.Keys) { if ($after[$file] -ne $Before[$file]) { throw 'Cross-version installer changed a World, permissions, package or catalogue file.' } }
}

Push-Location $taskRoot
try {
  Assert-OwnedDirectory
  foreach ($key in $registryKeys) { if (Test-Path -LiteralPath $key) { throw 'An RPGmap installation is already registered. This driver never replaces an existing user installation.' } }
  Assert-NoOtherDesktop
  New-Item -ItemType Directory -Path $evidenceDirectory -Force | Out-Null
  $Installer = (Resolve-Path -LiteralPath $Installer).Path
  if ($Map) { $Map = (Resolve-Path -LiteralPath $Map).Path }
  $PreviousInstaller = (Resolve-Path -LiteralPath $PreviousInstaller).Path
  if ($ReleaseStage) { $ReleaseStage = (Resolve-Path -LiteralPath $ReleaseStage).Path }
  if ($LegacyDirectory) {
    if (-not $UnpackedExecutable) { $UnpackedExecutable = Join-Path $artifactRoot 'desktop/win-unpacked/RPGmap.exe' }
    $UnpackedExecutable = (Resolve-Path -LiteralPath $UnpackedExecutable).Path
  }
  if ($ExpectedSourceCommit -notmatch '^[0-9a-fA-F]{40}$' -or $PreviousSourceCommit -notmatch '^[0-9a-fA-F]{40}$') { throw 'A full frozen source commit is required.' }
  Assert-FileHash $Installer $ExpectedInstallerSha256
  Assert-FileHash $PreviousInstaller $PreviousInstallerSha256
  $testOwnsRegistration = $true
  Install-IntoTestDirectory $PreviousInstaller
  $previousApplicationVersion = Assert-InstalledSource $PreviousSourceCommit $ExpectedPreviousVersion
  $previousBundledDir = Join-Path $installDirectory 'resources/bundled-maps'
  $previousHasBundled = (Test-Path -LiteralPath $previousBundledDir -PathType Container) -and (@(Get-ChildItem -LiteralPath $previousBundledDir -Filter '*.rpgmap' -File).Count -gt 0)
  $previousMapArgs = @('--prepare-upgrade-fixture')
  if ($Map) {
    $previousMapArgs = @(('--map=' + $Map)) + $previousMapArgs
  } elseif (-not $previousHasBundled) {
    $prevMap = node (Join-Path $PSScriptRoot 'release-map.mjs') $previousApplicationVersion | ConvertFrom-Json
    if ($LASTEXITCODE -ne 0 -or !$prevMap.version) { throw 'No release map registered for the previous application version.' }
    $mapCandidates = @((Join-Path $artifactRoot "content-packages/北宋兰州城-$($prevMap.version).rpgmap"), (Join-Path $taskRoot "release/RPGmap-v$previousApplicationVersion/$($prevMap.filename)"))
    $resolvedPrevMap = $mapCandidates | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    if (-not $resolvedPrevMap) { throw 'Previous installer has no bundled map and no external map archive was found. Supply -Map explicitly.' }
    $Map = (Resolve-Path -LiteralPath $resolvedPrevMap).Path
    $previousMapArgs = @(('--map=' + $Map)) + $previousMapArgs
  }
  Invoke-BrowserAcceptance $program $PreviousSourceCommit $previousMapArgs
  $fixtureHashes = Get-FixtureHashes
  $fixturePackageHashes = Get-PackageHashes
  if (!$fixturePackageHashes.Count) { throw 'Historical package inventory is empty.' }
  $catalog = Get-Content -LiteralPath (Join-Path $dataDirectory 'config/catalog.json') -Raw -Encoding UTF8 | ConvertFrom-Json
  $fixtureUsersFile = Join-Path $dataDirectory ('worlds/' + $catalog.activeWorldId + '/users.json')
  $fixtureUsers = (Get-Content -LiteralPath $fixtureUsersFile -Raw -Encoding UTF8 | ConvertFrom-Json).users
  if (-not $fixtureUsers.Count) { throw 'The historical fixture must contain an approved Player identity.' }
  Install-IntoTestDirectory $Installer
  [void](Assert-InstalledSource $ExpectedSourceCommit $currentApplicationVersion)
  if ($ReleaseStage) {
    & node scripts/verify-desktop-package.mjs "--stage=$ReleaseStage" "--installed=$installDirectory"
    if ($LASTEXITCODE -ne 0) { throw 'Upgraded program files differ from the frozen stage or stale files remain.' }
    Assert-Acceptance $true 'Upgraded program directory matches the release payload before first launch'
  }
  Assert-FixtureHashes $fixtureHashes
  Assert-Acceptance $true "Actual $previousApplicationVersion to $currentApplicationVersion installer upgrade preserves World, WAL, Player permissions, packages and catalogue bytes before the new runtime opens"
  $upgradeArguments = @('--reuse-data', '--exercise-input', '--verify-upgrade-fixture', '--screenshots')
  $verifyStudio = $currentApplicationVersion -eq '4.5.1' -and $previousApplicationVersion -in @('4.4.1','4.5.0')
  if ($verifyStudio) { $upgradeArguments += '--verify-studio' }
  Invoke-BrowserAcceptance $program $ExpectedSourceCommit $upgradeArguments
  if ($verifyStudio) {
    $report = Get-Content -Raw -Encoding UTF8 -LiteralPath (Join-Path $evidenceDirectory 'desktop-upgraded-smoke.json') | ConvertFrom-Json
    $studio = @($report.findings | Where-Object { $_.passed -and $_.studio } | ForEach-Object { $_.studio })
    if ($studio.Count -ne 8) { throw 'Missing installed world results' }
  }
  Assert-PackageHashes $fixturePackageHashes "Upgraded $currentApplicationVersion runtime changed or removed an existing UserData package"
  Assert-Acceptance $true "$currentApplicationVersion runtime preserves existing UserData/packages bytes after startup and restart"
  $recoveredUsers = (Get-Content -LiteralPath $fixtureUsersFile -Raw -Encoding UTF8 | ConvertFrom-Json).users
  foreach ($user in $fixtureUsers) {
    $recovered = @($recoveredUsers | Where-Object { $_.id -eq $user.id })
    if ($recovered.Count -ne 1 -or ($recovered[0] | ConvertTo-Json -Depth 32 -Compress) -cne ($user | ConvertTo-Json -Depth 32 -Compress)) { throw 'An existing approved Player identity changed after upgrade restart and first drag.' }
  }
  Assert-Acceptance $true "$currentApplicationVersion performs a real first Token drag and normal restart after cross-version upgrade while retaining the existing Player identity"
  $newHasBundled = (Test-Path -LiteralPath (Join-Path $installDirectory 'resources/bundled-maps') -PathType Container) -and (@(Get-ChildItem -LiteralPath (Join-Path $installDirectory 'resources/bundled-maps') -Filter '*.rpgmap' -File).Count -gt 0)
  Remove-OwnedInstallation

  $env:RPGMAP_SMOKE_EXPECTED_SOURCE_COMMIT = $ExpectedSourceCommit
  $smokeParams = @{ Installer = $Installer }
  if (-not $newHasBundled -and $Map) { $smokeParams.Map = $Map }
  & (Join-Path $PSScriptRoot 'desktop-installer-smoke.ps1') @smokeParams
  Assert-Acceptance $true "$currentApplicationVersion clean installation, active update with normal shutdown, program cleanup, UserData preservation and uninstall/reinstall complete"
  if ($LegacyDirectory) {
    $legacyArguments = @(('--legacy-directory=' + $LegacyDirectory), '--screenshots')
    if (-not $newHasBundled -and $Map) { $legacyArguments = @(('--map=' + $Map)) + $legacyArguments }
    if ($MinimalMap) { $legacyArguments += '--scene-audit'; $legacyArguments += ('--minimal-map=' + $MinimalMap) }
    Invoke-BrowserAcceptance $UnpackedExecutable $ExpectedSourceCommit $legacyArguments
    Assert-Acceptance $true 'Actual old data is copied through the formal import API into temporary UserData and the source inventory remains unchanged'
  }
  Assert-FileHash $Installer $ExpectedInstallerSha256
  Assert-NoOtherDesktop
  foreach ($key in $registryKeys) { if (Test-Path -LiteralPath $key) { throw 'Acceptance left an installation registered.' } }
  $completed = $true
} catch {
  $findings.Add(@{ test = 'Sequential frozen release acceptance'; passed = $false; error = $_.Exception.Message })
  throw
} finally {
  if ($testOwnsRegistration -and ($testInstallationStarted -or (Test-Path -LiteralPath $uninstallKey))) {
    try { Remove-OwnedInstallation; $findings.Add(@{ test = 'Failed run cleans up only its own registered test installation without killing a running app'; passed = $true }) }
    catch { $findings.Add(@{ test = 'Test cleanup blocked to preserve another installation or a running app'; passed = $false; error = $_.Exception.Message }) }
  }
  if (Test-Path -LiteralPath $evidenceDirectory) {
    # The detailed report stays local. Do not upload UserData, logs, raw
    # exception text, installation paths, screenshots or Player identities.
    $summary = @{
      outcome = $(if ($completed) { 'passed' } else { 'failed' })
      hostedWindows = $hostedWindows
      at = [DateTime]::UtcNow.ToString('o')
      version = $currentApplicationVersion
      expectedSourceCommit = $ExpectedSourceCommit
      installerSha256 = $ExpectedInstallerSha256.ToLowerInvariant()
      previousVersion = $previousApplicationVersion
      previousSourceCommit = $PreviousSourceCommit
      previousInstallerSha256 = $PreviousInstallerSha256.ToLowerInvariant()
      comparedFixtureFiles = $fixtureHashes.Count
      comparedPackageFiles = $fixturePackageHashes.Count
      checks = @($findings | ForEach-Object { @{ test = $_.test; passed = $_.passed } })
    }
    if ($studio) { $summary.studio = $studio }
    $summary | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidenceDirectory 'upgrade-summary.json') -Encoding UTF8
    @{ outcome = $(if ($completed) { 'passed' } else { 'failed' }); at = [DateTime]::UtcNow.ToString('o');
      expectedSourceCommit = $ExpectedSourceCommit; version = $currentApplicationVersion; previousVersion = $previousApplicationVersion; installer = $Installer; installerSha256 = $ExpectedInstallerSha256.ToLowerInvariant();
      previousSourceCommit = $PreviousSourceCommit; previousInstallerSha256 = $PreviousInstallerSha256.ToLowerInvariant();
      hostedWindows = $hostedWindows
      findings = $findings; limitations = @('NSIS extraction interruption and rollback were not executed.', 'Native file chooser selection is not automated.', 'Private legacy UserData is stored only in temporary artifact/desktop-smoke/UserData and must not be distributed.')
    } | ConvertTo-Json -Depth 8 | Set-Content -LiteralPath (Join-Path $evidenceDirectory 'desktop-release-acceptance.json') -Encoding utf8
  }
  $env:RPGMAP_SMOKE_EXPECTED_SOURCE_COMMIT = $previousExpectedSource
  Pop-Location
}
