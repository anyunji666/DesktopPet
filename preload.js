const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('petAPI', {
  // 拖拽移动窗口
  move: (dx, dy) => ipcRenderer.send('window-move', dx, dy),
  // 调整窗口大小：按下手柄时通知开始，拖动时只上报水平位移，宽高由主进程按固定比例计算
  resizeBegin: () => ipcRenderer.send('window-resize-begin'),
  resizeBy: (dx) => ipcRenderer.send('window-resize-by', dx),
  // 右键菜单
  showMenu: () => ipcRenderer.send('show-menu'),
  // 主进程推送菜单动作
  onAction: (cb) => ipcRenderer.on('menu-action', (_e, action) => cb(action)),
  // 主进程推送初始化数据（模型路径 + 舞蹈列表）
  onInit: (cb) => ipcRenderer.on('init', (_e, data) => cb(data)),

  // ---- 背景鼠标互动开关（桌面模式）----
  // 悬停检测结果变化时上报，切换窗口是否对鼠标点击穿透
  setClickThrough: (ignore) => ipcRenderer.send('set-click-through', ignore),
  // 主进程推送：右键菜单切换背景鼠标互动时，进入/退出桌面模式（进入时带上视口 = 普通窗口的位置/大小）
  onEnterDesktopMode: (cb) => ipcRenderer.on('enter-desktop-mode', (_e, data) => cb(data)),
  onExitDesktopMode: (cb) => ipcRenderer.on('exit-desktop-mode', (_e, data) => cb(data)),
  // 进出桌面模式前，主进程先通知盖住画面（隐藏视口），渲染进程盖好后回一个确认，主进程再改窗口几何
  onDesktopTransitionBegin: (cb) => ipcRenderer.on('desktop-transition-begin', () => cb()),
  notifyDesktopTransitionReady: () => ipcRenderer.send('desktop-transition-ready'),
  // 桌面模式下新开子窗口（聊天记录/设置等）前后，主进程通知暂停/恢复渲染循环，
  // 避免宠物那个纵向展开的透明覆盖层跟子窗口的首次绘制抢 GPU/合成资源
  onPauseRender: (cb) => ipcRenderer.on('pause-render', () => cb()),
  onResumeRender: (cb) => ipcRenderer.on('resume-render', () => cb()),
  // 主进程推送角色切换数据（新模型路径 + 新角色专属舞蹈列表）
  onSwitchCharacter: (cb) => ipcRenderer.on('switch-character', (_e, data) => cb(data)),
  // 主进程推送：右键菜单切换"喝水提醒"开关后的新状态（随 init / switch-character 下发的 drinkReminderEnabled 之外单独走这里）
  onDrinkReminderEnabled: (cb) => ipcRenderer.on('drink-reminder-enabled', (_e, enabled) => cb(enabled)),
  // 右键菜单"声音"点了开启/关闭后，主进程下发 setMute；渲染进程应用完静音状态再上报回来给菜单显示勾选
  notifyMuteChanged: (muted) => ipcRenderer.send('mute-changed', muted),
  // 主进程推送场景切换数据（场景描述对象；null 表示回到"无场景"）
  onSwitchScene: (cb) => ipcRenderer.on('switch-scene', (_e, data) => cb(data)),
  // 保存某个场景的手动调整（大小 / 位置）；主进程要求重置时推送 scene-adjust
  saveSceneAdjust: (name, adj) => ipcRenderer.send('scene-adjust-save', name, adj),
  onSceneAdjust: (cb) => ipcRenderer.on('scene-adjust', (_e, adj) => cb(adj)),

  // ---- AI 对话 ----
  chatSend: (characterName, message, imageDataURL) => ipcRenderer.invoke('chat-send', characterName, message, imageDataURL),
  getApiConfig: () => ipcRenderer.invoke('get-api-config'),
  saveApiConfig: (cfg) => ipcRenderer.invoke('save-api-config', cfg),
  deleteApiProfile: (url) => ipcRenderer.invoke('delete-api-profile', url),
  getPromptConfig: () => ipcRenderer.invoke('get-prompt-config'),
  savePromptConfig: (cfg) => ipcRenderer.invoke('save-prompt-config', cfg),
  // 指定角色的设定（persona.json：世界背景 / 角色资料 / 别名 / 你的资料）读取 / 保存（角色与音色设置窗口用）
  getPersona: (characterName) => ipcRenderer.invoke('get-persona', characterName),
  savePersona: (characterName, data) => ipcRenderer.invoke('save-persona', characterName, data),
  // 角色资产配置窗口：读取 / 保存某角色的资产设定（角色和用户两方）；换角色时主进程先问页面有没有未保存的修改
  getAssets: (characterName) => ipcRenderer.invoke('get-assets', characterName),
  saveAssets: (characterName, view, data) => ipcRenderer.invoke('save-assets', characterName, view, data),
  onAssetsStoryChanged: (cb) => ipcRenderer.on('assets-story-changed', (_e, now, force) => cb(now, force)),
  onAssetsSwitchAsk: (cb) => ipcRenderer.on('assets-switch-ask', (_e, name) => cb(name)),
  assetsSwitch: (characterName) => ipcRenderer.send('assets-switch-confirm', characterName),
  // 角色服饰配置窗口：服饰列表读取 / 保存 / 设为当前穿着 / AI 识别；换角色时主进程先问页面有没有未保存的修改
  getOutfits: (characterName) => ipcRenderer.invoke('get-outfits', characterName),
  saveOutfits: (characterName, data) => ipcRenderer.invoke('save-outfits', characterName, data),
  setActiveOutfit: (characterName, id) => ipcRenderer.invoke('set-active-outfit', characterName, id),
  recognizeOutfit: (characterName, imageDataURL) => ipcRenderer.invoke('recognize-outfit', characterName, imageDataURL),
  onOutfitsSwitchAsk: (cb) => ipcRenderer.on('outfits-switch-ask', (_e, name) => cb(name)),
  outfitsSwitch: (characterName) => ipcRenderer.send('outfits-switch-confirm', characterName),
  // 附加要求（memory index，全局共用）读取 / 保存（API 与全局设置窗口用）
  // mode：'story'（故事模式，默认）或 'chat'（网聊模式），两个模式各一份
  getMemoryIndex: (mode) => ipcRenderer.invoke('get-memory-index', mode),
  saveMemoryIndex: (text, mode) => ipcRenderer.invoke('save-memory-index', text, mode),
  fetchModelList: (apiUrl, apiKey) => ipcRenderer.invoke('fetch-model-list', apiUrl, apiKey),
  // Gemini 多 Key 轮询中转当前状态（是否在跑 / 端口），设置窗口打开时用来回显提示行
  getRelayStatus: () => ipcRenderer.invoke('get-relay-status'),
  getChatHistory: (characterName) => ipcRenderer.invoke('get-chat-history', characterName),
  openHistoryWindow: (characterName) => ipcRenderer.send('open-history-window', characterName),
  // 桌面模式下打开聊天记录窗口时，主进程会先暂停宠物渲染；这里在历史消息真正
  // 渲染上屏后上报一下，主进程据此再恢复渲染，而不是页面骨架一加载完就恢复
  // （避免气泡内容被宠物那个全屏覆盖层抢资源，卡到要点一下窗口才显示出来）
  notifyHistoryContentReady: () => ipcRenderer.send('history-content-ready'),
  // 主进程推送：别的窗口（如聊天记录窗口）发起的对话有了回复，主宠物窗口据此显示头顶气泡
  onShowBubble: (cb) => ipcRenderer.on('show-bubble', (_e, text) => cb(text)),
  // 初次启动：模型刚出现在屏幕上这一刻通知主进程，仅用于开机自启动计时
  notifyModelReady: () => ipcRenderer.send('model-ready'),
  // 启动稳定性：写启动日志 / 首个动作加载完（启动完成，主进程据此取消看门狗）/ 请求主进程重载页面
  startupLog: (msg) => ipcRenderer.send('startup-log', String(msg)),
  notifyBootDone: () => ipcRenderer.send('boot-done'),
  requestReload: (reason) => ipcRenderer.send('renderer-reload', String(reason)),
  // 主进程推送：开机自启动计时气泡（3 秒后自动消失，和普通对话气泡分开一个通道，时长不同）
  onBootTimerBubble: (cb) => ipcRenderer.on('boot-timer-bubble', (_e, text) => cb(text)),
  // ---- 一次只能发一条（锁在主进程 chat-lock.js）----
  // 当前有没有在等回复的对话：窗口刚打开时查一次，之后的变化靠下面的推送。返回 null 或
  // { character, source: 'main'|'history', user, imageDataURL, ts }
  getChatPending: () => ipcRenderer.invoke('get-chat-pending'),
  // 主进程推送：有一条消息发出去开始等回复 / 回复落盘或报错后解锁（payload 为 null）。
  // 主窗口收到的只有 { character, source }；聊天记录窗口收到完整内容，用来显示"发出即显示"的临时气泡
  onChatPendingChanged: (cb) => ipcRenderer.on('chat-pending-changed', (_e, data) => cb(data)),
  // 后台整理（小总结 / 大总结）状态：{ character, stage: 'summarizing'|'merging' } 或 null（整理结束）。
  // 期间输入框禁用；窗口刚打开时用下面的 getCompaction 查一次当前状态
  onCompactionChanged: (cb) => ipcRenderer.on('compaction-changed', (_e, data) => cb(data)),
  getCompaction: (characterName) => ipcRenderer.invoke('get-compaction', characterName),
  // 主进程推送（仅聊天记录窗口）：这轮结束了。ok=true 时带上实际落盘的消息 committed 和起始下标 startIndex
  onChatSettled: (cb) => ipcRenderer.on('chat-settled', (_e, data) => cb(data)),
  // 聊天记录窗口的消息编辑 / 添加 / 删除 / 清空
  editChatMessage: (characterName, index, content, summary) => ipcRenderer.invoke('edit-chat-message', characterName, index, content, summary),
  addChatMessage: (characterName, role, content) => ipcRenderer.invoke('add-chat-message', characterName, role, content),
  deleteChatMessage: (characterName, index) => ipcRenderer.invoke('delete-chat-message', characterName, index),
  truncateChatHistory: (characterName, fromIndex) => ipcRenderer.invoke('truncate-chat-history', characterName, fromIndex),
  clearChatHistory: (characterName) => ipcRenderer.invoke('clear-chat-history', characterName),
  exportChatHistory: (characterName) => ipcRenderer.invoke('export-chat-history', characterName),
  importChatHistory: (characterName) => ipcRenderer.invoke('import-chat-history', characterName),
  // 大总结：剧情总览 / 对话总览（聊天记录窗口 ⋯ 菜单里查看 / 手动编辑）：get 返回 { text, coveredUntil(时间戳), coveredLabel(标题里的时间点), maxChars }
  getStoryOverview: (characterName) => ipcRenderer.invoke('get-story-overview', characterName),
  saveStoryOverview: (characterName, text) => ipcRenderer.invoke('save-story-overview', characterName, text),

  // 聊天模式（聊天记录窗口 ⋯ 菜单里切换）：'story' 故事模式 / 'chat' 网聊模式，按角色保存
  getChatMode: (characterName) => ipcRenderer.invoke('get-chat-mode', characterName),
  setChatMode: (characterName, mode) => ipcRenderer.invoke('set-chat-mode', characterName, mode),

  // ---- LLM 调用记录窗口（审查用）----
  getLlmLog: () => ipcRenderer.invoke('get-llm-log'),

  // ---- 关于窗口 ----
  getAboutInfo: () => ipcRenderer.invoke('get-about-info'),
  aboutOpenRepo: () => ipcRenderer.send('about-open-repo'),
  // 连续点版本号触发：切换右键菜单里 LLM记录/开发者工具 的显示，返回切换后的状态（true = 显示）
  aboutToggleDevEntries: () => ipcRenderer.invoke('about-toggle-dev-entries'),
  onLlmLogUpdated: (cb) => ipcRenderer.on('llm-log-updated', (_e, data) => cb(data)),

  // ---- 语音合成（TTS）----
  // 主进程推送：AI 回复合成好了，宠物窗口据此播放并把气泡延长到语音结束
  getChatVoice: (characterName, ts) => ipcRenderer.invoke('get-chat-voice', characterName, ts),
  onPlayTts: (cb) => ipcRenderer.on('play-tts', (_e, data) => cb(data)),
  // 主进程推送：AI 回复语音是否正在合成（true/false）。合成期间喝水提醒避让
  onTtsSynthState: (cb) => ipcRenderer.on('tts-synth-state', (_e, v) => cb(!!v)),
  // 角色与音色设置窗口的音色设置区：读取 / 保存某角色的语音配置，试听（用表单当前值），选择音色复刻的参考音频
  // 角色与音色设置窗口：主进程要求换角色时通知页面（页面自己判断有没有未保存的修改），
  // 用户在浮层里确认"放弃修改"后再回调主进程真正换角色
  onCharacterVoiceSwitchAsk: (cb) => ipcRenderer.on('character-voice-switch-ask', (_e, name) => cb(name)),
  characterVoiceSwitch: (characterName) => ipcRenderer.send('character-voice-switch-confirm', characterName),
  ttsGetConfig: (characterName) => ipcRenderer.invoke('tts-get-config', characterName),
  ttsSaveConfig: (characterName, payload) => ipcRenderer.invoke('tts-save-config', characterName, payload),
  ttsTest: (characterName, payload, text) => ipcRenderer.invoke('tts-test', characterName, payload, text),
  ttsPickCloneAudio: (characterName) => ipcRenderer.invoke('tts-pick-clone-audio', characterName),
  // 豆包预置音色：导入（选文件，整体覆盖替换）/ 导出（另存为 json）/ 恢复默认
  ttsDoubaoVoicesImport: () => ipcRenderer.invoke('tts-doubao-voices-import'),
  ttsDoubaoVoicesExport: () => ipcRenderer.invoke('tts-doubao-voices-export'),
  ttsDoubaoVoicesReset: () => ipcRenderer.invoke('tts-doubao-voices-reset'),

  // ---- 语音识别（ASR，点击🎙开始/再点一下停止）----
  asrStart: () => ipcRenderer.invoke('asr-start'),
  asrSendChunk: (sessionId, chunk) => ipcRenderer.send('asr-audio-chunk', sessionId, chunk),
  asrStop: (sessionId) => ipcRenderer.invoke('asr-stop', sessionId),
  // 中间识别结果（会反复覆盖）/ 最终结果（每次会话恰好一次）/ 出错，都带 sessionId，渲染进程按需自行比对
  onAsrPartial: (cb) => ipcRenderer.on('asr-partial', (_e, sessionId, text) => cb(sessionId, text)),
  onAsrFinal: (cb) => ipcRenderer.on('asr-final', (_e, sessionId, text) => cb(sessionId, text)),
  onAsrError: (cb) => ipcRenderer.on('asr-error', (_e, sessionId, message) => cb(sessionId, message)),
  asrGetConfig: () => ipcRenderer.invoke('asr-get-config'),
  asrSaveConfig: (patch) => ipcRenderer.invoke('asr-save-config', patch),
});
