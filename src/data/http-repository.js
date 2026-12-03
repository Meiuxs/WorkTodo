import { ConflictError, TransitionError, ValidationError } from '../domain/errors.js';
import { NULLABLE_METHODS, VOID_METHODS } from './contracts.js';

const COMMAND_PATH = '/api/v1/data';
const EMPTY_RESPONSE_MESSAGE = '服务器返回了空响应';
const INVALID_RESPONSE_MESSAGE = '服务器返回了无法解析的响应';

function trimArgs(args) {
  let end = args.length;
  while (end > 0 && args[end - 1] === undefined) end -= 1;
  return args.slice(0, end);
}

function toBase64(buffer) {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

async function encodeBlob(blob) {
  if (!(blob instanceof Blob)) return blob;
  return {
    __worktodoBlob: true,
    mimeType: blob.type,
    base64: toBase64(await blob.arrayBuffer()),
  };
}

function decodeBlob(value) {
  if (value?.__worktodoBlob !== true) return value;
  return new Blob([fromBase64(value.base64)], { type: value.mimeType });
}

function rebuildError(error) {
  const message = error?.message ?? '请求失败';
  if (error?.name === 'ConflictError') {
    const entityId = error.entityId ?? error.taskId ?? '';
    const conflict = new ConflictError(entityId);
    conflict.entityId = entityId;
    return conflict;
  }
  if (error?.name === 'TransitionError') return new TransitionError(message);
  if (error?.name === 'ValidationError') return new ValidationError(message);
  const next = new Error(message);
  next.name = error?.name ?? 'Error';
  return next;
}

/**
 * 读取响应体。真实 fetch Response 有 text()，测试替身可能只有 json()。
 * 空体、HTML 错误页和损坏的 JSON 都归一为带上下文的 Error，
 * 避免向调用方抛出裸 SyntaxError 或静默返回 undefined。
 */
async function readBody(response) {
  const status = response?.status ?? '未知';
  if (typeof response?.text === 'function') {
    let text;
    try {
      text = await response.text();
    } catch {
      throw new Error(`${INVALID_RESPONSE_MESSAGE}（HTTP ${status}）`);
    }
    if (typeof text !== 'string' || text.trim().length === 0) {
      throw new Error(`${EMPTY_RESPONSE_MESSAGE}（HTTP ${status}）`);
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new Error(`${INVALID_RESPONSE_MESSAGE}（HTTP ${status}）`);
    }
  }
  if (typeof response?.json === 'function') {
    try {
      return await response.json();
    } catch {
      throw new Error(`${INVALID_RESPONSE_MESSAGE}（HTTP ${status}）`);
    }
  }
  throw new Error(`${EMPTY_RESPONSE_MESSAGE}（HTTP ${status}）`);
}

export function createHttpRepositories({ baseUrl, fetchImpl = fetch, getConfig }) {
  let configPromise = null;
  const config = () => {
    if (configPromise === null) {
      // 失败不缓存：reject 后清空，下一次调用重新尝试 getConfig（服务器重启后可恢复）。
      const pending = Promise.resolve()
        .then(() => getConfig())
        .catch((error) => {
          if (configPromise === pending) configPromise = null;
          throw error;
        });
      configPromise = pending;
    }
    return configPromise;
  };

  async function send(payload, retried = false) {
    const currentConfig = config();
    const { token } = await currentConfig;
    const response = await fetchImpl(`${baseUrl}${COMMAND_PATH}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-WorkTodo-Token': token },
      body: JSON.stringify(payload),
    });
    // 401 视为令牌过期：清空缓存配置后按原载荷重试一次。
    // 并发请求都拿到 401 时，只让第一个请求刷新配置，其余请求复用共享的刷新结果。
    if (response?.status === 401 && !retried) {
      if (configPromise === currentConfig) configPromise = null;
      // 丢弃未读取的响应体，避免 keep-alive 连接被半消费的响应占住。
      if (typeof response?.body?.cancel === 'function') {
        try { await response.body.cancel(); } catch { /* 取消失败不影响重试 */ }
      }
      return send(payload, true);
    }
    const body = await readBody(response);
    if (body?.ok !== true) throw rebuildError(body?.error);
    return body.result;
  }

  function method(repo, name, transformArgs = (args) => args, transformResult = (value) => value) {
    return async (...args) => {
      const key = `${repo}.${name}`;
      const transformedArgs = await transformArgs(args);
      const result = await send({ repo, method: name, args: trimArgs(transformedArgs) });
      const normalized = result === null && (NULLABLE_METHODS.has(key) || VOID_METHODS.has(key)) ? undefined : result;
      return transformResult(normalized);
    };
  }

  const resources = {
    create: method(
      'resources',
      'create',
      async ([resource]) => [{ ...resource, blob: await encodeBlob(resource.blob) }],
      (result) => ({ ...result, blob: decodeBlob(result.blob) }),
    ),
    update: method(
      'resources',
      'update',
      async ([resource, revision]) => [{ ...resource, blob: await encodeBlob(resource.blob) }, revision],
      (result) => ({ ...result, blob: decodeBlob(result.blob) }),
    ),
    get: method(
      'resources',
      'get',
      (args) => args,
      (result) => (result === undefined ? undefined : { ...result, blob: decodeBlob(result.blob) }),
    ),
    list: method('resources', 'list'),
    attachTask: method('resources', 'attachTask'),
    detachTask: method('resources', 'detachTask'),
    listForTask: method(
      'resources',
      'listForTask',
      (args) => args,
      (result) => (Array.isArray(result)
        ? result.map((item) => ({ ...item, blob: decodeBlob(item.blob) }))
        : result),
    ),
    listTaskIds: method('resources', 'listTaskIds'),
    countsForTasks: method('resources', 'countsForTasks'),
    delete: method('resources', 'delete'),
  };

  const tasks = Object.fromEntries([
    'create', 'findByOccurrenceKey', 'createIfOccurrenceAbsent', 'get', 'update', 'list',
    'listTrashed', 'permanentlyDelete', 'deleteCreated', 'listScheduled', 'listCompleted',
    'listCreated', 'listByLifecycle', 'listByParent', 'listEventsByOccurredAt', 'getMany',
    'search', 'createCategory', 'getCategory', 'listCategories', 'updateCategory',
  ].map((name) => [name, method('tasks', name)]));
  tasks.deleteCategoryAndMoveTasks = method(
    'tasks',
    'deleteCategoryAndMoveTasks',
    ([categoryId, destinationId, options = {}]) => [categoryId, destinationId, { updatedAt: options.updatedAt }],
  );

  const tags = Object.fromEntries(['create', 'get', 'list', 'update'].map((name) => [name, method('tags', name)]));
  tags.deleteAndDetach = method(
    'tags',
    'deleteAndDetach',
    ([id, options = {}]) => [id, { updatedAt: options.updatedAt }],
  );

  return {
    tasks,
    tags,
    templates: Object.fromEntries([
      'createWithTask', 'get', 'list', 'update',
    ].map((name) => [name, method('templates', name)])),
    resources,
    settings: Object.fromEntries([
      'getSettings', 'saveSettings', 'getMetadata', 'saveMetadata',
    ].map((name) => [name, method('settings', name)])),
  };
}
