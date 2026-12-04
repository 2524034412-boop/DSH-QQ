# 大备份：把整条链路（QQ 桥接 / 人格 / 记忆 / B站 / Live2D / 插件 / DSH 配置 / 文档）打成一个包。
# 刻意不收：node_modules、python 虚拟环境、浏览器 profile、TTS 大模型权重、旧备份 zip。
# 受保护：她的人格卡、记忆、transcripts、语音素材（voice-src）、Live2D 模型、所有配置。
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
Add-Type -AssemblyName System.IO.Compression

$stamp = (Get-Date).ToString('yyyyMMdd-HHmm')
$stage = Join-Path 'D:\DSH\tmp' ("bigbak-" + $stamp)
$coreStage = Join-Path 'D:\DSH\tmp' ("corebak-" + $stamp)
$outDir = 'D:\DSH\存档'
$zipBig = Join-Path $outDir ("大备份-" + $stamp + ".zip")
$zipCore = Join-Path $outDir ("核心备份-" + $stamp + ".zip")
$zipEnv = Join-Path $outDir ("环境备份-" + $stamp + ".zip")
if (-not (Test-Path $outDir)) { New-Item -ItemType Directory -Path $outDir | Out-Null }
New-Item -ItemType Directory -Path $stage -Force | Out-Null

$log = Join-Path 'D:\DSH\tmp' ("bigbak-" + $stamp + ".log")
function Say($m) { $line = "[{0}] {1}" -f (Get-Date).ToString('HH:mm:ss'), $m; Write-Host $line; Add-Content -Path $log -Value $line -Encoding UTF8 }

# robocopy 的 /XD 只认绝对路径（相对名带反斜杠会直接报 Invalid Parameter 16）
function ZipTree($srcDir, $zipPath) {
  if (Test-Path $zipPath) { Remove-Item $zipPath -Force }
  $zip = [System.IO.Compression.ZipFile]::Open($zipPath, [System.IO.Compression.ZipArchiveMode]::Create)
  $srcFull = (Resolve-Path $srcDir).Path
  $n = 0
  try {
    Get-ChildItem $srcFull -Recurse -File -ErrorAction SilentlyContinue | ForEach-Object {
      $rel = $_.FullName.Substring($srcFull.Length).TrimStart('\', '/')
      try {
        [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
        $n++
      } catch { Say ("跳过（打包时读不到）：" + $rel) }
    }
  } finally { $zip.Dispose() }
  Say ("压缩完成：" + (Split-Path $zipPath -Leaf) + "  " + $n + " 个文件")
}
function RB($src, $dst, [string[]]$subDirs = @(), [string[]]$xf = @()) {
  if (-not (Test-Path $src)) { Say ("跳过（不存在）：" + $src); return }
  New-Item -ItemType Directory -Path $dst -Force | Out-Null
  $a = @($src, $dst, '/E', '/NJH', '/NJS', '/NFL', '/NDL', '/NP', '/R:1', '/W:1', '/XJ')
  $xdAbs = @()
  foreach ($d in $subDirs) { $xdAbs += (Join-Path $src $d) }
  if ($xdAbs.Count) { $a += '/XD'; $a += $xdAbs }
  if ($xf.Count) { $a += '/XF'; $a += $xf }
  & robocopy @a | Out-Null
  if ($LASTEXITCODE -ge 8) { throw ("robocopy 失败 " + $src + " -> " + $LASTEXITCODE) }
  $mb = [math]::Round(((Get-ChildItem $dst -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB), 1)
  Say ("收进：" + (Split-Path $src -Leaf) + "  " + $mb + " MB")
}

Say "大备份开始 $stamp"

# ── 1) QQ 桥接 ────────────────────────────────────────────────────────────
RB 'D:\DSH\qq-bridge' (Join-Path $stage 'qq-bridge') @(
  'node_modules', 'backups', 'tmp',
  'state\edge-app-profile', 'state\edge-space-profile', 'state\edge-cache'
) @('*.log', '*.log.1', 'run-out.log', '*.tmp', '*.bak-*', 'bridge.lock')

# ── 2) Live2D 桌面窗（不含 electron 依赖）──────────────────────────────────
RB 'D:\DSH\live2d-desk' (Join-Path $stage 'live2d-desk') @('node_modules', 'userdata', 'probe-userdata') @('*.log')

# ── 3) B站：人格工作区 / 记忆汇总 / 刷B站家目录 ────────────────────────────
RB 'D:\DSH\bili-persona' (Join-Path $stage 'bili-persona')
RB 'D:\DSH\bili-memory' (Join-Path $stage 'bili-memory')
RB 'D:\DSH\b站全部记录' (Join-Path $stage 'bili-duty') @(
  '.venv', 'uv-python', 'uv-cache', '.venv-asr', 'tmp', '__pycache__'
) @('*.log')

# ── 4) DSH 插件 + profile 配置 ────────────────────────────────────────────
$dshHome = if ($env:DSH_HOME) { $env:DSH_HOME } else { Join-Path $env:USERPROFILE '.dsh' }
RB (Join-Path $dshHome 'plugins') (Join-Path $stage 'dsh\plugins') @('node_modules', '.git') @('*.map')
foreach ($f in @('config.json', 'settings.json', 'AGENTS.md')) {
  $p = Join-Path $dshHome $f
  if (Test-Path $p) {
    New-Item -ItemType Directory -Path (Join-Path $stage 'dsh') -Force | Out-Null
    Copy-Item $p (Join-Path $stage ('dsh\' + $f)) -Force
  }
}
RB (Join-Path $dshHome 'profiles\desktop') (Join-Path $stage 'dsh\profiles\desktop') @(
  'node_modules', 'Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'Service Worker', 'logs'
) @('*.log', '*.tmp', '*.bak-*')

# ── 4.5) 兜底清理：任何层级的 node_modules / .venv / __pycache__ 一律不收 ────
foreach ($bad in @('node_modules', '.venv', '__pycache__')) {
  Get-ChildItem $stage -Recurse -Directory -Filter $bad -ErrorAction SilentlyContinue |
    Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
}
Say "清理依赖目录完成"
# ── 5) 文档（只要文档，不要旧备份 zip）────────────────────────────────────
$docDir = Join-Path $stage '文档'
New-Item -ItemType Directory -Path $docDir -Force | Out-Null
Get-ChildItem 'D:\DSH\存档' -File -ErrorAction SilentlyContinue |
  Where-Object { $_.Extension -in @('.md', '.docx', '.pdf', '.txt', '.csv') } |
  ForEach-Object { Copy-Item $_.FullName (Join-Path $docDir $_.Name) -Force }
Get-ChildItem 'D:\DSH' -File -Filter '*.md' -ErrorAction SilentlyContinue |
  ForEach-Object { Copy-Item $_.FullName (Join-Path $docDir $_.Name) -Force }
Say "收进：文档"

# ── 6) 元信息 ────────────────────────────────────────────────────────────
$meta = Join-Path $stage '_meta'
New-Item -ItemType Directory -Path $meta -Force | Out-Null
$nodeExe = 'C:\Users\25240\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe'
$ver = @()
$ver += "备份时间: " + (Get-Date).ToString('yyyy-MM-dd HH:mm:ss')
if (Test-Path $nodeExe) {
  try { $ver += "Node: " + (& $nodeExe -v) } catch {}
  try { $ver += "DSH: 见 D:\DSH\resources\app.asar（版本以界面为准）" } catch {}
}
try { $ver += "arduino-cli: " + ((& 'D:\DSH\tools\arduino-cli.exe' version 2>&1 | Select-Object -First 1)) } catch {}
$ver | Set-Content -Path (Join-Path $meta 'versions.txt') -Encoding UTF8
Get-ScheduledTask | Where-Object { $_.TaskName -match 'QQ|Bridge|DSH' } |
  Select-Object TaskName, State, @{n = 'Action'; e = { ($_.Actions | ForEach-Object { $_.Execute + ' ' + $_.Arguments }) -join ' | ' } } |
  Out-File -FilePath (Join-Path $meta 'our-tasks.txt') -Encoding UTF8
Get-ChildItem (Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Startup') -ErrorAction SilentlyContinue |
  Select-Object Name, Length | Out-File -FilePath (Join-Path $meta 'startup-items.txt') -Encoding UTF8
Say "收进：元信息"

# ── 6.5) 环境与历史：想"完全回到现在"还差这些 ─────────────────────────────
# 这一块单独打一个包（环境备份），因为它大、而且换机时常常只需要代码和记忆。
function RBs($src, $dst, [string[]]$subDirs = @(), [string[]]$xf = @()) {
  if (-not (Test-Path $src)) { Say ("跳过（不存在）：" + $src); return }
  New-Item -ItemType Directory -Path $dst -Force | Out-Null
  $a = @($src, $dst, '/E', '/NJH', '/NJS', '/NFL', '/NDL', '/NP', '/R:0', '/W:0', '/XJ')
  $xdAbs = @(); foreach ($d in $subDirs) { $xdAbs += (Join-Path $src $d) }
  if ($xdAbs.Count) { $a += '/XD'; $a += $xdAbs }
  if ($xf.Count) { $a += '/XF'; $a += $xf }
  & robocopy @a | Out-Null
  # 有文件被占用时 robocopy 会返回 8+；这里只记一笔，不中断整包
  if ($LASTEXITCODE -ge 8) { Say ("注意：" + (Split-Path $src -Leaf) + " 有文件被占用，已尽量拷（" + $LASTEXITCODE + "）") }
  $mb = [math]::Round(((Get-ChildItem $dst -Recurse -File -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum / 1MB), 1)
  Say ("收进（环境）：" + (Split-Path $src -Leaf) + "  " + $mb + " MB")
}

$envDir = Join-Path $stage '环境'
New-Item -ItemType Directory -Path $envDir -Force | Out-Null
foreach ($f in @('.credentials.yaml', '.anonymous-user-id', 'github-token.txt', 'star-boot.json', 'dsh-qq-bridge-update.json', 'qq-bridge-path.json')) {
  $srcF = Join-Path $dshHome $f
  if (Test-Path $srcF) { Copy-Item $srcF (Join-Path $envDir $f) -Force }
}
foreach ($d in @('llm-deepseek', 'storages', 'star-boot-assets', 'sessions', 'reading', 'attachments')) {
  RBs (Join-Path $dshHome $d) (Join-Path $envDir ('dsh\' + $d)) @() @('*.log')
}
RBs 'D:\snowlunar' (Join-Path $envDir 'snowlunar') @('node_modules', 'cache', 'logs') @('*.log')
RBs (Join-Path $env:APPDATA '@deepseek-ai\dsh-desktop') (Join-Path $envDir 'dsh-desktop') @(
  'Cache', 'Code Cache', 'GPUCache', 'DawnCache', 'Service Worker', 'blob_storage', 'logs', 'Crashpad'
) @('*.log', '*.tmp')
Say "收进：环境与历史"

# ── 7) README ────────────────────────────────────────────────────────────
$readme = @"
大备份 $stamp
=============================

这是什么
  灵犀 QQ 桥接 / 小鲸鱼的整套东西，按目录放好，解压后对照下面还原。

里面有什么
  qq-bridge\        主程序（src / scripts / roles 人格卡 / public 面板 / state 记忆与聊天记录 / voice-src 语音素材）
  live2d-desk\      桌面上的她（app + model + config.json）
  bili-persona\     B站 那边的人格工作区（AGENTS.md、follows.md）
  bili-duty\        刷B站 家目录（duty.md 章程、config.json、out 报告、digest 归档、seen.md 判重表）
  bili-memory\      B站长记忆汇总脚本
  dsh\              插件源码 + DSH profile 配置
  文档\              项目报告、白话说明、硬件文档
  _meta\            版本号、计划任务、开机项
  （环境备份里另有：DSH 会话历史 / 她的书架 / 附件 / SnowLuma 网关与 QQ 登录态 / DSH 桌面端状态）

没收的东西（都能重装，别去追）
  node_modules、python .venv、浏览器 profile、TTS 大模型权重（D:\DSH\tts，几个 GB）、旧备份 zip

还原顺序
  1. 装 DSH，版本对齐 _meta\versions.txt
  2. qq-bridge 覆盖到 D:\DSH\qq-bridge，然后 npm i
  3. state\ 放回去（记忆与聊天记录，最不能丢）
  4. live2d-desk 覆盖后 npm i，config.json 里的路径按新机器改
  5. dsh\plugins 覆盖到 %USERPROFILE%\.dsh\plugins
  6. bili-duty 覆盖到 %USERPROFILE%\.dsh\bili-duty，再建 venv
  7. _meta\our-tasks.txt 里的计划任务重新注册

只救一样就救这个
  qq-bridge\state\  —— 记忆、好感、聊天记录、自拍、反思都在这里
"@
Set-Content -Path (Join-Path $stage 'README.txt') -Value $readme -Encoding UTF8

# ── 8) 打包 ──────────────────────────────────────────────────────────────
Say "开始压缩（大备份）"
ZipTree $stage $zipBig

New-Item -ItemType Directory -Path $coreStage -Force | Out-Null
$keep = @(
  'qq-bridge\src', 'qq-bridge\scripts', 'qq-bridge\roles', 'qq-bridge\public', 'qq-bridge\webchat',
  'qq-bridge\state', 'qq-bridge\config.json', 'qq-bridge\config.example.json', 'qq-bridge\package.json',
  'bili-persona', 'bili-duty', 'dsh', '文档'
)
foreach ($k in $keep) {
  $src = Join-Path $stage $k
  if (Test-Path $src) {
    $dst = Join-Path $coreStage $k
    $parent = Split-Path $dst -Parent
    if (-not (Test-Path $parent)) { New-Item -ItemType Directory -Path $parent -Force | Out-Null }
    Copy-Item $src $dst -Recurse -Force -ErrorAction SilentlyContinue
  }
}
Copy-Item (Join-Path $stage 'README.txt') $coreStage -Force
Say "开始压缩（环境备份）"
ZipTree (Join-Path $stage '环境') $zipEnv
Say "开始压缩（核心备份）"
ZipTree $coreStage $zipCore

# ── 9) 校验 ──────────────────────────────────────────────────────────────
foreach ($z in @($zipBig, $zipCore, $zipEnv)) {
  $fi = Get-Item $z
  $open = [System.IO.Compression.ZipFile]::OpenRead($z)
  $count = $open.Entries.Count
  $open.Dispose()
  Say ("OK " + $fi.Name + "  " + [math]::Round($fi.Length / 1MB, 1) + " MB  " + $count + " 项")
}
Remove-Item $stage -Recurse -Force -ErrorAction SilentlyContinue
Remove-Item $coreStage -Recurse -Force -ErrorAction SilentlyContinue
Say "完成"