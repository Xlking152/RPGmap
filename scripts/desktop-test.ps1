[CmdletBinding()]
param([switch]$Check, [switch]$VerifyOnly, [switch]$Installer, [ValidateNotNullOrEmpty()][string]$ArchivePath)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$repository = 'Xlking152/RPGmap'
$workflow = 'desktop-candidate.yml'
$web = "https://github.com/$repository"

function Read-GitHub([string]$Route) {
  $json = & gh.exe api --hostname github.com "repos/$repository/$Route"
  if ($LASTEXITCODE) { throw '无法查询 GitHub，请检查网络和 gh auth status 的登录状态。' }
  return ($json -join [Environment]::NewLine | ConvertFrom-Json)
}

function Get-TestCandidate {
  $commit = (Read-GitHub 'git/ref/heads/main').object.sha
  if ($commit -cnotmatch '^[a-f0-9]{40}$') { throw '无法确定 main 提交。' }
  $runs = Read-GitHub "actions/workflows/$workflow/runs?branch=main&event=push&head_sha=$commit&per_page=1"
  if (!$runs.workflow_runs.Count) { throw "当前 main 尚未生成候选。请查看 $web/actions/workflows/$workflow" }
  $run = $runs.workflow_runs[0]
  $runId = [string]$run.id
  if ($runId -notmatch '^[1-9]\d*$' -or $run.path -cne ".github/workflows/$workflow" -or
      $run.head_sha -cne $commit -or $run.head_branch -cne 'main' -or $run.event -cne 'push') {
    throw '候选运行来源不匹配。'
  }
  Write-Host "main  $commit"
  Write-Host "运行  $web/actions/runs/$runId"
  if ($run.status -ne 'completed') { throw '云端仍在构建或测试，请稍后重试。不会回退到旧版本。' }
  if ($run.conclusion -ne 'success') { throw "云端验收未通过 ($($run.conclusion))，请查看上方运行记录。" }
  $pkg = Read-GitHub "contents/package.json?ref=$commit"
  $version = ([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($pkg.content)) | ConvertFrom-Json).version
  if ($version -notmatch '^4\.\d+\.\d+$') { throw '需要 v4 的正式版本号，候选批次通过提交和运行编号区分。' }
  $name = "RPGmap-test-$commit"
  $items = Read-GitHub "actions/runs/$runId/artifacts?name=$name"
  $found = @($items.artifacts | Where-Object { $_.name -ceq $name })
  if ($found.Count -ne 1 -or $found[0].expired) { throw "v$version 没有唯一且有效的测试包，请检查工作流或重新构建。" }
  $file = $found[0]
  if ($file.id -notmatch '^[1-9]\d*$' -or $file.digest -cnotmatch '^sha256:[0-9a-f]{64}$' -or
      $file.size_in_bytes -le 0 -or $file.size_in_bytes -gt 1GB) { throw '候选压缩包缺少有效的 GitHub 校验信息。' }
  Write-Host ('候选  v{0}  {1:N1} MiB' -f $version, ($file.size_in_bytes / 1MB))
  Write-Host "浏览器下载  $web/actions/runs/$runId/artifacts/$($file.id)"
  return [pscustomobject]@{
    version=$version; commit=$commit; runId=$runId; artifactId=[string]$file.id
    bytes=$file.size_in_bytes; sha256=$file.digest.Substring(7)
  }
}

function New-DownloadRequest($Candidate, [long]$First, [long]$Last) {
  $start = [Diagnostics.ProcessStartInfo]::new()
  $start.FileName = (Get-Command gh.exe -CommandType Application | Select-Object -First 1).Source
  $start.Arguments = "api --hostname github.com repos/$repository/actions/artifacts/$($Candidate.artifactId)/zip -H " + ('"Range: bytes={0}-{1}"' -f $First,$Last)
  return $start
}

function Start-DownloadPart($Candidate, [long]$Offset, [int]$Size, $Clock, [int]$Attempt = 1) {
  # Keep the pipe binary. Windows PowerShell's normal redirection decodes binary output as text.
  $start = New-DownloadRequest $Candidate $Offset ($Offset + $Size - 1)
  $start.UseShellExecute = $false
  $start.RedirectStandardOutput = $true
  $start.CreateNoWindow = $true
  $part = @{offset=$Offset; size=$Size; attempt=$Attempt; process=$null; position=0L; updated=$Clock.ElapsedMilliseconds}
  $part.buffer = [IO.MemoryStream]::new([byte[]]::new($Size))
  try {
    $part.process = [Diagnostics.Process]::Start($start)
    $part.copy = $part.process.StandardOutput.BaseStream.CopyToAsync($part.buffer)
    return $part
  } catch {
    Close-DownloadPart $part
    throw
  }
}

function Test-DownloadStalled($Part, [long]$Now) {
  $position = $Part.buffer.Position
  if ($position -gt $Part.position) {
    $Part.position = $position
    $Part.updated = $Now
  }
  return ($Now - $Part.updated) -ge 120000
}

function Save-Artifact($Candidate, [string]$Path) {
  $output = [IO.File]::Open($Path, 'CreateNew', 'Write', 'None')
  $pending = [Collections.Queue]::new()
  $clock = [Diagnostics.Stopwatch]::StartNew()
  $offset = 0L
  $received = 0L
  $nextReport = 0L
  try {
    while ($offset -lt $Candidate.bytes -or $pending.Count) {
      # Keep at most 32 MiB of segment buffers. Poll all pipes so a slow one never blocks the others.
      while ($pending.Count -lt 8 -and $offset -lt $Candidate.bytes) {
        $size = [Math]::Min(4MB, [int]($Candidate.bytes - $offset))
        $pending.Enqueue((Start-DownloadPart $Candidate $offset $size $clock))
        $offset += $size
      }
      $inFlight = 0L
      for ($i = $pending.Count; $i -gt 0; $i--) {
        $part = $pending.Dequeue()
        try {
          if (!$part.copy.IsCompleted -and !(Test-DownloadStalled $part $clock.ElapsedMilliseconds)) {
            $inFlight += $part.position
            $pending.Enqueue($part)
            $part = $null
            continue
          }
          $ok = $part.copy.Status -eq [Threading.Tasks.TaskStatus]::RanToCompletion -and
                $part.process.WaitForExit(5000) -and $part.process.ExitCode -eq 0 -and
                $part.buffer.Position -eq $part.size
          if (!$ok) {
            if ($part.attempt -ge 3) { throw '分段下载失败，请检查网络和 GitHub Actions 读取权限。' }
            Write-Host "正在重试下载分段 $($part.offset) …"
            $retry = $part
            $part = $null
            Close-DownloadPart $retry
            $pending.Enqueue((Start-DownloadPart $Candidate $retry.offset $retry.size $clock ($retry.attempt + 1)))
            $retry = $null
            continue
          }
          $output.Position = $part.offset
          $part.buffer.WriteTo($output)
          $received += $part.size
        } finally {
          if ($part) { Close-DownloadPart $part }
        }
      }
      if ($clock.ElapsedMilliseconds -ge $nextReport -or $received -eq $Candidate.bytes) {
        $progress = $received + $inFlight
        Write-Host ('下载  {0:N0}%   {1:N1} / {2:N1} MiB' -f (100 * $progress / $Candidate.bytes), ($progress / 1MB), ($Candidate.bytes / 1MB))
        $nextReport = $clock.ElapsedMilliseconds + 5000
      }
      if ($pending.Count) { Start-Sleep -Milliseconds 200 }
    }
  } finally {
    $output.Dispose()
    foreach ($part in $pending) { Close-DownloadPart $part }
  }
}

function Close-DownloadPart($Part) {
  try {
    if ($Part.process -and !$Part.process.HasExited) {
      try { $Part.process.Kill() } catch [InvalidOperationException] { if (!$Part.process.HasExited) { throw } }
    }
  } finally {
    if ($Part.process) { $Part.process.Dispose() }
    $Part.buffer.Dispose()
  }
}

function Get-StreamDigest([IO.Stream]$Source) {
  $hash = [Security.Cryptography.SHA256]::Create()
  try { return [BitConverter]::ToString($hash.ComputeHash($Source)).Replace('-', '').ToLowerInvariant() }
  finally { $hash.Dispose() }
}

function Get-Digest([string]$Path) {
  $source = [IO.File]::OpenRead($Path)
  try { return Get-StreamDigest $source } finally { $source.Dispose() }
}

function Expand-TestArtifact($Candidate, [string]$Directory, [string]$ZipPath) {
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  Add-Type -AssemblyName System.IO.Compression
  $files = @{}
  $archive = $null
  $stream = [IO.File]::OpenRead($ZipPath)
  try {
    if ($stream.Length -ne $Candidate.bytes -or (Get-StreamDigest $stream) -cne $Candidate.sha256) {
      throw '压缩包与当前候选的大小或 SHA-256 不符。请使用上方链接下载 RPGmap-test 测试包。'
    }
    # Read the same bytes that were verified. Never copy, replace or delete a user-supplied ZIP.
    $stream.Position = 0
    $archive = [IO.Compression.ZipArchive]::new($stream, [IO.Compression.ZipArchiveMode]::Read, $true)
    $total = 0L
    foreach ($entry in $archive.Entries) {
      $name = $entry.FullName
      if ($name -cnotmatch '^(manifest\.json|(portable|installer)/.+)$' -or
          $name -match '[\\:*?"<>|\x00-\x1f]|(^|/)(\.{1,2}|[^/]*[. ]|CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(/|$)|//' -or
          $files.ContainsKey($name)) { throw "压缩包路径异常或重复  $name" }
      $total += $entry.Length
      if ($total -gt 2GB -or $files.Count -gt 10000) { throw '测试包解压体积或文件数异常。' }
      $target = [IO.Path]::GetFullPath((Join-Path $Directory $name))
      if (!$target.StartsWith("$Directory\", [StringComparison]::OrdinalIgnoreCase)) { throw '压缩包路径越界。' }
      [void][IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
      [IO.Compression.ZipFileExtensions]::ExtractToFile($entry, $target, $false)
      $files[$name] = $entry.Length
    }
  } finally {
    if ($archive) { $archive.Dispose() }
    $stream.Dispose()
  }
  $manifest = [IO.File]::ReadAllText("$Directory\manifest.json") | ConvertFrom-Json
  $exe = "RPGmap-Setup-$($Candidate.version).exe"
  if ($manifest.schemaVersion -ne 1 -or $manifest.sourceCommit -cne $Candidate.commit -or
      $manifest.version -cne $Candidate.version -or $manifest.runId -ne $Candidate.runId -or
      $manifest.installerSha256 -cnotmatch '^[a-f0-9]{64}$') { throw '测试清单的版本、提交或运行编号不符。' }
  $hashes = @{}
  foreach ($record in $manifest.files) {
    $key = $record.path
    if (!$files.ContainsKey($key) -or $key -eq 'manifest.json' -or $hashes.ContainsKey($key) -or
        $files[$key] -ne $record.bytes -or $record.sha256 -cnotmatch '^[a-f0-9]{64}$' -or
        (Get-Digest (Join-Path $Directory $key)) -cne $record.sha256) { throw "文件校验失败  $key" }
    $hashes[$key] = $record.sha256
  }
  if ($files.Count -ne $hashes.Count + 1 -or !$hashes['portable/RPGmap.exe'] -or
      $hashes["installer/$exe"] -cne $manifest.installerSha256 -or
      @($hashes.Keys | Where-Object { $_ -like 'installer/*' }).Count -ne 3) { throw '免安装程序或发布三件套不完整。' }
  $lines = [IO.File]::ReadAllLines("$Directory\installer\SHA256SUMS.txt")
  if ($lines.Length -ne 2 -or $lines -cnotcontains "$($manifest.installerSha256) *$exe" -or
      $lines -cnotcontains "$($hashes['installer/README.md']) *README.md") { throw '三件套与 SHA256SUMS.txt 不匹配。' }
  $payload = [IO.File]::ReadAllText("$Directory\portable\resources\INSTALL-MANIFEST.json") | ConvertFrom-Json
  if ($payload.appId -cne 'org.rpgmap.desktop' -or $payload.source.commit -cne $Candidate.commit -or
      $payload.source.sourceDirty -ne $false -or $payload.version -cne $Candidate.version) { throw '程序来源与候选不匹配。' }
  return $manifest.installerSha256
}

function New-PreviewStart([string]$Directory) {
  $info = [Diagnostics.ProcessStartInfo]::new()
  $info.FileName = "$Directory\portable\RPGmap.exe"
  $info.WorkingDirectory = "$Directory\portable"
  $info.Arguments = '--user-data-dir="' + $Directory + '\Electron"'
  $info.UseShellExecute = $false
  foreach ($key in @($info.EnvironmentVariables.Keys)) {
    if ($key -match '^(RPGMAP_|ELECTRON_|NODE_OPTIONS$|NODE_ENV$|GH_TOKEN$|GITHUB_TOKEN$)') {
      $info.EnvironmentVariables.Remove($key)
    }
  }
  $info.EnvironmentVariables['RPGMAP_DATA_DIR'] = "$Directory\UserData"
  $info.EnvironmentVariables['RPGMAP_DISCOVERY_DIR'] = "$Directory\discovery"
  $info.EnvironmentVariables['RPGMAP_PORT'] = '0'
  $info.EnvironmentVariables['RPGMAP_CANDIDATE_TEST'] = '1'
  return $info
}

function Start-TestPreview($Candidate, [string]$Directory) {
  $readyPath = "$Directory\UserData\config\last-successful-program.json"
  $endpointPath = "$Directory\discovery\runtime-endpoint.json"
  $digest = Get-Digest "$Directory\portable\resources\INSTALL-MANIFEST.json"
  $process = [Diagnostics.Process]::Start((New-PreviewStart $Directory))
  try {
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while (!$process.HasExited -and $timer.Elapsed.TotalSeconds -lt 90) {
      if ([IO.File]::Exists($readyPath) -and [IO.File]::Exists($endpointPath)) {
        $ready = [IO.File]::ReadAllText($readyPath) | ConvertFrom-Json
        $endpoint = [IO.File]::ReadAllText($endpointPath) | ConvertFrom-Json
        if ($ready.version -cne $Candidate.version -or $ready.manifestSha256 -cne $digest -or
            $ready.applicationDirectory -ne "$Directory\portable" -or $endpoint.userDataDir -ne "$Directory\UserData" -or
            $endpoint.url -notmatch '^http://127\.0\.0\.1:\d+$' -or $process.HasExited) { throw '启动信息与隔离测试目录不符。' }
        Write-Host '启动自检通过。请在窗口中体验，退出后可用一键清理移除本次测试。' -ForegroundColor Green
        $process.WaitForExit()
        if ($process.ExitCode) { throw "程序异常退出，代码 $($process.ExitCode)。" }
        return
      }
      Start-Sleep -Milliseconds 400
    }
    throw "未确认程序启动成功，请查看 $Directory\UserData\logs"
  } finally { $process.Dispose() }
}

function Invoke-DesktopTest {
  if (!(Get-Command gh.exe -ErrorAction SilentlyContinue)) {
    throw '请安装 GitHub CLI 并运行 gh auth login。无需安装项目依赖。'
  }
  $candidate = Get-TestCandidate
  if ($Check) { return }
  $provided = $null
  if ($ArchivePath) {
    $provided = Get-Item -LiteralPath $ArchivePath -Force -ErrorAction Stop
    if ($provided -isnot [IO.FileInfo] -or $provided.Extension -ine '.zip' -or $provided.Length -ne $candidate.bytes) {
      throw '请选择本次运行的 RPGmap-test 压缩包（.zip），无需解压。'
    }
  }
  if ($env:LOCALAPPDATA -notmatch '^[A-Za-z]:\\') { throw '无法确定本地数据目录。' }
  $root = [IO.DirectoryInfo]::new((Join-Path $env:LOCALAPPDATA 'RPGmap-CandidateTests'))
  for ($p = $root; $p; $p = $p.Parent) {
    if ($p.Exists -and ($p.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw "测试目录含链接，请检查 $($p.FullName)" }
  }
  $id = [guid]::NewGuid().ToString('N')
  $directory = Join-Path $root.FullName "session-$id"
  [void](New-Item -Path $directory -ItemType Directory)
  $lease = [IO.File]::Open("$directory\.active.lock", 'CreateNew', 'ReadWrite', 'None')
  try {
    $marker = @{schemaVersion=1;kind='rpgmap-desktop-test';sessionId=$id;version=$candidate.version;commit=$candidate.commit;runId=$candidate.runId}
    [IO.File]::WriteAllText("$directory\.rpgmap-test.json", ($marker | ConvertTo-Json))
    Write-Host "测试目录  $directory"
    if ($provided) {
      Write-Host "正在核验已有测试包，保留原文件  $($provided.FullName)"
      $hash = Expand-TestArtifact $candidate $directory $provided.FullName
    } else {
      Write-Host '正在下载并校验候选包，请稍候…'
      $zip = "$directory\candidate.zip"
      try {
        Save-Artifact $candidate $zip
        Write-Host '下载完成，正在核验压缩包和每个文件…'
        $hash = Expand-TestArtifact $candidate $directory $zip
      } finally { [IO.File]::Delete($zip) }
    }
    if ((Read-GitHub 'git/ref/heads/main').object.sha -cne $candidate.commit) { throw '校验期间 main 已更新，请重新测试。' }
    $details = @(
      '候选包校验通过。以下是手动发布所需的参数，仍需人工验收。'
      "tag               v$($candidate.version)"
      "commit            $($candidate.commit)"
      "run_id            $($candidate.runId)"
      "installer_sha256  $hash"
      "source            artifact"
      "$web/actions/runs/$($candidate.runId)"
      "$web/actions/workflows/publish-desktop-release.yml"
    )
    [IO.File]::WriteAllLines("$directory\验收信息.txt", [string[]]$details, [Text.Encoding]::UTF8)
    $details | ForEach-Object { Write-Host $_ }
    Write-Host "安装包  $directory\installer"
    if ($VerifyOnly) { return }
    if (!$Installer) {
      Start-TestPreview $candidate $directory
      if ((Read-Host '输入 I 打开安装包目录，直接回车结束') -ne 'I') { return }
    }
    Write-Host '安装器会更新本机正式版。请在干净的测试系统中复验，勿直接覆盖正式安装。' -ForegroundColor Yellow
    Start-Process explorer.exe -ArgumentList ('"' + $directory + '\installer"')
  } finally { $lease.Dispose() }
}

if ($MyInvocation.InvocationName -ne '.') {
  try { Invoke-DesktopTest }
  catch { Write-Host $_.Exception.Message -ForegroundColor Red; exit 1 }
}
