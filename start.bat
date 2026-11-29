@echo off
cd /d "%~dp0"
echo Starting Sida Awareness Quiz...
where python >nul 2>nul
if %errorlevel%==0 (
  python server.py
) else (
  py -3 server.py
)
pause
