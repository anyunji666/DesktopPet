// ---------- 故事时间的星期 / 时刻 / 节日计算（纯函数，无副作用） ----------
// 输入是摘要块里"故事时间"那一行的文本，输出是拼好的 <recent_story_time> 标签内容。
// 解析不出合法公历日期（虚构纪年、农历写法、格式不规整、日期不存在）一律返回 null，调用方据此完全不注入。

const { getWorldHolidays } = require('./world-holidays');
const { getChineseHolidays } = require('./chinese-holidays');

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六']; // 对应 Date.getDay()：0=周日
const TAG_NAME = 'recent_story_time';

// 日历意义上的"加 N 天"（正确处理跨月/跨年进位）
function addDays(date, n) {
  const r = new Date(date.getTime());
  r.setDate(r.getDate() + n);
  return r;
}

// 某年某月有多少天（`new Date(year, month, 0)` 自动处理闰年）
function daysInMonth(year, month) {
  return new Date(year, month, 0).getDate();
}

// 只认严格锚定在开头的三种写法：YYYY年M月D日 / YYYY-M-D / YYYY/M/D（后面可跟具体时刻等文字）。
// 命中后做 Date 往返校验，排除 2026年2月30日 这类不存在的日期。
function parseStoryDate(timeText) {
  if (!timeText || typeof timeText !== 'string') return null;
  const patterns = [
    /^(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日/,
    /^(\d{4})-(\d{1,2})-(\d{1,2})/,
    /^(\d{4})\/(\d{1,2})\/(\d{1,2})/,
  ];
  for (const pattern of patterns) {
    const m = timeText.trim().match(pattern);
    if (!m) continue;
    const year = parseInt(m[1], 10);
    const month = parseInt(m[2], 10);
    const day = parseInt(m[3], 10);
    const date = new Date(year, month - 1, day);
    if (date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day) {
      return { year, month, day };
    }
  }
  return null;
}

// 从"故事时间"文本里取出时刻，规范成 HH:mm；只写了时段（上午 / 傍晚…）没写钟点的就原样返回时段词；
// 什么都没写返回空串（标签里就不带时刻）。先剥掉日期部分，避免把"2026"当年份读成时刻。
// 认：21:40 / 21：40 / 晚上9点40分 / 下午三点半 / 凌晨两点 / 深夜……
const CN_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const PERIOD_WORDS = ['凌晨', '清晨', '早上', '上午', '中午', '下午', '傍晚', '晚上', '夜里', '深夜', '半夜'];
// 阿拉伯数字或中文数字；内部用非捕获组，调用处的 match 下标才稳定（1=点前的时，2=点后的分/半）
const CLOCK_NUM = '(?:\\d{1,2}|[零〇一二两三四五六七八九十]{1,3})';

// "十"→10 / "十二"→12 / "二十"→20 / "四十"→40 / "五"→5 / "21"→21；看不懂返回 NaN
function parseCnNumber(s) {
  if (!s) return NaN;
  if (/^\d+$/.test(s)) return parseInt(s, 10);
  const parts = s.split('十');
  if (parts.length === 2) {
    const tens = parts[0] ? CN_DIGITS[parts[0]] : 1;
    const ones = parts[1] ? CN_DIGITS[parts[1]] : 0;
    if (tens === undefined || ones === undefined) return NaN;
    return tens * 10 + ones;
  }
  const v = CN_DIGITS[s];
  return v === undefined ? NaN : v;
}

function parseStoryClock(timeText) {
  const rest = String(timeText || '')
    .replace(/^\s*\d{4}\s*[年\-\/]\s*\d{1,2}\s*[月\-\/]\s*\d{1,2}\s*日?/, '')
    .trim();
  const pad = (n) => String(n).padStart(2, '0');

  const hm = rest.match(/(\d{1,2})\s*[:：]\s*(\d{1,2})/);
  if (hm) {
    const h = parseInt(hm[1], 10);
    const mi = parseInt(hm[2], 10);
    if (h < 24 && mi < 60) return `${pad(h)}:${pad(mi)}`;
  }

  const period = PERIOD_WORDS.find((w) => rest.includes(w)) || '';
  const dot = rest.match(new RegExp(`(${CLOCK_NUM})\\s*点\\s*(半|${CLOCK_NUM}\\s*分?)?`));
  if (dot) {
    let h = parseCnNumber(dot[1]);
    const minuteRaw = (dot[2] || '').replace(/[\s分]/g, '');
    const mi = minuteRaw === '半' ? 30 : minuteRaw ? parseCnNumber(minuteRaw) : 0;
    if (Number.isFinite(h) && Number.isFinite(mi) && h < 24 && mi < 60) {
      // 下午 / 傍晚 / 晚上 这类时段说"3点"其实是 15 点
      if (/下午|傍晚|晚上|夜里|深夜|半夜/.test(period) && h < 12) h += 12;
      return `${pad(h)}:${pad(mi)}`;
    }
  }

  return period;
}

// 某一天命中的全部节日提示句。国际节日和中国节日是并列关系，都查、命中的都列出（不是谁覆盖谁）。
function checkHolidays(date) {
  const year = date.getFullYear();
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const segments = [];

  for (const h of getWorldHolidays(year)) {
    if (h.month === month && h.day === day) segments.push(`${month}月${day}日是${h.name}`);
  }
  for (const h of getChineseHolidays(year)) {
    if (h.month === month && h.day === day) segments.push(`${month}月${day}日是中国的 ${h.name}`);
  }
  return segments.length > 0 ? segments.join(' ') : null;
}

// 当天 + 提前 1 天 + 提前 2 天 的节日提示，拼成"[...]"括注；三天都没有节日返回空串。
// 用方括号而不是圆括号——圆括号在这套提示词约定里是元指令（见 history-flatten.js 的同类注释）。
// 不同天之间按 当天→1天后→2天后 的顺序、用顿号连接；每句都带具体月日，AI 能自己分辨是当天还是预告。
function buildHolidaySuffix(date0) {
  const groups = [];
  for (let offset = 0; offset <= 2; offset++) {
    const seg = checkHolidays(addDays(date0, offset));
    if (seg) groups.push(seg);
  }
  return groups.length > 0 ? `[${groups.join('、')}]` : '';
}

// 拼出完整标签；timeText 解析不出合法公历日期时返回 null。
// "本月共N天"单独一个括注，给 LLM 兜底——LLM 容易凭感觉编错这个月有几天（编出 2月30日、算错闰年）。
// 时刻（能解析出来的话）跟在星期后面，新一轮的故事时间以它为基准往后推。
function buildFestivalTag(timeText) {
  const parsed = parseStoryDate(timeText);
  if (!parsed) return null;

  const date0 = new Date(parsed.year, parsed.month - 1, parsed.day);
  const weekday = WEEKDAY_LABELS[date0.getDay()];
  const monthDays = daysInMonth(parsed.year, parsed.month);
  const clock = parseStoryClock(timeText);
  const suffix = buildHolidaySuffix(date0);

  const line = `${parsed.year}年${parsed.month}月${parsed.day}日 是 星期${weekday}${clock ? ' ' + clock : ''} [本月共${monthDays}天]`;
  return `<${TAG_NAME}>\n<!-- 故事历史的最新时间播报，供剧情参考和后续时间估算 -->\n${line}${suffix ? ' ' + suffix : ''}\n</${TAG_NAME}>`;
}

module.exports = {
  buildFestivalTag,
  parseStoryDate,
  parseStoryClock,
  buildHolidaySuffix,
  TAG_NAME,
  WEEKDAY_LABELS,
  daysInMonth,
};
