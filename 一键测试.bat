@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title RPGmap 正式安装器测试
if not "%~2"=="" exit /b 2
set "releaseInput="
if not "%~1"=="" set "releaseInput=%~f1"
pushd "%~dp0" || exit /b 1
if defined releaseInput goto supplied
node scripts\mcp-acceptance.mjs --release
goto finish

:supplied
node scripts\mcp-acceptance.mjs --release "%releaseInput%"

:finish
set "result=%errorlevel%"
if not "%result%"=="0" echo 测试未通过。请核对安装器、README.md 和 SHA256SUMS.txt 是否来自同一版本。
popd
pause
exit /b %result%
