// ---------- API 配置 / Prompt 模板配置 / Prompt 拼装 ----------
// 只管"发给模型的 prompt 长什么样"和"配置存取"。历史怎么摊平在 history-flatten.js，
// 请求怎么发出去在 llm-client.js（它反过来依赖本文件的 getApiConfig，所以本文件不能 require 它）。
const { loadConfig, updateConfig } = require('./config');
const { loadPersona, loadStoryBackground, loadReaderInfo, loadMemoryIndex } = require('./chat-store');
const { buildFinancialBlock } = require('./assets');
const { buildOutfitBlock } = require('./outfits');
const { buildImageLibraryBlock } = require('./image-library');
const { toneEnabled } = require('./tts/tone');
const { getSpecialRoles, anyVoiceConfigured, COMMON_LABEL } = require('./tts/config');
const { flattenChatHistory, overviewHeading, smallSummaryHeading } = require('./history-flatten');
const { SMALL_SUMMARY_TARGET_CHARS, OVERVIEW_TARGET_CHARS } = require('./summary-config');
const { buildFestivalBlock } = require('./holiday');
const { buildHolidaySuffix, WEEKDAY_LABELS, daysInMonth } = require('./holiday/calc');
const { getChatMode } = require('./chat-mode');
const { generateToken, maskSecret, resolveSecretInput } = require('./security');

// ---------- API 配置（存进 config.json 的 apiConfig 字段，和角色/场景选择共用同一份配置文件） ----------

// 已保存过的 API 地址 + 密钥（设置窗口里 API Base URL 的下拉选择框用）。
// 每次保存设置时把当前 地址+密钥 记进来（同地址覆盖密钥并提到最前），最多留 MAX_API_PROFILES 条。
const MAX_API_PROFILES = 20;
// 地址比较时忽略首尾空白和末尾的斜杠：https://x.com/v1 和 https://x.com/v1/ 算同一条
function normApiUrl(u) {
  return String(u || '').trim().replace(/\/+$/, '');
}
function sanitizeApiProfiles(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const p of list) {
    if (!p || typeof p.api_url !== 'string') continue;
    const url = p.api_url.trim();
    const key = normApiUrl(url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({ api_url: url, api_key: typeof p.api_key === 'string' ? p.api_key.trim() : '' });
  }
  return out.slice(0, MAX_API_PROFILES);
}

function getApiConfig() {
  const cfg = loadConfig().apiConfig;
  return {
    api_url: (cfg && cfg.api_url) || '',
    api_key: (cfg && cfg.api_key) || '',
    apiProfiles: sanitizeApiProfiles(cfg && cfg.apiProfiles),
    model: (cfg && cfg.model) || '',
    temperature: Number.isFinite(cfg && cfg.temperature) ? cfg.temperature : 0.9,
    max_tokens: Number.isFinite(cfg && cfg.max_tokens) ? cfg.max_tokens : 8192,
    // 当前模型是否支持识图（vision）：开=图片按 OpenAI 视觉格式直发；关=图片只以文字说明进 prompt
    vision: !!(cfg && cfg.vision),
    // Gemini 多 Key 轮询中转要用的 Key 列表；非空时 main.js 会自动起本地中转服务
    llmRelayKeys: Array.isArray(cfg && cfg.llmRelayKeys) ? cfg.llmRelayKeys : [],
    // 上次中转服务实际分配到的端口：记住它，下次优先复用，不用每次都变
    llmRelayPort: Number.isInteger(cfg && cfg.llmRelayPort) ? cfg.llmRelayPort : null,
    // 本地中转的访问口令（自动生成，桌宠自己请求中转时由主进程自动带上，不需要用户填）
    relayToken: (cfg && typeof cfg.relayToken === 'string') ? cfg.relayToken : '',
  };
}

// 没有口令就生成一个并保存；已有的沿用
function ensureRelayToken() {
  const cur = getApiConfig();
  if (cur.relayToken) return cur.relayToken;
  const token = generateToken();
  saveApiConfig({ relayToken: token });
  return token;
}

// ---------- 给渲染进程看的版本：密钥一律遮罩 ----------
// 渲染进程（设置窗口）拿到的 api_key / 已保存列表里的 api_key / 中转 Key 都是遮罩后的字符串
// （形如 ••••abcd），真实密钥不离开主进程。保存时如果原样传回遮罩，resolveApiPatch 会还原成真实密钥。
function getApiConfigForRenderer() {
  const c = getApiConfig();
  return {
    api_url: c.api_url,
    api_key: maskSecret(c.api_key),
    apiProfiles: c.apiProfiles.map((p) => ({ api_url: p.api_url, api_key: maskSecret(p.api_key) })),
    model: c.model,
    temperature: c.temperature,
    max_tokens: c.max_tokens,
    vision: c.vision,
    llmRelayKeys: c.llmRelayKeys.map(maskSecret),
    llmRelayPort: c.llmRelayPort,
  };
}

// 渲染进程传来的保存请求 -> 还原遮罩后的补丁（只放行它有权改的字段，relayToken 不允许从渲染进程改）
function resolveApiPatch(patch) {
  const cur = getApiConfig();
  const out = { ...patch };
  delete out.relayToken;
  delete out.apiProfiles;

  const urlForMatch = typeof patch.api_url === 'string' ? patch.api_url : cur.api_url;
  const sameUrlProfile = cur.apiProfiles.find((p) => normApiUrl(p.api_url) === normApiUrl(urlForMatch));
  const candidates = [sameUrlProfile && sameUrlProfile.api_key, cur.api_key, ...cur.apiProfiles.map((p) => p.api_key)];
  if (typeof patch.api_key === 'string') out.api_key = resolveSecretInput(patch.api_key, candidates);

  if (Array.isArray(patch.llmRelayKeys)) {
    out.llmRelayKeys = patch.llmRelayKeys
      .map((k) => resolveSecretInput(typeof k === 'string' ? k : '', cur.llmRelayKeys))
      .filter(Boolean);
  }
  return out;
}

// 拉模型列表时表单里的 Key 可能是遮罩：还原成真实密钥（优先取和该地址对应的已保存密钥）
function resolveApiKeyForUrl(apiUrl, apiKey) {
  const cur = getApiConfig();
  const sameUrlProfile = cur.apiProfiles.find((p) => normApiUrl(p.api_url) === normApiUrl(apiUrl));
  return resolveSecretInput(apiKey, [sameUrlProfile && sameUrlProfile.api_key, cur.api_key, ...cur.apiProfiles.map((p) => p.api_key)]);
}

function saveApiConfig(patch) {
  const cur = getApiConfig();
  const next = {
    api_url: typeof patch.api_url === 'string' ? patch.api_url.trim() : cur.api_url,
    api_key: typeof patch.api_key === 'string' ? patch.api_key.trim() : cur.api_key,
    model: typeof patch.model === 'string' ? patch.model.trim() : cur.model,
    temperature: Number.isFinite(patch.temperature) ? patch.temperature : cur.temperature,
    max_tokens: Number.isFinite(patch.max_tokens) ? patch.max_tokens : cur.max_tokens,
    vision: typeof patch.vision === 'boolean' ? patch.vision : cur.vision,
    llmRelayKeys: Array.isArray(patch.llmRelayKeys)
      ? patch.llmRelayKeys.map((k) => (typeof k === 'string' ? k.trim() : '')).filter(Boolean)
      : cur.llmRelayKeys,
    llmRelayPort: Number.isInteger(patch.llmRelayPort) ? patch.llmRelayPort : cur.llmRelayPort,
    apiProfiles: cur.apiProfiles,
    relayToken: typeof patch.relayToken === 'string' && patch.relayToken ? patch.relayToken : cur.relayToken,
  };
  // 只有这次明确带了 api_url（即设置窗口点保存）才记进已保存列表；
  // 其它只改别的字段的调用（比如记录中转端口）不动这个列表
  if (typeof patch.api_url === 'string' && normApiUrl(next.api_url)) {
    const k = normApiUrl(next.api_url);
    next.apiProfiles = [
      { api_url: next.api_url, api_key: next.api_key },
      ...cur.apiProfiles.filter((p) => normApiUrl(p.api_url) !== k),
    ].slice(0, MAX_API_PROFILES);
  }
  updateConfig({ apiConfig: next });
  return next;
}

// 从已保存列表里删掉一条（只删这条历史记录，不影响当前正在用的 api_url / api_key）
function deleteApiProfile(url) {
  const cur = getApiConfig();
  const k = normApiUrl(url);
  const next = { ...cur, apiProfiles: cur.apiProfiles.filter((p) => normApiUrl(p.api_url) !== k) };
  updateConfig({ apiConfig: next });
  return next.apiProfiles;
}

// ---------- Prompt 模板配置（存进 config.json 的 promptConfig 字段，全局生效，不区分角色） ----------
// 目前只有用户自定义前置文本（只在故事模式的对话/小总结/剧情总览里发送，网聊模式一律不发）。
// "你的资料"已改为跟随角色（存在各角色的 persona.json 里），config.json 里残留的旧 promptConfig.readerInfo 不再读取。
function getPromptConfig() {
  const cfg = loadConfig().promptConfig;
  return {
    prefix: (cfg && typeof cfg.prefix === 'string') ? cfg.prefix : '',
  };
}

function savePromptConfig(patch) {
  const cur = getPromptConfig();
  const next = {
    prefix: typeof patch.prefix === 'string' ? patch.prefix : cur.prefix,
  };
  updateConfig({ promptConfig: next });
  return next;
}

// 固定拼在模板末尾的说明段落（不受用户配置影响，硬编码）
// 解释怎么读 <user_input> 的规则，故意不算进固定前缀区——紧跟在 <user_input> 后面才最直觉，
// 让模型读完最新输入马上看到"怎么解读它"，比隔着一大段固定说明再回头看更不容易漏看/记混
const INPUT_NOTE = `## **用户的输入说明**

- 带括号的内容是用户直接对 你 提的要求（元指令），照着执行
- 不带括号的内容就是用户在扮演他所设置的角色和 你 所扮演的角色互动
- 用户单独输入“。。。”，表示用户没有给出他所扮演角色的行为动作，你继续扮演其他角色推进故事`;

// 固定拼在模板末尾的说明段落（不受用户配置影响，硬编码）
// 输出规则有两个完整版本，按当前角色的语音服务商二选一发送（见 buildPromptText），每次只发其中一版：
//   · OUTPUT_RULES_PLAIN —— 没有语气指令（Edge / 不朗读）：不提语气，示例不带【语气】
//   · OUTPUT_RULES_TONE  —— 有语气指令（豆包 / MiMo）：要求每个「」里面、台词前面写一句【语气】，所有带「对话」的例子也都带语气
// 两版除语气相关的句子 / 标注外保持一致（同一个示例场景、同一套示例台词），改规则时两边同步改，
// 否则换个服务商行为就变了；两版后面都接同一个 SUMMARY_FOOTER（摘要模块），
// 保证提示词里的先后顺序和模型实际输出的顺序一致：正文 → <story_overview> 摘要块。
const OUTPUT_RULES_PLAIN = `## **必须遵守的强制性输出规则**

- **内容要求：** 
  - 没有收到用户的元指令时，不用旁白评价角色的行为
  - 不用旁白预告后续剧情：叙述限定在角色此刻能感知到的范围内；角色自己的猜测、预感可以写，但不要以全知视角暗示"之后会发生什么"
  - 角色没有全知视角：故事中的角色认知限定在角色此刻能感知到的范围内；角色知道的信息以世界背景、角色设定和发生的故事历史为准
  - 场景推进：根据用户的输入推进角色状态或描绘新场景，禁止仅复述角色动作，导致画面停滞不前。
- **语言：** 简体中文
- **正文字数：** 正文指整段输出中的故事内容，含「对话」、*内心独白*和叙述，不含摘要块。正文总字数不超过1200字，每个「」里的台词字数控制在 1~20 字。正文可以是单个字的简短对话，也可以是场景描绘里穿插着对话。
- **符号规范**（严格区分）：
  - 对用户的元指令的回答用括号包裹
  - 没有符号的是描述环境、角色的动作神态等叙述内容
  - 角色的内心独白：用*星号*包裹，不是输出的必须项；用来写内心对其它角色或事物的评价吐槽、事件的暗谋等。格式示例：*其实等你好久了*
  - 角色的对话：用「」包裹，例：「这个给你，别嫌弃呀」
- 「对话」内容灵活使用标点符号：
  - 正常陈述：「嗯，我知道了。」
  - 句中停顿：「嗯……我知道了。」
  - 句末拖长音：「不要嘛～」
  - 句末重音：「什么！」
  - 疑问/质疑：「是这样吗？」
- 格式示例：雨还没停，她把伞收好，踮着脚抖了抖伞尖的水，回头笑了一下。「等很久了吧？」*我鞋都跑湿了*「走吧，路上慢慢说。」`;

const OUTPUT_RULES_TONE = `## **必须遵守的强制性输出规则**

- **内容要求：** 
  - 没有收到用户的元指令时，不用旁白评价角色的行为
  - 不用旁白预告后续剧情：叙述限定在角色此刻能感知到的范围内；角色自己的猜测、预感可以写，但不要以全知视角暗示"之后会发生什么"
  - 角色没有全知视角：故事中的角色认知限定在角色此刻能感知到的范围内；角色知道的信息以世界背景、角色设定和发生的故事历史为准
  - 场景推进：根据用户的输入推进角色状态或描绘新场景，禁止仅复述角色动作，导致画面停滞不前。
- **语言：** 简体中文
- **正文字数：** 正文指整段故事内容，含「对话」、对话的语气描述、*内心独白*和叙述，不含摘要块。正文总字数不超过1200字，每个「」里的台词字数控制在 1~20 字。正文可以是单个字的简短对话，也可以是场景描绘里穿插着对话。
- **符号规范**（严格区分）：
  - 对用户的元指令的回答用括号包裹
  - 没有符号的是描述环境、角色的动作神态等叙述内容
  - 角色的内心独白：用*星号*包裹，不是输出的必须项；用来写内心对其它角色或事物的评价吐槽、事件的暗谋等。格式示例：*其实等你好久了*
  - 角色的对话：用「」包裹，例：「【别扭递东西，语速偏快】这个给你，别嫌弃呀」
- 「对话」内容灵活使用标点符号：
  - 正常陈述：「【语气平缓，随口应下】嗯，我知道了。」
  - 句中停顿：「【稍有迟疑，语速放慢】嗯……我知道了。」
  - 句末拖长音：「【撒娇软糯，尾音拖长】不要嘛～」
  - 句末重音：「【震惊拔高，语气急促】什么！」
  - 疑问/质疑：「【将信将疑，语调上扬】是这样吗？」
- **语气描述：** 每个「对话」里面、台词的第一个字之前，先用【】包裹写一句该对话的语气指导，不超过 20 字。要写成有画面感的具体描述，包含情绪和说话状态。每句只写它自己的语气，前后两句情绪有变化就要写出变化。【】只能写在「」里面、台词之前，其他地方不要使用。
- 格式示例：雨还没停，她把伞收好，踮着脚抖了抖伞尖的水，回头笑了一下。「【气息未匀，笑意轻快】等很久了吧？」*我鞋都跑湿了*「【脚步放慢，语气柔和】走吧，路上慢慢说。」`;

// 多角色语音的"说话者标注"规则：至少有一个角色配置了语音时，追加到输出规则后面（见 buildPromptText 的 footerParts）。
// 要求模型给每句「对话」前面紧挨着写 `角色名：` 前缀，分两种：
//   · <special_roles> 名单里的角色（名单含当前主角色在内的全部角色，不论是否配置了语音——
//     没配置语音的角色台词同样要标注，朗读时才能按名字跳过，不会被当成主角色的台词用主角色的声音读）：写角色名原文
//   · 名单之外的所有开口者（其他店员、群演、路人，以及用户扮演的角色）：统一写 COMMON_LABEL（普通角色），整句不朗读
// 前缀会留在正文里（气泡 / 聊天记录显示时再摘掉），朗读时由 text-clean.js 的 splitSpeechSegments 拆出来、
// tts/index.js 据此路由到该角色自己的音色。没有前缀的台词解析时仍默认当前主角色（兼容模型漏标）。
// 例子里用当前扮演的角色名做实例（名单必定含当前主角色），模型照着名单里的真实名字写前缀，比写个可能不在名单里的示例名更稳
function buildSpeakerRule(exampleName) {
  const example = exampleName || '角色名';
  return `- **说话者标注：** 每句「对话」前面都必须紧挨着写上说话者的\`角色名：\`。分两种：
  - <special_roles>名单中的角色：只写名单里的角色名原文，不要写别名，不要加括号、"说道"等其他字。格式示例：${example}：「【平静，带点关切】这个给你，别嫌弃呀」。
  - 其他店员、群演、路人以及用户所扮演的角色：前面统一写\`${COMMON_LABEL}：\`。即使这个人物有资料设定，只要不属于<special_roles>都写\`${COMMON_LABEL}：\`。
- 一句「对话」只能是一个角色说的，不要把两个角色的话写进同一个「」里。`;
}

// ---------- 网聊模式（和角色聊天，不编故事）专用的提示词段落 ----------
// 网聊模式和故事模式的差别见 chat-mode.js。这里是网聊模式独有的输出规则（分有 / 无语气指令两版，
// 两版除「语气」相关的内容外保持一致，和故事模式那两版同一个约定），比故事模式精简：
// 不发"用户的输入说明"，也没有摘要模块（回复末尾不要求 <story_overview>，所以输出规则后面不接 SUMMARY_FOOTER）。
// 聊天形式（网络通讯、像真人发消息）写在角色卡注释里（见 buildPromptText 的 cardNote），不在这段规则里重复；
// *星号* 只留给内心想法。朗读仍然只读「」里的台词（见 tts/text-clean.js），所以网聊模式也要求角色说的话用「」包裹。
const OUTPUT_RULES_CHAT_PLAIN = `## **必须遵守的强制性输出规则**

- **语言：** 简体中文
- **符号规范**（严格区分）：
  - 回复内容：用「」包裹，例：「刚下班吗？」
  - 内心想法：用*星号*包裹，不超过25字；不是输出的必须项，只用来写“嘴上没说出口的那层意思”（心口不一的吐槽、犯嘀咕都算），不写动作神态。格式示例：*今天回得这么慢是背着我做啥了哦*
- 「回复」内容灵活使用标点符号：
  - 正常陈述：「嗯，我知道了。」
  - 句中停顿：「嗯……我知道了。」
  - 句末拖长音：「不要嘛～」
  - 句末重音：「什么！」
  - 疑问/质疑：「是这样吗？」
- **字数：** 总字数不超过150字，每个「」里的台词字数控制在 1~40 字。可以连发几句「」，像停顿片刻后继续发的。
- 格式示例：「你终于回复了。」*等了俩小时才回我*「今天玩的还开心吗？」`;

const OUTPUT_RULES_CHAT_TONE = `## **必须遵守的强制性输出规则**

- **语言：** 简体中文
- **符号规范**（严格区分）：
  - 回复内容：用「」包裹，例：「【随口问候，语气轻快】刚下班吗？」
  - 内心想法：用*星号*包裹，不超过25字；不是输出的必须项，只用来写“嘴上没说出口的那层意思”（心口不一的吐槽、犯嘀咕都算），不写动作神态。格式示例：*今天回得这么慢是背着我做啥了哦*
- 「回复」内容灵活使用标点符号：
  - 正常陈述：「【语气平缓，随口应下】嗯，我知道了。」
  - 句中停顿：「【稍有迟疑，语速放慢】嗯……我知道了。」
  - 句末拖长音：「【撒娇软糯，尾音拖长】不要嘛～」
  - 句末重音：「【震惊拔高，语气急促】什么！」
  - 疑问/质疑：「【将信将疑，语调上扬】是这样吗？」
- **语气描述：** 每个「回复」里面、台词的第一个字之前，先用【】包裹写一句该回复的语气指导，不超过 20 字。要写成有画面感的具体描述，包含情绪和说话状态。每句只写它自己的语气，前后两句情绪有变化就要写出变化。【】只能写在「」里面、台词之前，其他地方不要使用。
- **字数：** 总字数（含「回复」、回复的语气描述和*星号*内容）不超过150字，每个「」里的台词字数控制在 1~40 字。可以连发几句「」，像停顿片刻后继续发的。
- 格式示例：「【些许无奈，语速平缓】你终于回复了。」*等了俩小时才回我*「【关切温柔，语速放缓】今天玩的还开心吗？」`;

// 网聊模式的"现实日期"播报：只用现实日期算星期 + 近三天内的国际 / 中国节日，内容和排版跟故事模式的
// <the_festivals_in_the_story> 一致（不含时分——具体几点已经在聊天历史的时间戳里给了，这里只补"今天周几、有没有节日"）。
// 每轮都变，所以和故事模式的节日播报一样放在固定前缀之后、紧贴 <user_input>
function buildCurrentTimeBlock(now = new Date()) {
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const weekday = WEEKDAY_LABELS[now.getDay()];
  const monthDays = daysInMonth(year, month);
  const holiday = buildHolidaySuffix(new Date(year, month - 1, day));
  const line = `${year}年${month}月${day}日 是 星期${weekday} [本月共${monthDays}天]${holiday ? ' ' + holiday : ''}`;
  return `<current_time>\n<!-- 休息与节假日播报 -->\n${line}\n</current_time>`;
}

// 摘要模块：必须放在整个回复的最末尾（解析时先摘掉摘要块，剩下的才是正文）
const SUMMARY_FOOTER = `- **摘要模块：** 对本轮的正文内容进行一次总结。每次回复必须以摘要块结尾，缺失=不合格
  - 输出格式：
  <story_overview>
  故事时间: <本轮场景结束时故事里的时间，日期部分请写成"YYYY年M月D日"格式，后面可接具体时刻；需要分析故事内容，结合上回历史记录中的故事时间合理估算>
  概述: <按时间顺序列出本轮正文发生的关键事件及其造成的角色实际改变，即关系、处境、认知，平铺直叙，不用比喻；无实质进展则留空，不超150字；不要对括号中的元交流进行总结摘要>
  </story_overview>
  - 摘要示例，仅供格式参考，具体内容需按当轮对话实际生成：
  <story_overview>
  故事时间: 2026年9月27日 21:40
  概述: 小林以漏水为由深夜造访阿远的公寓，想拖延离开并试探阿远的态度；阿远识破借口，仍配合小林演下去，两人关系从房东房客变为互相试探。
  </story_overview>`;

// 生成"小总结"用的 prompt：单独一次总结任务，不带角色人设/语气/输出格式那些约束，
// 避免总结文本也带上角色口癖，污染归档内容。前置词（prefix）是全局的、给 AI 本身设定身份用的，
// 只有故事模式带上（跟 buildPromptText 一致）；网聊模式的总结不带前置词，避免身份设定混进聊天总结。
// 结构：前置词（仅故事模式） → <memory_index> 已有记忆 → <historical_conversation> 对话记录 → 任务说明与输出格式（指令放在对话后面，长对话里不容易被冲淡）。
// 不带角色名：故事里有具体的角色名，总结让模型直接用故事里的称呼。
// 素材 lines：网聊模式是带时间前缀的聊天原文；故事模式大部分是逐轮的"故事时间 / 概述"摘要，缺摘要的轮次是原文，
// 用户写了括号元交流（设定 / 要求）的轮次整轮发原文（摘要块剔除），让模型直接在原文里读到这些要求。
// 时间区间不发给模型：由程序按首尾故事时间 / 消息时间算好，只用来当历史里的标题行和大总结的水位线文案。
// mode === 'chat'（网聊模式）：素材是和角色的日常聊天而不是故事，总结要点和措辞随之调整，输出格式（[总结]/[记忆]）不变
function buildSmallSummaryPrompt(lines, mode = 'story') {
  const chat = mode === 'chat';
  const { prefix } = getPromptConfig();
  const parts = [];
  // 网聊模式不发用户的前置设定词
  if (!chat && prefix.trim()) {
    parts.push(prefix.trim());
    parts.push('');
  }
  // 已有记忆索引：旧条目不在这次的对话素材里，不带这一段模型就不知道"什么已经记过"，
  // [记忆] 段也就没法真的去重（只能靠 appendMemoryLines 的整行子串匹配兜底）。没内容就不发这一段
  const memoryIndex = loadMemoryIndex(mode); // 故事模式 / 网聊模式各读各的附加要求
  if (memoryIndex.trim()) {
    parts.push(`<memory_index>\n<!-- 之前提炼的用户 附加要求，用于比对新[记忆]项不重复提取 -->\n${memoryIndex.trim()}\n</memory_index>`);
    parts.push('');
  }
  parts.push('<historical_conversation>');
  parts.push(lines.join('\n'));
  parts.push('</historical_conversation>');
  parts.push('');
  parts.push(
    chat
      ? `<historical_conversation>是用户和你（扮演的角色）的一段聊天记录。需要对聊天进行总结和提取用户的长期要求。`
      : `<historical_conversation>是用户和你扮演各自角色所创作的一段故事，大部分是故事摘要，个别轮次是原文；带有括号的内容也是用户和你的元交流，不带括号的内容是扮演各自角色的故事。需要对故事进行总结，对元交流提取 设定/要求。`
  );
  parts.push('');
  parts.push('请严格按下面的格式输出：');
  parts.push('[总结]');
  const limit = SMALL_SUMMARY_TARGET_CHARS;
  parts.push(
    chat
      ? `<不超${limit}字总结<historical_conversation>里的聊天；按时间顺序列出聊了什么话题与结果，平铺直叙，不用比喻，内容太多压不进${limit}字就列几个要点，不要分段；[总结]标记下面直接写总结正文，不要加"总结："这类前缀和分点符号。>`
      : `<不超${limit}字总结<historical_conversation>里的故事；按时间顺序列出关键事件，平铺直叙，不用比喻，内容太多压不进${limit}字就列几个要点，不要分段；[总结]标记下面直接写总结正文，不要加"总结："这类前缀和分点符号。>`
  );
  parts.push('[记忆]');
  parts.push(
    chat
      ? '<只有确实出现了用户提出的值得长期记忆的要求时，才输出[记忆]段；不要和<memory_index>里已有的条目重复；每条新 设定/要求 不超过20字，一条一行，不编号。没有可记的内容就整段省略——不要输出"[记忆]"标记，也不要写"无"或留空行>'
      : '<只有元交流中确实出现了用户提出的值得长期记忆的 设定/要求 时，才输出[记忆]段；不要和<memory_index>里已有的条目重复；每条新 设定/要求 不超过20字，一条一行，不编号。没有可记的内容就整段省略——不要输出"[记忆]"标记，也不要写"无"或留空行>'
  );
  parts.push('');
  parts.push('注意：上面 <> 里的文字是输出要求，实际输出时按它把内容写出来，不要带 <> 本身。');
  return parts.join('\n');
}

// 生成"大总结"（剧情总览 / 对话总览）用的 prompt：把 上一版大总结 + 一批小总结 再压缩成一份不超过 1200 字的总览。
// 和 buildSmallSummaryPrompt 一样是单独的一次总结任务：不带角色人设/语气/输出格式约束，前置词只在故事模式带（对话总览不带）；指令放在素材后面。
// prevOverview 为空表示还没有过大总结（第一次合并）；items = [{ label, text }]，按时间从早到晚。
// tooLong=true 是上一次输出超字数后的重试，额外强调一次长度。
// mode === 'chat'（网聊模式）：素材是聊天总结，输出叫"对话总览"，措辞随之调整
function buildOverviewPrompt(prevOverview, prevCoveredLabel, items, tooLong = false, mode = 'story') {
  const chat = mode === 'chat';
  const tag = chat ? 'chat_summaries' : 'story_history';
  const { prefix } = getPromptConfig();
  const parts = [];
  // 网聊模式不发用户的前置设定词
  if (!chat && prefix.trim()) {
    parts.push(prefix.trim());
    parts.push('');
  }
  parts.push(`<${tag}>`);
  if (prevOverview) {
    parts.push(overviewHeading(prevCoveredLabel, mode)); // 用户手写的总览可能还没有水位线，标题行里就不带时间
    parts.push(prevOverview);
    parts.push('——');
  }
  for (const it of items) {
    parts.push(`${smallSummaryHeading(it.label, mode)}${it.text}`);
  }
  parts.push(`</${tag}>`);
  parts.push('');
  const cap = OVERVIEW_TARGET_CHARS;
  if (chat) {
    parts.push(
      prevOverview
        ? `<${tag}>是你和用户按时间顺序排列的分段聊天概述。请把旧对话总览和之后的聊天总结重新提炼成一份不超过${cap}字的新对话总览。`
        : `<${tag}>是你和用户按时间顺序排列的分段聊天概述。请把这些聊天总结提炼成一份不超过${cap}字的对话总览。`
    );
    parts.push(`要求：按时间顺序展现聊天的完整脉络；保留用户透露的重要信息；不要加"新对话总览："这类前缀和分点符号，直接输出总览内容；内容不足${cap}字时不要硬凑。`);
  } else {
    parts.push(
      prevOverview
        ? `<story_history>是这个故事按时间顺序排列的分段事件概述。请把旧剧情总览和之后的历史故事重新提炼成一份不超过${cap}字的新剧情总览。`
        : `<story_history>是这个故事按时间顺序排列的分段事件概述。请把这些历史故事提炼成一份不超过${cap}字的剧情总览。`
    );
    parts.push(`要求：按事件顺序展现故事的完整脉络；保留人物关系的变化；不要加"新剧情总览："这类前缀和分点符号，直接输出总览内容；内容不足${cap}字时不要硬凑。`);
  }
  if (tooLong) parts.push(`注意：上一次输出超过了字数限制。这次务必精简，总字数严格控制在${cap}字以内。`);
  return parts.join('\n');
}

// 按“酒馆式”单块模板拼装整份 prompt：
// 固定前缀按“变化越少越靠前”排：用户自定义前置文本（仅故事模式）+ <story_background> + <user_persona> + <character_card>
//   + <image_library> + <special_roles> + <character_outfit> + 财产状况 + <memory_index>
// --- 可变部分（<chat_history> + <user_input>）
// --- 尾部固定说明（用户输入说明 + 必须遵守的强制性输出规则，两段都紧跟在最新内容后面，强化权重）
//
// 网聊模式（chat-mode.js）下的差别：不发用户的前置文本、<story_background> 世界背景、<character_outfit> 服饰和财产状况这几段；
// 历史不用每轮摘要（原文超过字数线再整体压成小总结）；用 <current_time> 现实时间代替故事时间的节日播报；不发用户的输入说明，输出规则换成对话版，
// 输出规则后面也不接摘要模块。角色卡 / 附加要求的注释文案也换成对话版。
function buildPromptText(characterName, history, text) {
  // === 取当前模式与素材 ===
  const mode = getChatMode(characterName);
  const chat = mode === 'chat';
  const { prefix } = getPromptConfig();
  const readerInfo = loadReaderInfo(characterName); // 你的资料：跟随角色
  const storyBackground = loadStoryBackground(characterName);
  const characterCard = loadPersona(characterName);
  const chatHistoryText = flattenChatHistory(characterName, history, mode);

  // 固定内容（前缀/世界背景/角色卡/用户设定/输出说明）全部前置且逐字节不变，聊天历史/本轮输入这些每次都在变的内容后置，
  // 这样发给 DeepSeek / Gemini 这类"自动前缀缓存"的 API 时，前面这一大段固定前缀才能被复用命中、省 token。
  const parts = [];
  // === 固定前缀（一）：前置文本 / 世界背景 / 你的资料 / 角色设定 ===
  // 固定前缀内部按“变化越少越靠前”排：手改设定才变的（前置词/世界背景/你的资料/角色设定）在最前，
  // 其次是很久才动一次的（图库清单/语音名单），最易变的（穿搭/财产/记忆索引）压到最后——
  // 前缀缓存是逐 token 比对，越靠后的块变了，前面能命中的部分越多。
  // 网聊模式不发用户的前置设定词（那是给故事模式设定 AI 身份用的）
  // 有前置文本才发它和分隔线，否则 prompt 开头是一根孤零零的 `---`（网聊模式永远没有前置文本，故直接以你的资料 / 角色卡开头）
  if (!chat && prefix.trim()) {
    parts.push(prefix.trim());
    parts.push('---');
  }
  // 世界背景没填就不发这一段；网聊模式不是写故事，不发世界背景
  if (!chat && storyBackground.trim()) {
    parts.push(`<story_background>\n<!-- 故事的世界背景以及设定 -->\n${storyBackground.trim()}\n</story_background>`);
  }
  // 你的资料排在角色设定前面：先读“用户是谁”再读“我是谁”，语义更顺；两者都是手改设定才变，先后不影响缓存
  if (readerInfo.trim()) {
    parts.push(`<user_persona>\n<!-- 用户所扮演的角色设定资料 -->\n${readerInfo.trim()}\n</user_persona>`);
  }
  // 用户没填角色资料就不发这一段
  if (characterCard.trim()) {
    const cardNote = chat
      ? '请扮演 该角色与用户进行网络通讯，回复的消息内容要符合该角色的个性，像真实的发送语音或文字信息网聊一样。你所扮演的角色和用户是不同时空的存在，无法真正在线下互动。'
      : '你所 设计/扮演 角色的设定资料';
    parts.push(`<character_card>\n<!-- ${cardNote} -->\n${characterCard}\n</character_card>`);
  }
  // === 固定前缀（二）：图库清单 / 多角色名单 / 穿搭 / 财产 / 记忆索引 ===
  // 角色图库清单（Character/<角色>/images/ 现扫生成，子文件夹名 = 类别）：模型可在回复开头用 [img:类别/图片名] 发一张图。
  // 紧跟角色设定（“这个角色有哪些图”属于角色资料）；没有 images/ 文件夹或里面没有图片就不发这一段；
  // 两种模式都发；只有增删图片才会变
  const imageLibraryBlock = buildImageLibraryBlock(characterName);
  if (imageLibraryBlock) parts.push(imageLibraryBlock);
  // 多角色语音名单 <special_roles>：全部有专属设定的角色（含当前主角色），带别名（只有增删角色 / 改别名才会变，
  // 是固定前缀里最不容易变的块之一）。名单只用来让模型标注说话者时对照角色名，不代表这些角色一定出现在当前故事里。
  // 至少有一个角色配置了语音才发，同时输出规则里会追加 buildSpeakerRule（见下面 footerParts）；
  // 朗读时据此把台词路由到各自的音色，没配置语音的角色台词整句跳过
  // 网聊模式只扮演当前这一个角色，不需要多角色说话者标注（不发 <special_roles>，也不追加 buildSpeakerRule）；没有前缀的台词朗读时默认就是当前角色
  const speakerMode = !chat && anyVoiceConfigured(); // 一个角色都没配语音就不用标注说话者
  const specialRoles = speakerMode ? getSpecialRoles() : [];
  if (specialRoles.length) {
    // 键值式排版：`角色名：Saber ；别名：阿尔托莉雅、Saber酱`（没别名就是 `角色名：TohsakaRin ；`），
    // 模型输出的说话者前缀 `Saber：`/`Saber:` 由 text-clean.js 的 COLON_TAIL_RE 全角半角冒号都认，
    // 名单块本身只给模型看、没有代码反向解析它
    const lines = specialRoles.map((c) => (c.aliases.length ? `角色名：${c.name} ；别名：${c.aliases.join('、')}` : `角色名：${c.name} ；`));
    parts.push(`<special_roles>\n<!-- 有专属设定的角色名单。名单只用来对照角色名，不代表这些角色一定出现在当前故事里。 -->\n${lines.join('\n')}\n</special_roles>`);
  }
  // 角色当前穿搭（角色服饰配置里设为"穿着中"的那套的描述）+ 块尾「衣橱里的其它套装」名称清单，没选就不发这一段；切换服饰那一轮前缀缓存失效一次
  const outfitBlock = chat ? '' : buildOutfitBlock(characterName); // 网聊模式不发服饰配置
  if (outfitBlock) parts.push(outfitBlock);
  // 财产状况：角色和用户两方的资产 / 负债 / 收支（角色资产配置里填的），都没填就不发这一段
  const financialBlock = chat ? '' : buildFinancialBlock(characterName, history); // 里面按最新的故事时间推算资产；网聊模式不发资产配置
  if (financialBlock) parts.push(financialBlock);
  // hot 记忆索引：常驻的、只存没有时效性的附加要求的小索引，由压缩小总结
  // 那次 LLM 调用顺带产出并追加，不需要每轮从全量历史里现猜。没内容就不发这一段。
  // 它是固定前缀里最会长大的块（每次压缩都可能追加），所以压在固定前缀最末尾：它变的时候前面全部还能命中缓存
  const memoryIndex = loadMemoryIndex(mode); // 附加要求：跨角色共用，但故事模式和网聊模式各一份
  if (memoryIndex.trim()) {
    const memoryNote = chat ? '用户的附加要求，需持续遵守' : '用户的长期设定与创作要求，需持续遵守';
    parts.push(`<memory_index>\n<!-- ${memoryNote} -->\n${memoryIndex.trim()}\n</memory_index>`);
  }
  parts.push('---');
  // === 可变部分：聊天历史 / 当前时间或节日 / 本轮输入 ===
  // ---- 以上是固定前缀，以下是每轮都会变化的内容 ----
  if (chatHistoryText.trim()) {
    const historyNote = chat ? '你和用户的历史聊天记录' : '故事/对话 记录';
    parts.push(`<chat_history>\n<!-- ${historyNote} -->\n${chatHistoryText}\n</chat_history>`);
  }
  // 故事时间的星期 + 国际/中国节日（取自上一轮摘要的"故事时间"，解析不出日期就不发这一段）。
  // 每轮都会变，所以放在固定前缀之后、紧贴 user_input，不破坏前缀缓存
  // 网聊模式没有故事时间：改发现实的当前时间（星期 + 近期节日）
  const festivalBlock = chat ? buildCurrentTimeBlock() : buildFestivalBlock(history);
  if (festivalBlock) parts.push(festivalBlock);
  parts.push(`<user_input>\n<!-- 用户本轮最新输入 -->\n${text}\n</user_input>`);
  parts.push('---');
  // === 尾部：输入说明 + 输出规则 ===
  // 用户的输入说明：解释怎么读括号元指令，只有故事模式发；网聊模式没有元指令这一层，直接接输出规则
  if (!chat) {
    parts.push(INPUT_NOTE);
    parts.push('---');
  }
  // 输出规则挪到全篇末尾、紧跟在输入说明后面，让模型读完"这轮要看什么、怎么解读"之后
  // 立刻看到"必须怎么写"，强化权重；代价是这段固定内容不再享受前缀缓存（见上面 parts 顺序的注释），
  // 换来的是更贴近生成位置、更不容易被中间的长历史冲淡。
  // 输出规则按当前角色的语音服务商二选一：支持语气指令（豆包 / MiMo）发 OUTPUT_RULES_TONE（要求每个「」里写【语气】），
  // 否则发不提语气的 OUTPUT_RULES_PLAIN；后面都接摘要模块（和模型实际输出的顺序一致：正文 → 摘要块）。
  // 语气开关的判定已含多角色场景（见 tone.js）：别的已配置语音的角色是豆包/MiMo 时也发语气版。
  // 多角色语音：至少有一个角色配置了语音时再追加"说话者标注"规则，末尾仍是摘要模块
  const tone = toneEnabled(characterName);
  const footerParts = [chat ? (tone ? OUTPUT_RULES_CHAT_TONE : OUTPUT_RULES_CHAT_PLAIN) : (tone ? OUTPUT_RULES_TONE : OUTPUT_RULES_PLAIN)];
  if (speakerMode) footerParts.push(buildSpeakerRule(characterName));
  if (!chat) footerParts.push(SUMMARY_FOOTER); // 网聊模式不要求每轮摘要块
  parts.push(footerParts.join('\n'));

  return parts.join('\n\n');
}

module.exports = {
  getApiConfig,
  getApiConfigForRenderer,
  resolveApiPatch,
  resolveApiKeyForUrl,
  ensureRelayToken,
  saveApiConfig,
  deleteApiProfile,
  getPromptConfig,
  savePromptConfig,
  buildPromptText,
  buildSmallSummaryPrompt,
  buildOverviewPrompt,
};
