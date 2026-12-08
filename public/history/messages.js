// ---------------- 消息列表：渲染 / 临时气泡 / 加载与重绘 ----------------
import { characterName, list, emptyEl, view } from './state.js';
import { lock, pendingText, onPendingChange } from './pending.js';
import { stopReplay } from './voice-player.js';
import { renderThoughts } from '../inner-thought.js';

function fmtTs(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// 构造一条消息的 DOM。temp=true 是"已发出、还在等回复"的临时气泡：没有下标、没有"⋯"编辑/删除，
// 时间处显示当前阶段的提示（整理总结中 / 等待回复中）；落盘后由 chat-settled 事件把它换成正式消息
function buildMsgEl(role, content, ts, imageDataURL, temp, storyTime) {
  // === 骨架 + 图片 ===
  const div = document.createElement('div');
  div.className = 'msg ' + (role === 'user' ? 'user' : 'assistant') + (temp ? ' sending' : '');

  const line = document.createElement('div');
  line.className = 'msg-line';

  if (imageDataURL) {
    const img = document.createElement('img');
    img.className = 'msg-img';
    img.src = imageDataURL;
    img.alt = '图片';
    line.appendChild(img);
  }

  // === 正文 ===
  // AI 的 *内心想法* 置灰 + 默认折叠（点一下展开 / 再点收起，逻辑在 public/inner-thought.js）；
  // 用户自己发的消息不折叠，写了星号也按原样显示
  if (content) {
    const text = document.createElement('div');
    text.className = 'msg-text';
    if (role === 'user') text.textContent = content;
    else renderThoughts(text, content);
    line.appendChild(text);
  }

  div.appendChild(line);

  // === 故事时间标签（AI 气泡才有） ===
  // AI 气泡末尾的故事时间标签（摘要里提取到才有，没有就不渲染）。放在正文后面、底部真实时间戳上面；
  // 它是单独的元素，不进 dataset.text / 编辑框，避免编辑保存后变成正文的一部分
  if (storyTime && role !== 'user' && !temp) {
    const st = document.createElement('div');
    st.className = 'msg-story-time';
    st.textContent = '故事时间 · ' + storyTime;
    div.appendChild(st);
  }

  // === 底部一行：时间戳 + "⋯" ===
  // 气泡底部一行：时间戳 + "⋯"（临时气泡没有 ⋯），编辑/删除紧接在这一行下面展开
  const foot = document.createElement('div');
  foot.className = 'msg-foot';
  const tsEl = document.createElement('div');
  tsEl.className = 'ts';
  tsEl.textContent = temp ? pendingText() : fmtTs(ts);
  foot.appendChild(tsEl);
  if (!temp) {
    const more = document.createElement('button');
    more.className = 'msg-more';
    more.title = role === 'user' ? '编辑/删除' : '编辑/重新生成/删除';
    more.textContent = '⋯';
    foot.appendChild(more);
  }
  div.appendChild(foot);

  // === 操作按钮行：删除 / 编辑 /（AI 回复才有）重新生成 ===
  if (!temp) {
    const actions = document.createElement('div');
    actions.className = 'msg-actions';
    const editBtn = document.createElement('button');
    editBtn.className = 'act-edit';
    editBtn.textContent = '编辑';
    const delBtn = document.createElement('button');
    delBtn.className = 'act-del';
    delBtn.textContent = '删除';
    // 顺序：删除 / 编辑 /（AI 回复才有）重新生成
    actions.appendChild(delBtn);
    actions.appendChild(editBtn);
    // 只有 AI 回复才有"重新生成"：删掉它前面最近一条用户输入及之后的所有消息，再把那条输入重发一遍
    if (role !== 'user') {
      const regenBtn = document.createElement('button');
      regenBtn.className = 'act-regen';
      regenBtn.textContent = '重新生成';
      actions.appendChild(regenBtn);
    }
    div.appendChild(actions);
  }
  return div;
}

// 思维链区块：插在最新一条 AI 气泡前面，默认折叠，点标题展开 / 收起。
// 只有推理模型才产生思维链，普通模型没有这段内容，所以"支持就显示、不支持就没有"。
// 思维链不进聊天记录（chat-history 里没有这个字段），单独存在 userData/latest-reasoning.json，
// 只保留最新一条，所以任何时候最多只有一条回复前面有这张卡片
function buildReasoningEl(reasoning) {
  const wrap = document.createElement('div');
  wrap.className = 'msg-reasoning';

  const head = document.createElement('button');
  head.type = 'button';
  head.className = 'msg-reasoning-head';
  head.title = '点击展开思考过程';
  const label = document.createElement('span');
  label.textContent = '思考过程';
  const caret = document.createElement('span');
  caret.className = 'msg-reasoning-caret';
  caret.textContent = '▸';
  head.appendChild(caret);
  head.appendChild(label);

  const body = document.createElement('div');
  body.className = 'msg-reasoning-body';
  body.textContent = reasoning;

  head.addEventListener('click', () => {
    const open = wrap.classList.toggle('open');
    caret.textContent = open ? '▾' : '▸';
    head.title = open ? '点击收起思考过程' : '点击展开思考过程';
  });

  wrap.appendChild(head);
  wrap.appendChild(body);
  return wrap;
}

// 把思维链挂到"最新一条 AI 回复"前面。先把之前那条摘掉——只显示最新回复的思维链。
// record 是 { ts, reasoning }（主进程 latest-reasoning.json 里的那条）或 null；
// ts 用来确认它确实还挂在最后一条回复上：那条被删了 / 又聊了新一轮，就对不上，不显示。
// 宽度交给 CSS（.msg-reasoning 直接取 --bubble-max，和气泡最大宽度同一个值），这里不用量
export function attachReasoning(record) {
  list.querySelectorAll('.msg-reasoning').forEach((el) => el.remove());
  const reasoning = record && typeof record.reasoning === 'string' ? record.reasoning : '';
  if (!reasoning.trim()) return;
  const rows = list.querySelectorAll('.msg.assistant');
  const last = rows[rows.length - 1];
  if (!last) return;
  if (record.ts != null && last.dataset.ts !== String(record.ts)) return;
  list.insertBefore(buildReasoningEl(reasoning), last);
}

// rawContent：编辑框用的原文（AI 消息带说话者前缀，气泡显示的 content 已摘掉）；缺省就用 content
export function appendMsg(role, content, ts, imageDataURL, storyTime, summaryOverview, rawContent) {
  emptyEl.style.display = 'none';
  const div = buildMsgEl(role, content, ts, imageDataURL, false, storyTime);
  div.dataset.index = view.msgCount++;
  div.dataset.text = (typeof rawContent === 'string' ? rawContent : content) || '';
  // 摘要两项（仅 AI 消息）：平时不显示，编辑时作为两个摘要输入框的初始值；故事时间同时用来在气泡上打“故事时间”标签
  if (role !== 'user') {
    div.dataset.storyTime = storyTime || '';
    div.dataset.overview = summaryOverview || '';
  }
  if (Number.isFinite(ts)) div.dataset.ts = ts; // 消息时间戳：双击气泡重听时按它去取这条消息缓存的语音（见 voice-player.js）
  list.appendChild(div);
  window.scrollTo(0, document.body.scrollHeight);
}

// 等回复期间，把"发出去还没回复"的那条用户消息作为临时气泡显示在列表末尾（主界面发的、这个窗口发的都一样）。
// 幂等：想显示就保证它在最后一个，不想显示就移除；只有属于当前角色的等待才显示
export function syncTempBubble() {
  if (!view.loaded) return; // 初次加载还没完成，完成后会再调一次
  const p = lock.pending;
  const want = p && p.character === characterName;
  if (!want) {
    if (view.tempEl) {
      view.tempEl.remove();
      view.tempEl = null;
      if (!list.children.length) emptyEl.style.display = 'block'; // 第一条消息就失败了：列表回到空状态
    }
    return;
  }
  if (!view.tempEl) view.tempEl = buildMsgEl('user', p.user, p.ts, p.imageDataURL, true);
  view.tempEl.querySelector('.ts').textContent = pendingText(); // 阶段变化时只刷新文字，不重建气泡
  emptyEl.style.display = 'none';
  list.appendChild(view.tempEl); // 已在列表里也没关系，重新 append 会挪到最后
  window.scrollTo(0, document.body.scrollHeight);
}
onPendingChange(syncTempBubble);

// 把一份历史记录渲染进列表（同步执行，中间没有 await，不会被别的重绘打断）
function renderHistory(history) {
  if (!history.length) {
    emptyEl.style.display = 'block';
    return;
  }
  for (const m of history) appendMsg(m.role, m.content, m.ts, m.imageDataURL, m.storyTime, m.summaryOverview, m.rawContent);
}

// 等正文字体（霞鹜文楷）就绪后再画第一屏。聊天记录窗口每次打开都是新的渲染进程，
// 字体文件要重新读取解析（约 8MB），如果先按后备字体画出来，字体好了再整体换字，
// 看起来就像页面"闪一下/刷新一次"。宁可让列表晚几十毫秒出现，也不要换字跳动。
// 字体读取失败（文件缺失等）就直接用后备字体渲染，不卡住页面
function ensureFont() {
  if (!document.fonts || !document.fonts.load) return Promise.resolve();
  return document.fonts.load('16px "LXGW WenKai"').catch(() => {});
}

export async function load() {
  // 取数据、取思维链、加载字体并行：都好了再渲染，不浪费任何一段时间。
  // 思维链取不到（没有 / 读盘失败）就当没有，不影响消息本身显示
  const [history, reasoning] = await Promise.all([
    window.petAPI.getChatHistory(characterName),
    window.petAPI.getLatestReasoning(characterName).catch(() => null),
    ensureFont(),
  ]);
  renderHistory(history);
  attachReasoning(reasoning);
}

// 全量重绘（编辑/删除后调用）；keepScroll 时恢复原滚动位置，避免编辑中间的消息后跳到底部
// 必须先取数据、再同步地清空并渲染：如果先清空再 await 取数据，两次重绘重叠时
// 会各自清空、各自追加，同一批消息就显示两遍
export async function reload(keepScroll = false) {
  const prevScroll = window.scrollY;
  const [history, reasoning] = await Promise.all([
    window.petAPI.getChatHistory(characterName),
    window.petAPI.getLatestReasoning(characterName).catch(() => null), // 思维链单独存着，重绘后补回来
    ensureFont(), // 字体已加载过时立即 resolve，不影响重绘速度
  ]);
  stopReplay(); // 整页重绘（删除 / 重新生成等）会让正在重听的那条可能已不存在，先停掉
  list.innerHTML = '';
  view.msgCount = 0;
  renderHistory(history);
  attachReasoning(reasoning); // 最后一条回复被删了 / 换了一轮时，ts 对不上就不显示
  syncTempBubble(); // 整页重绘会把临时气泡也清掉，正在等回复的话补回去
  if (keepScroll) window.scrollTo(0, prevScroll);
}
