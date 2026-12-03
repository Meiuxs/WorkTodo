import { ConflictError, ValidationError } from '../../../src/domain/errors.js';
import { createTaskEvent } from '../../../src/domain/task-event.js';
import { validateTask } from '../../../src/domain/task.js';
import { createSearchIndexRecord, normalizeSearchQuery, normalizeSearchText, querySearchGrams } from '../../../src/data/search-index.js';
import { withTransaction } from './connection.js';
import { eventFromRow, eventToRow, taskFromRow, taskToRow, asConstraintError } from './mappers.js';

function clone(value) { return structuredClone(value); }

function assertRevision(value) {
  if (!Number.isInteger(value) || value < 0) throw new ValidationError('expectedRevision 必须是非负整数');
}

// 与 IndexedDB 适配器的 prepareEvent 保持一致：先校验事件字段，再校验归属，
// 这样 SQLite 与浏览器端对同一输入给出相同的 ValidationError。
function prepareEvent(taskId, event) {
  const copy = createTaskEvent(event);
  if (copy.taskId !== taskId) {
    throw new ValidationError('event.taskId 必须与任务一致');
  }
  return copy;
}

function matchesCriteria(task, criteria = {}) {
  return Object.entries(criteria).every(([field, value]) => task[field] === value);
}

export class SqliteTaskRepository {
  #connection;

  constructor({ connection }) { this.#connection = connection; }

  #rows(sql, params = []) { return this.#connection.db.prepare(sql).all(...params); }
  #one(sql, params = []) { return this.#connection.db.prepare(sql).get(...params); }

  async create(task, event) {
    validateTask(task);
    const eventToSave = prepareEvent(task.id, event);
    return withTransaction(this.#connection, async () => {
      const row = taskToRow(task);
      try {
        this.#connection.db.prepare(`INSERT INTO tasks
          (id, data, tagIds, scheduledDate, lifecycle, completedAt, createdAt, categoryId, trashedAt, parentId, seriesId, occurrenceKey)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          row.id, row.data, row.tagIds, row.scheduledDate, row.lifecycle, row.completedAt,
          row.createdAt, row.categoryId, row.trashedAt, row.parentId, row.seriesId, row.occurrenceKey,
        );
      } catch (error) {
        throw asConstraintError(error, `任务 ${task.id} 已存在`);
      }
      const eventRow = eventToRow(eventToSave);
      try {
        this.#connection.db.prepare('INSERT INTO events (id, taskId, occurredAt, data) VALUES (?, ?, ?, ?)')
          .run(eventRow.id, eventRow.taskId, eventRow.occurredAt, eventRow.data);
      } catch (error) {
        throw asConstraintError(error, `事件 ${eventToSave.id} 已存在`);
      }
      this.#replaceSearch(task);
      return clone(task);
    });
  }

  async findByOccurrenceKey(occurrenceKey) {
    if (occurrenceKey === null || occurrenceKey === undefined) return undefined;
    const row = this.#one('SELECT data FROM tasks WHERE occurrenceKey = ?', [occurrenceKey]);
    return row === undefined ? undefined : clone(taskFromRow(row));
  }

  async createIfOccurrenceAbsent(task, event) {
    const existing = await this.findByOccurrenceKey(task.occurrenceKey);
    if (existing !== undefined) return { created: false, task: existing };
    try {
      return { created: true, task: await this.create(task, event) };
    } catch (error) {
      if (error?.name !== 'ConstraintError') throw error;
      const fallback = await this.findByOccurrenceKey(task.occurrenceKey);
      if (fallback === undefined) throw error;
      return { created: false, task: fallback };
    }
  }

  async get(id) {
    const row = this.#one('SELECT data FROM tasks WHERE id = ?', [id]);
    return row === undefined ? undefined : clone(taskFromRow(row));
  }

  async update(task, expectedRevision, event) {
    assertRevision(expectedRevision);
    validateTask(task);
    const eventToSave = prepareEvent(task.id, event);
    return withTransaction(this.#connection, async () => {
      const current = this.#one('SELECT data FROM tasks WHERE id = ?', [task.id]);
      if (current === undefined || JSON.parse(current.data).revision !== expectedRevision) {
        throw new ConflictError(task.id);
      }
      const next = { ...task, revision: expectedRevision + 1 };
      validateTask(next);
      const row = taskToRow(next);
      try {
        this.#connection.db.prepare(`UPDATE tasks SET data=?, tagIds=?, scheduledDate=?, lifecycle=?,
          completedAt=?, createdAt=?, categoryId=?, trashedAt=?, parentId=?, seriesId=?, occurrenceKey=?
          WHERE id=?`).run(
          row.data, row.tagIds, row.scheduledDate, row.lifecycle, row.completedAt, row.createdAt,
          row.categoryId, row.trashedAt, row.parentId, row.seriesId, row.occurrenceKey, row.id,
        );
      } catch (error) {
        throw asConstraintError(error, `任务 ${next.id} 的 occurrenceKey 已被占用`);
      }
      const eventRow = eventToRow(eventToSave);
      try {
        this.#connection.db.prepare('INSERT INTO events (id, taskId, occurredAt, data) VALUES (?, ?, ?, ?)')
          .run(eventRow.id, eventRow.taskId, eventRow.occurredAt, eventRow.data);
      } catch (error) {
        throw asConstraintError(error, `事件 ${eventToSave.id} 已存在`);
      }
      this.#replaceSearch(next);
      return clone(next);
    });
  }

  async list(criteria = {}) {
    return this.#rows('SELECT data FROM tasks ORDER BY id ASC')
      .map(taskFromRow)
      .filter((task) => matchesCriteria(task, criteria))
      .map(clone);
  }

  async listTrashed() {
    return this.#rows('SELECT data FROM tasks WHERE trashedAt IS NOT NULL ORDER BY trashedAt ASC, id ASC')
      .map(taskFromRow).map(clone);
  }

  async listScheduled(fromDate, toDate, criteria = {}) {
    return this.#rows('SELECT data FROM tasks WHERE scheduledDate >= ? AND scheduledDate <= ? ORDER BY scheduledDate ASC, id ASC', [fromDate, toDate])
      .map(taskFromRow).filter((task) => matchesCriteria(task, criteria)).map(clone);
  }

  async listCompleted(fromIso, toIso, criteria = {}) {
    return this.#rows('SELECT data FROM tasks WHERE completedAt >= ? AND completedAt < ? ORDER BY completedAt ASC, id ASC', [fromIso, toIso])
      .map(taskFromRow).filter((task) => matchesCriteria(task, criteria)).map(clone);
  }

  async listCreated(fromIso, toIso, criteria = {}) {
    return this.#rows('SELECT data FROM tasks WHERE createdAt >= ? AND createdAt < ? ORDER BY createdAt ASC, id ASC', [fromIso, toIso])
      .map(taskFromRow).filter((task) => matchesCriteria(task, criteria)).map(clone);
  }

  async listByLifecycle(lifecycle, criteria = {}) {
    return this.#rows('SELECT data FROM tasks WHERE lifecycle = ? ORDER BY id ASC', [lifecycle])
      .map(taskFromRow).filter((task) => matchesCriteria(task, criteria)).map(clone);
  }

  async listByParent(parentId, criteria = {}) {
    return this.#rows('SELECT data FROM tasks WHERE parentId = ? ORDER BY id ASC', [parentId])
      .map(taskFromRow).filter((task) => matchesCriteria(task, criteria)).map(clone);
  }

  async listEventsByOccurredAt(fromIso, toIso, types = null) {
    const accepted = types === null ? null : new Set(types);
    return this.#rows('SELECT data FROM events WHERE occurredAt >= ? AND occurredAt < ? ORDER BY occurredAt ASC, id ASC', [fromIso, toIso])
      .map(eventFromRow).filter((event) => accepted === null || accepted.has(event.type)).map(clone);
  }

  async getMany(ids) {
    if (!Array.isArray(ids)) throw new ValidationError('ids 必须是数组');
    if (ids.length === 0) return [];
    return ids.map((id) => this.#one('SELECT data FROM tasks WHERE id = ?', [id]))
      .filter((row) => row !== undefined).map((row) => clone(taskFromRow(row)));
  }

  async search(text) {
    const query = normalizeSearchQuery(text);
    if (query.length === 0) {
      return this.#rows('SELECT data FROM tasks WHERE trashedAt IS NULL ORDER BY id ASC').map(taskFromRow).map(clone);
    }
    const grams = querySearchGrams(query);
    let ids = null;
    for (const gram of grams) {
      const rows = this.#rows('SELECT task_id FROM search_grams WHERE gram = ?', [gram]);
      const next = new Set(rows.map((row) => row.task_id));
      ids = ids === null ? next : new Set([...ids].filter((id) => next.has(id)));
      if (ids.size === 0) break;
    }
    if (ids === null) return [];
    return [...ids].sort().map((id) => this.#one('SELECT data FROM tasks WHERE id = ?', [id]))
      .filter((row) => row !== undefined)
      .map((row) => taskFromRow(row))
      .filter((task) => task.trashedAt === null)
      .filter((task) => normalizeSearchText(task.title, task.description).includes(query))
      .map(clone);
  }

  #replaceSearch(task) {
    this.#connection.db.prepare('DELETE FROM search_grams WHERE task_id = ?').run(task.id);
    const insert = this.#connection.db.prepare('INSERT OR IGNORE INTO search_grams (gram, task_id) VALUES (?, ?)');
    for (const gram of createSearchIndexRecord(task).grams) insert.run(gram, task.id);
  }
}
