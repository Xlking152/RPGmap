@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title RPGmap MCP 本地自动测试
pushd "%~dp0" || exit /b 1
set "mode=--build"
if not "%~2"=="" goto usage
if "%~1"=="" goto run
if /i "%~1"=="--source" set "mode=--source"
if /i "%~1"=="--packaged" set "mode=--packaged"
if /i not "%~1"=="%mode%" goto usage

:run
node scripts\mcp-acceptance.mjs %mode%
set "result=%errorlevel%"
if not "%result%"=="0" echo 测试未通过。请查看上面的失败步骤和错误信息。
if "%~1"=="" pause
popd
exit /b %result%

:usage
echo 用法  一键MCP测试.bat [--source ^| --build ^| --packaged]
popd
exit /b 2
