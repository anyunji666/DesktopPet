// ---------- 内心想法（*星号*）与台词（「引号」）的显示规则 ----------
// 约定见 main-modules/llm.js 的输出规则：角色的内心独白 / 内心想法用 *星号* 包裹，例：*其实等你好久了*。
// 两个显示位置的处理不一样，都由这里提供：
//   · 主窗口头顶气泡（modules/chat.js 的 showReplyBubble）：直接摘掉，不显示
//   · 聊天记录窗口（history/messages.js）：盖一条灰条（Discord 剧透条那样），点一下揭开、再点盖回去
// 另外 AI 回复里用「」包住的台词（角色说出口的话）在聊天记录窗口里套一层淡绿色块（.dialog），
// 和内心想法的灰条区分开，一眼能看出哪句是"说出来的"。
// 编辑框里始终是原文（dataset.text），不受这里影响；改完保存后重新按同样规则渲染。
// 只认单个星号包着的片段：**加粗** 这种两边各两个星号的不算内心想法，原样保留。
const THOUGHT_SRC = String.raw`(?<!\*)\*([^*\n]+)\*(?!\*)`;
// 只摘掉内心想法时用（String.replace 会自己归零 lastIndex，不影响渲染那条正则的状态）
const THOUGHT_RE = new RegExp(THOUGHT_SRC, 'g');
// 台词不跨行（跨行多半是排版而不是一句台词），也不吃嵌套引号，免得把一大段正文整个套进去；
// 两种片段合成一个正则一次扫完，先出现的先生效，套在一起的（如 *「……」*）不会互相抢位置
const PIECE_RE = new RegExp(String.raw`「[^「」\n]*」` + '|' + THOUGHT_SRC, 'g');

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

// 把一段文字渲染进容器：内心想法换成一条可揭开的灰条（.thought），台词换成淡绿色块（.dialog），
// 其余照旧是纯文本节点。
// 用 DOM 节点而不是 innerHTML，正文里的尖括号不会出问题（和原来的 textContent 行为一致）
export function renderThoughts(container, text) {
  // AI 回复习惯在段落之间留空行。气泡是 pre-wrap，空行会原样占掉一整行，
  // 看起来像行距被撑大了；这里把连续换行压成一个，段与段之间只差正常的一行行距。
  // 只影响显示，编辑框（dataset.text）里仍是原文
  const raw = (typeof text === 'string' ? text : '').replace(/\n{2,}/g, '\n');
  container.textContent = '';
  PIECE_RE.lastIndex = 0; // 带 g 的正则有状态，重新开始前先归零
  let last = 0;
  let m;
  while ((m = PIECE_RE.exec(raw))) {
    if (m.index > last) container.appendChild(document.createTextNode(raw.slice(last, m.index)));
    // m[1] 有值 => 匹配到的是内心想法（星号里的内容）；否则是台词，原样保留「」
    container.appendChild(m[1] !== undefined ? buildThought(m[1]) : buildDialog(m[0]));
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

// 单句台词（「」包着的对话）：只套一层淡绿色块（样式在 history.css 的 .dialog），
// 不拦点击，气泡的双击重听语音照常可用
function buildDialog(text) {
  const span = document.createElement('span');
  span.className = 'dialog';
  span.textContent = text;
  return span;
}
