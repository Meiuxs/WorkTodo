import { addLocalDays, formatLocalDay, toLocalDate } from '../domain/dates.js';
import { getScheduleOptions } from './task-list.js';

const ACTION_KEYS = {
  1: 'today',
  2: 'tomorrow',
  3: 'next-week',
  c: 'complete',
  s: 'skip',
  u: 'undo',
  Delete: 'trash',
  Backspace: 'trash',
};

function nextMonday(date) {
  return getScheduleOptions(date).find((option) => option.label === '下周一').value;
}

/* 收集箱分诊：一次只出现一条任务，把"安排到哪天/完成/删除"压成单键动作。
   它不改任务模型，只复用现有的改期、完成与回收站语义，退出后列表照常工作。 */
export function createTriage({
  dialog,
  query,
  taskService,
  subtaskService,
  today,
  notifyChanged = () => {},
  onClose = async () => {},
  onError = () => {},
}) {
  const position = dialog.querySelector('[data-triage-position]');
  const progress = dialog.querySelector('[data-triage-progress]');
  const title = dialog.querySelector('[data-triage-title]');
  const meta = dialog.querySelector('[data-triage-meta]');
  const actions = dialog.querySelector('[data-triage-actions]');
  const done = dialog.querySelector('[data-triage-done]');
  const undo = dialog.querySelector('[data-triage-undo]');
  const undoText = dialog.querySelector('[data-triage-undo-text]');
  const message = dialog.querySelector('[data-triage-message]');
  let queue = [];
  let total = 0;
  let doneCount = 0;
  let skipped = 0;
  let busy = false;
  let trigger = null;
  let lastUndo = null;

  function current() {
    return queue[0] ?? null;
  }

  function renderProgress() {
    position.textContent = total === 0 ? '0 / 0' : `${Math.min(doneCount + 1, total)} / ${total}`;
    progress.value = total === 0 ? 0 : Math.round((doneCount / total) * 100);
    progress.textContent = `${doneCount} / ${total}`;
  }

  function renderUndo() {
    undo.hidden = lastUndo === null;
    if (lastUndo !== null) undoText.textContent = lastUndo.label;
  }

  function render() {
    const task = current();
    renderUndo();
    message.textContent = '';
    if (task === null) {
      actions.hidden = true;
      done.hidden = false;
      done.textContent = skipped === 0
        ? '收集箱已整理完。'
        : `本次整理结束，还有 ${skipped} 项留在收集箱。`;
      position.textContent = total === 0 ? '0 / 0' : `${total} / ${total}`;
      progress.value = 100;
      progress.textContent = `${total} / ${total}`;
      dialog.querySelector('[data-triage-close]')?.focus();
      return;
    }
    actions.hidden = false;
    done.hidden = true;
    title.textContent = task.title;
    const created = toLocalDate(new Date(task.createdAt));
    meta.textContent = `创建于 ${formatLocalDay(created)}${task.starred ? ' · 已加星标' : ''}`;
    renderProgress();
    actions.querySelector('[data-triage-action="today"]')?.focus();
  }

  async function apply(action) {
    const task = current();
    if (task === null || busy) return;
    if (action === 'skip') {
      queue.shift();
      skipped += 1;
      render();
      return;
    }
    busy = true;
    message.textContent = '';
    try {
      const date = today();
      if (action === 'today' || action === 'tomorrow' || action === 'next-week') {
        const target = action === 'today' ? date : action === 'tomorrow' ? addLocalDays(date, 1) : nextMonday(date);
        const result = await taskService.reschedule(task.id, target, task.revision);
        lastUndo = {
          task: result.task,
          label: `已安排到 ${formatLocalDay(target)}`,
          undo: () => taskService.reschedule(result.task.id, null, result.task.revision),
        };
      } else if (action === 'complete') {
        const active = subtaskService === null ? 0 : await subtaskService.activeCount(task.id);
        if (active > 0) {
          message.textContent = `还有 ${active} 个子任务未完成，请打开任务详情处理。`;
          busy = false;
          return;
        }
        const result = await taskService.complete(task.id, task.revision);
        lastUndo = {
          task: result.task,
          label: '已完成任务',
          undo: () => taskService.restore(result.task.id, result.task.revision),
        };
      } else if (action === 'trash') {
        const result = await taskService.trash(task.id, task.revision);
        lastUndo = {
          task: result.task,
          label: '已移入回收站',
          undo: () => taskService.untrash(result.task.id, result.task.revision),
        };
      } else {
        return;
      }
      queue.shift();
      doneCount += 1;
      notifyChanged(task.id);
      render();
    } catch (error) {
      message.textContent = error?.message || '操作没有完成，请重试。';
      void Promise.resolve(onError(error)).catch(() => {});
    } finally {
      busy = false;
    }
  }

  async function undoLast() {
    if (lastUndo === null || busy) return;
    busy = true;
    try {
      const restored = await lastUndo.undo();
      const task = restored?.task ?? lastUndo.task;
      queue.unshift({ ...lastUndo.task, ...task });
      doneCount = Math.max(0, doneCount - 1);
      lastUndo = null;
      notifyChanged(task.id);
      render();
    } catch (error) {
      message.textContent = error?.message || '撤销没有完成，请重试。';
      void Promise.resolve(onError(error)).catch(() => {});
    } finally {
      busy = false;
    }
  }

  function close() {
    if (dialog.open) dialog.close();
  }

  async function open() {
    const tasks = await query.inbox();
    // 子任务不单独分诊：它们属于父任务，直接安排日期会让父子计划脱节。
    queue = tasks.filter((task) => task.parentId === null || task.parentId === undefined);
    total = queue.length;
    doneCount = 0;
    skipped = 0;
    lastUndo = null;
    trigger = document.activeElement;
    if (total === 0) {
      // 收集箱为空时不需要弹一个没有任务的分诊框，直接用页面空状态说明。
      return false;
    }
    render();
    if (!dialog.open) dialog.showModal();
    return true;
  }

  dialog.querySelectorAll('[data-triage-action]').forEach((button) => {
    button.addEventListener('click', () => {
      const action = button.dataset.triageAction;
      if (action === 'undo') void undoLast();
      else void apply(action);
    });
  });
  dialog.querySelector('[data-triage-undo-action]')?.addEventListener('click', () => void undoLast());
  dialog.querySelector('[data-triage-close]')?.addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    close();
  });
  dialog.addEventListener('close', () => {
    lastUndo = null;
    void Promise.resolve(onClose()).catch(() => {});
    requestAnimationFrame(() => {
      if (trigger?.isConnected) trigger.focus();
      else document.querySelector('[data-triage-start]')?.focus();
    });
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.target.closest('input, textarea, select') !== null) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
      return;
    }
    const action = ACTION_KEYS[event.key.length === 1 ? event.key.toLowerCase() : event.key];
    if (action === undefined) return;
    event.preventDefault();
    if (action === 'undo') void undoLast();
    else void apply(action);
  });

  return { open, close };
}
