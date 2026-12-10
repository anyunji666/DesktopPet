// ---------- 故事时间的时刻 / 星期 / 节日播报 ----------
// 从聊天记录里最后一条 assistant 消息的 <story_overview> 摘要块取出"故事时间"，
// 算出时刻、星期和国际/中国节日，拼成 <recent_story_time> 标签，供 llm.js 的 buildPromptText 注入。
// 每轮都用最新历史现算，不落盘、不缓存。
// 取不到时间、或解析不出合法日期就完全不注入：标签只承载真实时间，开局没有历史时宁可不发，
// 塞一句"故事还未开始"只会被模型当成时间线索读，反而误导。要不要"自拟时间"由摘要段自己的版本交代。

const { extractStoryTime } = require('../history-flatten');
const { buildFestivalTag } = require('./calc');

// 只看最后一条 assistant 消息：故事时间要反映"故事现在走到哪了"，回退去找更早的会拿到过期日期
function findLatestStoryTimeText(history) {
  if (!Array.isArray(history)) return '';
  for (let i = history.length - 1; i >= 0; i--) {
    const h = history[i];
    if (!h || h.role !== 'assistant') continue;
    return extractStoryTime(h.content);
  }
  return '';
}

// 返回 { text, hasTime }：text 是要注入的标签（不注入就是空串），hasTime 表示这一轮真的拿到了
// 能解析的历史时间——llm.js 用它决定摘要块用"结合<recent_story_time>估算"还是开局那一版格式
function buildFestivalBlock(history) {
  const timeText = findLatestStoryTimeText(history);
  const tag = timeText ? buildFestivalTag(timeText) : null;
  return tag ? { text: tag, hasTime: true } : { text: '', hasTime: false };
}

module.exports = { buildFestivalBlock, findLatestStoryTimeText };
