import { escapeHtml } from '../shared/ui.js';

export function createResourcePicker({ dialog, resourceService, onChanged, onError, referenceFiles = true }) {
  const form = dialog.querySelector('[data-resource-form]');
  const saveButton = form.querySelector('[type="submit"]');
  let saveRequested = false;
  const type = dialog.querySelector('[data-resource-type]');
  const title = dialog.querySelector('[data-resource-title]');
  const url = dialog.querySelector('[data-resource-url]');
  const content = dialog.querySelector('[data-resource-content]');
  const file = dialog.querySelector('[data-resource-file]');
  const note = dialog.querySelector('[data-resource-note]');
  const saveCopy = dialog.querySelector('[data-resource-save-copy]');
  const message = dialog.querySelector('[data-resource-message]');
  const existing = dialog.querySelector('[data-resource-existing]');
  const existingList = dialog.querySelector('[data-resource-existing-list]');
  const existingSearch = dialog.querySelector('[data-resource-existing-search]');
  let availableExisting = [];
  let taskId = null;
  let trigger = null;
  let resolveOpen = null;

  function updateTypeFields() {
    const isUrl = type.value === 'url';
    const isSnippet = type.value === 'snippet';
    const isFile = type.value === 'file';
    dialog.querySelector('[data-resource-url-field]').hidden = !isUrl;
    dialog.querySelector('[data-resource-snippet-field]').hidden = !isSnippet;
    dialog.querySelector('[data-resource-file-field]').hidden = !isFile;
    dialog.querySelector('[data-resource-copy-field]').hidden = !isFile || !referenceFiles;
    url.required = isUrl;
    content.required = isSnippet;
    file.required = isFile;
  }

  /* 已有资料可能很多：搜索只过滤候选行，不改变“已关联的不再出现”这一规则。 */
  function renderExistingRows() {
    const keyword = existingSearch.value.trim().toLowerCase();
    const visible = availableExisting.filter((resource) => (
      keyword.length === 0
      || resource.title.toLowerCase().includes(keyword)
      || resourceSource(resource).toLowerCase().includes(keyword)
    ));
    existing.hidden = availableExisting.length === 0;
    existingList.innerHTML = visible.length === 0
      ? '<p class="field-hint">没有匹配的资料。</p>'
      : visible.map((resource) => `<button type="button" class="resource-existing-row" data-resource-existing-id="${escapeHtml(resource.id)}">${escapeHtml(resource.title)} <span>${resource.type === 'url' ? '网页链接' : resource.type === 'file' ? '本地文件' : '文本片段'}</span></button>`).join('');
  }

  function resourceSource(resource) {
    if (resource.type === 'url') return resource.url ?? '';
    if (resource.type === 'file') return resource.fileName ?? '';
    return resource.content ?? '';
  }

  async function renderExisting() {
    const resources = await resourceService.list();
    const attached = new Set((await resourceService.listForTask(taskId)).map((resource) => resource.id));
    availableExisting = resources.filter((resource) => !attached.has(resource.id));
    existingSearch.value = '';
    renderExistingRows();
  }

  function reset() {
    form.reset();
    type.value = 'url';
    message.textContent = '';
    updateTypeFields();
  }

  async function openForTask(nextTaskId, source = document.activeElement, { focus = 'new' } = {}) {
    taskId = nextTaskId;
    trigger = source;
    reset();
    await renderExisting();
    dialog.showModal();
    requestAnimationFrame(() => {
      if (focus === 'existing' && availableExisting.length > 0) existingSearch.focus();
      else title.focus();
    });
    return new Promise((resolve) => { resolveOpen = resolve; });
  }

  function close() {
    if (dialog.open) dialog.close();
    resolveOpen?.();
    resolveOpen = null;
    requestAnimationFrame(() => trigger?.focus());
  }

  /* 文件选择器关闭时浏览器可能把回车补发到表单；只认保存按钮的显式激活，
     避免选完文件后表单被隐式提交、弹窗直接关闭。 */
  saveButton.addEventListener('click', () => {
    saveRequested = true;
    setTimeout(() => { saveRequested = false; }, 0);
  });
  type.addEventListener('change', updateTypeFields);
  existingSearch.addEventListener('input', renderExistingRows);
  // 搜索框在表单内：回车只用于结束输入，不能误触发“保存资料”。
  existingSearch.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') event.preventDefault();
  });
  file.addEventListener('change', () => {
    if (file.files?.[0]?.name && title.value.trim().length === 0) title.value = file.files[0].name;
  });
  dialog.querySelector('[data-resource-cancel]').addEventListener('click', close);
  dialog.addEventListener('cancel', (event) => { event.preventDefault(); close(); });
  existingList.addEventListener('click', async (event) => {
    const button = event.target.closest('[data-resource-existing-id]');
    if (button === null) return;
    try {
      await resourceService.attach(taskId, button.dataset.resourceExistingId);
      await onChanged?.();
      close();
    } catch (error) {
      onError(error);
    }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!saveRequested) return;
    message.textContent = '';
    saveButton.disabled = true;
    try {
      let resource;
      if (type.value === 'url') resource = await resourceService.createUrl({ title: title.value, url: url.value, note: note.value });
      if (type.value === 'snippet') resource = await resourceService.createSnippet({ title: title.value, content: content.value, note: note.value });
      if (type.value === 'file') {
        const selected = file.files?.[0];
        if (selected === undefined) throw new Error('请选择本地文件');
        resource = await resourceService.createFile({ title: title.value, file: selected, note: note.value, saveCopy: referenceFiles ? saveCopy.checked : true });
      }
      await resourceService.attach(taskId, resource.id);
      await onChanged?.();
      close();
    } catch (error) {
      message.textContent = error?.message ?? '资料没有保存，请重试。';
      const focusTarget = error?.message?.includes('网页链接') || error?.message?.includes('url')
        ? url
        : error?.message?.includes('片段') || error?.message?.includes('content')
          ? content
          : error?.message?.includes('文件') || error?.message?.includes('file')
            ? file
            : title;
      focusTarget?.focus();
    } finally {
      saveButton.disabled = false;
    }
  });
  if (!referenceFiles) {
    saveCopy.checked = true;
    saveCopy.disabled = true;
  }
  updateTypeFields();

  return { openForTask };
}
