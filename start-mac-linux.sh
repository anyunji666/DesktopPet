#!/bin/bash
cd "$(dirname "$0")"

# 官方源：国内镜像（.npmrc 里的 registry.npmmirror.com）不可用时，问过用户再切过去
OFFICIAL_NPM="https://registry.npmjs.org/"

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

# 问一句 Y/N；非交互环境（没有 tty）直接按 N 处理，避免卡住
ask_yn() {
  if [ ! -t 0 ]; then
    echo "$1 已跳过（非交互环境）"
    return 1
  fi
  local ans
  read -r -p "$1 (Y/N) " ans
  case "$ans" in
    [Yy]*) return 0 ;;
    *) return 1 ;;
  esac
}

if [ "$need_install" = "1" ]; then
  echo "正在安装依赖（首次运行或依赖有更新），请稍候..."
  # 源和 Electron 镜像都在 .npmrc 里配好了（registry.npmmirror.com），不用再传 --registry
  if ! npm install --no-audit --no-fund; then
    echo "[警告] 依赖安装失败，国内镜像可能暂时不可用。"
    if ask_yn "是否改用 npm 官方源（registry.npmjs.org）重试？官方源在国内可能很慢或连不上。"; then
      echo "正在改用官方源重试..."
      if ! npm install --registry="$OFFICIAL_NPM" --no-audit --no-fund; then
        # 常见原因是 Electron 运行时（100-200MB）没下完，其余依赖其实已经装好了。
        # 所以这里不直接退出，交给下面的 Electron 兜底再补一次
        echo "[警告] 官方源也没有装全，继续尝试补下载 Electron 运行时..."
      fi
    else
      echo "[警告] 已跳过官方源，继续尝试补下载 Electron 运行时..."
    fi
  fi
fi

# Electron 运行程序是 npm install 时自动下载的，但官方源在国内经常下载失败导致装不上。
# 这里跟 start-windows.bat 一样做个兜底：没检测到 Electron 二进制就换国内镜像单独重试一次下载。
# mac 下是 .app 包，linux 下是普通可执行文件，两种路径都要判断到。
ELECTRON_BIN="node_modules/electron/dist/electron"
ELECTRON_APP="node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"
electron_ok() { [ -f "$ELECTRON_BIN" ] || [ -f "$ELECTRON_APP" ]; }

if ! electron_ok; then
  if [ ! -f node_modules/electron/install.js ]; then
    echo "[错误] Electron 包没有安装成功，请检查网络后重新运行（可先删除 node_modules 目录再试）。"
    read -p "按回车键退出..."
    exit 1
  fi
  echo "首次启动需要下载 Electron 运行程序（约100-200MB），请保持网络畅通，耐心等待..."
  export ELECTRON_MIRROR="https://npmmirror.com/mirrors/electron/"
  (cd node_modules/electron && node install.js)

  if ! electron_ok; then
    echo "[警告] 国内镜像下载 Electron 失败。"
    if ask_yn "是否改用官方源（GitHub）重试？国内访问可能很慢或连不上。"; then
      echo "正在改用官方源重试..."
      unset ELECTRON_MIRROR   # 清空 = 走 @electron/get 的默认地址（GitHub releases）
      (cd node_modules/electron && node install.js)
    fi
  fi

  if ! electron_ok; then
    echo "[错误] Electron 下载失败，请检查网络后重新运行 start-mac-linux.sh。"
    read -p "按回车键退出..."
    exit 1
  fi
fi

if [ ! -f node_modules/ws/package.json ] || [ ! -f node_modules/three/package.json ]; then
  echo "[错误] 依赖不完整，请检查网络后重新运行（可先删除 node_modules 目录再试）。"
  read -p "按回车键退出..."
  exit 1
fi

# 依赖和运行时都齐了才记戳：中途失败时不留戳，下次启动会重新尝试安装
[ -n "$LOCKHASH" ] && echo "$LOCKHASH" > .deps-stamp

echo "正在启动桌面宠物..."
npm start
