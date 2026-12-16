@echo off
chcp 65001 > nul
cd /d "%~dp0"
set ADB=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe
echo スマホ（USB接続・USBデバッグON）に localhost:8080 をつなぎます...
"%ADB%" reverse tcp:8080 tcp:8080
if errorlevel 1 (
  echo ※ スマホが見つかりません。USBケーブルとUSBデバッグを確認してください（PCのブラウザでは使えます）
)
echo.
echo スマホのChromeで http://localhost:8080 を開いてください
echo.
node serve.js
pause
