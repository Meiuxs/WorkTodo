import { ConflictError, TransitionError, ValidationError } from '../domain/errors.js';

const BACKUP_PATH = '/api/v1/backup';
const EMPTY_RESPONSE_MESSAGE = '服务器返回了空响应';
const INVALID_RESPONSE_MESSAGE = '服务器返回了无法解析的响应';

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
 * 空体、HTML 错误页和损坏的 JSON 都归一为带上下文的 Error。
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

async function cancelBody(response) {
  // 丢弃未读取的 401 响应体，避免 keep-alive 连接被半消费的响应占住。
  if (typeof response?.body?.cancel === 'function') {
    try { await response.body.cancel(); } catch { /* 取消失败不影响重试 */ }
  }
}

/**
 * Web 端备份客户端：通过服务器的备份端点完成预览、导入、导出和清空。
 * 与 HTTP 仓储共用同一套配置缓存与 401 刷新重试策略。
 */
export function createHttpBackupService({ baseUrl, fetchImpl = fetch, getConfig }) {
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

  async function request(path, { method, body }, retried = false) {
    const currentConfig = config();
    const { token } = await currentConfig;
    const headers = { 'X-WorkTodo-Token': token };
    const init = { method, headers };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const response = await fetchImpl(`${baseUrl}${path}`, init);
    // 401 视为令牌过期：清空缓存配置后按原载荷重试一次。
    if (response?.status === 401 && !retried) {
      if (configPromise === currentConfig) configPromise = null;
      await cancelBody(response);
      return request(path, { method, body }, true);
    }
    return response;
  }

  async function post(action, payload) {
    const response = await request(`${BACKUP_PATH}/${action}`, { method: 'POST', body: payload });
    const body = await readBody(response);
    if (body?.ok !== true) throw rebuildError(body?.error);
    return body.result;
  }

  return {
    previewImport(text) {
      return post('preview', { text });
    },
    importBackup(text, mode) {
      return post('import', { text, mode });
    },
    clearAllData() {
      return post('clear', {});
    },
    async createBackup() {
      const response = await request(`${BACKUP_PATH}/export`, { method: 'GET' });
      const body = await readBody(response);
      const succeeded = response?.ok
        ?? (typeof response?.status === 'number' ? response.status >= 200 && response.status < 300 : true);
      if (!succeeded || body?.ok === false) throw rebuildError(body?.error);
      return body;
    },
    serializeBackup(snapshot) {
      return JSON.stringify(snapshot, null, 2);
    },
  };
}
