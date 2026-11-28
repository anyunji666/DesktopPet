// ---------------- 点聊天里的图片看大图 ----------------
// 聊天里的图片本来就是 dataURL 直接渲进 <img>：气泡里看着小只是 CSS 限制（history.css 的 .msg-img max-height:220px），
// 分辨率是原样的——AI 图库的图由 image-library.js 的 readDataURL 原文件字节直接转 base64，不做任何重编码；
// 用户自己发的图在发送前压缩过（public/image-utils.js：长边 >1280 或 >400KB 时转 JPEG 0.85），手里只有压缩后的那份。
// 所以这里修直接把 img.src 原样交给大图 <img>：不重新编码、不再压缩，看到的就是数据里存的那份原图。
//
// 交互：打开后是一个大小 / 位置固定的大图窗口（不铺满整屏、没有滚动条），窗口本身不动：
//   · 滚轮在以鼠标位置为锚点的位置放大 / 缩小，图放大到超出窗口后由窗口裁掉多余部分
//   · 按住左键拖动 = 在窗口里平移图片，看放大后的不同部位（跟滑块拖动是一个意思，只是不用滑块）
//   · 点窗口以外的地方或按 Esc 关闭
import { list } from './state.js';

const overlay = document.getElementById('img-viewer');
const frame = document.getElementById('img-viewer-frame');
const viewerImg = document.getElementById('img-viewer-el');

const PAD = 16; // 适应窗口时四周留的边
const ZOOM_STEP = 1.15; // 每格滚轮的缩放倍率
const MAX_SCALE = 8; // 最大放大到原图像素的 8 倍
const DRAG_THRESHOLD = 3; // 移动超过这么多像素才算"拖动过"，用来避免拖动结束时误关

let opened = false;
let natW = 0; // 原图像素宽高
let natH = 0;
let fitScale = 1; // "适应窗口"对应的缩放（打开时定下的窗口大小就按它算）
let scale = 1; // 当前缩放，1 = 原图像素
let frameW = 0; // 大图窗口的尺寸（打开后不变）
let frameH = 0;
let left = 0; // 图片左上角相对窗口的位置（平移量）
let top = 0;

function placeImage() {
  viewerImg.style.width = natW * scale + 'px';
  viewerImg.style.height = natH * scale + 'px';
  viewerImg.style.left = left + 'px';
  viewerImg.style.top = top + 'px';
  // 放大到超出窗口才拖得动，这时才把光标换成"抓起的手"
  frame.classList.toggle('zoomed', scale > fitScale + 1e-4);
}

// 图片比窗口小就居中放到窗口里；比窗口大则限制在窗口内（边缘不会拖出空白）
function clampImage() {
  const w = natW * scale;
  const h = natH * scale;
  left = w <= frameW ? (frameW - w) / 2 : Math.min(0, Math.max(frameW - w, left));
  top = h <= frameH ? (frameH - h) / 2 : Math.min(0, Math.max(frameH - h, top));
}

// 打开 / 窗口大小变化时重算：窗口按"原图缩放到窗口内"的大小居中摆放，图片铺满窗口
function layout() {
  const vw = window.innerWidth - PAD * 2;
  const vh = window.innerHeight - PAD * 2;
  fitScale = natW && natH && vw > 0 && vh > 0 ? Math.min(1, vw / natW, vh / natH) : 1;
  frameW = Math.max(1, Math.round(natW * fitScale));
  frameH = Math.max(1, Math.round(natH * fitScale));
  frame.style.width = frameW + 'px';
  frame.style.height = frameH + 'px';
  frame.style.left = Math.max(0, Math.round((window.innerWidth - frameW) / 2)) + 'px';
  frame.style.top = Math.max(0, Math.round((window.innerHeight - frameH) / 2)) + 'px';
  scale = fitScale;
  left = 0;
  top = 0;
  placeImage();
}

// 滚轮缩放：以鼠标位置为锚点，光标下的那一点缩放前后停在窗口里的同一处
function zoomBy(factor, clientX, clientY) {
  if (!natW || !natH) return;
  const next = Math.min(MAX_SCALE, Math.max(fitScale, scale * factor));
  if (Math.abs(next - scale) < 1e-4) return;
  const rect = frame.getBoundingClientRect();
  const fx = (clientX - rect.left - left) / (natW * scale); // 光标落在图片上的相对位置 0~1
  const fy = (clientY - rect.top - top) / (natH * scale);
  scale = next;
  left = clientX - rect.left - fx * natW * scale;
  top = clientY - rect.top - fy * natH * scale;
  clampImage();
  placeImage();
}

function open(src) {
  if (!src) return;
  opened = true;
  overlay.classList.remove('hidden');
  document.body.classList.add('viewer-open'); // 大图打开时锁住背后的列表滚动
  viewerImg.style.visibility = 'hidden'; // 窗口尺寸算出来之前先别闪一下
  viewerImg.onload = () => {
    if (!opened) return;
    natW = viewerImg.naturalWidth;
    natH = viewerImg.naturalHeight;
    layout();
    viewerImg.style.visibility = '';
  };
  viewerImg.src = src;
}

function close() {
  opened = false;
  viewerImg.onload = null;
  overlay.classList.add('hidden');
  document.body.classList.remove('viewer-open');
  viewerImg.removeAttribute('src'); // 松开引用，大图不用一直占着内存
  viewerImg.style.visibility = '';
  viewerImg.style.width = '';
  viewerImg.style.height = '';
  viewerImg.style.left = '';
  viewerImg.style.top = '';
  frame.classList.remove('dragging');
  dragging = false; // 拖到一半按 Esc 关掉时，别让残留的拖动状态继续改位置
  suppressClick = false;
}

// ---------------- 打开 / 关闭 ----------------
// 气泡里的缩略图：点一下打开大图
list.addEventListener('click', (e) => {
  const img = e.target.closest('.msg-img');
  if (!img) return;
  open(img.src);
});

// 点窗口以外的地方（聊天区域 / 空白）关闭；Esc 同样关闭
overlay.addEventListener('click', (e) => {
  if (suppressClick) {
    suppressClick = false; // 这一下是拖动的收尾，不是"点背景"
    return;
  }
  if (!frame.contains(e.target)) close();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && opened) close();
});

// 滚轮 = 缩放；窗口外面滚轮什么也不做，但别让它滚动背后的列表
overlay.addEventListener(
  'wheel',
  (e) => {
    if (!opened) return;
    e.preventDefault();
    if (!frame.contains(e.target)) return;
    zoomBy(e.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP, e.clientX, e.clientY);
  },
  { passive: false }
);

// ---------------- 按住左键拖动平移（在固定窗口里挪图片，不移动窗口） ----------------
let dragging = false;
let dragMoved = false;
let suppressClick = false; // 拖动结束那一下的 click 不算点背景
let dragStartX = 0;
let dragStartY = 0;
let dragOriginLeft = 0;
let dragOriginTop = 0;

frame.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !natW) return;
  e.preventDefault(); // 别触发图片的原生拖拽 / 选文字
  dragging = true;
  dragMoved = false;
  dragStartX = e.clientX;
  dragStartY = e.clientY;
  dragOriginLeft = left;
  dragOriginTop = top;
  frame.classList.add('dragging');
  frame.setPointerCapture(e.pointerId); // 拖到窗口外面也继续跟手
});

frame.addEventListener('pointermove', (e) => {
  if (!dragging) return;
  const dx = e.clientX - dragStartX;
  const dy = e.clientY - dragStartY;
  if (!dragMoved && Math.abs(dx) + Math.abs(dy) > DRAG_THRESHOLD) dragMoved = true;
  left = dragOriginLeft + dx;
  top = dragOriginTop + dy;
  clampImage();
  placeImage();
});

function endDrag() {
  if (!dragging) return;
  dragging = false;
  frame.classList.remove('dragging');
  if (!dragMoved) return;
  // 拖动结束时浏览器还会补一个 click：别让它在松手位置当成"点背景"把大图关掉
  suppressClick = true;
  setTimeout(() => {
    suppressClick = false;
  }, 0);
}
frame.addEventListener('pointerup', endDrag);
frame.addEventListener('pointercancel', endDrag);

// 窗口大小变了：大图窗口跟着重新适应窗口（当前缩放会回到"适应窗口"）
window.addEventListener('resize', () => {
  if (!opened || !natW) return;
  layout();
});
