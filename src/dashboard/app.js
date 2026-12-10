import { formatLocalDay, toLocalDate } from '../domain/dates.js';
import { applyTheme, THEME_SETTINGS } from '../shared/theme.js';
import { DashboardController } from './dashboard-controller.js';
import { UndoController } from './undo-controller.js';
import { createTaskEditor } from './task-editor.js';
import { createTodayView } from './views/today-view.js';
import { createWeekView } from './views/week-view.js';
import { createMonthView } from './views/month-view.js';
import { createInboxView } from './views/inbox-view.js';
import { createAllTasksView } from './views/all-tasks-view.js';
import { createCompletedView } from './views/completed-view.js';
import { createTrashView } from './views/trash-view.js';
import { createSummaryView } from './views/summary-view.js';
import { createSettingsView } from './views/settings-view.js';
import { createShortcutHandler } from './shortcuts.js';
import { createTriage } from './triage.js';
import { createDayClose } from './day-close.js';
import { createSearch } from './search.js';
import { createNavBadges } from './nav-badges.js';
import { readRoute, readViewSection, writeParams, writeRoute, DEFAULT_ROUTE } from './hash.js';
import { createResourcePicker } from './resource-picker.js';
import { createResourcesView } from './views/resources-view.js';
import { pickRoute } from './capabilities.js';

// 只保留视图标题：解释性副标题违反"别让我读"，占据首屏空间却不传递信息，
// 视图含义已由标题与导航清楚表达，不再附加说明文案。
const routeMeta = {
  today: '今日工作',
  tomorrow: '明天',
  week: '本周',
  month: '月历',
  inbox: '收集箱',
  resources: '资料收集箱',
  all: '全部任务',
  completed: '已完成',
  trash: '回收站',
  history: '总结',
  settings: '设置',
};

export function mountDashboard({ services, runtime }) {
  const {
    taskService, subtaskService, recurringService, query, statistics, summaryService, aiSummaryService,
    resourceService, settingsRepository, backupService, csvService, tagService,
    snapshotService = null,
  } = services;
  const capabilities = runtime.capabilities;
  const root = document.querySelector('#view-root');
  const toast = document.querySelector('#toast');
  const confirmDialog = document.querySelector('#confirm-dialog');
  const app = document.querySelector('.app');
  // 月历“+N 更多”的当日任务弹窗：放在视图之外，月份切换或列表重渲染都不会丢掉它。
  const dayDialog = document.querySelector('#month-day-dialog');
  let controller;
  let triage = null;
  let toastTimer;
  let toastExitTimer;
  // “补充详情”把快速输入框的标题带进编辑器：取消时要保留草稿，保存成功后才清除。
  let editorFromQuickAdd = false;
  const undoController = new UndoController();
  // 移出可见列表且无确认框的动作（移入回收站、取消）仍保留撤销入口，
  // 但不让 Toast 长时间遮挡底部内容；文案会明确告诉用户剩余窗口。
  const TRASH_UNDO_WINDOW = 5000;
  const TOAST_EXIT_DURATION = 180;

  // 一次批量取回所有任务的资料数：Web 端每次调用都是一次 HTTP 请求，
  // 不能再按任务逐个查询，否则列表越长请求越多。
  const getResourceCounts = capabilities.resources
    ? async () => {
      const counts = await resourceService.countsForTasks();
      return new Map(Object.entries(counts));
    }
    : undefined;

  function dateOffset(date, days) {
    return toLocalDate(new Date(date.getFullYear(), date.getMonth(), date.getDate() + days));
  }

  function formatWorkspaceDate(date) {
    // 头部日期只表达“今天是哪天”，与视图内表达“当前查看月份/周”的标题区分开，
    // 避免同屏出现两个都像“当前时间”的日期而互相打架。
    /* 分两段格式化再加空格：zh-CN 把“12月5日”和“星期六”直接连写，
       一长串数字加星期在页头很难一眼切开。 */
    const day = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric' })
      .format(new Date(`${date}T00:00:00`));
    const weekday = new Intl.DateTimeFormat('zh-CN', { weekday: 'long' })
      .format(new Date(`${date}T00:00:00`));
    return `今天 · ${day} ${weekday}`;
  }

  function showToast(message, { actionLabel = null, onAction = null, duration = 5000 } = {}) {
    clearTimeout(toastTimer);
    clearTimeout(toastExitTimer);
    toast.classList.remove('toast--exiting');
    toast.replaceChildren(document.createTextNode(message));
    if (actionLabel !== null && onAction !== null) {
      undoController.offer({ message, undo: onAction }, duration);
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = actionLabel;
      button.addEventListener('click', async () => {
        toast.hidden = true;
        try {
          await undoController.undo();
        } catch (error) {
          onError(error);
        }
      }, { once: true });
      toast.append(' ', button);
    } else {
      undoController.dismiss();
    }
    toast.hidden = false;
    toastExitTimer = setTimeout(() => {
      toast.classList.add('toast--exiting');
    }, Math.max(0, duration - TOAST_EXIT_DURATION));
    toastTimer = setTimeout(() => {
      toast.hidden = true;
      toast.classList.remove('toast--exiting');
      undoController.dismiss();
    }, duration);
  }

  function confirmAction({ title, message, confirmLabel = null }) {
    const trigger = document.activeElement;
    confirmDialog.querySelector('[data-confirm-title]').textContent = title;
    confirmDialog.querySelector('[data-confirm-message]').textContent = message;
    // 兜底也用动作名称：界面上不出现单独的"确认"。
    confirmDialog.querySelector('[data-confirm-submit]').textContent = confirmLabel ?? title.replace(/[？?]$/, '');
    confirmDialog.showModal();
    confirmDialog.querySelector('button[value="cancel"]')?.focus();
    return new Promise((resolve) => {
      confirmDialog.addEventListener('close', () => {
        trigger?.focus?.();
        resolve(confirmDialog.returnValue === 'confirm');
      }, { once: true });
    });
  }

  async function onError(error) {
    if (error?.name === 'ConflictError') {
      showToast('这个任务刚刚在其他窗口更新过，已刷新为最新版本。');
      await controller.refresh();
      return;
    }
    showToast(error?.message || '操作没有完成，请重试。');
  }

  async function onAction(action, taskId, revision, value) {
    if (action === 'undo-create') {
      const result = await controller.handleTaskAction('undo-create', taskId, revision);
      showToast('已撤销创建');
      return result;
    }

    if (action === 'complete') {
      const count = await subtaskService.activeCount(taskId);
      let force = false;
      if (count > 0) {
        force = await confirmAction({
          title: '完成父任务及其子任务？',
          message: `还有 ${count} 个子任务未完成。完成父任务会同时把这些子任务标记为已完成。`,
          confirmLabel: '完成全部',
        });
        if (!force) return null;
      }
      const result = await controller.handleTaskAction('complete', taskId, revision, { force });
      const children = result.completedChildren ?? [];
      showToast(children.length > 0 ? `已完成父任务和 ${children.length} 个子任务` : '已完成任务', {
        actionLabel: '撤销',
        onAction: async () => {
          try {
            if (result.nextTaskCreated && result.nextTask !== null) {
              await controller.handleTaskAction('undo-create', result.nextTask.id, result.nextTask.revision);
            }
            await controller.handleTaskAction('restore', taskId, result.task.revision);
            for (const child of children) {
              await controller.handleTaskAction('restore', child.id, child.revision);
            }
            showToast(children.length > 0 ? '已撤销完成' : '已恢复为待办');
          } catch (error) {
            onError(error);
          }
        },
      });
      return result;
    }

    if (action === 'delete-permanently') {
      const confirmed = await confirmAction({
        title: '永久删除任务？',
        message: '删除后无法从回收站恢复，任务事件也会一起移除。',
        confirmLabel: '永久删除',
      });
      if (!confirmed) return null;
    }

    // 菜单里的「恢复待办」不带 revision（行内勾选与撤销路径带），子任务行也没有菜单：
    // 两者都不进级联确认。级联完成的逆操作默认把已完成的子任务一并恢复，
    // 与完成方向的确认口径保持对称。
    if (action === 'restore' && typeof value !== 'number') {
      const restored = await taskService.getTask(taskId);
      if (restored.parentId === null || restored.parentId === undefined) {
        const siblings = await subtaskService.list(taskId);
        const completedChildren = siblings.filter((child) =>
          child.trashedAt === null && child.lifecycle === 'completed');
        if (completedChildren.length > 0) {
          const confirmed = await confirmAction({
            title: '恢复父任务及其子任务？',
            message: `还有 ${completedChildren.length} 个已完成的子任务。恢复父任务会同时把这些子任务标记为待办。`,
            confirmLabel: '恢复全部',
          });
          if (!confirmed) return null;
          const cascade = await controller.handleTaskAction('restore', taskId, revision, { force: true });
          showToast(`已恢复父任务和 ${cascade.restoredChildren.length} 个子任务`);
          return cascade;
        }
      }
    }

    const result = await controller.handleTaskAction(action, taskId, revision, value);
    if (action === 'cancel') {
      showToast('已取消任务', {
        actionLabel: '撤销',
        duration: TRASH_UNDO_WINDOW,
        onAction: async () => {
          try {
            await controller.handleTaskAction('restore', taskId, result.task.revision);
            showToast('已恢复为待办');
          } catch (error) {
            onError(error);
          }
        },
      });
    } else if (action === 'trash') {
      // 移入回收站不再叠加确认框：它本来就可撤销，确认 + 撤销是双摩擦。
      // 代价是误触即走，所以保留 5 秒撤销窗口，并把它写进 Toast 文案。
      showToast('已移入回收站，5 秒内可撤销', {
        actionLabel: '撤销',
        duration: TRASH_UNDO_WINDOW,
        onAction: async () => {
          try {
            await controller.handleTaskAction('untrash', taskId, result.task.revision);
            showToast('已恢复任务');
          } catch (error) {
            onError(error);
          }
        },
      });
    } else if (action === 'cycle-priority') {
      // P 键循环优先级：菜单里没有对应按钮，Toast 是唯一的结果反馈，必须报出新档位。
      const labels = { none: '无优先级', low: '低优先级', medium: '中优先级', high: '高优先级' };
      showToast(`已设为${labels[result.task.priority] ?? '无优先级'}`);
    } else if (action === 'set-starred') {
      // 开关类动作必须报出新状态，否则用户只能重开菜单确认；与 P 键同等处理。
      showToast(result.task.starred ? '已加星标' : '已取消星标');
    } else if (action === 'postpone' || action === 'reschedule') {
      // 延期和提前都从行内“安排到某天”动作触发，反馈沿用按钮口径；
      // ISO 只留在数据层与导出文件里，延期事件由工作记录统计呈现。
      showToast(value ? `已安排到 ${formatLocalDay(value)}` : '已移除计划日期');
    } else if (action === 'copy') {
      showToast('已复制为新任务');
    } else if (action === 'delete-permanently') {
      showToast('已永久删除');
    } else if (action === 'untrash') {
      showToast('已恢复任务');
    } else if (action === 'restore') {
      showToast('已恢复为待办');
    } else {
      showToast('任务已更新');
    }
    return result;
  }

  async function onEdit(taskId) {
    editorFromQuickAdd = false;
    const task = await taskService.getTask(taskId);
    await taskEditor.openTask(task, document.activeElement);
  }

  /* 批量写入逐条进行：每条都重新取一次 revision，任何一条被其他窗口改过都不会连累其余任务；
     单条失败只计数，最后统一提示，避免一个冲突把整批回滚成"什么都没发生"。 */
  async function onBulkAction({ action, tasks, date = null, categoryId = undefined }) {
    const applied = [];
    const failures = [];
    for (const task of tasks) {
      try {
        const fresh = await taskService.getTask(task.id);
        let next;
        if (action === 'reschedule') {
          next = await taskService.reschedule(fresh.id, date, fresh.revision);
          applied.push({ id: fresh.id, previous: fresh.scheduledDate });
        } else if (action === 'category') {
          next = await taskService.edit(fresh.id, { categoryId }, fresh.revision);
          applied.push({ id: fresh.id, previous: fresh.categoryId });
        } else if (action === 'trash') {
          next = await taskService.trash(fresh.id, fresh.revision);
          applied.push({ id: fresh.id, previous: null });
        } else {
          throw new Error(`不支持的批量操作: ${action}`);
        }
        await runtime.notifyTaskChanged(next.task.id);
      } catch (error) {
        failures.push(error);
      }
    }
    await controller.refresh();
    if (applied.length === 0) {
      showToast(failures[0]?.message || '批量操作没有完成，请重试。');
      return { applied: 0, failed: failures.length };
    }
    const failureNote = failures.length > 0 ? `，${failures.length} 项未完成` : '';
    const successText = action === 'reschedule'
      ? `已安排 ${applied.length} 项到 ${formatLocalDay(date)}`
      : action === 'category'
        ? `已为 ${applied.length} 项设置分类`
        : `已移入回收站 ${applied.length} 项`;
    showToast(`${successText}${failureNote}`, {
      actionLabel: '撤销',
      duration: action === 'trash' ? TRASH_UNDO_WINDOW : 5000,
      onAction: async () => {
        try {
          for (const item of applied) {
            const fresh = await taskService.getTask(item.id);
            if (action === 'trash') {
              await taskService.untrash(fresh.id, fresh.revision);
            } else if (action === 'category') {
              await taskService.edit(fresh.id, { categoryId: item.previous }, fresh.revision);
            } else {
              await taskService.reschedule(fresh.id, item.previous, fresh.revision);
            }
            await runtime.notifyTaskChanged(fresh.id);
          }
          await controller.refresh();
          showToast('已撤销批量操作');
        } catch (error) {
          onError(error);
        }
      },
    });
    return { applied: applied.length, failed: failures.length };
  }

  /* “结束今天”：把未完成顺延到明天，可选记下明天第一件事。
     逾期任务不参与顺延，避免把债务悄悄挪走；所有写入都能从提示条整体撤销。 */
  async function onEndToday({ planned = [], overdue = [], completed = [] } = {}) {
    const choice = await dayClose.open({
      completedCount: completed.length,
      plannedCount: planned.length,
      overdueCount: overdue.length,
    });
    if (choice === null) return;
    const tomorrow = dateOffset(new Date(), 1);
    const postponed = [];
    let failed = 0;
    if (choice.postpone) {
      for (const task of planned) {
        try {
          const fresh = await taskService.getTask(task.id);
          if (fresh.trashedAt !== null || ['completed', 'cancelled'].includes(fresh.lifecycle)) continue;
          if (fresh.scheduledDate !== toLocalDate(new Date())) continue;
          await taskService.reschedule(fresh.id, tomorrow, fresh.revision);
          postponed.push({ id: fresh.id, previous: fresh.scheduledDate });
          await runtime.notifyTaskChanged(fresh.id);
        } catch {
          failed += 1;
        }
      }
    }
    let created = null;
    if (choice.firstThing !== '') {
      const result = await taskService.create({ title: choice.firstThing, scheduledDate: tomorrow });
      created = result.task;
      await runtime.notifyTaskChanged(created.id);
    }
    await controller.refresh();
    const parts = [];
    if (postponed.length > 0) parts.push(`已顺延 ${postponed.length} 项到明天`);
    if (created !== null) parts.push('明天第一件事已记下');
    if (failed > 0) parts.push(`${failed} 项未顺延`);
    const canUndo = postponed.length > 0 || created !== null;
    showToast(parts.length > 0 ? `今天收尾完成：${parts.join('，')}` : '今天已收尾', canUndo ? {
      actionLabel: '撤销',
      duration: 8000,
      onAction: async () => {
        try {
          if (created !== null) await taskService.undoCreate(created.id, created.revision);
          for (const item of postponed) {
            const fresh = await taskService.getTask(item.id);
            await taskService.reschedule(fresh.id, item.previous, fresh.revision);
            await runtime.notifyTaskChanged(fresh.id);
          }
          await controller.refresh();
          showToast('已撤销收尾');
        } catch (error) {
          onError(error);
        }
      },
    } : {});
  }

  const viewOptions = {
    root,
    query,
    taskService,
    recurringService,
    tagService,
    statistics,
    summaryService,
    aiSummaryService,
    today: () => toLocalDate(new Date()),
    onAction,
    onEdit,
    onError,
    onNotify: (message) => showToast(message),
    onOpenSettings: (section) => navigate('settings', { section }),
    confirmAction,
    resourceService,
    getResourceCounts,
    onBulkAction,
    onEndToday,
    // 分诊器在 controller 之后创建：视图只保留一个晚绑定的入口。
    onTriage: () => triage?.open(),
  };
  const views = {
    today: createTodayView(viewOptions),
    tomorrow: createWeekView({ ...viewOptions, singleDate: true }),
    week: createWeekView(viewOptions),
    month: createMonthView({ ...viewOptions, dayDialog }),
    inbox: createInboxView(viewOptions),
    resources: createResourcesView({ ...viewOptions, resourceService, referenceFiles: capabilities.referenceFiles }),
    all: createAllTasksView({ ...viewOptions, showResourceFilter: capabilities.resources }),
    completed: createCompletedView(viewOptions),
    trash: createTrashView(viewOptions),
    history: createSummaryView(viewOptions),
    settings: createSettingsView({
      root,
      taskService,
      tagService,
      query,
      csvService,
      settingsRepository,
      backupService,
      snapshotService,
      onNotify: (message) => showToast(message),
      onDataChanged: () => controller.refresh(),
      onError,
      capabilities,
      confirmAction,
      requestAiAccess: runtime.requestAiAccess ?? null,
      aiSummaryService,
    }),
  };
  // 能力位未启用时不做角标查询：Web 端每次渲染都要走 HTTP，没必要为隐藏入口取数。
  const navBadges = capabilities.badges
    ? createNavBadges({
      container: document.querySelector('.sidebar'),
      query,
      today: () => toLocalDate(new Date()),
    })
    : { refresh() {} };
  controller = new DashboardController({
    views,
    taskService,
    subtaskService,
    recurringService,
    sendMessage: (message) => runtime.notifyTaskChanged(message.taskId),
    onRendered: () => navBadges.refresh(),
  });

  triage = createTriage({
    dialog: document.querySelector('#triage-dialog'),
    query,
    taskService,
    subtaskService,
    today: () => toLocalDate(new Date()),
    notifyChanged: (taskId) => runtime.notifyTaskChanged(taskId),
    onClose: () => controller.refresh(),
    onError,
  });
  const dayClose = createDayClose({ dialog: document.querySelector('#day-close-dialog') });
  const search = createSearch({
    dialog: document.querySelector('#search-dialog'),
    query,
    today: () => toLocalDate(new Date()),
    onOpenTask: (taskId) => onEdit(taskId),
    onError,
  });

  const resourcePicker = createResourcePicker({
    dialog: document.querySelector('#resource-dialog'),
    resourceService,
    onChanged: () => controller.refresh(),
    onError,
    referenceFiles: capabilities.referenceFiles,
  });

  const taskEditor = createTaskEditor({
    dialog: document.querySelector('#task-editor'),
    getCategories: () => taskService.listCategories(),
    getTags: () => tagService.list(),
    onCreateTag: (name) => tagService.create(name),
    subtaskService,
    onCreate: (input) => controller.createTask(input),
    onUpdate: (taskId, changes, revision) => controller.editTask(taskId, changes, revision),
    getRecurringTemplate: (seriesId) => recurringService.getTemplate(seriesId),
    onUpdateRecurring: (templateId, recurrence) => recurringService.updateTemplate(templateId, recurrence),
    onStopRecurring: (templateId) => recurringService.stopTemplate(templateId),
    onCreateRecurring: (input) => recurringService.createTemplate(input).then(async (result) => {
      await runtime.notifyTaskChanged(result.task.id);
      await controller.refresh();
      return result;
    }),
    onCopy: (taskId, changes) => controller.handleTaskAction('copy', taskId, undefined, changes),
    onReload: (taskId) => taskService.getTask(taskId),
    resourceService,
    openResourcePicker: (taskId, source, options) => resourcePicker.openForTask(taskId, source, options),
    onClose: () => controller.refresh(),
    onSaved: () => {
      if (!editorFromQuickAdd) return;
      editorFromQuickAdd = false;
      document.querySelector('#quick-add-title').value = '';
    },
    onError,
    confirmDiscard: () => confirmAction({
      title: '放弃未保存的修改？',
      message: '关闭后这次修改不会保存，任务仍保持打开前的状态。',
      confirmLabel: '放弃修改',
    }),
  });

  // 能力位未启用的路由直接隐藏导航按钮：Web 端不展示无法使用的入口。
  for (const button of document.querySelectorAll('[data-route]')) {
    if (!capabilities.views.includes(button.dataset.route)) button.hidden = true;
  }

  /* 侧栏高亮必须跟着"最终渲染的那个路由"走，所以放在 navigate 里，
     而不是只挂在鼠标点击上——按 T/W/M 走的是同一条 navigate。 */
  function markCurrentRoute(route) {
    document.querySelectorAll('[data-route]').forEach((item) => {
      if (item.dataset.route === route) {
        // 值必须是 page：aria-current="" 会被当成默认值 false，
        // 既丢语义，也会让 [aria-current="page"] 的选中样式失效。
        item.setAttribute('aria-current', 'page');
      } else {
        item.removeAttribute('aria-current');
      }
    });
  }

  const quickAddDefaultsByRoute = Object.freeze({
    today: 'today',
    tomorrow: 'tomorrow',
    week: 'inbox',
    month: 'inbox',
    inbox: 'inbox',
    all: 'inbox',
  });

  function clearQuickAddDateError() {
    const quickAdd = document.querySelector('#quick-add');
    const custom = document.querySelector('#quick-add-custom');
    const dateMessage = document.querySelector('#quick-add-date-message');
    quickAdd?.classList.remove('quick-add--error');
    custom?.removeAttribute('aria-invalid');
    if (dateMessage !== null) {
      dateMessage.textContent = '';
      dateMessage.hidden = true;
    }
  }

  function updateQuickAddContext(route) {
    const quickAdd = document.querySelector('#quick-add');
    const select = document.querySelector('#quick-add-date');
    const custom = document.querySelector('#quick-add-custom');
    const customField = document.querySelector('#quick-add-custom-field');
    const defaultDate = quickAddDefaultsByRoute[route];
    quickAdd.hidden = defaultDate === undefined;
    if (defaultDate !== undefined) {
      select.value = defaultDate;
      custom.value = '';
      customField.hidden = true;
    }
    document.querySelector('#quick-add-message').textContent = '';
    clearQuickAddDateError();
  }

  const settingsSectionTargets = Object.freeze({
    categories: 'category-heading',
    ai: 'ai-heading',
  });

  async function navigate(route, { section = null } = {}) {
    const nextRoute = pickRoute(route, capabilities);
    // hash 是路由的唯一来源：进入某视图时把路径写回地址栏（replaceState 不触发
    // hashchange，不会与下方监听互相回环），刷新、深链、收藏都能停在当前视图。
    lastRoutePath = nextRoute;
    writeRoute(nextRoute);
    // 设置分区深链：只写 section，不清掉当前路由；离开设置页时把残留的
    // section 移除，避免下次打开设置又跳到上一次看的分区。
    if (nextRoute === 'settings' && section !== null) {
      writeParams({ section });
    } else if (nextRoute !== 'settings' && readViewSection() !== null) {
      writeParams({});
    }
    document.querySelector('#page-title').textContent = routeMeta[nextRoute];
    updateQuickAddContext(nextRoute);
    markCurrentRoute(nextRoute);
    await controller.navigate(nextRoute);
    if (nextRoute === 'settings') {
      const target = settingsSectionTargets[section ?? readViewSection()];
      if (target !== undefined) {
        const heading = root.querySelector(`#${target}`);
        heading?.scrollIntoView({ block: 'start' });
        heading?.focus({ preventScroll: true });
      }
    }
  }

  // 地址栏 hash 变化（前进/后退/手动改路径）时复用同一条 navigate；
  // 视图级查询参数（筛选、记录范围）由视图自身响应，这里只在路径变化时重路由，
  // 避免改一个筛选条件写回 hash 时又触发整页重渲染。
  let lastRoutePath = readRoute();
  window.addEventListener('hashchange', () => {
    const path = readRoute() || DEFAULT_ROUTE;
    if (path === lastRoutePath) return;
    void navigate(path).catch(onError);
  });

  document.querySelectorAll('[data-route]').forEach((button) => {
    button.addEventListener('click', () => {
      void navigate(button.dataset.route).catch(onError);
    });
  });

  dayDialog.querySelectorAll('[data-day-dialog-close]').forEach((button) => {
    button.addEventListener('click', () => dayDialog.close());
  });

  // 全局搜索始终可用（包括正在输入时）；已有其他对话框打开时让位，
  // 避免在编辑任务的过程中又叠一层搜索。
  document.addEventListener('keydown', (event) => {
    if (event.repeat || !(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== 'k') return;
    event.preventDefault();
    if (document.querySelector('dialog[open]') !== null) return;
    search.open();
  });

  document.querySelector('#quick-add-date').addEventListener('change', (event) => {
    document.querySelector('#quick-add-custom-field').hidden = event.target.value !== 'custom';
    clearQuickAddDateError();
  });

  document.querySelector('#quick-add-custom').addEventListener('input', (event) => {
    if (event.target.value.length > 0) clearQuickAddDateError();
  });

  document.querySelector('#quick-add-more').addEventListener('click', () => {
    void (async () => {
      editorFromQuickAdd = true;
      const select = document.querySelector('#quick-add-date');
      const custom = document.querySelector('#quick-add-custom');
      const now = new Date();
      const scheduledDate = select.value === 'today'
        ? toLocalDate(now)
        : select.value === 'tomorrow'
          ? dateOffset(now, 1)
          : select.value === 'custom'
            ? custom.value || null
            : null;
      await taskEditor.openNew({
        title: document.querySelector('#quick-add-title').value,
        scheduledDate,
      });
    })().catch(onError);
  });

  document.querySelector('#quick-add').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = document.querySelector('#quick-add-title');
    const select = document.querySelector('#quick-add-date');
    const custom = document.querySelector('#quick-add-custom');
    const message = document.querySelector('#quick-add-message');
    const quickAdd = document.querySelector('#quick-add');
    const customField = document.querySelector('#quick-add-custom-field');
    const dateMessage = document.querySelector('#quick-add-date-message');
    clearQuickAddDateError();
    message.textContent = '';
    // 空标题不走浏览器原生校验气泡（表单已 novalidate），改用行内提示并聚焦输入框。
    if (input.value.trim().length === 0) {
      quickAdd.classList.add('quick-add--error');
      message.textContent = '先写下一件要做的事，再记录。';
      input.focus();
      return;
    }
    const now = new Date();
    let scheduledDate = null;
    if (select.value === 'today') scheduledDate = toLocalDate(now);
    if (select.value === 'tomorrow') scheduledDate = dateOffset(now, 1);
    if (select.value === 'custom') {
      scheduledDate = custom.value;
      if (scheduledDate.length === 0) {
        quickAdd.classList.add('quick-add--error');
        customField.hidden = false;
        custom.setAttribute('aria-invalid', 'true');
        dateMessage.textContent = '请选择任务计划日期。';
        dateMessage.hidden = false;
        custom.focus();
        return;
      }
    }
    try {
      const result = await controller.createTask({ title: input.value, scheduledDate });
      input.value = '';
      // 保留本次日期选择：连续安排多件“今天”的任务时不必每件重选；
      // 自定义日期仍然清空，避免下一个标题悄悄落到旧日期上。
      custom.value = '';
      if (select.value === 'custom') customField.hidden = true;
      showToast(scheduledDate === null ? '已添加到收集箱' : `已安排到 ${formatLocalDay(scheduledDate)}`, {
        actionLabel: '撤销',
        onAction: () => onAction('undo-create', result.task.id, result.task.revision).catch(onError),
      });
      input.focus();
    } catch (error) {
      quickAdd.classList.add('quick-add--error');
      message.textContent = error?.message || '任务没有保存。你的输入还在，请重试。';
      input.focus();
    }
  });

  document.addEventListener('keydown', createShortcutHandler({
    navigate,
    isBlocked: () => Boolean(document.querySelector('dialog[open]')),
    focusQuickAdd: () => {
      if (document.querySelector('#quick-add')?.hidden) return;
      document.querySelector('#quick-add-title')?.focus();
    },
    focusSearch: () => {
      // 只认全部任务页的筛选框：全局查找浮层里也有 type=search，不能误聚焦到隐藏对话框。
      const search = document.querySelector('#task-filters input[name="text"]');
      if (search !== null) {
        search.focus();
        return;
      }
      // 搜索框只存在于全部任务页：先导航过去，渲染完成后再把焦点交给它。
      void navigate('all').then(() => {
        document.querySelector('#task-filters input[name="text"]')?.focus();
      }).catch(onError);
    },
    enabledViews: capabilities.views,
  }));

  runtime.onExternalChange((message) => {
    void taskEditor.handleExternalChange(message?.taskId).catch(onError);
    controller.onMessage(message).catch(onError);
  });

  document.querySelector('#workspace-date').textContent = formatWorkspaceDate(toLocalDate(new Date()));

  /* 早间摘要每天只说一次：即使当天没有任务也记下日期，
     避免用户反复打开工作台时被同一条提示重复打断。 */
  async function maybeShowMorningBrief(settings) {
    if (capabilities.reminders !== true || settings?.morningBrief !== true) return;
    const date = toLocalDate(new Date());
    const metadata = await settingsRepository.getMetadata() ?? {};
    if (metadata.lastMorningBriefDate === date) return;
    const tasks = await query.today(date);
    const planned = tasks.filter((task) => task.scheduledDate === date
      && task.trashedAt === null
      && !['completed', 'cancelled'].includes(task.lifecycle));
    await settingsRepository.saveMetadata({ ...metadata, lastMorningBriefDate: date });
    if (planned.length === 0) return;
    const nextDue = planned
      .filter((task) => task.dueTime !== null)
      .sort((left, right) => left.dueTime.localeCompare(right.dueTime))[0];
    showToast(`今天有 ${planned.length} 项待办${nextDue ? `，最近 ${nextDue.dueTime} 截止` : ''}。`, { duration: 8000 });
  }

  /* 每天第一次打开工作台留一份恢复点；失败不打扰主流程，
     快照是安全网而不是用户正在做的事。 */
  async function createDailySnapshot() {
    if (capabilities.snapshots !== true || snapshotService === null) return;
    try {
      await snapshotService.ensureDaily();
    } catch {
      // 配额不足或数据库升级失败时保持安静，避免每次打开都弹同一条错误。
    }
  }

  /* 30 天没有导出就提醒一次；本地快照不算导出，
     因为它和原数据在同一块磁盘上，设备损坏时一起丢失。 */
  async function maybeRemindBackup() {
    if (capabilities.snapshots !== true || snapshotService === null) return;
    const metadata = await settingsRepository.getMetadata() ?? {};
    const days = metadata.lastExportedAt === undefined || metadata.lastExportedAt === null
      ? null
      : Math.floor((Date.now() - Date.parse(metadata.lastExportedAt)) / 86400000);
    if (days !== null && days < 30) return;
    // 首次使用时还没有任何任务就先不提醒：先让用户开始记录，再谈备份。
    if (days === null && (await query.all()).length === 0) return;
    const date = toLocalDate(new Date());
    if (metadata.lastBackupReminderDate === date) return;
    await settingsRepository.saveMetadata({ ...metadata, lastBackupReminderDate: date });
    showToast(days === null ? '还没有导出过 JSON 备份，建议现在导出一份。' : `已经 ${days} 天没有导出备份，建议现在导出一份。`, {
      actionLabel: '去导出',
      duration: 10000,
      onAction: () => navigate('settings').catch(onError),
    });
  }

  async function initialize() {
    let settings;
    try {
      settings = await settingsRepository.getSettings();
    } catch (error) {
      onError(error);
    }
    try {
      const theme = THEME_SETTINGS.includes(settings?.theme) ? settings.theme : 'system';
      applyTheme(theme);
    } finally {
      app.hidden = false;
    }
    await navigate(readRoute() || DEFAULT_ROUTE).catch(onError);
    await maybeShowMorningBrief(settings).catch(onError);
    await createDailySnapshot();
    await maybeRemindBackup().catch(onError);
  }

  initialize().catch(onError);
}
