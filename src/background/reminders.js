import { addLocalDays, toLocalDate } from '../domain/dates.js';

export const REMINDER_PREFIX = 'worktodo:due:';
export const SYNC_ALARM = 'worktodo:reminder-sync';
export const SYNC_PERIOD_MINUTES = 30;
const LOOKAHEAD_MS = 48 * 60 * 60 * 1000;

export function alarmName(taskId) {
  return `${REMINDER_PREFIX}${taskId}`;
}

export function notificationId(task) {
  return `${REMINDER_PREFIX}${task.id}:${task.scheduledDate}:${task.dueTime}`;
}

function isActive(task) {
  return task.trashedAt === null && !['completed', 'cancelled'].includes(task.lifecycle);
}

/* 只有"今天或明天、且还没到点"的任务值得占用 alarm；
   更远的日期交给每 30 分钟一次的同步，浏览器关闭期间也不会堆积无效闹钟。 */
export function reminderTime(task, now = Date.now()) {
  if (!isActive(task)) return null;
  if (task.scheduledDate === null || task.dueTime === null) return null;
  const when = new Date(`${task.scheduledDate}T${task.dueTime}:00`).getTime();
  if (Number.isNaN(when)) return null;
  if (when <= now || when - now > LOOKAHEAD_MS) return null;
  return when;
}

export function alarmTaskId(name) {
  return name.startsWith(REMINDER_PREFIX) ? name.slice(REMINDER_PREFIX.length) : null;
}

/* chrome.storage.local 里只保存设置；读取失败或还没保存过时按"开启"处理，
   因为权限已随扩展安装声明，用户没有主动关闭就不该悄悄失效。 */
export async function remindersEnabled(storage) {
  try {
    const { settings } = await storage.get('settings');
    return settings?.dueReminders !== false;
  } catch {
    return true;
  }
}

function safeCall(fn) {
  try {
    const result = fn();
    if (result !== undefined && typeof result.catch === 'function') result.catch(() => {});
  } catch {
    // 通知或闹钟被浏览器策略禁用时保持静默：页内的"已过截止"标记仍然有效。
  }
}

/* 单个任务变更时只动它自己的闹钟，不能调用 syncReminders：
   那个函数会按"当前列表"清掉未出现的闹钟，单任务场景会误删其他任务的提醒。 */
export async function syncTaskReminder(task, {
  alarms,
  storage,
  now = Date.now(),
} = {}) {
  const name = alarmName(task.id);
  safeCall(() => alarms.clear(name));
  if (!(await remindersEnabled(storage))) return null;
  const when = reminderTime(task, now);
  if (when === null) return null;
  safeCall(() => alarms.create(name, { when }));
  return name;
}

export async function syncReminders(tasks, {
  alarms,
  now = Date.now(),
} = {}) {
  const desired = new Map();
  for (const task of tasks) {
    const when = reminderTime(task, now);
    if (when !== null) desired.set(alarmName(task.id), when);
  }
  const existing = await alarms.getAll();
  for (const alarm of existing) {
    if (alarmTaskId(alarm.name) !== null && !desired.has(alarm.name)) {
      safeCall(() => alarms.clear(alarm.name));
    }
  }
  for (const [name, when] of desired) {
    const current = existing.find((alarm) => alarm.name === name);
    if (current?.scheduledTime === when) continue;
    // Chrome 110 的 alarms.create 在不同小版本上返回值不一致，统一忽略结果。
    safeCall(() => alarms.create(name, { when }));
  }
  return [...desired.keys()];
}

/* 同步只覆盖今天和明天：再过两天的任务，等它进入 48 小时窗口后由周期同步接上。
   这样避免了长期任务在浏览器里留下一个永远用不到的闹钟。 */
export async function syncRemindersForDays(repository, deps = {}) {
  const now = deps.now ?? Date.now();
  const today = toLocalDate(new Date(now));
  const tomorrow = addLocalDays(today, 1);
  const tasks = await repository.listScheduled(today, tomorrow, { trashedAt: null });
  if (deps.storage !== undefined && !(await remindersEnabled(deps.storage))) {
    return syncReminders([], deps);
  }
  return syncReminders(tasks, deps);
}

/* 闹钟触发时重新读一次任务：期间可能已经完成、改期或被删除。
   只有仍是今天、且确实到点时才发通知，避免旧闹钟拿过期快照打扰用户。 */
export async function notifyTaskIfDue(task, {
  notifications,
  iconUrl,
  storage,
  now = Date.now(),
} = {}) {
  if (!isActive(task) || task.scheduledDate === null || task.dueTime === null) return false;
  if (task.scheduledDate !== toLocalDate(new Date(now))) return false;
  if (!(await remindersEnabled(storage))) return false;
  const when = new Date(`${task.scheduledDate}T${task.dueTime}:00`).getTime();
  if (Number.isNaN(when) || when > now) return false;
  safeCall(() => notifications.create(notificationId(task), {
    type: 'basic',
    iconUrl,
    title: '已到截止时间',
    message: task.title,
    contextMessage: `${task.dueTime} 截止`,
    priority: 2,
  }));
  return true;
}
