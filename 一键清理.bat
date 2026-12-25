@echo off
setlocal
chcp 65001 >nul
title RPGmap 历史测试会话清理
set "runner=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
set "script=%~dp0scripts\desktop-test-cleanup.ps1"
if /i "%~1"=="--preview" goto preview
if not "%~1"=="" exit /b 2
"%runner%" -NoProfile -ExecutionPolicy Bypass -File "%script%"
set "result=%errorlevel%"
pause
exit /b %result%

:preview
"%runner%" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%script%" -Preview
exit /b %errorlevel%
