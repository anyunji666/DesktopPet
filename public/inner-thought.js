// ---------- 内心想法（*星号*）的显示规则 ----------
// 约定见 main-modules/llm.js 的输出规则：角色的内心独白 / 内心想法用 *星号* 包裹，例：*其实等你好久了*。
// 两个显示位置的处理不一样，都由这里提供：
//   · 主窗口头顶气泡（modules/chat.js 的 showReplyBubble）：直接摘掉，不显示
//   · 聊天记录窗口（history/messages.js）：盖一条灰条（Discord 剧透条那样），点一下揭开、再点盖回去
// 编辑框里始终是原文（dataset.text），不受这里影响；改完保存后重新按同样规则渲染。
// 只认单个星号包着的片段：**加粗** 这种两边各两个星号的不算内心想法，原样保留。
const THOUGHT_RE = /(?<!\*)\*([^*\n]+)\*(?!\*)/g;

// 摘掉所有内心想法，给头顶气泡用。
// 摘完什么都不剩（整条回复只有内心想法）时退回"去掉星号的原文"，至少还能让用户看到内容
export function stripInnerThoughts(text) {
  const raw = typeof text === 'string' ? text : '';
  if (!raw.includes('*')) return raw;
  const out = raw
    .replace(THOUGHT_RE, '')
    .replace(/[ \t]{2,}/g, ' ') // 摘掉后同一位置残留的连续空格
    .replace(/[ \t]+(?=\n)/g, '') // 行尾空格
    .replace(/\n{3,}/g, '\n\n') // 整行都是内心想法时残留的空行
    .trim();
  return out || raw.replace(/\*/g, '').trim();
}

// 把一段文字渲染进容器：内心想法换成一条可揭开的灰条（.thought），其余照旧是纯文本节点。
// 用 DOM 节点而不是 innerHTML，正文里的尖括号不会出问题（和原来的 textContent 行为一致）
export function renderThoughts(container, text) {
  const raw = typeof text === 'string' ? text : '';
  container.textContent = '';
  THOUGHT_RE.lastIndex = 0; // 带 g 的正则有状态，重新开始前先归零
  let last = 0;
  let m;
  while ((m = THOUGHT_RE.exec(raw))) {
    if (m.index > last) container.appendChild(document.createTextNode(raw.slice(last, m.index)));
    container.appendChild(buildThought(m[1]));
    last = m.index + m[0].length;
  }
  if (last < raw.length) container.appendChild(document.createTextNode(raw.slice(last)));
}

// 单条内心想法：像 Discord 的剧透条——文字本身就在 DOM 里、占着正常位置，
// 盖住时只是看不见（CSS 把字设成透明 + 加一层灰底），点一下揭开成灰色斜体，再点重新盖上。
// 宽度用原文撑开，所以盖上 / 揭开不会让整段文字跳动。
// 点灰条和点气泡是两件事：气泡的双击重听语音在 voice-player.js 里排除了 .thought，
// 这里的 mousedown 只拦掉双击时的选词，避免盖上时闪一片蓝色选区。
function buildThought(inner) {
  const span = document.createElement('span');
  span.className = 'thought';
  span.title = '点击显示 / 收起内心想法';
  span.textContent = `*${inner.trim()}*`;
  span.addEventListener('mousedown', (e) => {
    if (e.detail === 2) e.preventDefault();
  });
  span.addEventListener('click', () => span.classList.toggle('open'));
  return span;
}
