import { materializeTaskRelationships } from '../../../src/data/database.js';

export function toJson(value) {
  return JSON.parse(JSON.stringify(value));
}

export function taskToRow(task) {
  return {
    id: task.id,
    data: JSON.stringify(toJson(task)),
    tagIds: JSON.stringify(task.tagIds ?? []),
    scheduledDate: task.scheduledDate ?? null,
    lifecycle: task.lifecycle,
    completedAt: task.completedAt ?? null,
    createdAt: task.createdAt,
    categoryId: task.categoryId ?? null,
    trashedAt: task.trashedAt ?? null,
    parentId: task.parentId ?? null,
    seriesId: task.seriesId ?? null,
    occurrenceKey: task.occurrenceKey ?? null,
  };
}

export function taskFromRow(row) {
  return materializeTaskRelationships(JSON.parse(row.data));
}

export function eventToRow(event) {
  return { id: event.id, taskId: event.taskId, occurredAt: event.occurredAt, data: JSON.stringify(toJson(event)) };
}

export function eventFromRow(row) {
  return JSON.parse(row.data);
}

// node:sqlite 的唯一约束错误是普通 Error（code=ERR_SQLITE_ERROR），
// 这里统一成与其他仓储一致的 ConstraintError 名称。
export function asConstraintError(error, message = '数据已存在') {
  if (error?.code === 'ERR_SQLITE_ERROR' && /UNIQUE constraint failed/.test(error.message)) {
    const wrapped = new Error(message);
    wrapped.name = 'ConstraintError';
    return wrapped;
  }
  return error;
}
