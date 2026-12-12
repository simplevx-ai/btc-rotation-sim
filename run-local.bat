@echo off
cd /d "%~dp0"
start "btc-sim server" /min "C:\Users\PINk\AppData\Local\Programs\Python\Python312\python.exe" -m http.server 8820 --bind 127.0.0.1
timeout /t 2 >nul
start "" http://127.0.0.1:8820/
