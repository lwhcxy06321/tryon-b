@echo off
cd /d "%~dp0"
title 影随试衣 B线 - 本地服务
echo.
echo   正在启动本地服务，稍等会自动打开浏览器...
echo   用完直接关掉这个窗口即可停止服务。
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0serve.ps1"
if errorlevel 1 pause
