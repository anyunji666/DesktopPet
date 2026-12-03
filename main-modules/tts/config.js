// ---------- 语音合成配置：读取 / 规整 / 持久化 ----------
// 存进 config.json 的 ttsConfig 字段（和 apiConfig / promptConfig 共用同一份配置文件）：
//   providers  —— 各服务商的密钥等"全角色共用"的设置
//   characters —— 以角色名为 key，每个角色自己的"服务商 + 各家音色参数"
// 每个角色把三家的参数都留着（provider 只决定当前用哪家），切换服务商对比试音时不用重填。
const { loadConfig, updateConfig } = require('../config');
const { state } = require('../state');
const { readPersonaFile } = require('../chat-store');
const { maskSecret, resolveSecretInput } = require('../security');

const PROVIDERS = ['off', 'edge', 'doubao', 'mimo'];
const MIMO_MODES = ['preset', 'clone'];
const DOUBAO_VOICE_SOURCES = ['custom', 'preset']; // 豆包音色来源：自定义 ID 输入 / 预置音色
const DEFAULT_MIMO_BASE_URL = 'https://api.xiaomimimo.com/v1';
const DEFAULT_DOUBAO_RESOURCE_ID = 'seed-tts-2.0';

const str = (v) => (typeof v === 'string' ? v.trim() : '');

// 语速/音调/音量：只接受 "10" / "+10%" / "-5Hz" 这种写法，其它一律当"默认"（空串）
function prosody(v) {
  const s = typeof v === 'number' ? String(v) : str(v);
  return /^[+-]?\d+(\.\d+)?(%|Hz)?$/i.test(s) ? s : '';
}

// 参考音频元信息只认纯文件名，防止 config 被改成路径穿越
function cloneMeta(v) {
  if (!v || typeof v !== 'object') return null;
  const file = str(v.file);
  if (!file || file.includes('/') || file.includes('\\') || file === '.' || file === '..') return null;
  return { file, name: str(v.name) || file, mime: str(v.mime), size: Number.isFinite(v.size) ? v.size : 0 };
}

function normalizeProviders(p) {
  const src = p && typeof p === 'object' ? p : {};
  const d = src.doubao || {};
  const m = src.mimo || {};
  return {
    doubao: { app_id: str(d.app_id), access_key: str(d.access_key) },
    mimo: {
      api_key: str(m.api_key),
      base_url: str(m.base_url).replace(/\/+$/, '') || DEFAULT_MIMO_BASE_URL,
      // 返回格式固定 mp3（体积小、传输快，语音本来也不落地存储），不再开放配置
    },
  };
}

function normalizeVoice(v) {
  const src = v && typeof v === 'object' ? v : {};
  const e = src.edge || {};
  const d = src.doubao || {};
  const m = src.mimo || {};
  return {
    provider: PROVIDERS.includes(src.provider) ? src.provider : 'off',
    edge: {
      voice: str(e.voice) || 'zh-CN-XiaoxiaoNeural',
      rate: prosody(e.rate),
      pitch: prosody(e.pitch),
      volume: prosody(e.volume),
    },
    doubao: {
      // source='custom' 时 speaker_id/resource_id 是用户手填的；source='preset' 时是选中预置音色时自动带入的
      // （两种情况下最终都是这两个字段在用，合成逻辑不用关心 source），preset_name 只用来在设置窗口回显选中项
      source: DOUBAO_VOICE_SOURCES.includes(d.source) ? d.source : 'custom',
      speaker_id: str(d.speaker_id),
      resource_id: str(d.resource_id) || DEFAULT_DOUBAO_RESOURCE_ID,
      preset_name: str(d.preset_name),
    },
    mimo: {
      mode: MIMO_MODES.includes(m.mode) ? m.mode : 'preset',
      preset_voice: str(m.preset_voice) || 'mimo_default',
      clone_audio: cloneMeta(m.clone_audio),
    },
  };
}

function readAll() {
  const c = loadConfig().ttsConfig;
  return c && typeof c === 'object' ? c : {};
}

function getTtsConfig(characterName) {
  const all = readAll();
  const chars = all.characters && typeof all.characters === 'object' ? all.characters : {};
  return {
    providers: normalizeProviders(all.providers),
    voice: normalizeVoice(chars[characterName]),
  };
}

// payload = { providers?, voice }；providers 缺省时保持现有密钥不变
function saveTtsConfig(characterName, payload) {
  const all = readAll();
  const chars = all.characters && typeof all.characters === 'object' ? all.characters : {};
  const providers = normalizeProviders(payload && payload.providers ? payload.providers : all.providers);
  const voice = normalizeVoice(payload && payload.voice);
  updateConfig({ ttsConfig: { providers, characters: { ...chars, [characterName]: voice } } });
  return { providers, voice };
}

// 配置了语音的全部角色名（= <special_roles> 名单里会有的人）：下面几个函数都从这一处取，
// 保证"名单 / 识别表 / 发送判断"用的是同一份定义
function voicedCharacterNames() {
  return state.characters
    .map((c) => (c && typeof c.name === 'string' ? c.name : null))
    .filter((n) => n && getTtsConfig(n).voice.provider !== 'off');
}

// ---------- 多角色语音：除当前角色外、已配置语音的其他角色名单 ----------
// 这些角色可能在同一个故事里开口，语气开关（tone.js 的 toneEnabled）用它判断
// "是否可能有别的角色需要语气指令"
function voiceCharacterNames(selfName) {
  return voicedCharacterNames().filter((n) => n !== selfName);
}

// ---------- <special_roles> 名单 = 配置了语音的角色 ----------
// 整条链路的唯一依据：名单内 = 要求模型写语气词 + 发送语音合成；名单外 = 不写语气 + 不发送。
// 名单带别名（persona.json 的 aliases），模型标注时写角色名原文，别名只用于识别。
// 名单只用来对照角色名，不代表这些角色一定出现在当前故事里；当前主角色没配语音时也不在名单里。
// 没配置语音的角色不进名单：它们的台词由模型自由取名，识别成"名单外"，同样不发送（结果一致，还省了语气词）
function getSpecialRoles() {
  return voicedCharacterNames().map((name) => {
    let aliases = [];
    try { aliases = readPersonaFile(name).aliases || []; } catch { /* 读不到别名就只用角色名 */ }
    return { name, aliases };
  });
}

// 说话者识别表：Map<称呼, 角色名>，称呼 = 名单内角色的名字 + 别名（大小写不敏感，key 统一小写）。
// 朗读时 text-clean.js 的 parseSpeakerPrefix 用它把「」前面的 `某某：` 认成名单内的角色；
// 认不出来的一律当名单外的人物（不发送语音，见 tts/index.js；前缀只在显示时摘掉）——
// 名单外没有"统称"这回事，模型写成 `路人：` / `店员：` / `阿远：` / `普通角色：` 全都一样处理。
// 同一个称呼被多个角色占用时先到先得（角色名优先于别名，所以真名不会被别名抢走）
function speakerNameMap() {
  const map = new Map();
  const names = voicedCharacterNames(); // 只认名单内的称呼：没配语音的角色按"名单外"处理
  for (const n of names) map.set(n.toLowerCase(), n);
  for (const n of names) {
    let aliases = [];
    try { aliases = readPersonaFile(n).aliases || []; } catch { /* ignore */ }
    for (const a of aliases) if (!map.has(a.toLowerCase())) map.set(a.toLowerCase(), n);
  }
  return map;
}

// ---------- 给渲染进程看的版本：语音服务密钥遮罩 ----------
// 设置窗口拿到的 access_key / api_key 是遮罩（••••abcd），真实密钥不离开主进程；
// 保存 / 试听时表单里原样传回遮罩，就还原成当前已存的真实密钥
function maskProviders(providers) {
  const p = normalizeProviders(providers);
  return {
    doubao: { app_id: p.doubao.app_id, access_key: maskSecret(p.doubao.access_key) },
    mimo: { api_key: maskSecret(p.mimo.api_key), base_url: p.mimo.base_url },
  };
}

function resolveProvidersInput(input) {
  const cur = normalizeProviders(readAll().providers);
  const src = input && typeof input === 'object' ? input : {};
  const d = src.doubao && typeof src.doubao === 'object' ? src.doubao : {};
  const m = src.mimo && typeof src.mimo === 'object' ? src.mimo : {};
  return {
    doubao: { app_id: d.app_id, access_key: resolveSecretInput(d.access_key, [cur.doubao.access_key]) },
    mimo: { api_key: resolveSecretInput(m.api_key, [cur.mimo.api_key]), base_url: m.base_url },
  };
}

module.exports = { normalizeProviders, normalizeVoice, getTtsConfig, saveTtsConfig, maskProviders, resolveProvidersInput, voiceCharacterNames, getSpecialRoles, speakerNameMap };
