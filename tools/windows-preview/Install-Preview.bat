@echo off
rem One-time setup (safe to re-run): creates the desktop shortcut "Sapthagiri - Website Preview".
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Install-Preview.ps1"
pause
