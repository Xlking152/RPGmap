@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
title RPGmap 候选版测试
set "runner=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
set "script=%~dp0scripts\desktop-test.ps1"
set "flags="
set "archive="
if not "%~3"=="" exit /b 2
if /i "%~1"=="--check" set "flags=-Check"
if /i "%~1"=="--verify-only" set "flags=-VerifyOnly"
if /i "%~1"=="--installer" set "flags=-Installer"
if defined flags goto options
if not "%~2"=="" exit /b 2
if "%~1"=="" goto run
if /i not "%~x1"==".zip" exit /b 2
set "archive=%~f1"
goto localzip

:options
if "%~2"=="" goto run
if /i "%~1"=="--check" exit /b 2
if /i not "%~x2"==".zip" exit /b 2
set "archive=%~f2"

:localzip
"%runner%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%script%" %flags% -ArchivePath "%archive%"
goto finish

:run
"%runner%" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%script%" %flags%

:finish
set "result=%errorlevel%"
if not defined flags pause
exit /b %result%
