@echo off
setlocal
cd /d "%~dp0"
echo 그따따그 실행 중: http://localhost:8080
start "" "http://localhost:8080"
python -m http.server 8080
