import {
  addLocalDays,
  addLocalMonthsClamped,
  eachLocalDate,
  endOfMonth,
  endOfWeek,
  formatLocalDay,
  startOfMonth,
  startOfWeek,
  toLocalDate,
  weekdayLabel,
} from '../../domain/dates.js';
import { isSubtask } from '../../domain/task.js';
import { escapeHtml, runViewAction } from '../../shared/ui.js';
import { readHistoryState, writeParams } from '../hash.js';
import { renderTaskList } from '../task-list.js';

const MODES = new Set(['week', 'month']);

function num(value) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

function ratePercent(rate) {
  return rate === null || rate === undefined ? null : Math.round(rate * 100);
}

function periodRange(mode, anchor) {
  return mode === 'month'
    ? { from: startOfMonth(anchor), to: endOfMonth(anchor) }
    : { from: startOfWeek(anchor), to: endOfWeek(anchor) };
}

function shiftAnchor(mode, anchor, delta) {
  return mode === 'month'
    ? addLocalMonthsClamped(anchor, delta)
    : addLocalDays(anchor, delta * 7);
}

function rangeTextFor(from, to) {
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${sameYear ? '' : `${from.slice(0, 4)}年`}${formatLocalDay(from)} 至 ${formatLocalDay(to)}`;
}

function completedByDate(tasks) {
  const map = new Map();
  for (const task of tasks) {
    if (isSubtask(task) || typeof task.completedAt !== 'string') continue;
    const date = new Date(task.completedAt);
    if (Number.isNaN(date.getTime())) continue;
    const key = toLocalDate(date);
    map.set(key, (map.get(key) ?? 0) + 1);
  }
  return map;
}

function bestDay(map) {
  let best = null;
  for (const [date, count] of map) {
    if (best === null || count > best.count || (count === best.count && date < best.date)) {
      best = { date, count };
    }
  }
  return best;
}

function statusText(day, todayDate) {
  const planned = num(day.plannedCount);
  const completed = num(day.completedCount);
  const postponed = num(day.postponedCount);
  if (day.date > todayDate) return planned === 0 ? '未安排' : '待开始';
  if (postponed > 0) return `延期 ${postponed} 次`;
  if (planned === 0) return completed > 0 ? '计划外完成' : '无计划';
  return planned > completed ? '待处理' : '按计划';
}

/* AI 文本按纯文本渲染：先整体转义，再只认列表、段落、加粗和行内代码。
   不信任模型输出，也不引入 Markdown 解析依赖。 */
function renderInline(value) {
  return value
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/`([^`]+)`/g, '<code>$1</code>');
}

function renderAiText(value) {
  const lines = escapeHtml(String(value ?? '').trim()).split(/\r?\n/);
  const blocks = [];
  let list = [];
  const flushList = () => {
    if (list.length === 0) return;
    blocks.push(`<ul>${list.map((item) => `<li>${renderInline(item)}</li>`).join('')}</ul>`);
    list = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (line.length === 0) {
      flushList();
      continue;
    }
    if (/^[-•*]\s+/.test(line)) {
      list.push(line.replace(/^[-•*]\s+/, ''));
      continue;
    }
    flushList();
    const heading = line.match(/^#{1,4}\s+(.*)$/);
    if (heading !== null) {
      blocks.push(`<p class="review-ai__heading">${renderInline(heading[1])}</p>`);
    } else {
      blocks.push(`<p>${renderInline(line)}</p>`);
    }
  }
  flushList();
  return blocks.join('');
}

function metricMarkup(label, value, { alert = false, hint = '' } = {}) {
  return `<div${alert ? ' class="is-alert"' : ''}><dt>${label}</dt><dd>${value}</dd>${hint ? `<small>${hint}</small>` : ''}</div>`;
}

export function createSummaryView({
  root,
  query,
  statistics,
  summaryService,
  aiSummaryService = null,
  taskService,
  tagService,
  today,
  onAction,
  onEdit,
  onError,
  getResourceCounts,
  onNotify = () => {},
  onOpenSettings = (section) => {
    const target = globalThis.location;
    if (target !== undefined) target.hash = `#/settings?section=${section}`;
  },
}) {
  let mode = 'week';
  let anchor = today();
  let renderVersion = 0;
  let latestData = null;
  let lastSignature = '';
  let aiState = { phase: 'idle', text: '', model: '', generatedAt: '', error: '', copyMessage: '' };
  let aiStatus = { available: aiSummaryService !== null, configured: false, model: '' };
  let aiRequestId = 0;
  let aiAbort = null;
  let localState = { phase: 'idle', text: '', error: '', copyMessage: '' };
  let localRequestId = 0;

  function syncFromHash() {
    if (globalThis.history?.replaceState === undefined) return;
    const state = readHistoryState();
    // 旧链接可能还带着 mode=daily；总结页只保留周/月，按周承接。
    mode = state.mode === 'month' ? 'month' : 'week';
    anchor = /^\d{4}-\d{2}-\d{2}$/.test(state.date ?? '') ? state.date : today();
  }

  function writeRange() {
    writeParams({ mode, date: anchor });
  }

  function abortAi() {
    aiRequestId += 1;
    aiAbort?.abort();
    aiAbort = null;
  }

  async function loadData(signal) {
    const requestedMode = mode;
    const requestedAnchor = anchor;
    const { from, to } = periodRange(requestedMode, requestedAnchor);
    const previousAnchor = requestedMode === 'month'
      ? addLocalMonthsClamped(startOfMonth(requestedAnchor), -1)
      : addLocalDays(from, -7);
    const statsPromise = requestedMode === 'month'
      ? statistics.monthly(requestedAnchor)
      : statistics.weekly(from);
    const previousPromise = requestedMode === 'month'
      ? statistics.monthly(previousAnchor)
      : statistics.weekly(previousAnchor);
    const weeklyDaysPromise = requestedMode === 'week' && typeof statistics.weeklyDaily === 'function'
      ? statistics.weeklyDaily(from)
      : Promise.resolve([]);
    const categoriesPromise = typeof taskService?.listCategories === 'function'
      ? taskService.listCategories()
      : Promise.resolve([]);
    const [stats, previous, completed, weeklyDays, tags, categories] = await Promise.all([
      statsPromise,
      previousPromise,
      query.completed({ completedFrom: from, completedTo: to }),
      weeklyDaysPromise,
      tagService.list(),
      categoriesPromise,
    ]);
    if (signal?.aborted) return null;
    const resourceCounts = await getResourceCounts?.(completed) ?? new Map();
    if (signal?.aborted) return null;
    const byDate = completedByDate(completed);
    const best = bestDay(byDate);
    const todayDate = today();
    const completionPercent = ratePercent(stats.completionRate);
    const currentWeekStart = startOfWeek(todayDate);
    const nextAnchor = shiftAnchor(requestedMode, requestedAnchor, 1);
    const nextRange = periodRange(requestedMode, nextAnchor);
    return {
      mode: requestedMode,
      anchor: requestedAnchor,
      from,
      to,
      rangeText: rangeTextFor(from, to),
      stats,
      previous,
      completed,
      weeklyDays,
      tags,
      categories,
      resourceCounts,
      byDate,
      best,
      todayDate,
      completionPercent,
      previousCompleted: previous?.completedCount ?? null,
      isCurrent: requestedMode === 'month'
        ? requestedAnchor.slice(0, 7) === todayDate.slice(0, 7)
        : startOfWeek(requestedAnchor) === currentWeekStart,
      nextDisabled: nextRange.from > todayDate,
      previousAnchor,
      nextAnchor,
    };
  }

  function headline(data) {
    const completed = num(data.stats.completedCount);
    if (completed > 0) return `完成了 ${completed} 件事`;
    if (data.mode === 'month') return data.isCurrent ? '这个月还没有完成记录' : '这个月没有完成记录';
    return data.isCurrent ? '这周还没有完成记录' : '这一周没有完成记录';
  }

  function leadText(data) {
    const completed = num(data.stats.completedCount);
    const planned = num(data.stats.plannedCount);
    const postponed = num(data.stats.postponedCount);
    const percent = data.completionPercent;
    if (completed === 0 && planned === 0) {
      return '这段时间还没有记录，先完成一件小事，总结就会开始积累。';
    }
    const parts = [];
    if (planned > 0) {
      parts.push(percent === null ? `计划 ${planned} 项` : `计划 ${planned} 项，完成率 ${percent}%`);
    } else {
      parts.push('没有安排计划');
    }
    const noun = data.mode === 'month' ? '上月' : '上周';
    if (data.previousCompleted !== null) {
      const diff = completed - data.previousCompleted;
      if (diff > 0) parts.push(`比${noun}多 ${diff} 项`);
      else if (diff < 0) parts.push(`比${noun}少 ${Math.abs(diff)} 项`);
      else parts.push(`与${noun}持平`);
    }
    if (data.best !== null && data.best.count > 0) {
      const label = data.mode === 'week' ? weekdayLabel(data.best.date) : formatLocalDay(data.best.date);
      parts.push(`最集中的一天是${label}，完成 ${data.best.count} 项`);
    }
    if (postponed > 0) parts.push(`${postponed} 次延期`);
    return `${parts.slice(0, 3).join('；')}。`;
  }

  function weekDayMarkup(day, todayDate, maxCompleted) {
    const completed = num(day.completedCount);
    const planned = num(day.plannedCount);
    const postponed = num(day.postponedCount);
    const height = completed === 0 ? 6 : Math.max(14, Math.round((completed / maxCompleted) * 100));
    const label = day.date === todayDate ? '今天' : weekdayLabel(day.date).replace('周', '');
    const status = statusText(day, todayDate);
    const classes = [
      'rhythm-day',
      day.date === todayDate ? 'rhythm-day--today' : '',
      postponed > 0 || (planned > completed && planned > 0) ? 'rhythm-day--attention' : '',
    ].filter(Boolean).join(' ');
    return `<div class="${classes}" role="listitem" aria-label="${label} ${formatLocalDay(day.date)}：完成 ${completed} 项，计划 ${planned} 项，${status}">
      <div class="rhythm-day__column"><span data-height="${height}"></span></div>
      <strong>${completed}</strong>
      <small>${label}</small>
      <small class="rhythm-day__status">${status}</small>
    </div>`;
  }

  function weekRhythmMarkup(data) {
    const days = data.weeklyDays.length === 7
      ? data.weeklyDays
      : eachLocalDate(data.from, data.to).map((date) => ({
        date,
        completedCount: data.byDate.get(date) ?? 0,
        plannedCount: 0,
        postponedCount: 0,
      }));
    const maxCompleted = Math.max(1, ...days.map((day) => num(day.completedCount)));
    const hasData = days.some((day) => num(day.completedCount) > 0 || num(day.plannedCount) > 0);
    return `<div class="rhythm-week${hasData ? '' : ' rhythm-week--empty'}" role="list" aria-label="本周每日完成量">
      ${days.map((day) => weekDayMarkup(day, data.todayDate, maxCompleted)).join('')}
      ${hasData ? '' : '<p class="rhythm-week__hint">本周暂无数据，完成任务后会在这里生成节奏图。</p>'}
    </div>
    <p class="rhythm-legend">柱高表示完成项数；延期或待处理见日期下方状态。</p>`;
  }

  function monthRhythmMarkup(data) {
    const days = eachLocalDate(data.from, data.to);
    const leading = (new Date(`${data.from}T00:00:00`).getDay() + 6) % 7;
    const cells = days.map((date) => {
      const count = data.byDate.get(date) ?? 0;
      const level = Math.min(4, count);
      const isToday = date === data.todayDate;
      return `<div class="heat-cell heat-cell--${level}${isToday ? ' is-today' : ''}" role="listitem" aria-label="${formatLocalDay(date)}：完成 ${count} 项">
        <span>${Number(date.slice(8))}</span>${count > 0 ? `<small>${count}</small>` : ''}
      </div>`;
    }).join('');
    const blanks = Array.from({ length: leading }, () => '<div class="heat-cell heat-cell--blank" aria-hidden="true"></div>').join('');
    const total = days.reduce((sum, date) => sum + (data.byDate.get(date) ?? 0), 0);
    return `<div class="rhythm-month" role="list" aria-label="本月完成热度">
      <div class="heat-weekdays" aria-hidden="true">${['一', '二', '三', '四', '五', '六', '日'].map((day) => `<span>${day}</span>`).join('')}</div>
      <div class="heat-grid">${blanks}${cells}</div>
      ${total === 0 ? '<p class="rhythm-week__hint">本月暂无完成记录，热度图会随完成情况逐渐填满。</p>' : ''}
    </div>
    <p class="rhythm-legend">颜色越深表示完成越多；格子里的数字是当日完成项数。</p>`;
  }

  function aiAllowed(data) {
    return num(data.stats.completedCount) > 0 || num(data.stats.plannedCount) > 0;
  }

  function aiCardBody(data) {
    if (aiStatus.available !== true) {
      return `<p class="review-ai__note">当前环境没有启用 AI 总结。你仍然可以使用下方的本地模板生成可复制的文本。</p>`;
    }
    if (aiAllowed(data) !== true) {
      return `<p class="review-ai__note">这段时间还没有计划或完成记录。先记录一件小事，再回来生成总结。</p>
        <div class="review-ai__actions"><a class="button-secondary" href="#/today">去记录</a></div>`;
    }
    if (aiState.phase === 'loading') {
      return `<div class="review-ai__loading" role="status" aria-live="polite">
        <span></span><span></span><span></span>
        <p>正在生成，通常需要几秒…</p>
      </div>
      <div class="review-ai__actions"><button type="button" class="button-secondary" data-ai-stop>停止生成</button></div>`;
    }
    if (aiState.phase === 'error') {
      return `<p class="review-ai__error" role="alert">${escapeHtml(aiState.error || '生成没有完成，请重试。')}</p>
        <div class="review-ai__actions">
          <button type="button" class="button-primary" data-ai-retry>重试</button>
          <button type="button" class="button-secondary" data-ai-settings>检查 AI 设置</button>
        </div>`;
    }
    if (aiState.phase === 'done') {
      const time = aiState.generatedAt
        ? new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit' }).format(new Date(aiState.generatedAt))
        : '';
      return `<div class="review-ai__text" data-ai-text>${renderAiText(aiState.text)}</div>
        <p class="review-ai__meta">由 ${escapeHtml(aiState.model || aiStatus.model || 'AI')} 生成${time ? ` · ${time}` : ''} · 内容可能有误，请核对${aiState.copyMessage ? ` · ${escapeHtml(aiState.copyMessage)}` : ''}</p>
        <div class="review-ai__actions">
          <button type="button" class="button-primary" data-ai-regenerate>重新生成</button>
          <button type="button" class="button-secondary" data-ai-copy>复制</button>
          <button type="button" class="button-text" data-ai-settings>调整配置</button>
        </div>`;
    }
    if (aiStatus.configured === true) {
      return `<p class="review-ai__note">将把本期统计和完成清单发送到你配置的 AI 服务，不包含任务描述、资料或文件。</p>
        <div class="review-ai__actions">
          <button type="button" class="button-primary" data-ai-generate>生成 AI 总结</button>
          <button type="button" class="button-secondary" data-ai-settings>调整配置</button>
        </div>
        <p class="review-ai__hint">当前模型：${escapeHtml(aiStatus.model || '未填写')} · 只有点击生成时才会联网</p>`;
    }
    return `<p class="review-ai__note">接入你自己的 AI 服务，用一段自然的文字回顾这段时间的产出。WorkTodo 不内置模型，也不会自动发送数据。</p>
      <ul class="review-ai__facts">
        <li>只发送本期统计和任务标题</li>
        <li>点击生成时才联网</li>
        <li>API Key 只保存在本机设置中</li>
      </ul>
      <div class="review-ai__actions">
        <button type="button" class="button-primary" data-ai-settings>配置 AI 总结</button>
        <button type="button" class="button-secondary" data-local-generate>先用本地模板</button>
      </div>`;
  }

  function bindAiCard(data) {
    const card = root.querySelector('[data-ai-card]');
    if (card === null) return;
    card.querySelectorAll('[data-ai-settings]').forEach((button) => {
      button.addEventListener('click', () => onOpenSettings('ai'));
    });
    card.querySelectorAll('[data-ai-generate],[data-ai-regenerate],[data-ai-retry]').forEach((button) => {
      button.addEventListener('click', () => { void generateAi(data); });
    });
    card.querySelector('[data-ai-stop]')?.addEventListener('click', () => {
      abortAi();
      aiState = { phase: 'idle', text: '', model: '', generatedAt: '', error: '', copyMessage: '' };
      renderAiCard(data);
    });
    card.querySelector('[data-ai-copy]')?.addEventListener('click', () => {
      void copyAiText(data);
    });
  }

  function renderAiCard(data) {
    const body = root.querySelector('[data-ai-body]');
    if (body === null) return;
    body.innerHTML = aiCardBody(data);
    bindAiCard(data);
  }

  async function generateAi(data) {
    if (aiSummaryService === null || aiAllowed(data) !== true) return;
    abortAi();
    const requestId = aiRequestId;
    const controller = new AbortController();
    aiAbort = controller;
    aiState = { phase: 'loading', text: '', model: '', generatedAt: '', error: '', copyMessage: '' };
    renderAiCard(data);
    try {
      const result = await aiSummaryService.generate({
        kind: data.mode,
        rangeText: data.rangeText,
        stats: data.stats,
        completedTasks: data.completed,
        categories: data.categories,
      }, { signal: controller.signal });
      if (requestId !== aiRequestId) return;
      aiState = {
        phase: 'done',
        text: result.text,
        model: result.model,
        generatedAt: result.generatedAt,
        error: '',
        copyMessage: '',
      };
    } catch (error) {
      if (requestId !== aiRequestId || error?.name === 'AbortError') return;
      aiState = {
        phase: 'error',
        text: '',
        model: '',
        generatedAt: '',
        error: error?.message || '生成没有完成，请稍后重试。',
        copyMessage: '',
      };
    } finally {
      if (aiAbort === controller) aiAbort = null;
      if (requestId === aiRequestId) renderAiCard(data);
    }
  }

  async function copyAiText(data) {
    if (aiState.text.length === 0) return;
    try {
      if (typeof summaryService?.copyText === 'function') {
        await summaryService.copyText(aiState.text);
      } else {
        await navigator.clipboard.writeText(aiState.text);
      }
      aiState = { ...aiState, copyMessage: '已复制' };
      onNotify('已复制 AI 总结');
    } catch {
      aiState = { ...aiState, copyMessage: '复制失败，请手动选择文本' };
    }
    renderAiCard(data);
  }

  function localBody(data) {
    if (localState.phase === 'loading') {
      return '<p class="review-local__note" role="status">正在生成本地模板…</p>';
    }
    const error = localState.error
      ? `<p class="review-local__error" role="alert">${escapeHtml(localState.error)}</p>`
      : '';
    const output = localState.text.length > 0
      ? `<pre class="review-local__text" data-local-text>${escapeHtml(localState.text)}</pre>
        <div class="review-local__actions">
          <button type="button" class="button-secondary" data-local-copy>复制文本</button>
          ${localState.copyMessage ? `<span class="review-local__meta">${escapeHtml(localState.copyMessage)}</span>` : ''}
        </div>`
      : '';
    return `${error}<div class="review-local__actions">
      <button type="button" class="button-secondary" data-local-generate>生成本期模板</button>
    </div>${output}`;
  }

  function bindLocal(data) {
    root.querySelectorAll('[data-local-generate]').forEach((button) => {
      button.addEventListener('click', () => { void generateLocal(data); });
    });
    root.querySelector('[data-local-copy]')?.addEventListener('click', () => { void copyLocal(data); });
  }

  function renderLocal(data) {
    const body = root.querySelector('[data-local-body]');
    if (body === null) return;
    body.innerHTML = localBody(data);
    bindLocal(data);
  }

  async function generateLocal(data) {
    if (typeof summaryService?.weekly !== 'function') return;
    const requestId = ++localRequestId;
    localState = { phase: 'loading', text: '', error: '', copyMessage: '' };
    renderLocal(data);
    try {
      const generated = data.mode === 'month'
        ? await summaryService.monthly(data.anchor)
        : await summaryService.weekly(data.anchor);
      if (requestId !== localRequestId) return;
      localState = { phase: 'done', text: generated.text, error: '', copyMessage: '' };
    } catch (error) {
      if (requestId !== localRequestId) return;
      localState = { phase: 'error', text: '', error: error?.message || '本地模板生成失败，请重试。', copyMessage: '' };
    }
    renderLocal(data);
  }

  async function copyLocal(data) {
    if (localState.text.length === 0) return;
    try {
      if (typeof summaryService?.copyText === 'function') {
        await summaryService.copyText(localState.text);
      } else {
        await navigator.clipboard.writeText(localState.text);
      }
      localState = { ...localState, copyMessage: '已复制' };
      onNotify('已复制本地总结');
    } catch {
      localState = { ...localState, copyMessage: '复制失败，请手动选择文本' };
    }
    renderLocal(data);
  }

  return {
    async render(signal) {
      const requestVersion = ++renderVersion;
      syncFromHash();
      const data = await loadData(signal);
      if (data === null || signal?.aborted || requestVersion !== renderVersion) return;

      if (aiSummaryService !== null) {
        try {
          aiStatus = await aiSummaryService.status();
        } catch {
          aiStatus = { available: true, configured: false, model: '' };
        }
        if (signal?.aborted || requestVersion !== renderVersion) return;
      }

      const stats = data.stats;
      const signature = [
        data.mode,
        data.from,
        data.to,
        num(stats.completedCount),
        num(stats.plannedCount),
        num(stats.postponedCount),
        data.completed.length,
      ].join('|');
      if (signature !== lastSignature) {
        abortAi();
        localRequestId += 1;
        aiState = { phase: 'idle', text: '', model: '', generatedAt: '', error: '', copyMessage: '' };
        localState = { phase: 'idle', text: '', error: '', copyMessage: '' };
        lastSignature = signature;
      }
      latestData = data;

      const completedCount = num(stats.completedCount);
      const plannedCount = num(stats.plannedCount);
      const postponedCount = num(stats.postponedCount);
      const percent = data.completionPercent;
      const rateLabel = percent === null ? '完成率暂无计划' : `完成率 ${percent}%`;
      const rhythm = data.mode === 'month' ? monthRhythmMarkup(data) : weekRhythmMarkup(data);
      const modeLabel = data.mode === 'month' ? '月' : '周';
      const detailsOpen = data.mode === 'week' || data.completed.length <= 12;

      root.innerHTML = `<section class="view-section review-view" aria-labelledby="history-heading">
        <header class="review-hero">
          <div class="review-hero__copy">
            <p class="eyebrow">${data.mode === 'month' ? '月总结' : '周总结'} · ${data.rangeText}</p>
            <h2 id="history-heading">${headline(data)}</h2>
            <p class="review-hero__lead">${leadText(data)}</p>
            ${data.completed.length === 0 ? '<div class="review-hero__actions"><a class="button-secondary" href="#/today">去记录第一件事</a></div>' : ''}
          </div>
          <div class="review-score" aria-label="${rateLabel}">
            <div class="review-score__ring" data-score="${percent ?? 0}"><span>${percent === null ? '—' : `${percent}%`}</span></div>
            <div class="review-score__meta">
              <strong>${percent === null ? '暂无计划' : `${completedCount} / ${plannedCount}`}</strong>
              <span>${percent === null ? '这段时间还没有计划任务' : '项计划已完成'}</span>
            </div>
          </div>
        </header>

        <div class="review-toolbar">
          <div class="segmented-control" role="group" aria-label="总结范围">
            <button type="button" data-review-mode="week" aria-pressed="${data.mode === 'week'}">按周</button>
            <button type="button" data-review-mode="month" aria-pressed="${data.mode === 'month'}">按月</button>
          </div>
          <div class="review-period" role="group" aria-label="切换总结${modeLabel}份">
            <button type="button" class="icon-button" data-review-prev aria-label="上一${modeLabel}">←</button>
            <span class="review-period__range">${data.rangeText}</span>
            <button type="button" class="icon-button" data-review-next aria-label="下一${modeLabel}" ${data.nextDisabled ? 'disabled' : ''}>→</button>
          </div>
          <label class="review-jump">跳到<input type="date" id="review-date" value="${data.anchor}" aria-label="选择总结日期"></label>
          <button type="button" class="button-text review-today" data-review-today ${data.isCurrent ? 'hidden' : ''}>回到本${modeLabel}</button>
        </div>

        <dl class="review-metrics" aria-label="本期关键数据">
          ${metricMarkup('实际完成', completedCount, { hint: '含计划外完成' })}
          ${metricMarkup('计划任务', plannedCount, { hint: '按计划日期计' })}
          ${metricMarkup('计划并完成', num(stats.plannedCompletedCount), { hint: '按计划做完' })}
          ${metricMarkup('延期次数', postponedCount, { alert: postponedCount > 0, hint: postponedCount > 0 ? '需要留意' : '没有延期' })}
        </dl>
        <details class="review-extra">
          <summary>更多数据</summary>
          <dl>
            <div><dt>新增任务</dt><dd>${num(stats.createdCount)}</dd></div>
            <div><dt>历史延期完成</dt><dd>${num(stats.carriedOverCompletedCount)}</dd></div>
            <div><dt>完成率</dt><dd>${percent === null ? '暂无计划' : `${percent}%`}</dd></div>
          </dl>
        </details>

        <section class="review-rhythm" aria-labelledby="review-rhythm-heading">
          <div class="review-rhythm__head">
            <h3 id="review-rhythm-heading">完成节奏</h3>
            <span>${data.mode === 'month' ? '按天看这个月的完成分布' : '用每天的完成量看变化，不只看一个百分比'}</span>
          </div>
          ${rhythm}
        </section>

        <section class="review-ai" data-ai-card aria-labelledby="review-ai-heading">
          <div class="review-ai__head">
            <div>
              <p class="eyebrow">AI 总结</p>
              <h3 id="review-ai-heading">让 AI 把这段时间写成一段回顾</h3>
            </div>
            <span class="review-ai__badge">可选 · 需要联网</span>
          </div>
          <div data-ai-body></div>
        </section>

        <details class="review-local">
          <summary><span>本地模板总结</span><span>不需要联网</span></summary>
          <p>按固定模板生成本期纯文本，适合粘贴到周报、日报或复盘记录。</p>
          <div data-local-body></div>
        </details>

        <details class="review-details" ${detailsOpen ? 'open' : ''}>
          <summary><span>完成明细</span><span>${data.completed.length} 项</span></summary>
          <div id="history-list"></div>
        </details>
      </section>`;

      for (const bar of root.querySelectorAll('[data-height]')) {
        bar.style?.setProperty('--bar-height', `${bar.dataset.height}%`);
      }
      const ring = root.querySelector('[data-score]');
      ring?.style?.setProperty('--score', `${ring.dataset.score}%`);

      const rerender = () => this.render(signal);
      root.querySelectorAll('[data-review-mode]').forEach((button) => {
        button.addEventListener('click', () => {
          const nextMode = button.dataset.reviewMode;
          if (MODES.has(nextMode) !== true || nextMode === mode) return;
          mode = nextMode;
          writeRange();
          runViewAction(rerender, { signal, onError });
        });
      });
      root.querySelector('[data-review-prev]')?.addEventListener('click', () => {
        anchor = shiftAnchor(mode, anchor, -1);
        writeRange();
        runViewAction(rerender, { signal, onError });
      });
      root.querySelector('[data-review-next]')?.addEventListener('click', () => {
        if (data.nextDisabled) return;
        anchor = shiftAnchor(mode, anchor, 1);
        writeRange();
        runViewAction(rerender, { signal, onError });
      });
      root.querySelector('#review-date')?.addEventListener('change', (event) => {
        if (event.target.value.length === 0) return;
        anchor = event.target.value;
        writeRange();
        runViewAction(rerender, { signal, onError });
      });
      root.querySelector('[data-review-today]')?.addEventListener('click', () => {
        anchor = today();
        writeRange();
        runViewAction(rerender, { signal, onError });
      });

      renderAiCard(data);
      renderLocal(data);
      renderTaskList(root.querySelector('#history-list'), data.completed, {
        today: data.todayDate,
        tags: data.tags,
        onAction,
        onEdit,
        onError,
        resourceCounts: data.resourceCounts,
        emptyMessage: '这个区间还没有实际完成记录。',
      });
      writeRange();
    },

    /* 回顾页是聚合报表，任务行变化后直接重建，不做局部替换。 */
    patch(signal) {
      latestData = latestData ?? null;
      return this.render(signal);
    },
  };
}

/* 旧版本曾从 history-view 导出；保留别名让深链和测试可以平滑迁移。 */
export const createHistoryView = createSummaryView;
