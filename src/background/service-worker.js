import { TaskRepository } from '../data/task-repository.js';
import {
  REMINDER_PREFIX,
  SYNC_ALARM,
  SYNC_PERIOD_MINUTES,
  alarmTaskId,
  notifyTaskIfDue,
  syncRemindersForDays,
  syncTaskReminder,
} from './reminders.js';

export async function broadcastTaskChanged({ taskId }, runtime = chrome.runtime) {
  await runtime.sendMessage({ type: 'TASK_CHANGED', taskId });
}

export async function openWelcomeOnFirstInstall(details, { runtime, tabs }) {
  if (details?.reason !== 'install') return false;
  try {
    await tabs.create({ url: runtime.getURL('src/welcome/index.html') });
    return true;
  } catch {
    // 安装引导是可选帮助；打开失败不能影响扩展本身初始化。
    return false;
  }
}

export function createReminderRuntime({ repository, alarms, notifications, storage, extensionUrl, tabs }) {
  const deps = { alarms, storage };

  async function refreshAll() {
    try {
      await syncRemindersForDays(repository, deps);
    } catch {
      // 数据库暂时不可用时保持现有闹钟；下一次周期同步会再试。
    }
  }

  function ensureSyncAlarm() {
    try {
      alarms.get(SYNC_ALARM, (alarm) => {
        if (alarm !== undefined) return;
        alarms.create(SYNC_ALARM, {
          delayInMinutes: SYNC_PERIOD_MINUTES,
          periodInMinutes: SYNC_PERIOD_MINUTES,
        });
      });
    } catch {
      // 极旧版本浏览器没有 alarms.get 回调时忽略；到期提醒仍由任务变更触发。
    }
  }

  function onAlarm(alarm) {
    if (alarm.name === SYNC_ALARM) {
      void refreshAll();
      return;
    }
    const taskId = alarmTaskId(alarm.name);
    if (taskId === null) return;
    void (async () => {
      const task = await repository.get(taskId);
      if (task === undefined) return;
      await notifyTaskIfDue(task, {
        notifications,
        storage,
        iconUrl: extensionUrl('src/assets/icon128.png'),
      });
    })().catch(() => {});
  }

  function onTaskChanged(taskId) {
    void (async () => {
      const task = await repository.get(taskId);
      if (task === undefined) return;
      await syncTaskReminder(task, deps);
    })().catch(() => {});
  }

  function onNotificationClicked(id) {
    if (!id.startsWith(REMINDER_PREFIX)) return;
    try { notifications.clear(id); } catch { /* 通知可能已被系统清理 */ }
    void tabs.create({ url: `${extensionUrl('src/dashboard/index.html')}#today` }).catch(() => {});
  }

  return { refreshAll, ensureSyncAlarm, onAlarm, onTaskChanged, onNotificationClicked };
}

if (typeof chrome !== 'undefined') {
  const repository = new TaskRepository();
  const reminders = createReminderRuntime({
    repository,
    alarms: chrome.alarms,
    notifications: chrome.notifications,
    storage: chrome.storage.local,
    extensionUrl: (path) => chrome.runtime.getURL(path),
    tabs: chrome.tabs,
  });
  // 打开预览和安装完成后都重建一次；周期同步补上重复任务新生成的实例。
  reminders.ensureSyncAlarm();
  void reminders.refreshAll();

  chrome.runtime.onInstalled.addListener((details) => {
    void openWelcomeOnFirstInstall(details, chrome);
    reminders.ensureSyncAlarm();
    void reminders.refreshAll();
  });
  chrome.runtime.onStartup.addListener(() => {
    reminders.ensureSyncAlarm();
    void reminders.refreshAll();
  });
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'TASK_CHANGED' && typeof message.taskId === 'string') {
      reminders.onTaskChanged(message.taskId);
    } else if (message?.type === 'REMINDERS_CHANGED') {
      void reminders.refreshAll();
    }
    return false;
  });
  chrome.alarms.onAlarm.addListener((alarm) => reminders.onAlarm(alarm));
  chrome.notifications.onClicked.addListener((id) => reminders.onNotificationClicked(id));
}
