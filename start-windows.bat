@echo off
chcp 65001 >nul
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo [错误] 没有检测到 Node.js，请先去 https://nodejs.org 安装。
  pause
  exit /b 1
)

rem === 依赖是否需要重装 ===
rem 把 package-lock.json 的哈希存在 .deps-stamp 里，锁文件没变、node_modules 也在，就跳过 npm install。
rem 纯本地判断，不联网、毫秒级；只有首次运行或依赖版本真的变了才去装。
rem 原来只看 node_modules\ws\package.json 存不存在，升级 three / ws 版本后覆盖 ZIP 不会重装，会一直用旧依赖。
set "LOCKHASH="
for /f "skip=1 delims=" %%h in ('certutil -hashfile package-lock.json MD5') do if not defined LOCKHASH set "LOCKHASH=%%h"
set "LOCKHASH=%LOCKHASH: =%"
set "STAMP="
if exist .deps-stamp set /p STAMP=<.deps-stamp

if not defined LOCKHASH goto do_install
if /i not "%LOCKHASH%"=="%STAMP%" goto do_install
if not exist node_modules\.package-lock.json goto do_install
goto check_electron

:do_install
echo 正在安装依赖（首次运行或依赖有更新），请稍候...
rem 源和 Electron 镜像都在 .npmrc 里配好了（registry.npmmirror.com），不用再传 --registry
call npm install --no-audit --no-fund
if errorlevel 1 goto install_failed
> .deps-stamp echo %LOCKHASH%
goto check_electron

:install_failed
rem 最常见的原因是 Electron 运行时（100-200MB）没下完，其余依赖其实已经装好了。
rem 所以这里不直接退出，交给下面的镜像兜底再补一次
echo [警告] npm install 报告失败，先尝试用镜像补下载 Electron 运行时...

:check_electron
if exist node_modules\electron\dist\electron.exe goto check_deps
if not exist node_modules\electron\install.js goto electron_pkg_missing
echo 首次启动需要下载 Electron 运行程序（约100-200MB），请保持网络畅通，耐心等待...
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
pushd node_modules\electron
call node install.js
popd
if not exist node_modules\electron\dist\electron.exe goto electron_download_failed
if not defined LOCKHASH goto check_deps
> .deps-stamp echo %LOCKHASH%
goto check_deps

:electron_pkg_missing
echo [错误] Electron 包没有安装成功，请检查网络后重新运行（可先删除 node_modules 目录再试）。
pause
exit /b 1

:electron_download_failed
echo [错误] Electron 下载失败，请检查网络后重新运行 启动宠物.vbs。
pause
exit /b 1

:check_deps
if not exist node_modules\ws\package.json goto deps_broken
if not exist node_modules\three\package.json goto deps_broken
goto launch

:deps_broken
echo [错误] 依赖不完整，请检查网络后重新运行（可先删除 node_modules 目录再试）。
pause
exit /b 1

:launch
echo 正在启动桌面宠物...
call npm start
if errorlevel 1 (
  echo [错误] 启动失败，上面是详细报错信息。
  pause
)
