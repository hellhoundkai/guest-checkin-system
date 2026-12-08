@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在啟動「來賓報到與校長貴賓介紹系統」...
echo.
if not exist "node_modules" (
  echo 首次執行，正在安裝必要套件...
  call npm.cmd install
)
echo 啟動完成後請保持此視窗開啟，按 Ctrl+C 可關閉系統。
echo.
start "" "http://localhost:3000"
node server.js
pause
