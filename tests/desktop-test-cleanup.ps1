$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$tool = Join-Path $PSScriptRoot '..\scripts\desktop-test-cleanup.ps1'
$previousLocal = $env:LOCALAPPDATA
$tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$fixture = Join-Path $tempRoot ('rpgmap-cleanup-' + [guid]::NewGuid().ToString('N'))
$sessionRoot = Join-Path $fixture 'RPGmap-CandidateTests'
$outside = Join-Path $fixture 'RPGmap\UserData'
$junction = $null
$lease = $null

function New-TestSession {
  $key = [guid]::NewGuid().ToString('N')
  $path = Join-Path $sessionRoot "session-$key"
  [void][IO.Directory]::CreateDirectory((Join-Path $path 'UserData\worlds'))
  [IO.File]::WriteAllText((Join-Path $path 'UserData\worlds\test.txt'), 'test')
  [IO.File]::WriteAllText((Join-Path $path '.active.lock'), '')
  $json = @{schemaVersion=1;kind='rpgmap-desktop-test';sessionId=$key;version='4.1.0';commit=('a'*40);runId='123'} | ConvertTo-Json
  [IO.File]::WriteAllText((Join-Path $path '.rpgmap-test.json'), $json)
  return $path
}
function Assert-Cleanup([bool]$Condition, [string]$Message) {
  if (!$Condition) { throw $Message }
}
function Read-Host { return $confirmation }

try {
  $env:LOCALAPPDATA = $fixture
  $confirmation = 'ALL'
  & $tool -Preview
  Assert-Cleanup (!(Test-Path -LiteralPath $sessionRoot)) 'A preview created the candidate root.'
  [void][IO.Directory]::CreateDirectory($outside)
  $protected = Join-Path $outside 'world.json'
  [IO.File]::WriteAllText($protected, 'protected')
  $first = New-TestSession
  $second = New-TestSession
  $running = New-TestSession
  $lease = [IO.File]::Open((Join-Path $running '.active.lock'), 'Open', 'ReadWrite', 'None')
  $unknown = New-TestSession
  [IO.File]::WriteAllText((Join-Path $unknown 'private.txt'), 'private')
  $invalid = New-TestSession
  [IO.File]::Copy((Join-Path $first '.rpgmap-test.json'), (Join-Path $invalid '.rpgmap-test.json'), $true)
  $unmarked = New-TestSession
  [IO.File]::Delete((Join-Path $unmarked '.rpgmap-test.json'))
  $linked = New-TestSession
  $junction = Join-Path $linked 'UserData\worlds\outside'
  [void](New-Item -ItemType Junction -Path $junction -Target $outside)

  & $tool -Preview
  Assert-Cleanup ((Test-Path -LiteralPath $first) -and (Test-Path -LiteralPath $second)) 'Preview removed a test folder.'
  $confirmation = ''
  & $tool
  Assert-Cleanup ((Test-Path -LiteralPath $first) -and (Test-Path -LiteralPath $second)) 'Cancel removed a test folder.'
  $confirmation = '1'
  & $tool -SessionId ((Split-Path -Leaf $first).Substring(8))
  Assert-Cleanup (!(Test-Path -LiteralPath $first) -and (Test-Path -LiteralPath $second)) 'Selection touched the wrong folder.'
  $confirmation = 'ALL'
  & $tool
  Assert-Cleanup (!(Test-Path -LiteralPath $second)) 'The eligible test folder was not removed.'
  foreach ($kept in @($running, $unknown, $invalid, $unmarked, $linked)) {
    Assert-Cleanup (Test-Path -LiteralPath (Join-Path $kept 'UserData\worlds\test.txt')) "Unexpected removal in $kept"
  }
  Assert-Cleanup ([IO.File]::ReadAllText($protected) -ceq 'protected') 'Cleanup followed a junction.'
  Write-Host 'Desktop test cleanup checks passed.'
} finally {
  $env:LOCALAPPDATA = $previousLocal
  if ($lease) { $lease.Dispose() }
  if ($junction -and [IO.Directory]::Exists($junction)) { [IO.Directory]::Delete($junction) }
  if ([IO.Directory]::Exists($fixture)) {
    $resolved = (Resolve-Path -LiteralPath $fixture).Path
    if ($resolved -ne $fixture -or [IO.Directory]::GetParent($resolved).FullName -ne $tempRoot.TrimEnd('\') -or
        [IO.Path]::GetFileName($resolved) -notmatch '^rpgmap-cleanup-[a-f0-9]{32}$') { throw 'Invalid fixture path.' }
    Remove-Item -LiteralPath $resolved -Force -Recurse
  }
}
