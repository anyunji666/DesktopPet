// ---------- API 与全局设置页面（settings.html） ----------
// 全局共用的配置都在这页：API 地址 / 密钥 / 模型、Prompt 前置文本与文风参照、附加要求（故事模式 / 网聊模式各一份）、
// Gemini 轮询中转状态。只做表单读写与状态提示，落盘走 preload 暴露的 petAPI。
// 全局作用域写法（和页面内联脚本一致）：顶层 const / 函数直接暴露，不额外包 IIFE。
const $ = (id) => document.getElementById(id);
// 附加要求（故事模式 / 网聊模式各一份）：加载时记下原文与上限，保存时只有改过才提交
const MEMORY_FIELDS = {
  story: { input: 'memory_index', count: 'memory-count', msg: 'msg-memory', label: '故事模式附加要求', loaded: null },
  chat: { input: 'memory_index_chat', count: 'memory-count-chat', msg: 'msg-memory-chat', label: '网聊模式附加要求', loaded: null },
};

// 与后端 normalizeMemoryText 同一口径：每行去首尾空白、丢空行
function normalizeMemory(text) {
  return String(text || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean).join('\n');
}
function updateMemoryCount(mode) {
  const f = MEMORY_FIELDS[mode];
  const max = f.loaded ? f.loaded.maxChars : 200;
  const len = normalizeMemory($(f.input).value).length;
  const el = $(f.count);
  el.textContent = len + ' / ' + max;
  el.style.color = len > max ? '#e5534b' : '';
  el.style.fontWeight = len > max ? 'bold' : '';
}

// 状态提示：分别挂在各区块自己的状态行上（API 设置 / Prompt 模板各一条）。
// 非错误类文案 2 秒后自动清空；err 常驻，等用户下次操作再被覆盖
const statusTimers = {};
function setStatus(id, text, cls) {
  const status = $(id);
  if (!status) return;
  status.textContent = text || '';
  status.className = 'status' + (cls ? ' ' + cls : '');
  if (statusTimers[id]) { clearTimeout(statusTimers[id]); statusTimers[id] = null; }
  if (text && cls !== 'err') {
    statusTimers[id] = setTimeout(() => {
      status.textContent = '';
      status.className = 'status';
    }, 2000);
  }
}

// 就近提示：写到指定的 .msg 元素；非错误文案 2 秒后自动清空，err 常驻直到下次操作覆盖
const msgTimers = {};
function setMsg(id, text, cls) {
  const el = $(id);
  el.textContent = text || '';
  el.className = 'msg' + (cls ? ' ' + cls : '');
  if (msgTimers[id]) { clearTimeout(msgTimers[id]); msgTimers[id] = null; }
  if (text && cls !== 'err') {
    msgTimers[id] = setTimeout(() => {
      el.textContent = '';
      el.className = 'msg';
    }, 4000);
  }
}
const errText = (err) => (err && err.message ? err.message : String(err));

// ---------- 未保存提示 ----------
// API 设置 / Prompt 模板各记一份"改过、还没保存"的状态：标题旁边亮红点；关窗口时由 beforeunload 拦下，
// 真正的确认框是页面内的浮层（见 settings.html 的 #confirm-overlay），不弹系统对话框。
// 轮询代理的 Key 由它自己的「启动 / 停止」按钮即时保存，所以单独记一份，避免把 API 那几项也算成已保存
const dirtyFlags = { api: false, relay: false, prompt: false };
function refreshDirty() {
  $('api-dirty').classList.toggle('show', dirtyFlags.api || dirtyFlags.relay);
  $('prompt-dirty').classList.toggle('show', dirtyFlags.prompt);
}
function markDirty(key) {
  if (dirtyFlags[key]) return;
  dirtyFlags[key] = true;
  refreshDirty();
}
function clearDirty(key) {
  if (!dirtyFlags[key]) return;
  dirtyFlags[key] = false;
  refreshDirty();
}
const hasUnsaved = () => dirtyFlags.api || dirtyFlags.relay || dirtyFlags.prompt;

// 逐控件绑定；加载时直接给 value 赋值不会触发事件，不会误报
const API_FIELDS = ['api_url', 'api_key', 'model', 'temperature', 'max_tokens', 'vision'];
const PROMPT_FIELDS = ['prompt_prefix', 'prompt_style', 'memory_index', 'memory_index_chat'];
for (const id of API_FIELDS) {
  for (const evt of ['input', 'change']) $(id).addEventListener(evt, () => markDirty('api'));
}
for (const id of PROMPT_FIELDS) {
  for (const evt of ['input', 'change']) $(id).addEventListener(evt, () => markDirty('prompt'));
}
$('llm_relay_keys').addEventListener('input', () => markDirty('relay'));

// ---------- 关窗前的未保存确认 ----------
// beforeunload 里只负责"拦住"，浮层延到下一帧再显示——关闭被拦下后窗口还在，浮层才看得见
let allowUnload = false; // 用户确认过"放弃修改"：之后再关窗口就直接放行
const confirmOverlay = $('confirm-overlay');
function hideConfirm() {
  confirmOverlay.classList.add('hidden');
}
$('confirm-cancel').addEventListener('click', hideConfirm);
$('confirm-ok').addEventListener('click', () => {
  allowUnload = true;
  hideConfirm();
  window.close();
});
// 点遮罩本身 = 继续编辑（点浮层内部不算）；mousedown/mouseup 都落在遮罩上才判定，避免拖选文字误关
let overlayDownOnSelf = false;
confirmOverlay.addEventListener('mousedown', (e) => {
  overlayDownOnSelf = e.target === confirmOverlay;
});
confirmOverlay.addEventListener('mouseup', (e) => {
  if (overlayDownOnSelf && e.target === confirmOverlay) hideConfirm();
  overlayDownOnSelf = false;
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !confirmOverlay.classList.contains('hidden')) hideConfirm();
});
window.addEventListener('beforeunload', (e) => {
  if (allowUnload || !hasUnsaved()) return;
  e.preventDefault();
  e.returnValue = ''; // Electron：返回值不是 undefined 就取消关闭
  if (!confirmOverlay.classList.contains('hidden')) return;
  setTimeout(() => confirmOverlay.classList.remove('hidden'), 0);
});

// 中转当前是否真的在跑（来自后端状态，不是 textarea 里有没有字）
let relayRunning = false;

function textareaHasKeys() {
  return $('llm_relay_keys').value.trim().length > 0;
}

// 按钮文字只在"真的在跑 且 textarea 里还有内容"时显示「停止」，
// 这样哪怕后台还没来得及停，只要把 textarea 清空，按钮也会立刻跳回「启动」
function updateRelayButton() {
  $('relay-toggle-btn').textContent = relayRunning && textareaHasKeys() ? '停止' : '启动';
}

function applyRelayStatus(status) {
  relayRunning = !!(status && status.running);
  $('relay-status-tip').textContent = relayRunning
    ? `已启动。API Base URL 可输入 http://127.0.0.1:${status.port}/v1 测试（API Key 可留空，访问口令由程序自动带上）。已保存的 Key 只显示末四位，不改动就保持原样`
    : '';
  updateRelayButton();
}

$('llm_relay_keys').addEventListener('input', updateRelayButton);

$('relay-toggle-btn').addEventListener('click', async () => {
  const btn = $('relay-toggle-btn');
  const wantStop = btn.textContent === '停止';
  const keysList = $('llm_relay_keys').value.split('\n').map((s) => s.trim()).filter(Boolean);
  // 没填内容时点「启动」什么也不做，不发请求也不切换按钮
  if (!wantStop && keysList.length === 0) return;

  btn.disabled = true;
  setMsg('msg-relay', '');
  try {
    // 只保存 llmRelayKeys 这一个字段，不影响 API Base URL / Key / 模型名等其它设置
    const result = await window.petAPI.saveApiConfig({ llmRelayKeys: wantStop ? [] : keysList });
    applyRelayStatus(result.relayStatus);
    clearDirty('relay');
    setMsg('msg-relay', relayRunning ? '中转已启动' : '中转已停止', 'ok');
  } catch (err) {
    setMsg('msg-relay', '操作失败：' + errText(err), 'err');
  } finally {
    btn.disabled = false;
  }
});

// ---------- API Base URL 下拉：已保存的 地址+密钥 ----------
let apiProfiles = [];
const normUrl = (u) => String(u || '').trim().replace(/\/+$/, '');
// 主进程传来的密钥本身就是遮罩后的（••••abcd），这里直接显示
const maskKey = (k) => (k ? k : '无密钥');

function renderUrlList() {
  const box = $('url_list');
  box.innerHTML = '';
  if (!apiProfiles.length) {
    const empty = document.createElement('div');
    empty.className = 'combo-empty';
    empty.textContent = '还没有保存过的地址（点保存后会出现在这里）';
    box.appendChild(empty);
    return;
  }
  const current = normUrl($('api_url').value);
  for (const p of apiProfiles) {
    const item = document.createElement('div');
    item.className = 'combo-item' + (normUrl(p.api_url) === current ? ' active' : '');
    item.title = p.api_url;

    const url = document.createElement('span');
    url.className = 'url';
    url.textContent = p.api_url;

    const key = document.createElement('span');
    key.className = 'key';
    key.textContent = maskKey(p.api_key);

    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'del';
    del.textContent = '✕';
    del.title = '删除这条保存的地址和密钥';
    let armTimer = null;
    del.addEventListener('click', async (e) => {
      e.stopPropagation();
      // 两步确认：第一次点变成"确认删除"，3 秒内再点才真删（密钥删了找不回来）
      if (!del.classList.contains('armed')) {
        del.classList.add('armed');
        del.textContent = '确认删除';
        armTimer = setTimeout(() => {
          del.classList.remove('armed');
          del.textContent = '✕';
        }, 3000);
        return;
      }
      clearTimeout(armTimer);
      setMsg('msg-url', '');
      try {
        apiProfiles = await window.petAPI.deleteApiProfile(p.api_url);
        renderUrlList();
      } catch (err) {
        setMsg('msg-url', '删除失败：' + errText(err), 'err');
      }
    });

    item.addEventListener('click', () => {
      $('api_url').value = p.api_url;
      $('api_key').value = p.api_key || '';
      closeUrlList();
    });

    item.append(url, key, del);
    box.appendChild(item);
  }
}

function closeUrlList() {
  $('url_list').classList.remove('show');
}

$('url_toggle').addEventListener('click', (e) => {
  e.stopPropagation();
  const box = $('url_list');
  if (box.classList.contains('show')) {
    closeUrlList();
  } else {
    renderUrlList();
    box.classList.add('show');
  }
});
document.addEventListener('click', (e) => {
  if (!$('url_combo').contains(e.target)) closeUrlList();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeUrlList();
});

async function load() {
  const cfg = await window.petAPI.getApiConfig();
  apiProfiles = cfg.apiProfiles || [];
  $('api_url').value = cfg.api_url || '';
  $('api_key').value = cfg.api_key || '';
  $('model').value = cfg.model || '';
  $('temperature').value = cfg.temperature;
  $('max_tokens').value = cfg.max_tokens;
  $('vision').checked = !!cfg.vision;
  $('llm_relay_keys').value = (cfg.llmRelayKeys || []).join('\n');
  applyRelayStatus(await window.petAPI.getRelayStatus());

  const promptCfg = await window.petAPI.getPromptConfig();
  $('prompt_prefix').value = promptCfg.prefix || '';
  $('prompt_style').value = promptCfg.styleRef || '';

  for (const [mode, f] of Object.entries(MEMORY_FIELDS)) {
    try {
      const memory = await window.petAPI.getMemoryIndex(mode);
      f.loaded = { original: normalizeMemory(memory.text), maxChars: memory.maxChars };
      $(f.input).value = memory.text || '';
      updateMemoryCount(mode);
    } catch (err) {
      setMsg(f.msg, '加载' + f.label + '失败：' + errText(err), 'err');
    }
  }
}

for (const [mode, f] of Object.entries(MEMORY_FIELDS)) {
  $(f.input).addEventListener('input', () => {
    updateMemoryCount(mode);
    setMsg(f.msg, '');
  });
}

// ---------- 保存：API 设置（含模型参数）与 Prompt 模板各自一个按钮 ----------
$('api-save-btn').addEventListener('click', async () => {
  const btn = $('api-save-btn');
  btn.disabled = true;
  setStatus('api-status', '保存中…', '');
  try {
    await window.petAPI.saveApiConfig({
      api_url: $('api_url').value,
      api_key: $('api_key').value,
      model: $('model').value,
      temperature: parseFloat($('temperature').value),
      max_tokens: parseInt($('max_tokens').value, 10),
      vision: $('vision').checked,
    });
    clearDirty('api');
    setStatus('api-status', '已保存', 'ok');
  } catch (err) {
    setStatus('api-status', '保存失败：' + (err && err.message ? err.message : String(err)), 'err');
  } finally {
    btn.disabled = false;
  }
});

$('prompt-save-btn').addEventListener('click', async () => {
  // 附加要求超限先拦在最前面，别让前置文本存了一半才报错
  for (const f of Object.values(MEMORY_FIELDS)) {
    if (f.loaded && normalizeMemory($(f.input).value).length > f.loaded.maxChars) {
      setMsg(f.msg, f.label + '超过 ' + f.loaded.maxChars + ' 字上限，请删减后再保存', 'err');
      return;
    }
    setMsg(f.msg, '');
  }
  const btn = $('prompt-save-btn');
  btn.disabled = true;
  setStatus('prompt-status', '保存中…', '');
  try {
    await window.petAPI.savePromptConfig({
      prefix: $('prompt_prefix').value,
      styleRef: $('prompt_style').value,
    });
    // 附加要求：没改动就不提交（避免覆盖设置窗口开着期间 AI 自动追加的内容，也不会在有角色等回复时被锁误拦）
    for (const [mode, f] of Object.entries(MEMORY_FIELDS)) {
      if (!f.loaded) continue;
      const cur = normalizeMemory($(f.input).value);
      if (cur !== f.loaded.original) {
        await window.petAPI.saveMemoryIndex(cur, mode);
        f.loaded.original = cur;
      }
    }
    clearDirty('prompt');
    setStatus('prompt-status', '已保存', 'ok');
  } catch (err) {
    setStatus('prompt-status', '保存失败：' + (err && err.message ? err.message : String(err)), 'err');
  } finally {
    btn.disabled = false;
  }
});

$('load-models-btn').addEventListener('click', async () => {
  const btn = $('load-models-btn');
  const select = $('model_select');
  btn.disabled = true;
  btn.textContent = '加载中…';
  setMsg('msg-models', '');
  try {
    // 直接用表单里当前填的值去拉，不强制先保存
    const list = await window.petAPI.fetchModelList($('api_url').value.trim(), $('api_key').value.trim());
    select.innerHTML = '';
    const placeholder = document.createElement('option');
    placeholder.value = '';
    placeholder.textContent = `共 ${list.length} 个模型，选一个：`;
    placeholder.disabled = true;
    placeholder.selected = true;
    select.appendChild(placeholder);
    for (const name of list) {
      const opt = document.createElement('option');
      opt.value = name;
      opt.textContent = name;
      select.appendChild(opt);
    }
    select.classList.add('show');
    setMsg('msg-models', `已获取 ${list.length} 个模型，从下拉框里选一个`, 'ok');
  } catch (err) {
    select.classList.remove('show');
    setMsg('msg-models', '加载模型列表失败：' + errText(err), 'err');
  } finally {
    btn.disabled = false;
    btn.textContent = '🔄 加载模型';
  }
});

$('model_select').addEventListener('change', (e) => {
  if (e.target.value) $('model').value = e.target.value;
});

load();
