import { escapeHtml, preventEnterSubmit, runViewAction } from '../../shared/ui.js';
import { ValidationError } from '../../domain/errors.js';
import { emptyStateArt } from '../empty-state-art.js';

function typeLabel(type) {
  return type === 'url' ? '网页链接' : type === 'file' ? '本地文件' : '文本片段';
}

function resourceSource(resource) {
  return resource.url ?? resource.fileName ?? resource.content ?? '';
}

/* 资料卡只展示真实存在的关联任务；没有关联时不写“未关联任务”，
   避免收集箱出现一排否定式状态文案（设计规范 §4.4）。 */
function linkedTasksMarkup(resource, taskById) {
  const tasks = (resource.taskIds ?? [])
    .map((taskId) => taskById.get(taskId))
    .filter((task) => task !== undefined);
  if (tasks.length === 0) return '';
  return `<div class="resource-card__linked" data-resource-linked-list><span class="resource-card__linked-label">关联任务</span>${tasks
    .map((task) => `<button type="button" class="resource-card__task" data-resource-task-open="${escapeHtml(task.id)}" title="打开任务：${escapeHtml(task.title)}">${escapeHtml(task.title)}${task.trashedAt === null ? '' : '（已回收）'}</button>`)
    .join('')}</div>`;
}

function resourceCardMarkup(resource, taskById) {
  const id = escapeHtml(resource.id);
  const title = escapeHtml(resource.title);
  const source = escapeHtml(resourceSource(resource));
  const type = `${typeLabel(resource.type)}${resource.storageMode === 'copy' ? ' · 已保存副本' : ''}`;
  const linkOpen = resource.type === 'url' && resource.url
    ? `<a class="resource-card__open" data-resource-link-open href="${escapeHtml(resource.url)}" target="_blank" rel="noopener noreferrer">打开链接</a>`
    : '';
  const fileAction = resource.type === 'file' && resource.storageMode === 'copy'
    ? '<button type="button" data-resource-download>下载副本</button>'
    : resource.type === 'file'
      ? '<button type="button" data-resource-relink>重新选择文件</button>'
      : '';
  return `<article class="resource-card" data-resource-id="${id}" role="listitem"><div class="resource-card__body"><p class="resource-card__type">${type}</p><h3><button type="button" class="resource-card__title" data-resource-edit aria-label="编辑资料：${title}">${title}</button></h3><button type="button" class="resource-card__source" data-resource-edit aria-label="查看资料内容：${title}">${source}</button>${resource.note ? `<p class="resource-card__note">${escapeHtml(resource.note)}</p>` : ''}${linkedTasksMarkup(resource, taskById)}</div><div class="resource-card__actions">${linkOpen}${fileAction}<button type="button" data-resource-associate>关联任务</button><button type="button" data-resource-delete>删除</button></div></article>`;
}

function resourceEmptyStateMarkup(filtered = false) {
  if (filtered) {
    return `<div class="empty-state empty-state--art resource-empty-state">${emptyStateArt('folder')}<p class="empty-state__title">没有符合条件的资料</p><p class="empty-state__text">换个关键词，或把关联筛选切回“全部资料”。</p></div>`;
  }
  return `<div class="empty-state empty-state--art resource-empty-state">${emptyStateArt('folder')}<p class="empty-state__title">还没有资料</p><p class="empty-state__text">保存链接、文件或文本片段，之后再关联任务。</p><button type="button" class="button-primary empty-state__action" data-resource-create>立即添加第一份资料</button></div>`;
}

export function createResourcesView({ root, resourceService, query, onError, confirmAction, onEdit, referenceFiles = true }) {
  let text = '';
  let type = 'all';
  let linkFilter = 'all';
  let renderVersion = 0;

  return {
    async render(signal) {
      const version = ++renderVersion;
      const resources = await resourceService.list({
        text,
        type: type === 'all' ? null : type,
        attachedOnly: linkFilter === 'attached',
        unattachedOnly: linkFilter === 'unattached',
        includeTaskIds: true,
      });
      const tasks = await query.all();
      const availableTasks = tasks.filter((task) => task.trashedAt === null);
      const taskById = new Map(tasks.map((task) => [task.id, task]));
      if (signal?.aborted || version !== renderVersion) return;
      const hasFilters = text.trim().length > 0 || type !== 'all' || linkFilter !== 'all';
      // 空状态已经提供"立即添加第一份资料"这一个主入口，列表为空时不再渲染头部按钮：
      // 否则同屏出现两个指向同一动作的主按钮，违反规范 §4.6 的「唯一主入口」。
      const headerCreateButton = resources.length === 0
        ? ''
        : '<button type="button" class="button-primary" data-resource-create>添加资料</button>';
      root.innerHTML = `<section class="view-section" aria-labelledby="resources-heading">
        <div class="section-heading"><div><h2 id="resources-heading">资料列表 · ${resources.length}</h2></div>${headerCreateButton}</div>
        <div class="resource-toolbar"><label class="filter-search">搜索资料<input type="search" data-resource-search value="${escapeHtml(text)}" placeholder="名称、链接、文件名或片段" title="名称、链接、文件名或片段"></label><label>类型<select data-resource-filter><option value="all">全部资料</option><option value="url">网页链接</option><option value="file">本地文件</option><option value="snippet">文本片段</option></select></label><label>关联<select data-resource-link-filter><option value="all">全部资料</option><option value="attached">只看已关联</option><option value="unattached">只看未关联</option></select></label></div>
        <div class="resources-list"${resources.length === 0 ? '' : ' role="list"'}>${resources.length === 0 ? resourceEmptyStateMarkup(hasFilters) : resources.map((resource) => resourceCardMarkup(resource, taskById)).join('')}</div>
        <dialog class="modal" data-resource-create-dialog><form method="dialog" data-resource-create-form><h2 data-resource-dialog-title>添加资料</h2><label class="field">资料类型<select data-resource-type aria-describedby="resource-message"><option value="url">网页链接</option><option value="snippet">文本片段</option><option value="file">本地文件</option></select></label><label class="field">资料名称<input data-resource-title maxlength="200" required aria-describedby="resource-message"></label><label class="field" data-url-field>网页链接<input data-resource-url type="url" placeholder="https://" aria-describedby="resource-message"></label><label class="field" data-snippet-field hidden>文本片段<textarea data-resource-content maxlength="20000" aria-describedby="resource-message"></textarea></label><label class="field" data-file-field hidden>本地文件<input data-resource-file type="file" aria-describedby="resource-message"></label><p class="field-hint" data-file-current hidden></p><label class="check-field" data-copy-field hidden><input data-resource-copy type="checkbox"><span>保存一份副本（单个文件不超过 20 MB）</span></label><label class="field">备注<textarea data-resource-note aria-label="资料备注" maxlength="2000" rows="2"></textarea></label><p class="form-message" id="resource-message" data-resource-message role="alert"></p><div class="dialog-actions"><button type="button" data-resource-cancel>取消</button><button type="submit" class="button-primary" data-resource-submit>保存资料</button></div></form></dialog>
        <dialog class="modal" data-resource-associate-dialog><form method="dialog" data-resource-associate-form><h2>关联任务</h2><div class="resource-associate__linked" data-resource-linked-list></div><label class="field">搜索任务<input type="search" data-resource-associate-search placeholder="按任务名称筛选" autocomplete="off"></label><label class="field">选择任务<select data-resource-task-select></select></label><p class="empty" data-resource-associate-empty hidden>没有可关联的任务，或所有任务都已关联。</p><p class="form-message" data-associate-message role="alert"></p><div class="dialog-actions"><button type="button" data-associate-cancel>取消</button><button type="submit" class="button-primary" data-resource-associate-submit>关联</button></div></form></dialog>
      </section>`;
      root.querySelector('[data-resource-filter]').value = type;
      root.querySelector('[data-resource-link-filter]').value = linkFilter;
      root.querySelector('[data-resource-search]').addEventListener('input', (event) => {
        text = event.target.value;
        clearTimeout(root.__resourceSearchTimer);
        root.__resourceSearchTimer = setTimeout(() => runViewAction(() => this.render(signal), { signal, onError }), 150);
      });
      root.querySelector('[data-resource-filter]').addEventListener('change', (event) => {
        type = event.target.value;
        runViewAction(() => this.render(signal), { signal, onError });
      });
      root.querySelector('[data-resource-link-filter]').addEventListener('change', (event) => {
        linkFilter = event.target.value;
        runViewAction(() => this.render(signal), { signal, onError });
      });
      root.querySelectorAll('[data-resource-task-open]').forEach((button) => button.addEventListener('click', () => {
        runViewAction(() => onEdit(button.dataset.resourceTaskOpen), { signal, onError });
      }));
      const createDialog = root.querySelector('[data-resource-create-dialog]');
      const createForm = root.querySelector('[data-resource-create-form]');
      const resourceType = createForm.querySelector('[data-resource-type]');
      const resourceTitle = createForm.querySelector('[data-resource-title]');
      const resourceUrl = createForm.querySelector('[data-resource-url]');
      const resourceContent = createForm.querySelector('[data-resource-content]');
      const resourceFile = createForm.querySelector('[data-resource-file]');
      const resourceNote = createForm.querySelector('[data-resource-note]');
      const resourceDialogTitle = createForm.querySelector('[data-resource-dialog-title]');
      const resourceSubmit = createForm.querySelector('[data-resource-submit]');
      const fileCurrent = createForm.querySelector('[data-file-current]');
      let editingResource = null;
      const updateCreateType = () => {
        const selected = resourceType.value;
        createForm.querySelector('[data-url-field]').hidden = selected !== 'url';
        createForm.querySelector('[data-snippet-field]').hidden = selected !== 'snippet';
        createForm.querySelector('[data-file-field]').hidden = selected !== 'file' || editingResource !== null;
        createForm.querySelector('[data-copy-field]').hidden = !referenceFiles || selected !== 'file' || editingResource !== null;
        fileCurrent.hidden = !(editingResource !== null && selected === 'file');
      };
      let createTrigger = null;
      const resetResourceForm = () => {
        editingResource = null;
        createForm.reset();
        resourceType.disabled = false;
        resourceDialogTitle.textContent = '添加资料';
        resourceSubmit.textContent = '保存资料';
        fileCurrent.textContent = '';
        updateCreateType();
      };
      const openResourceForm = (resource, trigger) => {
        editingResource = resource;
        createTrigger = trigger;
        resourceType.value = resource.type;
        resourceType.disabled = true;
        resourceTitle.value = resource.title;
        resourceUrl.value = resource.url ?? '';
        resourceContent.value = resource.content ?? '';
        resourceNote.value = resource.note ?? '';
        resourceFile.value = '';
        resourceDialogTitle.textContent = '编辑资料';
        resourceSubmit.textContent = '保存修改';
        fileCurrent.textContent = resource.fileName ? `当前文件：${resource.fileName}。如需更换，请使用资料卡上的"重新选择文件"。` : '';
        updateCreateType();
        createDialog.showModal();
        resourceTitle.focus();
      };
      resourceType.addEventListener('change', updateCreateType);
      root.querySelectorAll('[data-resource-create]').forEach((button) => button.addEventListener('click', (event) => {
        resetResourceForm();
        createTrigger = event.currentTarget;
        createDialog.showModal();
        resourceTitle.focus();
      }));
      createDialog.addEventListener('close', () => {
        createTrigger?.focus();
        createTrigger = null;
      });
      createForm.querySelector('[data-resource-cancel]').addEventListener('click', () => createDialog.close());
      /* 资料表单字段多，回车只应结束输入或确认下拉，不能隐式提交并关闭弹窗。
         文件选择器关闭时浏览器可能把回车补发到表单，因此只认保存按钮的显式点击/键盘激活。 */
      preventEnterSubmit(createForm);
      let saveRequested = false;
      resourceSubmit.addEventListener('click', () => {
        saveRequested = true;
        setTimeout(() => { saveRequested = false; }, 0);
      });
      root.querySelectorAll('[data-resource-edit]').forEach((button) => button.addEventListener('click', (event) => {
        runViewAction(async () => {
          const resource = await resourceService.get(button.closest('[data-resource-id]').dataset.resourceId);
          if (resource === undefined) throw new ValidationError('资料不存在，请刷新后重试。');
          openResourceForm(resource, event.currentTarget);
        }, { signal, onError });
      }));
      createForm.addEventListener('submit', (event) => {
        event.preventDefault();
        if (!saveRequested) return;
        const formMessage = createForm.querySelector('[data-resource-message]');
        formMessage.textContent = '';
        runViewAction(async () => {
          const selected = resourceType.value;
          const input = {
            title: resourceTitle.value,
            note: resourceNote.value,
          };
          try {
            if (editingResource !== null) {
              const changes = { ...input };
              if (selected === 'url') changes.url = resourceUrl.value;
              if (selected === 'snippet') changes.content = resourceContent.value;
              await resourceService.update(editingResource.id, changes, editingResource.revision);
            } else if (selected === 'url') {
              await resourceService.createUrl({ ...input, url: resourceUrl.value });
            } else if (selected === 'snippet') {
              await resourceService.createSnippet({ ...input, content: resourceContent.value });
            } else if (selected === 'file') {
              const file = resourceFile.files?.[0];
              if (file === undefined) throw new ValidationError('请选择本地文件');
              await resourceService.createFile({
                ...input,
                file,
                // Web 端不能只记路径，必须把文件本身保存为副本。
                saveCopy: referenceFiles ? createForm.querySelector('[data-resource-copy]').checked : true,
              });
            }
          } catch (error) {
            // 校验错误留在表单里，只让真正意外的失败冒泡到全局提示。
            if (error?.name === 'ValidationError') {
              formMessage.textContent = error.message;
              const focusTarget = error.message.includes('网页链接') || error.message.includes('url')
                ? resourceUrl
                : error.message.includes('片段') || error.message.includes('content')
                  ? resourceContent
                  : error.message.includes('文件') || error.message.includes('file')
                    ? resourceFile
                    : resourceTitle;
              focusTarget?.focus();
              return;
            }
            throw error;
          }
          createDialog.close();
          await this.render(signal);
        }, { signal, onError });
      });
      const associateDialog = root.querySelector('[data-resource-associate-dialog]');
      const associateLinked = associateDialog.querySelector('[data-resource-linked-list]');
      const associateSearch = associateDialog.querySelector('[data-resource-associate-search]');
      const associateSelect = associateDialog.querySelector('[data-resource-task-select]');
      const associateEmpty = associateDialog.querySelector('[data-resource-associate-empty]');
      const associateSubmit = associateDialog.querySelector('[data-resource-associate-submit]');
      const associateMessage = associateDialog.querySelector('[data-associate-message]');
      let associateTrigger = null;
      let linkedIds = [];
      let associateDirty = false;

      /* 关联对话框同时承担“查看并解除已有关系”：先列已关联任务，再从剩余任务中选择。
         搜索只过滤可选任务，不改变已关联列表。 */
      function renderAssociateState() {
        const keyword = associateSearch.value.trim().toLowerCase();
        const options = availableTasks.filter((task) => (
          !linkedIds.includes(task.id)
          && (keyword.length === 0 || task.title.toLowerCase().includes(keyword))
        ));
        associateSelect.innerHTML = options
          .map((task) => `<option value="${escapeHtml(task.id)}">${escapeHtml(task.title)}</option>`)
          .join('');
        associateEmpty.hidden = options.length > 0;
        associateSubmit.disabled = options.length === 0;
        const linked = linkedIds
          .map((taskId) => taskById.get(taskId))
          .filter((task) => task !== undefined);
        associateLinked.innerHTML = linked.length === 0
          ? '<p class="field-hint">还没有关联任务。</p>'
          : `<p class="field-hint">已关联 ${linked.length} 个任务</p><ul class="resource-associate__list">${linked
            .map((task) => `<li><button type="button" class="resource-associate__open" data-resource-task-open="${escapeHtml(task.id)}">${escapeHtml(task.title)}${task.trashedAt === null ? '' : '（已回收）'}</button><button type="button" class="button-text" data-resource-task-detach="${escapeHtml(task.id)}" aria-label="解除关联：${escapeHtml(task.title)}">解除</button></li>`)
            .join('')}</ul>`;
      }

      root.querySelectorAll('[data-resource-associate]').forEach((button) => button.addEventListener('click', (event) => {
        associateTrigger = event.currentTarget;
        associateDirty = false;
        associateMessage.textContent = '';
        const resourceId = button.closest('[data-resource-id]').dataset.resourceId;
        associateDialog.dataset.resourceId = resourceId;
        runViewAction(async () => {
          linkedIds = await resourceService.listTaskIds(resourceId);
          associateSearch.value = '';
          renderAssociateState();
          associateDialog.showModal();
          associateSearch.focus();
        }, { signal, onError });
      }));
      associateDialog.addEventListener('close', () => {
        const dirty = associateDirty;
        associateDirty = false;
        associateTrigger?.focus();
        if (dirty) runViewAction(() => this.render(signal), { signal, onError });
      });
      associateSearch.addEventListener('input', renderAssociateState);
      associateLinked.addEventListener('click', (event) => {
        const openTask = event.target.closest('[data-resource-task-open]');
        if (openTask !== null) {
          associateDialog.close();
          runViewAction(() => onEdit(openTask.dataset.resourceTaskOpen), { signal, onError });
          return;
        }
        const detach = event.target.closest('[data-resource-task-detach]');
        if (detach === null) return;
        runViewAction(async () => {
          await resourceService.detach(detach.dataset.resourceTaskDetach, associateDialog.dataset.resourceId);
          linkedIds = linkedIds.filter((taskId) => taskId !== detach.dataset.resourceTaskDetach);
          associateDirty = true;
          associateMessage.textContent = '已解除关联。';
          renderAssociateState();
        }, { signal, onError });
      });
      associateDialog.querySelector('[data-associate-cancel]').addEventListener('click', () => associateDialog.close());
      associateDialog.querySelector('[data-resource-associate-form]').addEventListener('submit', (event) => {
        event.preventDefault();
        associateMessage.textContent = '';
        runViewAction(async () => {
          const taskId = associateSelect.value;
          if (taskId.length === 0) return;
          try {
            await resourceService.attach(taskId, associateDialog.dataset.resourceId);
          } catch (error) {
            if (error?.name === 'ValidationError') {
              associateMessage.textContent = error.message;
              return;
            }
            throw error;
          }
          associateDirty = true;
          associateDialog.close();
        }, { signal, onError });
      });
      root.querySelectorAll('[data-resource-delete]').forEach((button) => button.addEventListener('click', () => {
        runViewAction(async () => {
          const card = button.closest('[data-resource-id]');
          const taskIds = await resourceService.listTaskIds(card.dataset.resourceId);
          const confirmed = await confirmAction({
            title: '删除资料？',
            message: taskIds.length > 0
              ? `该资料关联了 ${taskIds.length} 个任务，删除后会同时解除这些关联；已保存的文件副本也会被删除，且无法恢复。`
              : '已保存的文件副本也会被删除，且无法恢复。',
            confirmLabel: '删除资料',
          });
          if (!confirmed) return;
          // 关联不是删除的阻碍：用户已在确认框里看到会解除关联。
          await resourceService.remove(card.dataset.resourceId, { force: true });
          await this.render(signal);
        }, { signal, onError });
      }));
      root.querySelectorAll('[data-resource-download]').forEach((button) => button.addEventListener('click', () => {
        runViewAction(async () => {
          const resource = await resourceService.get(button.closest('[data-resource-id]').dataset.resourceId);
          if (!(resource?.blob instanceof Blob)) throw new Error('文件副本不可用，请重新选择文件。');
          const url = URL.createObjectURL(resource.blob);
          const link = document.createElement('a');
          link.href = url;
          link.download = resource.fileName;
          link.click();
          URL.revokeObjectURL(url);
        }, { signal, onError });
      }));
      root.querySelectorAll('[data-resource-relink]').forEach((button) => button.addEventListener('click', () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.addEventListener('change', () => {
          const file = input.files?.[0];
          if (file === undefined) return;
          runViewAction(async () => {
            await resourceService.replaceFile(
              button.closest('[data-resource-id]').dataset.resourceId,
              file,
              !referenceFiles,
            );
            await this.render(signal);
          }, { signal, onError });
        }, { once: true });
        input.click();
      }));
      updateCreateType();
    },
  };
}
