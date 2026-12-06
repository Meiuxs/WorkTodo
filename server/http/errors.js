const MAP = {
  ValidationError: ['VALIDATION', 400],
  TransitionError: ['TRANSITION', 400],
  ConstraintError: ['CONSTRAINT', 409],
  ConflictError: ['CONFLICT', 409],
  TypeError: ['VALIDATION', 400],
  BusyError: ['BUSY', 503],
  AiError: ['AI', 502],
  ConcurrentTransactionError: ['CONFLICT', 409],
};

// 这些错误对外的文案是安全契约的一部分，不能把内部实现细节透给客户端。
const MESSAGES = {
  BusyError: '数据库正忙，请稍后重试',
  ConcurrentTransactionError: '并发写入冲突，请重试',
};

export function toHttpError(error) {
  if (error?.status === 413) {
    return {
      status: 413,
      body: { ok: false, error: { name: 'PayloadTooLarge', code: 'TOO_LARGE', message: '请求体过大' } },
    };
  }
  const [code, status] = MAP[error?.name] ?? ['INTERNAL', 500];
  return {
    status,
    body: {
      ok: false,
      error: {
        name: error?.name ?? 'Error',
        code,
        message: status === 500 ? '服务器内部错误' : (MESSAGES[error?.name] ?? error?.message ?? '请求失败'),
        taskId: error?.taskId,
        entityId: error?.entityId ?? error?.taskId,
        entityType: error?.entityType,
      },
    },
  };
}
