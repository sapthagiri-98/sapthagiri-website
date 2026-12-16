# Sapthagiri local preview launcher. SYNTHETIC DATA ONLY. Never pushes, merges, deploys or contacts production.
# Works in its own private checkout (%LOCALAPPDATA%\SapthagiriPreview\site), so your own working folder is never touched.
param([string]$Branch = 'development', [string]$Ref = '')   # -Ref <commit|tag> previews any older saved version
Add-Type -AssemblyName System.Windows.Forms
$ErrorActionPreference = 'Stop'
$title = 'Sapthagiri - Website Preview'; $port = 8790
$app = Split-Path -Parent $MyInvocation.MyCommand.Path
function Say($m) { [void][System.Windows.Forms.MessageBox]::Show($m, $title) }
function Fail($m) { Say $m; exit 1 }
function G { & git -C $site @args 2>&1 }
try {
  foreach ($t in 'git','node','npm') { if (-not (Get-Command $t -ErrorAction SilentlyContinue)) { Fail "$t is not installed or not on PATH.`nInstall Node.js LTS (nodejs.org) and Git for Windows, then try again." } }
  $cfg = Get-Content (Join-Path $app 'config.json') -Raw | ConvertFrom-Json
  $site = Join-Path $app 'site'

  # 1. Private checkout: a Git worktree of your repository (shares history) or a plain clone if none exists.
  if (-not (Test-Path (Join-Path $site '.git'))) {
    if ($cfg.repo -and (Test-Path (Join-Path $cfg.repo '.git'))) {
      git -C $cfg.repo fetch origin 2>&1 | Out-Null
      git -C $cfg.repo worktree add --detach $site "origin/$Branch" 2>&1 | Out-Null
    } else {
      git clone $cfg.remote $site 2>&1 | Out-Null
    }
    if (-not (Test-Path (Join-Path $site '.git'))) { Fail 'Could not create the private preview checkout. Check your internet connection.' }
  }

  # 2. Safe update (the preview checkout is never edited by hand; if it is dirty, leave it alone).
  if (G status --porcelain --untracked-files=no) { Say 'The preview checkout has local changes, so it was NOT updated. Starting it as it is.' }
  else {
    G fetch origin --tags | Out-Null
    $target = if ($Ref) { $Ref } else { "origin/$Branch" }
    G checkout --detach $target | Out-Null
    if ($LASTEXITCODE -ne 0) { Say "Could not switch to '$target'. Starting the version already on disk." }
  }
  $commit = (G rev-parse --short HEAD).Trim(); $subject = (G log -1 --format=%s).Trim()

  # 3. Dependencies only when needed.
  $portal = Join-Path $site 'Portal'; $nm = Join-Path $portal 'node_modules'
  $lock = Join-Path $portal 'package-lock.json'; $stamp = Join-Path $nm '.package-lock.json'
  $need = -not (Test-Path (Join-Path $nm 'vite-node'))
  if (-not $need -and (Test-Path $lock) -and (Test-Path $stamp) -and ((Get-Item $lock).LastWriteTime -gt (Get-Item $stamp).LastWriteTime)) { $need = $true }
  if ($need) {
    $p = Start-Process cmd.exe -ArgumentList '/c', "cd /d `"$portal`" && title Installing dependencies && npm install" -Wait -PassThru
    if ($p.ExitCode -ne 0) { Fail 'npm install failed. Check your internet connection and try again.' }
  }

  # 4. Reuse a running server only if it is already showing this exact version; otherwise restart OUR preview server.
  $health = $null; try { $health = (Invoke-WebRequest -UseBasicParsing "http://localhost:$port/__health" -TimeoutSec 2).Content } catch {}
  if ($health -and $health -like 'synthetic-portal-preview*' -and $health -notlike "*commit=$commit *") {
    $c = Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($c) { Stop-Process -Id $c.OwningProcess -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 1 }
    $health = $null
  } elseif ($health -and $health -notlike 'synthetic-portal-preview*') { Fail "Port $port is used by another program. Close it and try again." }
  if (-not $health) {
    $cmd = "title Sapthagiri preview $commit - $subject (close to stop) && cd /d `"$portal`" && set PORT=$port&& set PREVIEW_COMMIT=$commit&& npx vite-node ..\scripts\portal-preview-server.ts"
    Start-Process cmd.exe -ArgumentList '/k', $cmd | Out-Null
    $ok = $false
    for ($i = 0; $i -lt 90 -and -not $ok; $i++) { Start-Sleep -Seconds 1; try { $ok = ((Invoke-WebRequest -UseBasicParsing "http://localhost:$port/__health" -TimeoutSec 2).StatusCode -eq 200) } catch {} }
    if (-not $ok) { Fail "The preview server did not start in 90 seconds.`nSee the black server window for the error." }
  }

  $url = "http://localhost:$port/login.html"
  $chrome = @("$env:ProgramFiles\Google\Chrome\Application\chrome.exe", "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe", "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
  if ($chrome) { Start-Process $chrome -ArgumentList $url } else { Start-Process $url }
} catch { Fail "Unexpected problem: $($_.Exception.Message)" }
