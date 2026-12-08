// ---------------- "一次只能发一条"的锁状态（跟主进程 chat-lock.js 同步）----------------
// 锁在主进程，这里只存一份镜像：lock.pending = 当前正在等回复的那轮对话
// { character, source, user, imageDataURL, ts, phase }，null = 空闲；全局共用一把锁，主界面在等也算。
// 各模块不直接互相调用来刷新界面，而是 onPendingChange 订阅：锁状态一变，每个模块各自刷新自己管的控件。
import { characterName } from './state.js';
import { showToast } from './toast.js';
import { phaseHint } from '../day-label.js';

// compacting：后台整理（小总结 / 大总结）状态 { character, stage } 或 null。
// 和 pending 分开存：整理期间那把"一次只能发一条"的锁是放开的（真发了会排队等整理完），
// 这里只是让输入框先禁掉，别让人发了之后才发现要干等。只影响正在整理的这个角色
export const lock = { pending: null, compacting: null };

// 当前锁所处阶段：主进程推送的 phase（summarizing 等后台压缩小总结 / merging 等后台合并大总结 / waiting）；
// 本窗口刚点发送、推送还没到的那一瞬间当作 waiting
export const pendingPhase = () => {
  const ph = lock.pending && lock.pending.phase;
  return ph === 'summarizing' || ph === 'merging' ? ph : 'waiting';
};

// 这个角色正在后台整理的阶段；没在整理（或是别的角色在整理）返回 null
export const compactingPhase = () => {
  const c = lock.compacting;
  if (!c || c.character !== characterName) return null;
  return c.stage === 'merging' ? 'merging' : 'summarizing';
};

// 等回复期间临时气泡时间处的提示
export const pendingText = () => phaseHint(pendingPhase(), true);

// 输入框被禁时的提示：等回复优先（那把锁是全局的），其次才是后台整理
export const busyPlaceholder = () =>
  phaseHint(lock.pending ? pendingPhase() : compactingPhase() || 'waiting', false);

// 改记录要不要锁：只锁"正在等回复的就是这个角色"的情况（发送要不要锁见 composer.js：任何窗口在等回复都锁）
export const editLocked = () => !!lock.pending && lock.pending.character === characterName;

export function notifyEditLocked() {
  showToast('正在等待回复，暂时不能修改聊天记录', 'info');
}

const listeners = [];
export function onPendingChange(fn) {
  listeners.push(fn);
}

// 有消息发出去开始等回复 / 回复落盘或报错后解锁（p 为 null）
export function setChatPending(p) {
  lock.pending = p;
  for (const fn of listeners) fn(p);
}

// 后台整理开始 / 阶段切换 / 结束（p 为 null）
export function setCompaction(p) {
  lock.compacting = p || null;
  for (const fn of listeners) fn(lock.pending);
}
