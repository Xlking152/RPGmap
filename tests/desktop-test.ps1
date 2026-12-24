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
function Save-Artifact($Candidate, [string]$Path) {
  if ($Candidate.artifactId -ne '88') { throw 'Wrong artifact id' }
  [IO.File]::Copy("$fixture\sample.zip", $Path)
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
