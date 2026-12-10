import { escapeHtml, runViewAction } from '../../shared/ui.js';
import { applyTheme, THEME_SETTINGS } from '../../shared/theme.js';
import { AI_AUTH_LABELS, AI_AUTH_MODES, AI_PRESETS, AI_PROTOCOLS, AI_PROTOCOL_LABELS, DEFAULT_AI_SYSTEM_PROMPT, normalizeAiConfig } from '../../services/ai-provider.js';

const INITIAL_STATE = Object.freeze({
  kind: 'idle',
  canConfirm: false,
  message: '选择一个 JSON 备份文件开始校验。',
  preview: null,
  text: null,
});

function clone(value) {
  return structuredClone(value);
}

export class DataManagementController {
  #backupService;
  #state = clone(INITIAL_STATE);

  constructor({ backupService }) {
    this.#backupService = backupService;
  }

  get state() {
    return clone(this.#state);
  }

  async selectFile(file) {
    this.#state = {
      kind: 'validating',
      canConfirm: false,
      message: '正在校验备份文件…',
      preview: null,
      text: null,
    };
    try {
      const text = await file.text();
      const preview = await this.#backupService.previewImport(text);
      this.#state = {
        kind: 'preview',
        canConfirm: true,
        message: `可以导入 ${preview.taskCount} 个任务、${preview.categoryCount} 个分类、${preview.eventCount} 条事件和 ${preview.resourceCount} 条资料。`,
        preview,
        text,
      };
      return this.#state;
    } catch (error) {
      this.#state = {
        kind: 'error',
        canConfirm: false,
        message: error?.name === 'ValidationError' ? error.message : '备份文件无法读取，请选择有效的 WorkTodo JSON 文件。',
        preview: null,
        text: null,
      };
      return this.#state;
    }
  }

  async confirm(mode) {
    if (this.#state.kind !== 'preview' || !this.#state.canConfirm) {
      throw new Error('当前没有可确认的导入预览');
    }
    const text = this.#state.text;
    this.#state = {
      ...this.#state,
      kind: 'importing',
      canConfirm: false,
      message: '正在导入并保存本地数据…',
    };
    try {
      const preview = await this.#backupService.importBackup(text, mode);
      this.#state = {
        kind: 'result',
        canConfirm: false,
        message: `导入完成：${preview.taskCount} 个任务、${preview.resourceCount} 条资料，${preview.conflicts.length} 项冲突已按较新版本处理。${preview.omittedFileCopies > 0 ? ` 有 ${preview.omittedFileCopies} 个文件副本未包含，需要重新选择文件。` : ''}`,
        preview,
        text: null,
      };
      return this.#state;
    } catch (error) {
      this.#state = {
        kind: 'error',
        canConfirm: false,
        message: error?.name === 'ValidationError' ? error.message : '导入没有完成，本机原有数据保持不变。',
        preview: null,
        text: null,
      };
      return this.#state;
    }
  }

  /* 清除是不可逆动作，结果复用同一套 state，由 #data-state 统一播报。
     kind 用 clearing 而不是 importing：清除不是导入，语义不同就不该互相借用。 */
  async clearAll() {
    this.#state = {
      kind: 'clearing',
      canConfirm: false,
      message: '正在清除本地数据…',
      preview: null,
      text: null,
    };
    try {
      await this.#backupService.clearAllData();
      this.#state = {
        kind: 'result',
        canConfirm: false,
        message: '已清除全部本地数据；主题等偏好设置已保留。',
        preview: null,
        text: null,
      };
    } catch (error) {
      this.#state = {
        kind: 'error',
        canConfirm: false,
        message: '清除没有完成，本机原有数据保持不变。',
        preview: null,
        text: null,
      };
    }
    return this.#state;
  }

  reset() {
    this.#state = clone(INITIAL_STATE);
  }
}

function categoryOptions(categories, selectedId = '') {
  return '<option value="">转为未设置分类</option>' + categories
    .filter((item) => item.id !== selectedId)
    .map((item) => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`)
    .join('');
}

/* 行操作图标：24×24 画布、2px 线宽、描边取 currentColor，深色主题自动跟随文字色。
   图标一律 aria-hidden，动作名称全部由按钮的 aria-label / title 承担（规范 §4.13）。 */
const ROW_ICON_PATHS = {
  rename: '<path d="M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"/>',
  delete: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>',
  save: '<path d="M20 6L9 17l-5-5"/>',
  cancel: '<path d="M18 6L6 18"/><path d="M6 6l12 12"/>',
};

function rowIcon(name) {
  return `<svg class="row-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ROW_ICON_PATHS[name]}</svg>`;
}

function categoryEmptyState() {
  return `<div class="empty-state">
      <p class="empty-state__title">还没有分类</p>
      <p class="empty-state__text">创建后可在任务编辑器中分配。</p>
    </div>`;
}

/* 只读行：名称靠左，重命名与删除两个图标靠右；删除是高危动作，固定排在行尾。 */
function categoryRow(item) {
  const id = escapeHtml(item.id);
  const name = escapeHtml(item.name);
  return `<div class="category-row" data-category-id="${id}">
    <span class="category-row__name">${name}</span>
    <span class="category-row__actions">
      <button type="button" class="icon-button icon-button--row" data-category-action="rename" aria-label="重命名分类：${name}" title="重命名分类">${rowIcon('rename')}</button>
      <button type="button" class="icon-button icon-button--row icon-button--row-danger" data-category-action="delete" aria-label="删除分类：${name}" title="删除分类">${rowIcon('delete')}</button>
    </span>
  </div>`;
}

/* 编辑行：名称原地换成输入框，Enter 保存、Esc 或 ✕ 取消，两个图标位置不变。 */
function categoryEditRow(item) {
  const id = escapeHtml(item.id);
  const name = escapeHtml(item.name);
  return `<form class="category-row category-row--editing" data-category-id="${id}">
    <label class="sr-only" for="rename-${id}">分类名称</label>
    <input id="rename-${id}" name="name" value="${name}" maxlength="100" required>
    <span class="category-row__actions">
      <button type="submit" class="icon-button icon-button--row" aria-label="保存分类名称" title="保存名称">${rowIcon('save')}</button>
      <button type="button" class="icon-button icon-button--row" data-category-action="cancel" aria-label="取消重命名" title="取消">${rowIcon('cancel')}</button>
    </span>
  </form>`;
}

function categoryRows(categories) {
  if (categories.length === 0) return categoryEmptyState();
  return categories.map((item) => categoryRow(item)).join('');
}

function snapshotTime(iso) {
  return new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' })
    .format(new Date(iso));
}

/* 预设按用途分组：云服务与本地/内网混在一个下拉里，用户找内网地址时要先读完全部选项。 */
function presetOptionsMarkup() {
  const groups = [];
  for (const preset of AI_PRESETS) {
    let group = groups.find((item) => item.label === preset.group);
    if (group === undefined) {
      group = { label: preset.group, items: [] };
      groups.push(group);
    }
    group.items.push(preset);
  }
  return groups.map((group) => `<optgroup label="${escapeHtml(group.label)}">${group.items
    .map((preset) => `<option value="${preset.id}">${escapeHtml(preset.label)}</option>`)
    .join('')}</optgroup>`).join('');
}

const AUTH_DEFAULTS = Object.freeze({
  bearer: Object.freeze({ header: 'Authorization', prefix: 'Bearer ' }),
  header: Object.freeze({ header: 'x-api-key', prefix: '' }),
  query: Object.freeze({ header: 'key', prefix: '' }),
  none: Object.freeze({ header: '', prefix: '' }),
});

function authDefaults(mode) {
  return AUTH_DEFAULTS[mode] ?? AUTH_DEFAULTS.bearer;
}

/* 额外请求头/参数只接受 JSON 对象：数组和标量会让请求体结构不可预测。 */
function parseJsonObject(text, label) {
  const raw = typeof text === 'string' ? text.trim() : '';
  if (raw.length === 0) return {};
  let value;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(`${label}必须是合法的 JSON 对象。`);
  }
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label}必须是 JSON 对象，例如 {"top_p":0.9}。`);
  }
  return value;
}

function aiStateText(config) {
  return config.enabled
    ? `已启用 · ${AI_PROTOCOL_LABELS[config.protocol] ?? AI_PROTOCOL_LABELS.openai}`
    : '未启用';
}

function snapshotRows(snapshots) {
  if (snapshots.length === 0) {
    return '<p class="field-hint">还没有本地快照；每天首次打开工作台会自动创建。</p>';
  }
  return `<ul class="snapshot-list">${snapshots.map((snapshot) => `<li class="snapshot-row">
    <div class="snapshot-row__body">
      <strong>${escapeHtml(snapshotTime(snapshot.createdAt))}</strong>
      <span>任务 ${snapshot.taskCount} · 资料 ${snapshot.resourceCount} · ${Math.max(1, Math.round(snapshot.size / 1024))} KB</span>
    </div>
    <button type="button" class="button-secondary" data-snapshot-restore="${escapeHtml(snapshot.id)}">恢复</button>
  </li>`).join('')}</ul>`;
}

export function createSettingsView({
  root,
  taskService,
  tagService,
  query,
  csvService,
  settingsRepository,
  backupService,
  snapshotService = null,
  onNotify = () => {},
  onDataChanged = async () => {},
  onError = () => {},
  capabilities = { welcome: false, serverData: false, settingsSections: ['appearance', 'reminders', 'ai', 'data', 'categories', 'tags', 'shortcuts', 'danger'] },
  confirmAction = async () => false,
  requestAiAccess = null,
  aiSummaryService = null,
}) {
  const dataController = new DataManagementController({ backupService });
  const sections = new Set(capabilities.settingsSections);
  let categories = [];
  let aiConfig = normalizeAiConfig();
  let clearAiKey = false;
  let hasAiKey = false;

  function dataStateMarkup(state) {
    if (state.kind === 'idle') return '';
    const preview = state.preview;
    return `<div class="data-state data-state--${state.kind}" role="status">
      <p>${escapeHtml(state.message)}</p>
      ${state.kind === 'preview' ? `<p class="data-preview">任务 ${preview.taskCount} · 分类 ${preview.categoryCount} · 事件 ${preview.eventCount} · 资料 ${preview.resourceCount} · 冲突 ${preview.conflicts.length}</p>${preview.omittedFileCopies > 0 ? `<p class="data-warning">有 ${preview.omittedFileCopies} 个文件副本不会包含在 JSON 备份中，导入后需要重新选择文件。</p>` : ''}` : ''}
      ${state.kind === 'preview' ? `<fieldset class="import-mode"><legend>选择导入方式</legend>
        <label><input type="radio" name="import-mode" value="merge" checked> 合并（冲突保留较新版本）</label>
        <label><input type="radio" name="import-mode" value="replace"> 覆盖（先建立本机恢复点）</label>
      </fieldset>
      <button type="button" id="confirm-import" ${state.canConfirm ? '' : 'disabled'}>确认导入</button>` : ''}
    </div>`;
  }

  function renderDataState(signal) {
    if (signal?.aborted) return;
    const region = root.querySelector('#data-state');
    if (region === null) return;
    region.innerHTML = dataStateMarkup(dataController.state);
    region.querySelector('#confirm-import')?.addEventListener('click', () => {
      const mode = root.querySelector('input[name="import-mode"]:checked')?.value ?? 'merge';
      const confirmation = root.querySelector('#import-confirm');
      const trigger = root.querySelector('#confirm-import');
      const preview = dataController.state.preview;
      const title = confirmation.querySelector('[data-import-confirm-title]');
      const message = confirmation.querySelector('[data-import-confirm-message]');
      const submit = confirmation.querySelector('[data-import-confirm-submit]');
      if (mode === 'replace') {
        title.textContent = '覆盖本机数据？';
        message.textContent = `覆盖前会建立本机恢复点；导入 ${preview.taskCount} 个任务、${preview.categoryCount} 个分类和 ${preview.resourceCount} 条资料后，当前数据将以备份文件为准。${preview.omittedFileCopies > 0 ? ` ${preview.omittedFileCopies} 个文件副本不会导入，之后需要重新选择文件。` : ''}`;
        submit.textContent = '确认覆盖并导入';
      } else {
        title.textContent = '合并到本机数据？';
        message.textContent = `将合并 ${preview.taskCount} 个任务、${preview.categoryCount} 个分类和 ${preview.resourceCount} 条资料；发现 ${preview.conflicts.length} 个冲突时保留较新版本。${preview.omittedFileCopies > 0 ? ` ${preview.omittedFileCopies} 个文件副本不会导入。` : ''}`;
        submit.textContent = '确认导入';
      }
      confirmation.showModal();
      confirmation.querySelector('[value="cancel"]')?.focus();
      confirmation.addEventListener('close', () => {
        trigger?.focus();
        if (confirmation.returnValue !== 'confirm') return;
        runViewAction(async () => {
          await dataController.confirm(mode);
          if (dataController.state.kind === 'result') await onDataChanged();
          if (signal?.aborted) return;
          renderDataState(signal);
        }, { signal, onError });
      }, { once: true });
    });
  }

  async function exportBackup(signal) {
    const backup = await backupService.createBackup();
    const contents = backupService.serializeBackup(backup);
    const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `worktodo-backup-${backup.exportedAt.slice(0, 10)}.json`;
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    if (!signal?.aborted) await render(signal);
  }

  async function exportCsv() {
    const [categories, tags, tasks] = await Promise.all([
      taskService.listCategories(),
      tagService.list(),
      query.all(),
    ]);
    const contents = csvService.createCsv({ tasks, categories, tags });
    const filename = `worktodo-tasks-${new Date().toISOString().slice(0, 10)}.csv`;
    csvService.exportDownload(contents, filename);
  }

  /* 分类的增删改只影响 .category-list 区域：重取数据后只重建这一块，
     不碰整个设置视图——否则主题选择、导入预览状态会被连带重置。 */
  async function renderCategoryList(signal) {
    categories = await taskService.listCategories();
    if (signal?.aborted) return;
    const list = root.querySelector('.category-list');
    if (list !== null) list.innerHTML = categoryRows(categories);
  }

  async function render(signal) {
    categories = await taskService.listCategories();
    if (signal?.aborted) return;
    const [metadataValue, settings, tags] = await Promise.all([
      settingsRepository.getMetadata(),
      settingsRepository.getSettings(),
      sections.has('tags') ? tagService.list() : Promise.resolve([]),
    ]);
    if (signal?.aborted) return;
    // 快照读取失败不能拖垮整个设置页：其他设置仍然要能打开。
    const snapshots = snapshotService === null ? [] : await snapshotService.list().catch(() => []);
    if (signal?.aborted) return;
    const metadata = metadataValue ?? {};
    const selectedTheme = THEME_SETTINGS.includes(settings?.theme) ? settings.theme : 'system';
    const dueReminders = settings?.dueReminders !== false;
    const morningBrief = settings?.morningBrief === true;
    aiConfig = normalizeAiConfig(settings?.aiSummary);
    hasAiKey = settings?.aiSummary?.hasApiKey === true || aiConfig.apiKey.length > 0;
    clearAiKey = false;
    const dataDescription = capabilities.serverData
      ? '数据保存在服务器数据目录；删除该目录会丢失数据。扩展与本工作台不自动同步。'
      : '扩展卸载会清除本地数据。重要工作请定期导出 JSON 备份。';
    const parts = [];
    if (sections.has('appearance')) {
      parts.push(`<section class="view-section view-section--panel" aria-labelledby="appearance-heading">
      <div class="section-heading">
        <div><h2 id="appearance-heading">外观</h2></div>
      </div>
      <label class="field theme-setting">主题
        <select data-theme-setting>
          <option value="system">跟随系统</option>
          <option value="light">浅色</option>
          <option value="dark">深色</option>
        </select>
      </label>
      <p class="field-hint">跟随系统时，WorkTodo 会随操作系统在浅色与深色之间切换。</p>
    </section>`);
    }
    if (sections.has('reminders')) {
      parts.push(`<section class="view-section view-section--panel" aria-labelledby="reminders-heading">
      <div class="section-heading">
        <div><h2 id="reminders-heading">提醒</h2><p>提醒在本机触发，不经过服务器，也不需要联网。</p></div>
      </div>
      <label class="check-field settings-toggle">
        <input type="checkbox" data-reminders-due ${dueReminders ? 'checked' : ''}>
        <span><strong>到期提醒</strong><small>任务到达截止时间时发送系统通知；通知被系统拦截时，工作台仍会标出“已过截止”。</small></span>
      </label>
      <label class="check-field settings-toggle">
        <input type="checkbox" data-reminders-brief ${morningBrief ? 'checked' : ''}>
        <span><strong>早间摘要</strong><small>每天第一次打开工作台时，提示今天有几项待办和最近的截止时间。</small></span>
      </label>
    </section>`);
    }
    if (sections.has('ai')) {
      const protocolOptions = AI_PROTOCOLS
        .map((protocol) => `<option value="${protocol}" ${aiConfig.protocol === protocol ? 'selected' : ''}>${AI_PROTOCOL_LABELS[protocol]}</option>`)
        .join('');
      const authOptions = AI_AUTH_MODES
        .map((mode) => `<option value="${mode}" ${aiConfig.authMode === mode ? 'selected' : ''}>${AI_AUTH_LABELS[mode]}</option>`)
        .join('');
      const authVisible = aiConfig.authMode !== 'none';
      const authNameLabel = aiConfig.authMode === 'query' ? '参数名' : '请求头名';
      parts.push(`<section class="view-section view-section--panel ai-settings" id="ai-settings" aria-labelledby="ai-heading">
      <div class="section-heading">
        <div><h2 id="ai-heading" tabindex="-1">AI 总结</h2><p>可选能力。支持 OpenAI 兼容、Anthropic、Gemini 与 Ollama，也可指向内网私有模型；WorkTodo 不内置模型，也不会自动发送数据。</p></div>
        <span class="ai-settings__state" data-ai-state>${aiStateText(aiConfig)}</span>
      </div>
      <label class="check-field settings-toggle">
        <input type="checkbox" data-ai-enabled ${aiConfig.enabled ? 'checked' : ''}>
        <span><strong>启用 AI 总结</strong><small>只有点击「生成 AI 总结」时才会联网；关闭后总结页只使用本地模板。</small></span>
      </label>
      <div class="ai-settings__form">
        <label class="field">服务预设<select data-ai-preset aria-label="服务预设"><option value="">选择预设自动填充</option>${presetOptionsMarkup()}</select></label>
        <label class="field">接口地址<input data-ai-base-url value="${escapeHtml(aiConfig.baseUrl)}" placeholder="https://api.openai.com/v1" spellcheck="false" inputmode="url"></label>
        <div class="field-grid">
          <label class="field">协议<select data-ai-protocol aria-label="AI 协议">${protocolOptions}</select></label>
          <label class="field">模型<input data-ai-model list="ai-model-options" value="${escapeHtml(aiConfig.model)}" placeholder="例如 gpt-4o-mini" spellcheck="false"><datalist id="ai-model-options" data-ai-models></datalist></label>
        </div>
        <div class="ai-settings__model-action">
          <button type="button" class="button-text" data-ai-fetch-models>获取模型列表</button>
          <span class="field-hint">先填写接口地址；获取时会先保存当前配置。</span>
        </div>
        <div class="field-grid">
          <label class="field">鉴权方式<select data-ai-auth-mode aria-label="鉴权方式">${authOptions}</select></label>
          <label class="field" data-ai-auth-name-field ${authVisible ? '' : 'hidden'}><span data-ai-auth-name-label>${authNameLabel}</span><input data-ai-auth-header value="${escapeHtml(aiConfig.authHeader)}" placeholder="例如 x-api-key" spellcheck="false"></label>
          <label class="field" data-ai-auth-prefix-field ${authVisible ? '' : 'hidden'}>值前缀<input data-ai-auth-prefix value="${escapeHtml(aiConfig.authPrefix)}" placeholder="例如 Bearer " spellcheck="false"></label>
        </div>
        <label class="field">API Key <span class="field-hint">留空表示保持已保存的 Key</span><input type="password" data-ai-key autocomplete="new-password" placeholder="${hasAiKey ? '已保存，留空保持不变' : '本地服务可留空'}"></label>
        <div class="ai-settings__key-actions"><button type="button" class="button-text" data-ai-clear-key ${hasAiKey ? '' : 'hidden'}>清除已保存的 Key</button></div>
        <details class="ai-settings__advanced">
          <summary>高级：生成参数与额外请求字段</summary>
          <div class="field-grid">
            <label class="field">超时（秒）<input data-ai-timeout type="number" min="5" max="300" step="1" value="${Math.round(aiConfig.timeoutMs / 1000)}"></label>
            <label class="field">温度<input data-ai-temperature type="number" min="0" max="2" step="0.1" value="${aiConfig.temperature}"></label>
            <label class="field">最大输出<input data-ai-max-tokens type="number" min="1" max="8000" step="1" value="${aiConfig.maxTokens}"></label>
          </div>
          <label class="field">额外请求头（JSON）<textarea data-ai-extra-headers rows="3" spellcheck="false" placeholder='{"X-Org-Id":"team-a"}'>${escapeHtml(JSON.stringify(aiConfig.extraHeaders, null, 2) === '{}' ? '' : JSON.stringify(aiConfig.extraHeaders, null, 2))}</textarea></label>
          <label class="field">额外请求参数（JSON）<textarea data-ai-extra-body rows="3" spellcheck="false" placeholder='{"top_p":0.9}'>${escapeHtml(JSON.stringify(aiConfig.extraBody, null, 2) === '{}' ? '' : JSON.stringify(aiConfig.extraBody, null, 2))}</textarea></label>
          <p class="field-hint">额外字段原样合并进请求；<code>stream</code> 始终为 false。自定义请求头会随设置保存在本机，不要在其中重复填写密钥。</p>
        </details>
        <details class="ai-settings__advanced">
          <summary>高级：自定义提示词</summary>
          <label class="field">系统提示词<textarea data-ai-prompt rows="5" maxlength="4000">${escapeHtml(aiConfig.systemPrompt)}</textarea></label>
          <button type="button" class="button-text" data-ai-prompt-reset>恢复默认提示词</button>
        </details>
        <p class="field-hint">${capabilities.serverData ? '配置保存在本机服务器数据目录；设置接口不返回明文 Key，生成时由服务器代理。' : 'API Key 只保存在本机扩展存储中；生成时直接请求你填写的地址。'}</p>
        <div class="ai-settings__actions">
          <button type="button" class="button-primary" data-ai-save>保存配置</button>
          <button type="button" class="button-secondary" data-ai-test>测试连接</button>
          <span class="ai-settings__message" data-ai-message role="status"></span>
        </div>
        <details class="ai-settings__help">
          <summary>隐私与配置示例</summary>
          <p>生成时只发送本期统计、完成清单标题和分类名，不发送任务描述、资料、文件或标签颜色。请求直接由你配置的服务处理。</p>
          <ul>
            <li>OpenAI 兼容（vLLM、LM Studio、One API、Xinference 等）：协议选 OpenAI 兼容，地址填到版本路径，例如 <code>http://10.0.0.8:8000/v1</code></li>
            <li>Anthropic：<code>https://api.anthropic.com/v1</code>，鉴权选自定义请求头 <code>x-api-key</code></li>
            <li>Gemini：<code>https://generativelanguage.googleapis.com/v1beta</code>，鉴权选查询参数 <code>key</code></li>
            <li>Ollama：协议选 Ollama，地址 <code>http://localhost:11434</code>，模型填本地已拉取的模型名</li>
          </ul>
        </details>
      </div>
    </section>`);
    }
    if (sections.has('data')) {
      parts.push(`<section class="view-section view-section--panel" aria-labelledby="data-management-heading">
      <div class="section-heading">
        <div><h2 id="data-management-heading">数据管理</h2><p>${dataDescription}</p></div>
        <span class="data-timestamp">最近导出：${metadata.lastExportedAt ? new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(metadata.lastExportedAt)) : '尚未导出'}</span>
      </div>
      <div class="data-actions" id="data-management">
        <button type="button" id="export-backup" class="button-primary">导出 JSON 备份</button>
        ${csvService !== null ? '<button type="button" id="export-csv" class="button-secondary">导出 CSV</button>' : ''}
        <label class="button-secondary file-picker">选择导入文件<input id="import-file" type="file" accept="application/json,.json"></label>
      </div>
      <div id="data-state"></div>
      ${snapshotService === null ? '' : `<div class="snapshot-block" id="snapshot-block">
        <div class="snapshot-block__head">
          <h3>本地快照</h3>
          <button type="button" id="create-snapshot" class="button-secondary">立即创建快照</button>
        </div>
        <p class="field-hint">每天首次打开工作台时自动保留一份，最多 7 份；快照保存在本机，恢复时会覆盖当前数据。</p>
        ${snapshotRows(snapshots)}
      </div>`}
      <dialog class="modal" id="import-confirm">
        <form method="dialog">
          <h2 data-import-confirm-title>确认导入？</h2>
          <p data-import-confirm-message></p>
          <div class="dialog-actions"><button value="cancel">取消</button><button class="button-danger" value="confirm" data-import-confirm-submit>确认导入</button></div>
        </form>
      </dialog>
    </section>`);
    }
    if (sections.has('categories')) {
      parts.push(`<section class="view-section view-section--panel" id="category-management" aria-labelledby="category-heading">
      <div class="section-heading">
        <div><h2 id="category-heading" tabindex="-1">分类</h2><p>删除分类时必须把任务迁移到未设置分类或其他分类，任务本身不会删除。</p></div>
      </div>
      <form id="create-category" class="category-create">
        <label class="sr-only" for="new-category">新分类名称</label>
        <input id="new-category" name="name" maxlength="100" placeholder="输入新分类名称……" required>
        <button type="submit" class="button-primary">创建分类</button>
      </form>
      <p class="form-message" id="category-message" role="alert"></p>
      <div class="category-list">${categoryRows(categories)}</div>
      <dialog class="modal" id="delete-category-dialog">
        <form method="dialog">
          <h2>删除分类</h2>
          <p>该分类下的任务会迁移到：</p>
          <label>迁移目标<select name="destination"></select></label>
          <p class="form-message" data-delete-message></p>
          <div class="dialog-actions"><button value="cancel">取消</button><button class="button-danger" value="confirm">删除并迁移</button></div>
        </form>
      </dialog>
    </section>`);
    }
    if (sections.has('tags')) {
      parts.push(`<section class="view-section view-section--panel" id="tag-management" aria-labelledby="tag-heading">
      <div class="section-heading"><div><h2 id="tag-heading">标签</h2><p>删除标签会把任务上的该标签移除，任务本身不会删除。</p></div></div>
      <form id="create-tag" class="category-create">
        <label class="sr-only" for="new-tag">新标签名称</label>
        <input id="new-tag" name="name" maxlength="100" placeholder="输入新标签名称……" required>
        <button type="submit" class="button-primary">创建标签</button>
      </form>
      <p class="form-message" id="tag-message" role="alert"></p>
      <ul class="tag-list">${tags.map((tag) => `<li><span>${escapeHtml(tag.name)}</span><button type="button" data-tag-delete="${escapeHtml(tag.id)}">删除</button></li>`).join('')}</ul>
    </section>`);
    }
    if (sections.has('shortcuts')) {
      parts.push(`<section class="view-section view-section--panel" aria-labelledby="shortcuts-heading">
      <div class="section-heading">
        <div><h2 id="shortcuts-heading">键盘快捷键</h2><p>焦点在输入框里时页面快捷键不生效；弹窗打开期间全局快捷键暂停。</p></div>
      </div>
      <table class="shortcuts-table" role="table">
        <caption class="sr-only">工作台键盘快捷键清单</caption>
        <tbody role="rowgroup">
          <tr role="row"><th scope="row" role="rowheader"><kbd class="kbd">T</kbd></th><td role="cell">回到今天</td></tr>
          <tr role="row"><th scope="row" role="rowheader"><kbd class="kbd">W</kbd></th><td role="cell">本周</td></tr>
          <tr role="row"><th scope="row" role="rowheader"><kbd class="kbd">M</kbd></th><td role="cell">月历</td></tr>
          <tr role="row"><th scope="row" role="rowheader"><kbd class="kbd">R</kbd></th><td role="cell">打开总结页</td></tr>
          <tr role="row"><th scope="row" role="rowheader"><kbd class="kbd">N</kbd></th><td role="cell">聚焦快速记录输入框</td></tr>
          <tr role="row"><th scope="row" role="rowheader"><kbd class="kbd">F</kbd></th><td role="cell">打开全部任务并聚焦搜索框</td></tr>
          <tr role="row"><th scope="row" role="rowheader"><kbd class="kbd">D</kbd></th><td role="cell">在任务行上：展开菜单并选中改期首项</td></tr>
          <tr role="row"><th scope="row" role="rowheader"><kbd class="kbd">P</kbd></th><td role="cell">在任务行上：循环优先级（无→低→中→高）</td></tr>
        </tbody>
      </table>
    </section>`);
    }
    /* 使用说明不属于"外观"：放在设置项末尾，需要时能找到，也不打乱主题这一项的心智。 */
    if (capabilities.welcome) {
      parts.push('<p class="settings-help settings-help--page"><span>需要快速回顾操作方法？</span> <a href="../welcome/index.html" target="_blank" rel="noopener">重新查看使用说明</a></p>');
    }
    if (sections.has('danger')) {
      parts.push(`<section class="view-section view-section--danger" aria-labelledby="danger-zone-heading">
      <div class="danger-zone">
        <div class="danger-zone__body">
          <h2 id="danger-zone-heading">危险区域</h2>
          <p>清除本机的全部任务、分类、标签、资料和工作记录，并清空回收站；主题等偏好设置会保留。清除后无法恢复，建议先导出 JSON 备份。</p>
        </div>
        <button type="button" id="clear-all-data" class="button-danger">清除所有数据</button>
      </div>
      <dialog class="modal" id="clear-all-dialog">
        <form method="dialog">
          <h2>清除所有数据？</h2>
          <p>会删除全部任务、分类、标签、资料、重复规则和工作记录，并清空回收站。主题等偏好设置会保留。</p>
          <p>清除后无法恢复，也不能撤销。建议先导出 JSON 备份。</p>
          <div class="dialog-actions"><button value="cancel">取消</button><button class="button-danger" value="confirm">清除所有数据</button></div>
        </form>
      </dialog>
    </section>`);
    }
    root.innerHTML = parts.join('');

    const themeSelect = root.querySelector('[data-theme-setting]');
    if (themeSelect !== null) {
      themeSelect.value = selectedTheme;
      themeSelect.addEventListener('change', () => {
        runViewAction(async () => {
          const current = await settingsRepository.getSettings() ?? {};
          const next = { ...current, theme: themeSelect.value };
          try {
            await settingsRepository.saveSettings(next);
          } catch (error) {
            themeSelect.value = THEME_SETTINGS.includes(current.theme) ? current.theme : 'system';
            throw error;
          }
          applyTheme(next.theme);
        }, { signal, onError });
      });
    }
    const reminderControls = [
      ['dueReminders', root.querySelector('[data-reminders-due]')],
      ['morningBrief', root.querySelector('[data-reminders-brief]')],
    ];
    for (const [key, control] of reminderControls) {
      control?.addEventListener('change', () => {
        runViewAction(async () => {
          const current = await settingsRepository.getSettings() ?? {};
          const next = { ...current, [key]: control.checked };
          try {
            await settingsRepository.saveSettings(next);
          } catch (error) {
            control.checked = !control.checked;
            throw error;
          }
          // 关闭到期提醒后要让后台立即清掉已排的闹钟，而不是等下一次任务变更。
          if (key === 'dueReminders' && typeof globalThis.chrome?.runtime?.sendMessage === 'function') {
            try { void globalThis.chrome.runtime.sendMessage({ type: 'REMINDERS_CHANGED' }); } catch { /* 预览环境没有后台 */ }
          }
        }, { signal, onError });
      });
    }
    const aiEnabled = root.querySelector('[data-ai-enabled]');
    const aiStateLabel = root.querySelector('[data-ai-state]');
    const aiMessage = root.querySelector('[data-ai-message]');
    const aiKeyInput = root.querySelector('[data-ai-key]');
    const aiClearKeyButton = root.querySelector('[data-ai-clear-key]');
    const aiSaveButton = root.querySelector('[data-ai-save]');
    const aiTestButton = root.querySelector('[data-ai-test]');
    const aiFetchModelsButton = root.querySelector('[data-ai-fetch-models]');
    const aiModelInput = root.querySelector('[data-ai-model]');
    const aiModelsDatalist = root.querySelector('[data-ai-models]');
    const aiProtocol = root.querySelector('[data-ai-protocol]');
    const aiAuthMode = root.querySelector('[data-ai-auth-mode]');
    const aiAuthNameField = root.querySelector('[data-ai-auth-name-field]');
    const aiAuthPrefixField = root.querySelector('[data-ai-auth-prefix-field]');
    const aiAuthNameLabel = root.querySelector('[data-ai-auth-name-label]');
    const aiAuthHeader = root.querySelector('[data-ai-auth-header]');
    const aiAuthPrefix = root.querySelector('[data-ai-auth-prefix]');
    const aiTimeout = root.querySelector('[data-ai-timeout]');
    const aiTemperature = root.querySelector('[data-ai-temperature]');
    const aiMaxTokens = root.querySelector('[data-ai-max-tokens]');
    const aiExtraHeaders = root.querySelector('[data-ai-extra-headers]');
    const aiExtraBody = root.querySelector('[data-ai-extra-body]');

    function setAiMessage(text, { error = false } = {}) {
      if (aiMessage === null) return;
      aiMessage.textContent = text;
      aiMessage.dataset.tone = error ? 'error' : 'ok';
    }

    /* 鉴权方式切换时同步字段名与默认值：query 模式叫“参数名”，其余叫“请求头名”。
       默认值只在用户主动切换方式/协议时写入，打开页面不会覆盖已保存的自定义值。 */
    function updateAuthFields({ applyDefaults = false } = {}) {
      const mode = aiAuthMode?.value ?? aiConfig.authMode;
      const visible = mode !== 'none';
      if (aiAuthNameField !== null) aiAuthNameField.hidden = !visible;
      if (aiAuthPrefixField !== null) aiAuthPrefixField.hidden = !visible;
      if (aiAuthNameLabel !== null) aiAuthNameLabel.textContent = mode === 'query' ? '参数名' : '请求头名';
      if (aiAuthHeader !== null) {
        aiAuthHeader.placeholder = mode === 'query' ? '例如 key' : '例如 x-api-key';
      }
      if (applyDefaults) {
        const defaults = authDefaults(mode);
        if (aiAuthHeader !== null) aiAuthHeader.value = defaults.header;
        if (aiAuthPrefix !== null) aiAuthPrefix.value = defaults.prefix;
      }
    }

    function readAiForm() {
      const typedKey = aiKeyInput?.value.trim() ?? '';
      const apiKey = typedKey.length > 0 ? typedKey : (clearAiKey ? '' : aiConfig.apiKey);
      const timeoutSeconds = Number(aiTimeout?.value);
      return normalizeAiConfig({
        enabled: aiEnabled?.checked === true,
        protocol: aiProtocol?.value,
        baseUrl: root.querySelector('[data-ai-base-url]')?.value ?? '',
        model: aiModelInput?.value ?? '',
        apiKey,
        authMode: aiAuthMode?.value,
        authHeader: aiAuthHeader?.value ?? '',
        authPrefix: aiAuthPrefix?.value ?? '',
        extraHeaders: parseJsonObject(aiExtraHeaders?.value, '额外请求头'),
        extraBody: parseJsonObject(aiExtraBody?.value, '额外请求参数'),
        timeoutMs: Number.isFinite(timeoutSeconds) ? timeoutSeconds * 1000 : undefined,
        temperature: Number(aiTemperature?.value),
        maxTokens: Number(aiMaxTokens?.value),
        systemPrompt: root.querySelector('[data-ai-prompt]')?.value ?? '',
      });
    }

    async function persistAiConfig({ forTest = false, requireModel = true } = {}) {
      let next;
      try {
        next = readAiForm();
      } catch (error) {
        setAiMessage(error?.message || '配置格式不正确，请检查后重试。', { error: true });
        return null;
      }
      if (next.baseUrl.length === 0 || (requireModel && next.model.length === 0)) {
        setAiMessage(requireModel ? '请先填写接口地址和模型。' : '请先填写接口地址。', { error: true });
        return null;
      }
      if ((next.enabled || forTest || !requireModel) && typeof requestAiAccess === 'function') {
        const granted = await requestAiAccess(next.baseUrl);
        if (granted !== true) {
          setAiMessage('没有获得访问该地址的权限。请重新点击保存，并在浏览器提示中允许。', { error: true });
          return null;
        }
      }
      const current = await settingsRepository.getSettings() ?? {};
      const payload = { ...next };
      /* Web 端读回的配置不带明文 Key；明确清除时由服务器按这个一次性标记处理。 */
      if (capabilities.serverData && clearAiKey) payload.clearApiKey = true;
      const keyWillBeStored = payload.apiKey.length > 0 || (hasAiKey && clearAiKey !== true);
      await settingsRepository.saveSettings({ ...current, aiSummary: payload });
      aiConfig = next;
      hasAiKey = keyWillBeStored;
      clearAiKey = false;
      if (aiKeyInput !== null) {
        aiKeyInput.value = '';
        aiKeyInput.placeholder = hasAiKey ? '已保存，留空保持不变' : '本地服务可留空';
      }
      if (aiClearKeyButton !== null) aiClearKeyButton.hidden = hasAiKey !== true;
      if (aiStateLabel !== null) aiStateLabel.textContent = aiStateText(next);
      setAiMessage('已保存。');
      return next;
    }

    function runAiAction(action) {
      runViewAction(async () => {
        try {
          await action();
        } catch (error) {
          if (signal?.aborted) return;
          setAiMessage(error?.message || '操作没有完成，请重试。', { error: true });
        }
      }, { signal, onError });
    }

    aiEnabled?.addEventListener('change', () => {
      if (aiStateLabel !== null) {
        aiStateLabel.textContent = aiStateText({
          ...aiConfig,
          enabled: aiEnabled.checked,
          protocol: aiProtocol?.value ?? aiConfig.protocol,
        });
      }
      setAiMessage('记得点击「保存配置」让开关生效。');
    });

    aiProtocol?.addEventListener('change', () => {
      updateAuthFields({ applyDefaults: true });
      if (aiModelsDatalist !== null) aiModelsDatalist.innerHTML = '';
      const label = AI_PROTOCOL_LABELS[aiProtocol.value] ?? aiProtocol.value;
      setAiMessage(`已切换为 ${label}，请检查接口地址、模型和鉴权方式。`);
    });

    aiAuthMode?.addEventListener('change', () => {
      updateAuthFields({ applyDefaults: true });
      setAiMessage(aiAuthMode.value === 'none'
        ? '当前不会发送鉴权信息，适合本地或已信任的内网服务。'
        : '已填入该鉴权方式的默认字段，可按服务要求修改。');
    });

    root.querySelector('[data-ai-preset]')?.addEventListener('change', (event) => {
      const preset = AI_PRESETS.find((item) => item.id === event.target.value);
      event.target.value = '';
      if (preset === undefined) return;
      const baseUrl = root.querySelector('[data-ai-base-url]');
      if (aiProtocol !== null) aiProtocol.value = preset.protocol;
      if (baseUrl !== null) baseUrl.value = preset.baseUrl;
      if (aiModelInput !== null) aiModelInput.value = preset.model;
      if (aiAuthMode !== null) aiAuthMode.value = preset.authMode;
      if (aiAuthHeader !== null) aiAuthHeader.value = preset.authHeader;
      if (aiAuthPrefix !== null) aiAuthPrefix.value = preset.authPrefix;
      if (aiModelsDatalist !== null) aiModelsDatalist.innerHTML = '';
      updateAuthFields();
      if (preset.id === 'custom') {
        setAiMessage('已切换为自定义配置，请填写接口地址和模型。');
        return;
      }
      setAiMessage(preset.model.length > 0
        ? `已填入 ${preset.label} 的协议、地址、模型和鉴权方式，请补充 API Key 后保存。`
        : `已填入 ${preset.label} 的地址和鉴权方式，请填写模型名称后保存。`);
    });

    aiFetchModelsButton?.addEventListener('click', () => {
      runAiAction(async () => {
        aiFetchModelsButton.disabled = true;
        setAiMessage('正在获取模型列表…');
        try {
          const next = await persistAiConfig({ requireModel: false });
          if (next === null) return;
          if (aiSummaryService === null) throw new Error('当前环境不支持获取模型列表。');
          const models = await aiSummaryService.listModels({ config: next });
          if (aiModelsDatalist !== null) {
            aiModelsDatalist.innerHTML = models
              .map((model) => `<option value="${escapeHtml(model)}"></option>`)
              .join('');
          }
          if (aiModelInput !== null && aiModelInput.value.trim().length === 0 && models.length > 0) {
            aiModelInput.value = models[0];
          }
          setAiMessage(`已获取 ${models.length} 个模型，可从模型输入框选择。`);
        } finally {
          aiFetchModelsButton.disabled = false;
        }
      });
    });

    aiClearKeyButton?.addEventListener('click', () => {
      clearAiKey = true;
      if (aiKeyInput !== null) {
        aiKeyInput.value = '';
        aiKeyInput.placeholder = '保存后将清除已保存的 Key';
      }
      aiClearKeyButton.hidden = true;
      setAiMessage('保存后会清除已保存的 Key。');
    });

    root.querySelector('[data-ai-prompt-reset]')?.addEventListener('click', () => {
      const prompt = root.querySelector('[data-ai-prompt]');
      if (prompt !== null) prompt.value = DEFAULT_AI_SYSTEM_PROMPT;
    });

    aiSaveButton?.addEventListener('click', () => {
      runAiAction(async () => {
        aiSaveButton.disabled = true;
        try {
          await persistAiConfig();
        } finally {
          aiSaveButton.disabled = false;
        }
      });
    });

    aiTestButton?.addEventListener('click', () => {
      runAiAction(async () => {
        aiTestButton.disabled = true;
        setAiMessage('正在连接 AI 服务…');
        try {
          const next = await persistAiConfig({ forTest: true });
          if (next === null) return;
          if (aiSummaryService === null) throw new Error('当前环境不支持测试连接。');
          const result = await aiSummaryService.test({ config: next });
          const protocolLabel = AI_PROTOCOL_LABELS[next.protocol] ?? next.protocol;
          setAiMessage(result.text.length > 0
            ? `${protocolLabel} 连接成功：${result.text.slice(0, 40)}`
            : `${protocolLabel} 连接成功。`);
        } finally {
          aiTestButton.disabled = false;
        }
      });
    });

    renderDataState(signal);
    root.querySelector('#export-backup')?.addEventListener('click', () => {
      runViewAction(() => exportBackup(signal), { signal, onError });
    });
    root.querySelector('#export-csv')?.addEventListener('click', () => {
      runViewAction(() => exportCsv(), { signal, onError });
    });
    if (snapshotService !== null) {
      root.querySelector('#create-snapshot')?.addEventListener('click', () => {
        runViewAction(async () => {
          await snapshotService.create();
          onNotify('已创建本地快照');
          if (!signal?.aborted) await render(signal);
        }, { signal, onError });
      });
      root.querySelectorAll('[data-snapshot-restore]').forEach((button) => {
        button.addEventListener('click', () => {
          runViewAction(async () => {
            const snapshot = snapshots.find((item) => item.id === button.dataset.snapshotRestore);
            if (snapshot === undefined) return;
            const confirmed = await confirmAction({
              title: '恢复这份本地快照？',
              message: `当前任务、资料和设置会被 ${snapshotTime(snapshot.createdAt)} 的快照覆盖；恢复前请确认这段时间的修改不再需要。`,
              confirmLabel: '恢复快照',
            });
            if (!confirmed) return;
            await snapshotService.restore(snapshot.id);
            onNotify('已恢复本地快照');
            await onDataChanged();
          }, { signal, onError });
        });
      });
    }
    root.querySelector('#import-file')?.addEventListener('change', (event) => {
      const file = event.target.files?.[0];
      if (file === undefined) return;
      runViewAction(async () => {
        await dataController.selectFile(file);
        if (signal?.aborted) return;
        renderDataState(signal);
        event.target.value = '';
      }, { signal, onError });
    });
    const clearDialog = root.querySelector('#clear-all-dialog');
    const clearTrigger = root.querySelector('#clear-all-data');
    clearTrigger?.addEventListener('click', () => {
      clearDialog.showModal();
      // 规范 §4.5：默认焦点落在安全动作上。
      clearDialog.querySelector('[value="cancel"]')?.focus();
    });
    clearDialog?.addEventListener('close', () => {
      // 规范 §4.5：关框后焦点回到触发它的控件。
      clearTrigger.focus();
      if (clearDialog.returnValue !== 'confirm') return;
      runViewAction(async () => {
        await dataController.clearAll();
        if (dataController.state.kind === 'result') {
          // 成功会整页重渲染，新的 #data-state 会读到 result 状态；
          // 但它也换掉了设置页 DOM，焦点会落回 body，所以要把焦点还给清空后的同名按钮。
          // 注意这里刻意不复用 signal——重渲染已经把它中止了。
          await onDataChanged();
          root.querySelector('#clear-all-data')?.focus();
          return;
        }
        // 失败不触发重渲染，必须在这里就地播报 error。
        if (signal?.aborted) return;
        renderDataState(signal);
      }, { signal, onError });
    });

    if (sections.has('categories')) {
      root.querySelector('#create-category').addEventListener('submit', (event) => {
        event.preventDefault();
        const input = event.currentTarget.elements.namedItem('name');
        runViewAction(async () => {
          try {
            await taskService.createCategory(input.value);
            await onDataChanged();
            if (!signal?.aborted) await render(signal);
          } catch (error) {
            if (signal?.aborted) return;
            root.querySelector('#category-message').textContent = error.message;
            input.focus();
          }
        }, { signal, onError });
      });

      const deleteDialog = root.querySelector('#delete-category-dialog');
      const list = root.querySelector('.category-list');
      const categoryMessage = root.querySelector('#category-message');

      /* 增删改后 .category-list 会整段重建，旧节点已经不在文档里；
         焦点目标只能按分类 id 现取，取不到就退回创建输入框，不丢到 body。 */
      function focusRowAction(categoryId, action) {
        if (signal?.aborted) return;
        const row = root.querySelector(`.category-list [data-category-id="${CSS.escape(categoryId)}"]`);
        const target = row?.querySelector(`[data-category-action="${action}"]`);
        (target ?? row ?? root.querySelector('#new-category'))?.focus();
      }

      function startRename(row) {
        const name = row.querySelector('.category-row__name').textContent;
        row.outerHTML = categoryEditRow({ id: row.dataset.categoryId, name });
        const input = root.querySelector('.category-row--editing input');
        input?.focus();
        input?.select();
      }

      function openDeleteDialog(categoryId) {
        deleteDialog.dataset.categoryId = categoryId;
        deleteDialog.querySelector('select').innerHTML = categoryOptions(categories, categoryId);
        deleteDialog.querySelector('[data-delete-message]').textContent = '';
        deleteDialog.showModal();
        // 规范 §4.5：默认焦点落在安全动作上。
        deleteDialog.querySelector('[value="cancel"]')?.focus();
      }

      deleteDialog.addEventListener('close', () => {
        const categoryId = deleteDialog.dataset.categoryId;
        if (deleteDialog.returnValue !== 'confirm') {
          focusRowAction(categoryId, 'delete');
          return;
        }
        runViewAction(async () => {
          try {
            const destination = deleteDialog.querySelector('select').value || null;
            await taskService.deleteCategory(categoryId, destination);
            await renderCategoryList(signal);
            if (signal?.aborted) return;
            // 删掉的可能就是最后一个分类：没有分类时焦点回到创建输入框。
            const nextRow = root.querySelector('.category-list [data-category-id]');
            if (nextRow === null) root.querySelector('#new-category')?.focus();
            else focusRowAction(nextRow.dataset.categoryId, 'rename');
          } catch (error) {
            if (signal?.aborted) return;
            deleteDialog.querySelector('[data-delete-message]').textContent = error.message;
            requestAnimationFrame(() => deleteDialog.showModal());
          }
        }, { signal, onError });
      });

      list.addEventListener('click', (event) => {
        const button = event.target.closest('[data-category-action]');
        if (button === null) return;
        const row = button.closest('[data-category-id]');
        const categoryId = row.dataset.categoryId;
        const action = button.dataset.categoryAction;
        if (action === 'rename') {
          categoryMessage.textContent = '';
          startRename(row);
          return;
        }
        // 取消：重取数据重画这一行就是"回到只读"，不需要另存临时值。
        if (action === 'cancel') {
          runViewAction(async () => {
            await renderCategoryList(signal);
            focusRowAction(categoryId, 'rename');
          }, { signal, onError });
          return;
        }
        categoryMessage.textContent = '';
        openDeleteDialog(categoryId);
      });

      list.addEventListener('submit', (event) => {
        const form = event.target.closest('.category-row--editing');
        if (form === null) return;
        event.preventDefault();
        const input = form.elements.namedItem('name');
        const categoryId = form.dataset.categoryId;
        runViewAction(async () => {
          try {
            await taskService.renameCategory(categoryId, input.value);
            await renderCategoryList(signal);
            focusRowAction(categoryId, 'rename');
          } catch (error) {
            if (signal?.aborted) return;
            categoryMessage.textContent = error.message;
            input.focus();
          }
        }, { signal, onError });
      });

      list.addEventListener('keydown', (event) => {
        if (event.key !== 'Escape') return;
        const form = event.target.closest?.('.category-row--editing');
        if (form == null) return;
        const categoryId = form.dataset.categoryId;
        runViewAction(async () => {
          await renderCategoryList(signal);
          focusRowAction(categoryId, 'rename');
        }, { signal, onError });
      });
    }

    root.querySelector('#create-tag')?.addEventListener('submit', (event) => {
      event.preventDefault();
      runViewAction(async () => {
        const input = root.querySelector('#new-tag');
        await tagService.create(input.value);
        input.value = '';
        await render(signal);
      }, { signal, onError });
    });

    root.querySelector('.tag-list')?.addEventListener('click', (event) => {
      const id = event.target.closest('[data-tag-delete]')?.dataset.tagDelete;
      if (id === undefined) return;
      runViewAction(async () => {
        const ok = await confirmAction({
          title: '删除标签？',
          message: '任务上的这个标签会被移除，任务本身不会删除。',
          confirmLabel: '删除标签',
        });
        if (!ok) return;
        await tagService.deleteAndDetach(id);
        await render(signal);
      }, { signal, onError });
    });
  }

  return { render };
}
