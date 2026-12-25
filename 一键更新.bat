@echo off
setlocal
chcp 65001 >nul
title RPGmap 一键更新
set "result=1"
pushd "%~dp0" || exit /b 1
if not exist ".git" goto wrong
for /f %%B in ('git symbolic-ref --quiet --short HEAD') do if "%%B"=="main" goto branchOK
goto wrong
:branchOK
git diff --quiet HEAD --
if errorlevel 1 goto dirty
echo 正在检查 GitHub 上的 main 分支...
git fetch origin main || goto failed
git merge-base --is-ancestor HEAD FETCH_HEAD || goto ahead
git merge --ff-only --no-stat FETCH_HEAD || goto failed
echo 已同步到远程 main，当前版本为
git log -1 --oneline
set "result=0"
goto done

:wrong
echo 请确认已安装 Git，脚本位于项目根目录且当前分支为 main。
goto done
:dirty
echo 已停止。已跟踪文件存在未提交改动或检查失败，请先检查以下状态。
git status --short
goto done
:ahead
echo 已停止。本地有远程 main 未包含的提交，或无法确认提交关系。
goto done
:failed
echo 更新失败，请查看上方 Git 提示。
:done
popd
if /i not "%~1"=="--no-pause" pause
exit /b %result%
