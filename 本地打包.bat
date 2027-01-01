@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title RPGmap 本地打包与 MCP 测试
if not "%~2"=="" exit /b 2
if not "%~1"=="" if /i not "%~1"=="--no-pause" exit /b 2
pushd "%~dp0" || exit /b 1
echo 生成独立的 RPGmapDev 开发版安装器并验证 MCP，不会启动安装或发布。
node scripts\mcp-acceptance.mjs --installer
set "result=%errorlevel%"
if not "%result%"=="0" echo 本次打包或测试未通过，请勿使用以前留下的旧包。
if "%~1"=="" pause
popd
exit /b %result%
