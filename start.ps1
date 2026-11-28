<#
  取名有据 · 一键启动脚本（Docker 版）

  做的事情：
    1. 检查 Docker 引擎，未就绪则拉起 Docker Desktop 并等待
    2. 自动判断镜像是否需要重建（源码有改动才构建，-Rebuild 可强制）
    3. docker compose up -d 启动容器
    4. 轮询 /api/health 直到服务真正可用
    5. 打开浏览器

  用法：
    .\start.ps1              正常启动（按源码改动自动决定是否重建）
    .\start.ps1 -Rebuild     强制重新构建镜像
    .\start.ps1 -NoBrowser   不自动打开浏览器
#>
param(
  [switch]$Rebuild,
  [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

# 容器只把 3000 发布到 127.0.0.1；Windows PowerShell 5.1 会先解析 localhost 的 ::1，
# 导致健康检查每次都超时，因此这里固定用 IPv4 地址
$AppUrl = "http://127.0.0.1:3000"
$HealthUrl = "$AppUrl/api/health"
$ImageName = "quming-youju-app:latest"

# ---------- 输出辅助 ----------
function Write-Step([string]$message) {
  Write-Host "» $message" -ForegroundColor Cyan
}

function Write-Ok([string]$message) {
  Write-Host "✓ $message" -ForegroundColor Green
}

# 判断 Docker 引擎是否可用：能从 docker info 拿到 ServerVersion 才算真就绪
function Test-DockerEngine {
  try {
    $version = docker info --format "{{.ServerVersion}}" 2>$null
    return ($LASTEXITCODE -eq 0 -and -not [string]::IsNullOrWhiteSpace($version))
  } catch {
    return $false
  }
}

# 拉起 Docker Desktop 并轮询等待引擎就绪，最多等 120 秒
function Start-DockerEngine {
  $desktopExe = "C:\Program Files\Docker\Docker\Docker Desktop.exe"
  if (-not (Test-Path -LiteralPath $desktopExe)) {
    throw "未找到 Docker Desktop（$desktopExe）。请先安装：https://www.docker.com/products/docker-desktop/"
  }

  Write-Step "Docker 引擎未就绪，正在启动 Docker Desktop..."
  Start-Process -FilePath $desktopExe | Out-Null

  for ($i = 0; $i -lt 60; $i++) {
    Start-Sleep -Seconds 2
    if (Test-DockerEngine) {
      Write-Ok "Docker 引擎已就绪"
      return
    }
  }
  throw "等待 Docker 引擎超时（120 秒）。请手动打开 Docker Desktop，等状态变为 Running 后重试。"
}

# 取参与镜像构建的源文件里最新的修改时间；用于和镜像创建时间比对
function Get-LatestSourceTime {
  $watchedFiles = @("Dockerfile", ".dockerignore", "package.json", "package-lock.json", "next.config.mjs", "tsconfig.json")
  $watchedDirs = @("src", "public")

  $latest = [datetime]::MinValue
  foreach ($name in $watchedFiles) {
    $file = Join-Path $PSScriptRoot $name
    if (Test-Path -LiteralPath $file) {
      $time = (Get-Item -LiteralPath $file).LastWriteTimeUtc
      if ($time -gt $latest) { $latest = $time }
    }
  }
  foreach ($name in $watchedDirs) {
    $dir = Join-Path $PSScriptRoot $name
    if (Test-Path -LiteralPath $dir) {
      $time = (Get-ChildItem -LiteralPath $dir -Recurse -File | Measure-Object -Property LastWriteTimeUtc -Maximum).Maximum
      if ($time -and $time -gt $latest) { $latest = $time }
    }
  }
  return $latest
}

# 判断是否重建：镜像缺失、源码比镜像新、或显式 -Rebuild 时构建
function Ensure-Image {
  $needBuild = $false
  $reason = ""

  if ($Rebuild) {
    $needBuild = $true
    $reason = "指定了 -Rebuild"
  } else {
    docker image inspect $ImageName *> $null
    if ($LASTEXITCODE -ne 0) {
      $needBuild = $true
      $reason = "镜像不存在"
    } else {
      $created = docker image inspect $ImageName --format "{{.Created}}" 2>$null
      # docker 返回的时间可能带 9 位纳秒，.NET 只接受 7 位，先裁掉小数部分
      $imageTime = [datetime]::Parse(($created -replace '\.\d+', ''), [Globalization.CultureInfo]::InvariantCulture, [Globalization.DateTimeStyles]::AdjustToUniversal)
      $sourceTime = Get-LatestSourceTime
      if ($sourceTime -gt $imageTime) {
        $needBuild = $true
        $reason = "源码有改动（最新修改 $($sourceTime.ToLocalTime().ToString('MM-dd HH:mm:ss'))）"
      }
    }
  }

  if (-not $needBuild) {
    Write-Ok "源码无改动，跳过构建"
    return
  }

  Write-Step "构建镜像：$reason（首次约需一分钟）..."
  docker compose build
  if ($LASTEXITCODE -ne 0) {
    throw "镜像构建失败，请查看上方输出"
  }
  Write-Ok "镜像构建完成"
}

# 启动前检查：本地 npm start（3010）与容器共用 data/app.db。
# WAL 模式的 -shm 是进程间共享内存，无法被宿主机与容器同时映射，
# 容器会在打开连接时报 SQLITE_IOERR_SHMOPEN，表现为所有接口 500、健康检查一直不过。
function Assert-NoHostDatabaseOwner {
  $listeners = Get-NetTCPConnection -State Listen -LocalPort 3010 -ErrorAction SilentlyContinue
  $owners = @()
  foreach ($listener in $listeners) {
    $process = Get-Process -Id $listener.OwningProcess -ErrorAction SilentlyContinue
    if ($process) { $owners += "PID $($process.Id) $($process.ProcessName)" }
  }
  if ($owners.Count -eq 0) { return }

  Write-Host "检测到本机已有服务占用 3010：$($owners -join '、')" -ForegroundColor Yellow
  Write-Host "它与容器共用 data/app.db，同时打开会让容器报 SQLITE_IOERR_SHMOPEN。" -ForegroundColor Yellow
  throw "请先停止占用 3010 的服务（在对应窗口按 Ctrl+C，或 Stop-Process -Id 上表中的 PID），再重新运行本脚本。"
}

# 等待健康检查通过，确保脚本返回时服务真的能访问，而不只是容器起来了
function Wait-AppHealthy {
  Write-Step "等待服务就绪..."
  for ($i = 0; $i -lt 60; $i++) {
    try {
      $health = Invoke-RestMethod -Uri $HealthUrl -TimeoutSec 2
      if ($health.status -eq "ok") {
        Write-Ok "服务已就绪（版本 $($health.version)）"
        return
      }
    } catch {
      # 容器刚启动时连接会被拒绝、存储异常时接口返回 503，都属于预期情况，继续重试
    }
    Start-Sleep -Seconds 1
  }
  Write-ContainerDiagnostics
  throw "服务在 60 秒内未通过健康检查。日志见上方输出。"
}

# 失败时直接把关键日志和对应处置打印出来，省去用户再手动执行一次 docker compose logs
function Write-ContainerDiagnostics {
  $logs = (docker compose logs --tail=40 2>&1 | Out-String)
  Write-Host "最近 40 行容器日志：" -ForegroundColor DarkGray
  Write-Host $logs
  if ($logs -match "SQLITE_IOERR_SHMOPEN") {
    Write-Host "原因：data/app.db 正被宿主机进程以 WAL 模式打开，容器无法映射 -shm 共享内存。" -ForegroundColor Yellow
    Write-Host "处理：停止本机 npm start / npm run dev 等共用同一数据库的进程后重试。" -ForegroundColor Yellow
  }
}

Write-Host ""
Write-Host "取名有据 · 一键启动" -ForegroundColor White
Write-Host ""

if (-not (Test-DockerEngine)) {
  Start-DockerEngine
} else {
  Write-Ok "Docker 引擎运行中"
}

Ensure-Image

Assert-NoHostDatabaseOwner

Write-Step "启动容器..."
docker compose up -d
if ($LASTEXITCODE -ne 0) {
  throw "容器启动失败，请查看上方输出"
}

Wait-AppHealthy

Write-Host ""
Write-Ok "应用地址：$AppUrl"
Write-Host "  查看日志：docker compose logs -f" -ForegroundColor DarkGray
Write-Host "  停止服务：docker compose stop" -ForegroundColor DarkGray
Write-Host ""

if (-not $NoBrowser) {
  Start-Process $AppUrl
}
