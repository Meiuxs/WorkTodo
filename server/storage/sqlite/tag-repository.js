import { ValidationError } from '../../../src/domain/errors.js';
import { createTaskEvent } from '../../../src/domain/task-event.js';
import { validateTask } from '../../../src/domain/task.js';
import { createSearchIndexRecord } from '../../../src/data/search-index.js';
import { withTransaction } from './connection.js';
import { asConstraintError, eventToRow, taskFromRow, taskToRow } from './mappers.js';

function clone(value) { return structuredClone(value); }

// 与 IndexedDB 的 prepareTag 保持一致：对象、id 与去空白后的名称都非空。
function prepareTag(tag) {
  if (tag === null || typeof tag !== 'object' || Array.isArray(tag)) {
    throw new ValidationError('tag 必须是对象');
  }
  if (typeof tag.id !== 'string' || tag.id.length === 0) {
    throw new ValidationError('tag.id 不能为空');
  }
  if (typeof tag.name !== 'string' || tag.name.trim().length === 0) {
    throw new ValidationError('tag.name 不能为空');
  }
  return clone({ ...tag, name: tag.name.trim() });
}

// 与任务仓储 prepareEvent 一致：先校验事件字段，再校验归属。
function prepareEvent(taskId, event) {
  const copy = createTaskEvent(event);
  if (copy.taskId !== taskId) {
    throw new ValidationError('event.taskId 必须与任务一致');
  }
  return copy;
}

export class SqliteTagRepository {
  #connection;

  constructor({ connection }) { this.#connection = connection; }

  async create(tag) {
    const tagToSave = prepareTag(tag);
    try {
      this.#connection.db.prepare('INSERT INTO tags (id, name, data) VALUES (?, ?, ?)')
        .run(tagToSave.id, tagToSave.name, JSON.stringify(tagToSave));
    } catch (error) {
      throw asConstraintError(error, `标签 ${tagToSave.id} 的 id 或名称已存在`);
    }
    return clone(tagToSave);
  }

  async get(id) {
    const row = this.#connection.db.prepare('SELECT data FROM tags WHERE id = ?').get(id);
    return row === undefined ? undefined : clone(JSON.parse(row.data));
  }

  async list() {
    return this.#connection.db.prepare('SELECT data FROM tags ORDER BY id ASC').all()
      .map((row) => clone(JSON.parse(row.data)));
  }

  async update(tag) {
    const tagToSave = prepareTag(tag);
    const current = this.#connection.db.prepare('SELECT id FROM tags WHERE id = ?').get(tagToSave.id);
    if (current === undefined) throw new ValidationError(`标签 ${tagToSave.id} 不存在`);
    try {
      this.#connection.db.prepare('UPDATE tags SET name = ?, data = ? WHERE id = ?')
        .run(tagToSave.name, JSON.stringify(tagToSave), tagToSave.id);
    } catch (error) {
      throw asConstraintError(error, `标签名称 ${tagToSave.name} 已存在`);
    }
    return clone(tagToSave);
  }

  async deleteAndDetach(id, { updatedAt, createEvent } = {}) {
    return withTransaction(this.#connection, async () => {
      // 与 IndexedDB 顺序一致：先确认标签存在，再校验事件工厂。
      const tag = await this.get(id);
      if (tag === undefined) throw new ValidationError(`标签 ${id} 不存在`);
      if (typeof createEvent !== 'function') throw new ValidationError('删除标签需要事件创建函数');

      const rows = this.#connection.db.prepare(`
        SELECT data FROM tasks
        WHERE EXISTS (SELECT 1 FROM json_each(tasks.tagIds) WHERE json_each.value = ?)
        ORDER BY id ASC`).all(id);

      // 先构建并校验全部变更，任何任务或事件不合法都不会产生部分写入，
      // 与 IndexedDB 一次性构造 changes 数组后再写入的行为一致。
      const changes = rows.map((row) => {
        const current = taskFromRow(row);
        const task = {
          ...current,
          tagIds: current.tagIds.filter((tagId) => tagId !== id),
          updatedAt,
          revision: current.revision + 1,
        };
        validateTask(task);
        return { task, event: prepareEvent(task.id, createEvent(task)) };
      });

      for (const { task, event } of changes) {
        const taskRow = taskToRow(task);
        this.#connection.db.prepare('UPDATE tasks SET data = ?, tagIds = ? WHERE id = ?')
          .run(taskRow.data, taskRow.tagIds, taskRow.id);
        const eventRow = eventToRow(event);
        try {
          this.#connection.db.prepare('INSERT INTO events (id, taskId, occurredAt, data) VALUES (?, ?, ?, ?)')
            .run(eventRow.id, eventRow.taskId, eventRow.occurredAt, eventRow.data);
        } catch (error) {
          throw asConstraintError(error, `事件 ${event.id} 已存在`);
        }
        this.#replaceSearch(task);
      }

      this.#connection.db.prepare('DELETE FROM tags WHERE id = ?').run(id);
    });
  }

  #replaceSearch(task) {
    this.#connection.db.prepare('DELETE FROM search_grams WHERE task_id = ?').run(task.id);
    const insert = this.#connection.db.prepare('INSERT OR IGNORE INTO search_grams (gram, task_id) VALUES (?, ?)');
    for (const gram of createSearchIndexRecord(task).grams) insert.run(gram, task.id);
  }
}
