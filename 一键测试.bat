@echo off
setlocal
chcp 65001 >nul
title RPGmap 候选版测试
set "flags="
if /i "%~1"=="--check" set "flags=-Check"
if /i "%~1"=="--verify-only" set "flags=-VerifyOnly"
if /i "%~1"=="--installer" set "flags=-Installer"
if not "%~1"=="" if not defined flags exit /b 2
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\desktop-test.ps1" %flags%
set "result=%errorlevel%"
if "%~1"=="" pause
exit /b %result%
