@echo off
chcp 65001 >nul
cd /d "%~dp0"

rem 官方源：国内镜像（.npmrc 里的 registry.npmmirror.com）不可用时，问过用户再切过去
set "OFFICIAL_NPM=https://registry.npmjs.org/"

where node >nul 2>nul
if errorlevel 1 goto no_node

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
if not errorlevel 1 goto check_electron

echo [警告] 依赖安装失败，国内镜像可能暂时不可用。
call :confirm "依赖安装失败，是否改用 npm 官方源（registry.npmjs.org）重试？官方源在国内可能很慢或连不上。"
if /i not "%ANSWER%"=="Y" goto after_official
echo 正在改用官方源重试...
call npm install --registry=%OFFICIAL_NPM% --no-audit --no-fund
if not errorlevel 1 goto check_electron

:after_official
rem 常见原因是 Electron 运行时（100-200MB）没下完，其余依赖其实已经装好了。
rem 所以这里不直接退出，交给下面的 Electron 兜底再补一次
echo [警告] 依赖没有装全，继续尝试补下载 Electron 运行时...

:check_electron
if exist node_modules\electron\dist\electron.exe goto check_deps
if not exist node_modules\electron\install.js goto electron_pkg_missing
echo 首次启动需要下载 Electron 运行程序（约100-200MB），请保持网络畅通，耐心等待...
set ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/
call :download_electron
if exist node_modules\electron\dist\electron.exe goto check_deps

echo [警告] 国内镜像下载 Electron 失败。
call :confirm "Electron 下载失败，是否改用官方源（GitHub）重试？国内访问可能很慢或连不上。"
if /i not "%ANSWER%"=="Y" goto electron_download_failed
echo 正在改用官方源重试...
rem 清空 ELECTRON_MIRROR = 走 @electron/get 的默认地址（GitHub releases）
set "ELECTRON_MIRROR="
call :download_electron
if not exist node_modules\electron\dist\electron.exe goto electron_download_failed

:check_deps
if not exist node_modules\ws\package.json goto deps_broken
if not exist node_modules\three\package.json goto deps_broken
rem 依赖和运行时都齐了才记戳：中途失败时不留戳，下次启动会重新尝试安装
if not defined LOCKHASH goto launch
> .deps-stamp echo %LOCKHASH%
goto launch

:download_electron
pushd node_modules\electron
call node install.js
popd
goto :eof

:no_node
echo [错误] 没有检测到 Node.js，请先去 https://nodejs.org 安装。
call :alert "没有检测到 Node.js，请先去 https://nodejs.org 安装后再运行。"
exit /b 1

:electron_pkg_missing
echo [错误] Electron 包没有安装成功，请检查网络后重新运行。
call :alert "Electron 包没有安装成功，请检查网络后重新运行（可先删除 node_modules 目录再试）。"
exit /b 1

:electron_download_failed
echo [错误] Electron 下载失败，请检查网络后重新运行 启动宠物.vbs。
call :alert "Electron 下载失败，请检查网络后重新运行（可先删除 node_modules 目录再试）。"
exit /b 1

:deps_broken
echo [错误] 依赖不完整，请检查网络后重新运行。
call :alert "依赖不完整，请检查网络后重新运行（可先删除 node_modules 目录再试）。"
exit /b 1

:launch
echo 正在启动桌面宠物...
call npm start
if not errorlevel 1 exit /b 0
rem 启动失败时 Electron 根本没起来，程序自己的气泡 / 页内提示还不存在，
rem 不属于"运行时内部报错"，只能用系统弹窗；否则经 vbs 隐藏启动时用户只会看到"双击了没反应"。
rem 程序跑起来之后的运行期报错仍然走它自己的提示，不会走到这里
echo [错误] 启动失败，上面是详细报错信息。
call :alert "启动失败，程序没能起来。想看详细报错，请直接双击 start-windows.bat 运行。"
exit /b 1

rem === 弹窗询问 Y/N ===
rem 不能用 set /p：启动宠物.vbs 是用隐藏窗口跑本脚本的，控制台里打字看不见，只会静默卡死。
rem 用系统消息框（是/否按钮），两种启动方式都能看到；关掉窗口或 PowerShell 不可用时按 N 处理。
:confirm
set "ANSWER=N"
rem PowerShell 里不写 if(...) 那种括号：括号会干扰 cmd 对 for /f (...) 的解析。
rem 'YN'[条件] 靠布尔转下标取值：点"是"返回 6 -> 取 'Y'，其它（否 / 关窗口 / 超时）-> 'N'
for /f "delims=" %%r in ('powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=New-Object -ComObject WScript.Shell;$r=$s.Popup('%~1',0,'桌面宠物',4+32);'YN'[$r -ne 6]" 2^>nul') do set "ANSWER=%%r"
goto :eof

rem === 弹窗提示（只有确定按钮）===
:alert
powershell -NoProfile -ExecutionPolicy Bypass -Command "$s=New-Object -ComObject WScript.Shell;$s.Popup('%~1',0,'桌面宠物',48) | Out-Null" 2>nul
goto :eof
