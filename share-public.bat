@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo.
echo   الرابط العام يعمل فقط ما دام هذا النافذة مفتوحة والسيرفر يعمل.
echo   شغّل start.bat في نافذة أخرى أولًا، ثم شغّل هذا الملف.
echo.
where cloudflared >nul 2>nul
if errorlevel 1 (
  echo   cloudflared غير مثبّت. ثبّته بالأمر:
  echo   winget install Cloudflare.cloudflared
  pause
  exit /b 1
)
cloudflared tunnel --url http://127.0.0.1:3000
pause
