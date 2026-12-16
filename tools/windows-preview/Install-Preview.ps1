# One-time installer: copies the launcher to %LOCALAPPDATA%\SapthagiriPreview and creates one desktop shortcut.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
$app = Join-Path $env:LOCALAPPDATA 'SapthagiriPreview'; New-Item -ItemType Directory -Force $app | Out-Null
$repo = 'E:\School Files\sapthagiri-website-main'
if (-not (Test-Path (Join-Path $repo '.git'))) {
  $repo = ''
  Write-Host 'Default repository folder not found; the preview will use its own clone from GitHub.'
}
@{ repo = $repo; remote = 'https://github.com/sapthagiri-98/sapthagiri-website.git' } | ConvertTo-Json | Set-Content (Join-Path $app 'config.json') -Encoding UTF8
Copy-Item (Join-Path $PSScriptRoot 'Launch-Preview.ps1') (Join-Path $app 'Launch-Preview.ps1') -Force
$sh = New-Object -ComObject WScript.Shell
$lnk = $sh.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Sapthagiri - Website Preview.lnk'))
$lnk.TargetPath = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
$lnk.Arguments = "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$(Join-Path $app 'Launch-Preview.ps1')`""
$lnk.WorkingDirectory = $app; $lnk.IconLocation = "$env:SystemRoot\System32\shell32.dll,13"; $lnk.Save()
# remove the older shortcuts from the first launcher, if present
foreach ($n in 'Sapthagiri - Fee Follow-up Preview','Sapthagiri - Administrator Preview','Sapthagiri - Class 10 Teacher Preview','Sapthagiri - Class 4 Teacher Preview') { Remove-Item (Join-Path ([Environment]::GetFolderPath('Desktop')) "$n.lnk") -ErrorAction SilentlyContinue }
Write-Host "Done. Double-click 'Sapthagiri - Website Preview' on your Desktop."
