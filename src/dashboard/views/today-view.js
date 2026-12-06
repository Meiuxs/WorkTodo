import { isDueTimePassed } from '../../domain/dates.js';
import { renderTaskList, renderTaskRow, arrangeSubtasks, emptyStateMarkup } from '../task-list.js';
import { patchTaskContainers } from '../list-patch.js';
import { escapeHtml } from '../../shared/ui.js';

function formatDate(date) {
  return new Intl.DateTimeFormat('zh-CN', {
    month: 'long',
    day: 'numeric',
    weekday: 'long',
  }).format(new Date(`${date}T00:00:00`));
}

function isAllPlannedComplete({ overdue, planned, summary }) {
  return overdue.length === 0
    && planned.length === 0
    && summary.plannedCount > 0
    && summary.completionRate === 1;
}

/* 空折叠区不该显示“已完成 0 项”这种记账式文案；数据仍保留容器，
   动作后的局部更新才能把行搬进来，不会退回整页渲染。 */
function completedFoldLabel(count) {
  return count === 0 ? '今天还没有完成记录' : `已完成 ${count} 项`;
}

export function createTodayView({ root, query, statistics, tagService, today, onAction, onEdit, onError, getResourceCounts, onEndToday = null }) {
  // 结束今天要读“当前看到的”完整集合，patch 之后同步更新，避免拿首屏快照顺延。
  let latestData = null;
  // 顶部快速记录已经是今日页唯一的主入口，空状态只补充方向，不再重复放按钮。
  function plannedEmpty() {
    return emptyStateMarkup({
      title: '今天还没有待办',
      text: '今天是个好的开始，在上方写下你的第一个任务吧。',
      art: 'sun',
    });
  }

  function completedDayEmpty() {
    return emptyStateMarkup({
      title: '太棒了！今天的任务已全部搞定',
      text: '今日事今日毕，为你点赞。好好休息一下吧！',
      art: 'celebrate',
      variant: 'celebrate',
    });
  }

  function nextActionMarkup({ nextTask, overdue, duePassed, summary, planned }) {
    if (nextTask !== null) {
      const alert = overdue.length > 0 || duePassed.length > 0;
      const hint = overdue.length > 0
        ? '先处理逾期事项'
        : duePassed.length > 0 ? '有任务已过截止时间' : '今天可以推进';
      return `<span class="eyebrow${alert ? ' today-summary__eyebrow--alert' : ''}">下一步</span><div class="today-summary__next-line"><button type="button" class="today-summary__task" aria-label="下一步任务：${escapeHtml(nextTask.title)}" data-next-task="${escapeHtml(nextTask.id)}">${escapeHtml(nextTask.title)}</button><button type="button" class="today-summary__complete" data-next-complete="${escapeHtml(nextTask.id)}" data-next-revision="${nextTask.revision}" aria-label="完成下一步任务：${escapeHtml(nextTask.title)}" title="完成这项任务"><span aria-hidden="true">✓</span> 完成</button></div><span>${hint}</span>`;
    }
    if (isAllPlannedComplete({ overdue, planned, summary })) {
      return '<span class="eyebrow">今日完成</span><strong>全部搞定</strong><span>好好休息一下吧</span>';
    }
    return '<span class="eyebrow">下一步</span><strong>记录第一件事</strong><span>从上方快速记录开始</span>';
  }

  function bindNextTaskAction() {
    const nextTask = root.querySelector('[data-next-task]');
    nextTask?.addEventListener('click', () => onEdit(nextTask.dataset.nextTask));
    // 摘要是今日页的"推进下一步"落点：把最高频动作直接放在这里，
    // 不必先滚到任务行再找复选框。与任务行共用同一套完成/确认/撤销逻辑。
    const complete = root.querySelector('[data-next-complete]');
    complete?.addEventListener('click', () => {
      void Promise.resolve(onAction('complete', complete.dataset.nextComplete, Number(complete.dataset.nextRevision)))
        .catch(onError);
    });
  }

  function bindEndToday() {
    root.querySelector('[data-end-today]')?.addEventListener('click', () => {
      if (onEndToday === null || latestData === null) return;
      void Promise.resolve(onEndToday(latestData)).catch(onError);
    });
  }

  function duePassedTasks(planned, date, now) {
    return planned.filter((task) => isDueTimePassed(task, date, now));
  }

  function pickNextTask({ overdue, planned, date, now }) {
    // 已过截止时间的任务在"下一步"里优先于其他今日任务；逾期仍排在最前。
    return overdue[0] ?? planned.find((task) => isDueTimePassed(task, date, now)) ?? planned[0] ?? null;
  }

  function updateTodaySummary({ overdue, planned, summary, date, now }) {
    const duePassed = duePassedTasks(planned, date, now);
    const nextTask = pickNextTask({ overdue, planned, date, now });
    const progress = summary.completionRate === null ? 0 : Math.round(summary.completionRate * 100);
    const metric = root.querySelector('.today-summary__metric strong');
    const progressLabel = root.querySelector('.progress-block .eyebrow');
    const progressBar = root.querySelector('.progress-block progress');
    const next = root.querySelector('[data-next-action]');
    const todayHeading = root.querySelector('#today-tasks-heading');
    const overdueHeading = root.querySelector('#overdue-heading');

    if (metric !== null) metric.textContent = `${summary.completedCount} / ${summary.plannedCount}`;
    if (progressLabel !== null) {
      progressLabel.textContent = `完成率 ${summary.completionRate === null ? '暂无计划' : `${progress}%`}`;
    }
    if (progressBar !== null) {
      progressBar.value = progress;
      progressBar.textContent = `${progress}%`;
    }
    if (todayHeading !== null) todayHeading.textContent = `今天 · ${planned.length}`;
    if (overdueHeading !== null) overdueHeading.textContent = `逾期 · ${overdue.length}`;
    if (next !== null) {
      next.innerHTML = nextActionMarkup({ nextTask, overdue, duePassed, summary, planned });
      bindNextTaskAction();
    }
  }

  async function loadData(signal) {
    const date = today();
    const [tasks, completed, summary, tags] = await Promise.all([
      query.today(date),
      query.completed({ completedDate: date }),
      statistics.daily(date),
      tagService.list(),
    ]);
    if (signal?.aborted) return null;
    const rawOverdue = tasks.filter((task) => task.scheduledDate !== null && task.scheduledDate < date);
    const rawPlanned = tasks.filter((task) => task.scheduledDate === date);
    // 今天/逾期都是按日期筛的活跃任务，子任务无日期不会混入；已完成列表会同时包含
    // 已完成的父任务与被级联完成的子任务，逐个列表归位，避免子任务既平铺又嵌套。
    const [overdueArr, plannedArr, completedArr] = await Promise.all([
      arrangeSubtasks(query, rawOverdue),
      arrangeSubtasks(query, rawPlanned),
      arrangeSubtasks(query, completed),
    ]);
    if (signal?.aborted) return null;
    const childrenByParent = new Map([
      ...overdueArr.childrenByParent,
      ...plannedArr.childrenByParent,
      ...completedArr.childrenByParent,
    ]);
    return {
      date,
      overdue: overdueArr.topLevel,
      planned: plannedArr.topLevel,
      completed: completedArr.topLevel,
      summary,
      childrenByParent,
      tags,
    };
  }

  return {
    async render(signal) {
      const data = await loadData(signal);
      if (data === null) return;
      const { date, overdue, planned, completed, summary, childrenByParent, tags } = data;
      const now = new Date();
      const duePassed = duePassedTasks(planned, date, now);
      const nextTask = pickNextTask({ overdue, planned, date, now });
      const resourceCounts = await getResourceCounts?.([...overdue, ...planned, ...completed]) ?? new Map();
      const progress = summary.completionRate === null ? 0 : Math.round(summary.completionRate * 100);

      root.innerHTML = `<section class="today-focus" aria-label="今日推进摘要">
        <div class="today-summary">
          <div class="today-summary__metric"><span class="eyebrow">今日进度</span><strong>${summary.completedCount} / ${summary.plannedCount}</strong><span>项计划已完成</span></div>
          <div class="progress-block"><span class="eyebrow" id="today-progress-label">完成率 ${summary.completionRate === null ? '暂无计划' : `${progress}%`}</span><progress aria-labelledby="today-progress-label" value="${progress}" max="100">${progress}%</progress></div>
        </div>
          <div class="today-summary__next" data-next-action>
          ${nextActionMarkup({ nextTask, overdue, duePassed, summary, planned })}
        </div>
      </section>
      ${overdue.length > 0 ? `<section class="view-section view-section--overdue" aria-labelledby="overdue-heading">
        <div class="section-heading"><div><h2 id="overdue-heading">逾期 · ${overdue.length}</h2><p>先处理已经越过计划日期的任务。</p></div></div>
        <div id="overdue-list"></div>
      </section>` : ''}
      <section class="view-section" aria-labelledby="today-tasks-heading">
        <div class="section-heading"><div><h2 id="today-tasks-heading">今天 · ${planned.length}</h2><p>${formatDate(date)}</p></div>${onEndToday === null ? '' : '<button type="button" class="button-secondary" data-end-today>结束今天</button>'}</div>
        <div id="today-list"></div>
      </section>
      <details class="completed-fold">
        <summary id="completed-today-count">${completedFoldLabel(completed.length)}</summary>
        <div id="completed-today-list"></div>
      </details>`;

      const listOptions = { today: date, tags, onAction, onEdit, onError, resourceCounts, childrenByParent, now };
      if (overdue.length > 0) {
        renderTaskList(root.querySelector('#overdue-list'), overdue, {
          ...listOptions,
          emptyMessage: '没有逾期任务。',
        });
      }
      if (planned.length === 0) {
        root.querySelector('#today-list').innerHTML = isAllPlannedComplete({ overdue, planned, summary })
          ? completedDayEmpty()
          : plannedEmpty();
      } else {
        renderTaskList(root.querySelector('#today-list'), planned, listOptions);
      }
      renderTaskList(root.querySelector('#completed-today-list'), completed, {
        ...listOptions,
        // 标题已经说明空状态，展开后不再重复一句同样的文案。
        emptyMessage: '',
      });
      latestData = data;
      bindNextTaskAction();
      bindEndToday();
    },

    /* 动作后重取数据：集合不变时只替换变化的行，否则整页重渲染。 */
    async patch(signal) {
      const data = await loadData(signal);
      if (data === null) return;
      const { date, overdue, planned, completed, summary, childrenByParent, tags } = data;
      const now = new Date();
      const resourceCounts = await getResourceCounts?.([...overdue, ...planned, ...completed]) ?? new Map();
      if (signal?.aborted) return;
      latestData = data;
      updateTodaySummary({ overdue, planned, summary, date, now });
      const rowOptions = { today: date, tags, resourceCounts, childrenByParent, now };
      // 折叠区的完成列表也在受管范围内：刚完成的任务从“今天”迁进“已完成”时，
      // 协调算法能搬移节点而不是把它当成孤儿回退整页渲染。
      const containers = [
        {
          container: root.querySelector('#today-list'),
          tasks: planned,
          onEmpty: () => {
            root.querySelector('#today-list').innerHTML = isAllPlannedComplete({ overdue, planned, summary })
              ? completedDayEmpty()
              : plannedEmpty();
          },
        },
        { container: root.querySelector('#completed-today-list'), tasks: completed },
      ];
      if (overdue.length > 0) containers.unshift({ container: root.querySelector('#overdue-list'), tasks: overdue });
      const patched = patchTaskContainers(root, containers, {
        renderRow: (task) => renderTaskRow(task, rowOptions),
        collectCounts: () => ({ '#completed-today-count': completedFoldLabel(completed.length) }),
      });
      if (patched === false) await this.render(signal);
    },
  };
}
