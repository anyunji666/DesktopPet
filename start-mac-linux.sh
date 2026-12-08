#!/bin/bash
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "[错误] 没有检测到 Node.js，请先去 https://nodejs.org 安装。"
  read -p "按回车键退出..."
  exit 1
fi

# === 依赖是否需要重装 ===
# 把 package-lock.json 的哈希存在 .deps-stamp 里，锁文件没变、node_modules 也在，就跳过 npm install。
# 纯本地判断，不联网、毫秒级；只有首次运行或依赖版本真的变了才去装。
# 原来只看 node_modules/ws/package.json 存不存在，升级 three / ws 版本后覆盖 ZIP 不会重装，会一直用旧依赖。
LOCKHASH=""
if command -v md5sum >/dev/null 2>&1; then
  LOCKHASH=$(md5sum package-lock.json | awk '{print $1}')
elif command -v shasum >/dev/null 2>&1; then
  LOCKHASH=$(shasum -a 256 package-lock.json | awk '{print $1}')
elif command -v md5 >/dev/null 2>&1; then
  LOCKHASH=$(md5 -q package-lock.json)
fi
STAMP=""
[ -f .deps-stamp ] && STAMP=$(cat .deps-stamp)

need_install=0
[ -z "$LOCKHASH" ] && need_install=1
[ "$LOCKHASH" != "$STAMP" ] && need_install=1
[ ! -f node_modules/.package-lock.json ] && need_install=1

if [ "$need_install" = "1" ]; then
  echo "正在安装依赖（首次运行或依赖有更新），请稍候..."
  # 源和 Electron 镜像都在 .npmrc 里配好了（registry.npmmirror.com），不用再传 --registry
  if npm install --no-audit --no-fund; then
    echo "$LOCKHASH" > .deps-stamp
  else
    # 最常见的原因是 Electron 运行时（100-200MB）没下完，其余依赖其实已经装好了。
    # 所以这里不直接退出，交给下面的镜像兜底再补一次
    echo "[警告] npm install 报告失败，先尝试用镜像补下载 Electron 运行时..."
  fi
fi

# Electron 运行程序是 npm install 时自动下载的，但官方源在国内经常下载失败导致装不上。
# 这里跟 start-windows.bat 一样做个兜底：没检测到 Electron 二进制就换国内镜像单独重试一次下载。
# mac 下是 .app 包，linux 下是普通可执行文件，两种路径都要判断到。
ELECTRON_BIN="node_modules/electron/dist/electron"
ELECTRON_APP="node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"

if [ ! -f "$ELECTRON_BIN" ] && [ ! -f "$ELECTRON_APP" ]; then
  if [ ! -f node_modules/electron/install.js ]; then
    echo "[错误] Electron 包没有安装成功，请检查网络后重新运行（可先删除 node_modules 目录再试）。"
    read -p "按回车键退出..."
    exit 1
  fi
  echo "首次启动需要下载 Electron 运行程序（约100-200MB），请保持网络畅通，耐心等待..."
  export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
  (cd node_modules/electron && node install.js)
  if [ ! -f "$ELECTRON_BIN" ] && [ ! -f "$ELECTRON_APP" ]; then
    echo "[错误] Electron 下载失败，请检查网络后重新运行 start-mac-linux.sh。"
    read -p "按回车键退出..."
    exit 1
  fi
  [ -n "$LOCKHASH" ] && echo "$LOCKHASH" > .deps-stamp
fi

if [ ! -f node_modules/ws/package.json ] || [ ! -f node_modules/three/package.json ]; then
  echo "[错误] 依赖不完整，请检查网络后重新运行（可先删除 node_modules 目录再试）。"
  read -p "按回车键退出..."
  exit 1
fi

echo "正在启动桌面宠物..."
npm start
