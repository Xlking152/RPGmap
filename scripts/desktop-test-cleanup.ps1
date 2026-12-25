[CmdletBinding()]
param(
  [switch]$Preview,
  [ValidatePattern('^[0-9a-f]{32}$')][string]$SessionId
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if ($env:LOCALAPPDATA -notmatch '^[A-Za-z]:\\') { throw '无法确定当前用户的本地数据目录。' }
$root = [IO.DirectoryInfo]::new((Join-Path $env:LOCALAPPDATA 'RPGmap-CandidateTests'))
$allowedFiles = '.rpgmap-test.json', '.active.lock', 'candidate.zip', 'manifest.json', '验收信息.txt'
$allowedDirectories = 'portable', 'installer', 'UserData', 'Electron', 'discovery'

function Assert-PlainPath([IO.FileSystemInfo]$Item) {
  if ([IO.File]::GetAttributes($Item.FullName) -band [IO.FileAttributes]::ReparsePoint) {
    throw "发现链接或目录联接，已保留 $($Item.FullName)"
  }
}

function Read-TestSession([IO.DirectoryInfo]$Directory, $Confirmed = $null) {
  # Recheck the root, ownership, locks and every entry after user confirmation.
  for ($parent = $Directory; $parent; $parent = $parent.Parent) { Assert-PlainPath $parent }
  if ($Directory.Parent.FullName -ne $root.FullName -or $Directory.Name -cnotmatch '^session-([a-f0-9]{32})$') {
    throw '无效的测试目录。'
  }
  $id = $Matches[1]
  $marker = [IO.FileInfo]::new((Join-Path $Directory.FullName '.rpgmap-test.json'))
  $lock = [IO.FileInfo]::new((Join-Path $Directory.FullName '.active.lock'))
  if (!$marker.Exists -or !$lock.Exists -or $marker.Length -gt 16384) { throw '缺少有效的测试标记。' }
  Assert-PlainPath $marker
  Assert-PlainPath $lock
  try { $handle = $lock.Open([IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::None) }
  catch { throw '测试正在运行或无法独占测试目录。' }
  try {
    $raw = [IO.File]::ReadAllText($marker.FullName)
    $info = $raw | ConvertFrom-Json
    if ($info -isnot [pscustomobject] -or $info.schemaVersion -ne 1 -or
        $info.kind -cne 'rpgmap-desktop-test' -or $info.sessionId -cne $id -or
        $info.version -isnot [string] -or $info.version -notmatch '^\d+\.\d+\.\d+$' -or
        $info.commit -isnot [string] -or $info.commit -cnotmatch '^[a-f0-9]{40}$' -or
        $info.runId -isnot [string] -or $info.runId -notmatch '^[1-9]\d*$') { throw '测试标记与目录不符。' }
    foreach ($process in Get-Process -Name 'RPGmap*' -ErrorAction SilentlyContinue) {
      if (!$process.Path -or $process.Path.StartsWith($Directory.FullName + '\', [StringComparison]::OrdinalIgnoreCase)) {
        throw '请先退出测试程序。'
      }
    }

    # Walk one level at a time. Never recurse through a link, even inside UserData.
    $pending = [Collections.Generic.Queue[IO.DirectoryInfo]]::new()
    $entries = [Collections.Generic.List[IO.FileSystemInfo]]::new()
    $pending.Enqueue($Directory)
    $bytes = 0L
    while ($pending.Count) {
      $current = $pending.Dequeue()
      Assert-PlainPath $current
      foreach ($entry in $current.GetFileSystemInfos()) {
        Assert-PlainPath $entry
        if ($entry -is [IO.DirectoryInfo]) {
          if ($current.FullName -eq $Directory.FullName -and $entry.Name -notin $allowedDirectories) {
            throw "存在额外目录 $($entry.Name)"
          }
          $pending.Enqueue($entry)
        } else {
          if ($current.FullName -eq $Directory.FullName -and $entry.Name -notin $allowedFiles) {
            throw "存在额外文件 $($entry.Name)"
          }
          $bytes += $entry.Length
        }
        if ($entry.FullName -ne $marker.FullName -and $entry.FullName -ne $lock.FullName) { $entries.Add($entry) }
      }
    }
    if (!$Confirmed) {
      return [pscustomobject]@{ Directory=$Directory; Info=$info; Marker=$raw; Bytes=$bytes; Count=$entries.Count }
    }
    if ($Confirmed.Marker -cne $raw -or $Confirmed.Bytes -ne $bytes -or $Confirmed.Count -ne $entries.Count) {
      throw '预览后测试数据有变化，请重新确认。'
    }
    # Delete children first. DirectoryInfo.Delete() refuses non-empty directories.
    for ($i = $entries.Count - 1; $i -ge 0; $i--) { $entries[$i].Delete() }
  } finally { $handle.Dispose() }
  $lock.Delete()
  $marker.Delete()
  $Directory.Delete()
}

Write-Host "历史测试会话目录  $($root.FullName)"
if (!$root.Exists) { Write-Host '没有可清理的测试记录。'; return }
for ($parent = $root; $parent; $parent = $parent.Parent) { Assert-PlainPath $parent }
$sessions = @(
  foreach ($folder in ($root.GetDirectories('session-*') | Sort-Object LastWriteTimeUtc -Descending)) {
    if ($SessionId -and $folder.Name -ne "session-$SessionId") { continue }
    try { Read-TestSession $folder }
    catch { Write-Warning "跳过 $($folder.Name)  $($_.Exception.Message)" }
  }
)
if (!$sessions.Count) { Write-Host '没有可清理的测试记录。'; return }
for ($i = 0; $i -lt $sessions.Count; $i++) {
  $session = $sessions[$i]
  Write-Host ('[{0}] v{1}  {2}  {3:N1} MiB  {4:yyyy-MM-dd HH:mm}  {5}' -f ($i+1), $session.Info.version,
    $session.Info.commit.Substring(0,8), ($session.Bytes/1MB), $session.Directory.LastWriteTime, $session.Directory.Name)
}
if ($Preview) { Write-Host '仅预览，没有删除任何文件。'; return }
Write-Host '所选目录中的安装包、测试存档、日志和验收信息都会永久删除，请先导出需要保留的内容。' -ForegroundColor Yellow
$answer = Read-Host '输入一个序号确认删除该项，输入 ALL 删除上述全部，直接回车取消'
if ($answer -match '^[1-9]\d{0,7}$' -and [int]$answer -le $sessions.Count) {
  $sessions = @($sessions[[int]$answer - 1])
} elseif ($answer -cne 'ALL') { Write-Host '已取消。'; return }
$failed = 0
foreach ($session in $sessions) {
  try {
    Read-TestSession $session.Directory $session
    Write-Host "已清理 $($session.Directory.Name)"
  } catch {
    $failed++
    Write-Warning "未能完整清理 $($session.Directory.Name)  $($_.Exception.Message)"
  }
}
if ($failed) { throw "有 $failed 个测试目录未能完成清理。" }
