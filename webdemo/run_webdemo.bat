@echo off
rem Run DVD Realtime Lab from the repository root
cd /d "%~dp0.."
if exist ".venv\Scripts\python.exe" (
  ".venv\Scripts\python.exe" webdemo\server.py
  goto :eof
)
where py >nul 2>nul
if not errorlevel 1 (
  py -3.11 -c "import sys" >nul 2>nul
  if not errorlevel 1 (
    py -3.11 webdemo\server.py
    goto :eof
  )
)
python webdemo\server.py
