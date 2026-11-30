@echo off
cd /d "%~dp0"
echo.
echo   Sida Awareness Quiz - local server
echo   The quiz will open in your default browser.
echo.
start "" /b powershell -NoProfile -Command "Start-Sleep -Seconds 2; Start-Process http://127.0.0.1:3000"
where python >nul 2>nul
if %errorlevel%==0 (
  python server.py
) else (
  py -3 server.py
)
pause
