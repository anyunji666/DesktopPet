// ---------- 最新一条回复的思维链 ----------
// 思维链不写进聊天记录（chat-history 里没有这个字段），但要"关掉窗口再打开还看得到最新那条"，
// 所以单独存一份：只保留最近一次，带角色名和那条回复的 ts（用来确认它还挂在"最新一条回复"上）。
// 每次回复落盘时整份覆盖，和 llm-log.jsonl 一样先写临时文件再改名，写到一半断电不会把文件写坏。
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

function storeFile() {
  return path.join(app.getPath('userData'), 'latest-reasoning.json');
}

function readRecord() {
  try {
    const data = JSON.parse(fs.readFileSync(storeFile(), 'utf-8'));
    return data && typeof data === 'object' ? data : null;
  } catch {
    return null; // 文件还不存在 / 内容损坏：当作没有
  }
}

// 保存这轮回复的思维链。reasoning 为空（普通模型 / 接口没返回）就删掉旧文件，
// 免得"最新一条回复明明没有思维链，界面上却还挂着上一次的"
function saveLatestReasoning(character, ts, reasoning) {
  const text = typeof reasoning === 'string' ? reasoning.trim() : '';
  const file = storeFile();
  try {
    if (!text || !character || !Number.isFinite(ts)) {
      fs.rmSync(file, { force: true });
      return;
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ character, ts, reasoning: text }));
    fs.renameSync(tmp, file);
  } catch (err) {
    console.warn('[pet] 思维链保存失败:', err && err.message ? err.message : err);
  }
}

// 取某个角色的最新思维链。角色对不上就当没有（各角色的记录窗口不会串）。
// 返回 { ts, reasoning } 或 null
function getLatestReasoning(character) {
  const rec = readRecord();
  if (!rec || rec.character !== character) return null;
  if (typeof rec.reasoning !== 'string' || !rec.reasoning.trim()) return null;
  return { ts: rec.ts, reasoning: rec.reasoning };
}

module.exports = { saveLatestReasoning, getLatestReasoning };
