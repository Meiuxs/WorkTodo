import { escapeHtml } from '../shared/ui.js';

const MAX_RESULTS = 20;

function statusLabel(task, today) {
  if (task.lifecycle === 'completed') return '已完成';
  if (task.lifecycle === 'cancelled') return '已取消';
  if (task.scheduledDate === null) return '收集箱';
  if (task.scheduledDate === today) return '今天';
  if (task.scheduledDate < today) return '逾期';
  return task.scheduledDate;
}

/* 全局搜索：结果只负责“找到并打开”，不内嵌第二个编辑器。
   Ctrl/⌘+K 从这里进入，Enter 打开既有任务抽屉，修改仍走同一套自动保存与冲突处理。 */
export function createSearch({ dialog, query, today, onOpenTask, onError = () => {} }) {
  if (dialog === null) return { open: () => {}, close: () => {}, isOpen: () => false };
  const input = dialog.querySelector('[data-search-input]');
  const list = dialog.querySelector('[data-search-results]');
  const message = dialog.querySelector('[data-search-message]');
  let results = [];
  let active = 0;
  let timer;
  let version = 0;
  let returnFocus = null;

  function renderResults() {
    const keyword = input.value.trim();
    input.setAttribute('aria-expanded', String(results.length > 0));
    if (keyword === '') {
      list.innerHTML = '';
      message.textContent = '输入关键词后显示匹配的任务。';
      return;
    }
    if (results.length === 0) {
      list.innerHTML = '';
      message.textContent = '没有找到匹配的任务。';
      return;
    }
    message.textContent = `找到 ${results.length} 项`;
    list.innerHTML = results.map((task, index) => `<button type="button" class="search-result" role="option" aria-selected="${index === active}" data-search-index="${index}">
      <span class="search-result__title">${escapeHtml(task.title)}</span>
      <span class="search-result__meta">${escapeHtml(statusLabel(task, today()))}</span>
    </button>`).join('');
  }

  function setActive(index) {
    if (results.length === 0) return;
    active = (index + results.length) % results.length;
    for (const option of list.querySelectorAll('[data-search-index]')) {
      option.setAttribute('aria-selected', String(Number(option.dataset.searchIndex) === active));
    }
    list.querySelector(`[data-search-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function runSearch() {
    const keyword = input.value.trim();
    const requested = ++version;
    clearTimeout(timer);
    if (keyword === '') {
      results = [];
      active = 0;
      renderResults();
      return;
    }
    timer = setTimeout(async () => {
      try {
        const tasks = await query.search({ text: keyword });
        // 输入已经变化时丢弃旧结果，避免慢请求覆盖新关键词。
        if (requested !== version || !dialog.open) return;
        results = tasks.slice(0, MAX_RESULTS);
        active = 0;
        renderResults();
      } catch (error) {
        if (requested !== version) return;
        onError(error);
      }
    }, 150);
  }

  async function openResult(index) {
    const task = results[index];
    if (task === undefined) return;
    dialog.close();
    try {
      await onOpenTask?.(task.id);
    } catch (error) {
      onError(error);
    }
  }

  dialog.querySelector('[data-search-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dialog.close();
  });
  dialog.addEventListener('close', () => {
    clearTimeout(timer);
    version += 1;
    const target = returnFocus;
    returnFocus = null;
    target?.focus?.();
  });
  input.addEventListener('input', runSearch);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      // Chromium 的 type=search 会先用 Esc 清空输入，不再冒泡成 dialog 的 cancel。
      event.preventDefault();
      dialog.close();
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(active + 1);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(active - 1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void openResult(active);
    }
  });
  list.addEventListener('click', (event) => {
    const option = event.target.closest('[data-search-index]');
    if (option === null) return;
    void openResult(Number(option.dataset.searchIndex));
  });

  return {
    open() {
      if (dialog.open) {
        input.focus();
        return;
      }
      returnFocus = document.activeElement;
      input.value = '';
      results = [];
      active = 0;
      version += 1;
      clearTimeout(timer);
      renderResults();
      dialog.showModal();
      input.focus();
    },
    close() { dialog.close(); },
    isOpen: () => dialog.open,
  };
}
