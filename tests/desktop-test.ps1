# Windows PowerShell 5.1. Exercise the actual downloader logic with a local, non-executable ZIP.
. (Join-Path $PSScriptRoot '..\scripts\desktop-test.ps1')
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression
$originalLocal = $env:LOCALAPPDATA
$originalWorld = $env:RPGMAP_WORLD_ID
$base = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
$fixture = Join-Path $base ('rpgmap-launch-' + [guid]::NewGuid().ToString('N'))
$sha = 'a' * 40
$run = [pscustomobject]@{id=1234;path=".github/workflows/$workflow";head_sha=$sha;head_branch='main';event='push';status='completed';conclusion='success'}
$file = [pscustomobject]@{id=88;name="RPGmap-test-$sha";digest='';size_in_bytes=0;expired=$false}
function Read-GitHub([string]$Route) {
  if ($Route -eq 'git/ref/heads/main') { return @{object=@{sha=$sha}} }
  if ($Route -like 'actions/workflows/*') { return @{workflow_runs=@($run)} }
  if ($Route -like 'contents/package.json*') { return @{content=[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes('{"version":"4.1.0"}'))} }
  if ($Route -like 'actions/runs/1234/artifacts*') { return @{artifacts=@($file)} }
  throw "Unexpected request $Route"
}
function New-DownloadRequest($Candidate, [long]$First, [long]$Last) {
  if ($ArchivePath) { throw 'A local archive must never trigger a download' }
  if ($Candidate.artifactId -ne '88' -or $First -lt 0 -or $Last -ge $Candidate.bytes) { throw 'Wrong range' }
  $start = [Diagnostics.ProcessStartInfo]::new()
  $start.FileName = (Get-Process -Id $PID).Path
  $start.Arguments = '-NoLogo -NonInteractive -NoProfile -Command "$bytes = [IO.File]::ReadAllBytes($env:RPGMAP_SAMPLE); [Console]::OpenStandardOutput().Write($bytes, [int]$env:RPGMAP_FIRST, [int]$env:RPGMAP_SIZE)"'
  $start.EnvironmentVariables['RPGMAP_SAMPLE'] = "$fixture\sample.zip"
  $start.EnvironmentVariables['RPGMAP_FIRST'] = [string]$First
  $length = $Last - $First + 1
  if ($Candidate -is [hashtable]) {
    $key = [string]$First
    $Candidate.calls[$key] = 1 + [int]$Candidate.calls[$key]
    if ($First -eq 0 -and $Candidate.calls[$key] -le $Candidate.truncate) { $length-- }
  }
  $start.EnvironmentVariables['RPGMAP_SIZE'] = [string]$length
  return $start
}

function Test-SegmentedDownload {
  # Longer than two minutes in total, but never two minutes without a new byte.
  $part = @{buffer=[IO.MemoryStream]::new();position=0L;updated=0L}
  try {
    foreach ($now in 90000,180000,270000) {
      $part.buffer.WriteByte(8)
      if (Test-DownloadStalled $part $now) { throw 'A slow but active download timed out' }
    }
    if ((Test-DownloadStalled $part 389999) -or !(Test-DownloadStalled $part 390000)) { throw 'Incorrect idle timeout' }
  } finally { $part.buffer.Dispose() }

  # A truncated first range must be fetched again, without refetching the tail.
  $bytes = [byte[]]::new(4MB + 129)
  [Random]::new(410).NextBytes($bytes)
  [IO.File]::WriteAllBytes("$fixture\sample.zip", $bytes)
  $candidate = @{bytes=$bytes.Length;artifactId='88';calls=@{};truncate=1}
  Save-Artifact $candidate "$fixture\joined.zip"
  if ($candidate.calls['0'] -ne 2 -or $candidate.calls['4194304'] -ne 1 -or
      (Get-Digest "$fixture\joined.zip") -ne (Get-Digest "$fixture\sample.zip")) { throw 'Failed binary range retry' }

  $broken = @{bytes=128;artifactId='88';calls=@{};truncate=3}
  Assert-Rejected { Save-Artifact $broken "$fixture\broken.zip" } '分段下载失败'
  if ($broken.calls['0'] -ne 3) { throw 'Expected exactly two retries' }
}

function Assert-Rejected([scriptblock]$Operation, [string]$Reason) {
  try { & $Operation } catch {
    if ($_.Exception.Message -notlike "*$Reason*") { throw }
    return
  }
  throw "Should have refused $Reason"
}
function New-SampleZip([string]$Extra = '') {
  $out = "$fixture\sample.zip"
  [IO.File]::Delete($out)
  $zip = [IO.Compression.ZipFile]::Open($out, 'Create')
  try {
    foreach ($relative in $names) {
      [void][IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, "$fixture\$relative", $relative)
    }
    if ($Extra) { [void]$zip.CreateEntry($Extra) }
  } finally { $zip.Dispose() }
  $file.digest = 'sha256:' + (Get-Digest $out)
  $file.size_in_bytes = (Get-Item $out).Length
}
try {
  $env:LOCALAPPDATA = $fixture
  $env:RPGMAP_WORLD_ID = 'do-not-inherit'
  [void][IO.Directory]::CreateDirectory("$fixture\installer")
  [void][IO.Directory]::CreateDirectory("$fixture\portable\resources")
  $exe = 'RPGmap-Setup-4.1.0.exe'
  [IO.File]::WriteAllText("$fixture\installer\$exe", 'installer')
  [IO.File]::WriteAllText("$fixture\installer\README.md", '测试')
  Test-SegmentedDownload
  $hash = Get-Digest "$fixture\installer\$exe"
  if ($hash -cne '9c0d294c05fc1d88d698034609bb81c0c69196327594e4c69d2915c80fd9850c') { throw 'Incorrect SHA-256 for installer fixture' }
  [IO.File]::WriteAllLines("$fixture\installer\SHA256SUMS.txt", [string[]]@("$hash *$exe", "$(Get-Digest "$fixture\installer\README.md") *README.md"))
  [IO.File]::WriteAllText("$fixture\portable\RPGmap.exe", 'dummy')
  $payload = @{appId='org.rpgmap.desktop';version='4.1.0';source=@{commit=$sha;sourceDirty=$false}}
  [IO.File]::WriteAllText("$fixture\portable\resources\INSTALL-MANIFEST.json", ($payload | ConvertTo-Json))
  $names = @("installer/$exe",'installer/README.md','installer/SHA256SUMS.txt','portable/RPGmap.exe','portable/resources/INSTALL-MANIFEST.json')
  $records = foreach ($name in $names) {
    @{path=$name;sha256=(Get-Digest "$fixture\$name");bytes=(Get-Item "$fixture\$name").Length}
  }
  $manifest = @{schemaVersion=1;sourceCommit=$sha;version='4.1.0';runId='1234';installerSha256=$hash;files=$records}
  [IO.File]::WriteAllText("$fixture\manifest.json", ($manifest | ConvertTo-Json -Depth 5))
  $names += 'manifest.json'
  New-SampleZip
  $run.head_branch = 'topic'
  Assert-Rejected { Get-TestCandidate } '来源'
  $run.head_branch = 'main'
  $run.status = 'queued'
  Assert-Rejected { Get-TestCandidate } '稍后'
  $run.status = 'completed'
  $run.conclusion = 'failure'
  Assert-Rejected { Get-TestCandidate } '未通过'
  $run.conclusion = 'success'
  $file.expired = $true
  Assert-Rejected { Get-TestCandidate } '有效'
  $file.expired = $false
  $VerifyOnly = $true
  Invoke-DesktopTest
  $folder = (Get-ChildItem "$fixture\RPGmap-CandidateTests" -Directory).FullName
  if ((Test-Path "$folder\candidate.zip") -or !([IO.File]::ReadAllText("$folder\验收信息.txt").Contains($hash))) { throw 'Bad download receipt' }
  $start = New-PreviewStart $folder
  if ($start.EnvironmentVariables['RPGMAP_WORLD_ID'] -or $start.EnvironmentVariables['RPGMAP_CANDIDATE_TEST'] -ne '1' -or
      $start.EnvironmentVariables['RPGMAP_PORT'] -ne '0' -or $start.EnvironmentVariables['RPGMAP_DATA_DIR'] -ne "$folder\UserData" -or
      $start.EnvironmentVariables['RPGMAP_DISCOVERY_DIR'] -ne "$folder\discovery") { throw 'Unexpected shared profile' }
  & {
    $ArchivePath = "$fixture\玩家下载 [4.1.0] (1).zip"
    [IO.File]::Copy("$fixture\sample.zip", $ArchivePath)
    $before = Get-Digest $ArchivePath
    Invoke-DesktopTest
    $receipts = @(Get-ChildItem -LiteralPath "$fixture\RPGmap-CandidateTests" -Filter '验收信息.txt' -Recurse)
    if ($receipts.Count -ne 2 -or (Get-Digest $ArchivePath) -cne $before) { throw 'Local archive not preserved' }
    $bad = [IO.File]::ReadAllBytes($ArchivePath)
    $bad[2] = $bad[2] -bxor 1
    [IO.File]::WriteAllBytes($ArchivePath, $bad)
    $changed = Get-Digest $ArchivePath
    Assert-Rejected { Invoke-DesktopTest } 'SHA-256'
    if ((Get-Digest $ArchivePath) -cne $changed) { throw 'Unverified local ZIP was modified' }
    if (@(Get-ChildItem -LiteralPath "$fixture\RPGmap-CandidateTests" -Filter '验收信息.txt' -Recurse).Count -ne 2) { throw 'Receipt issued for different bytes' }
    $ArchivePath = "$fixture\installer\$exe"
    Assert-Rejected { Invoke-DesktopTest } 'RPGmap-test'
  }
  $file.digest = 'sha256:' + ('0' * 64)
  Assert-Rejected { Invoke-DesktopTest } 'SHA-256'
  New-SampleZip 'portable/../../escape.txt'
  Assert-Rejected { Invoke-DesktopTest } '路径'
  New-SampleZip 'portable/rpgmap.exe'
  Assert-Rejected { Invoke-DesktopTest } '重复'
  [IO.File]::WriteAllText("$fixture\installer\$exe", 'replaced!')
  New-SampleZip
  Assert-Rejected { Invoke-DesktopTest } '文件校验'
  Write-Host 'Desktop test launcher checks passed.'
} finally {
  $env:LOCALAPPDATA = $originalLocal
  $env:RPGMAP_WORLD_ID = $originalWorld
  if ([IO.Directory]::Exists($fixture)) {
    $resolved = (Resolve-Path -LiteralPath $fixture).Path
    if ($resolved -ne $fixture -or [IO.Directory]::GetParent($resolved).FullName -ne $base.TrimEnd('\') -or
        [IO.Path]::GetFileName($resolved) -notmatch '^rpgmap-launch-[a-f0-9]{32}$') { throw 'Invalid fixture path.' }
    Remove-Item -LiteralPath $resolved -Force -Recurse
  }
}
