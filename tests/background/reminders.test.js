import assert from 'node:assert/strict';
import test from 'node:test';

import {
  alarmName,
  alarmTaskId,
  notificationId,
  notifyTaskIfDue,
  reminderTime,
  syncReminders,
  syncTaskReminder,
} from '../../src/background/reminders.js';

function task(overrides = {}) {
  return {
    id: 't1',
    title: '写周报',
    lifecycle: 'todo',
    scheduledDate: '2026-12-05',
    dueTime: '18:00',
    trashedAt: null,
    ...overrides,
  };
}

function fakeAlarms(existing = []) {
  const created = [];
  const cleared = [];
  return {
    created,
    cleared,
    async getAll() { return existing; },
    async clear(name) { cleared.push(name); },
    create(name, info) { created.push({ name, ...info }); },
  };
}

function fakeStorage(settings) {
  return { async get(key) { return key === 'settings' ? { settings } : {}; } };
}

test('只有今天或明天、未完成且未到点的任务才生成提醒时间', () => {
  const now = new Date(2026, 11, 5, 12, 0).getTime();
  assert.equal(reminderTime(task(), now), new Date(2026, 11, 5, 18, 0).getTime());
  assert.equal(reminderTime(task({ dueTime: '11:00' }), now), null);
  assert.equal(reminderTime(task({ lifecycle: 'completed' }), now), null);
  assert.equal(reminderTime(task({ trashedAt: '2026-12-05T00:00:00.000Z' }), now), null);
  assert.equal(reminderTime(task({ dueTime: null }), now), null);
  assert.equal(reminderTime(task({ scheduledDate: '2026-12-08', dueTime: '09:00' }), now), null);
});

test('同步提醒会为新任务建闹钟，并清理失效的任务闹钟', async () => {
  const alarms = fakeAlarms([
    { name: alarmName('old'), scheduledTime: 1 },
    { name: 'unrelated', scheduledTime: 2 },
  ]);
  const now = new Date(2026, 11, 5, 12, 0).getTime();
  const names = await syncReminders([
    task(),
    task({ id: 't2', scheduledDate: '2026-12-06', dueTime: '09:00' }),
    task({ id: 't3', lifecycle: 'cancelled' }),
  ], { alarms, now });

  assert.deepEqual(names.sort(), [alarmName('t1'), alarmName('t2')].sort());
  assert.deepEqual(alarms.cleared, [alarmName('old')]);
  assert.equal(alarms.created.length, 2);
  assert.equal(alarms.created[0].when, new Date(2026, 11, 5, 18, 0).getTime());
});

test('关闭提醒后单任务同步只清自己的闹钟，不误删其他任务', async () => {
  const alarms = fakeAlarms([{ name: alarmName('other'), scheduledTime: 1 }]);
  await syncTaskReminder(task(), { alarms, storage: fakeStorage({ dueReminders: false }) });

  assert.deepEqual(alarms.cleared, [alarmName('t1')]);
  assert.equal(alarms.created.length, 0);
  assert.equal(alarmTaskId(alarmName('t1')), 't1');
  assert.equal(alarmTaskId('other'), null);
});

test('到点通知只在任务仍是今天且已过截止时间时发送', async () => {
  const notifications = { created: [], create(id, options) { this.created.push({ id, options }); } };
  const storage = fakeStorage({});
  const now = new Date(2026, 11, 5, 18, 1).getTime();

  assert.equal(await notifyTaskIfDue(task(), { notifications, storage, iconUrl: 'icon.png', now }), true);
  assert.equal(notifications.created.length, 1);
  assert.equal(notifications.created[0].id, notificationId(task()));
  assert.equal(notifications.created[0].options.message, '写周报');

  assert.equal(await notifyTaskIfDue(task({ dueTime: '19:00' }), { notifications, storage, now }), false);
  assert.equal(await notifyTaskIfDue(task(), { notifications, storage: fakeStorage({ dueReminders: false }), now }), false);
  assert.equal(await notifyTaskIfDue(task({ lifecycle: 'completed' }), { notifications, storage, now }), false);
  assert.equal(notifications.created.length, 1);
});
