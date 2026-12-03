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

// 与 IndexedDB 适配器的 prepareCategory 保持一致：id 非空，name 去空白后非空。
function prepareCategory(category) {
  if (category === null || typeof category !== 'object' || Array.isArray(category)) {
    throw new ValidationError('category 必须是对象');
  }
  if (typeof category.id !== 'string' || category.id.length === 0) {
    throw new ValidationError('category.id 不能为空');
  }
  if (typeof category.name !== 'string' || category.name.trim().length === 0) {
    throw new ValidationError('category.name 不能为空');
  }
  return clone({ ...category, name: category.name.trim() });
}

// 快照字段缺省视为空数组；显式传入非数组时立即拒绝，避免出现难懂的运行时错误。
function snapshotArray(value, fieldName) {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value)) throw new ValidationError(`${fieldName} 必须是数组`);
  return value;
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

  async permanentlyDelete(id, expectedRevision) {
    assertRevision(expectedRevision);
    return withTransaction(this.#connection, async () => {
      const row = this.#one('SELECT data FROM tasks WHERE id = ?', [id]);
      if (row === undefined || JSON.parse(row.data).revision !== expectedRevision) throw new ConflictError(id);
      const current = taskFromRow(row);
      if (current.trashedAt === null) throw new ValidationError('只能永久删除回收站中的任务');
      if (this.#one('SELECT id FROM tasks WHERE parentId = ? LIMIT 1', [id]) !== undefined) {
        throw new ValidationError('请先删除子任务后再永久删除父任务');
      }
      this.#connection.db.prepare('DELETE FROM events WHERE taskId = ?').run(id);
      this.#connection.db.prepare('DELETE FROM task_resources WHERE taskId = ?').run(id);
      this.#connection.db.prepare('DELETE FROM search_grams WHERE task_id = ?').run(id);
      this.#connection.db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
      return clone(current);
    });
  }

  // 撤销“刚创建、尚未开始”的任务；与 IndexedDB 一致，不删除 task_resources。
  async deleteCreated(id, expectedRevision) {
    assertRevision(expectedRevision);
    return withTransaction(this.#connection, async () => {
      const row = this.#one('SELECT data FROM tasks WHERE id = ?', [id]);
      if (row === undefined || JSON.parse(row.data).revision !== expectedRevision) throw new ConflictError(id);
      const current = taskFromRow(row);
      if (current.lifecycle !== 'todo' || current.trashedAt !== null) {
        throw new ValidationError('只能撤销尚未开始的任务创建');
      }
      this.#connection.db.prepare('DELETE FROM events WHERE taskId = ?').run(id);
      this.#connection.db.prepare('DELETE FROM search_grams WHERE task_id = ?').run(id);
      this.#connection.db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
      return clone(current);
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

  async createCategory(category) {
    const categoryToSave = prepareCategory(category);
    try {
      this.#connection.db.prepare('INSERT INTO categories (id, data) VALUES (?, ?)')
        .run(categoryToSave.id, JSON.stringify(categoryToSave));
    } catch (error) {
      throw asConstraintError(error, `分类 ${categoryToSave.id} 已存在`);
    }
    return clone(categoryToSave);
  }

  async getCategory(id) {
    const row = this.#one('SELECT data FROM categories WHERE id = ?', [id]);
    return row === undefined ? undefined : clone(JSON.parse(row.data));
  }

  async listCategories() {
    return this.#rows('SELECT data FROM categories ORDER BY id ASC')
      .map((row) => clone(JSON.parse(row.data)));
  }

  async updateCategory(category) {
    const categoryToSave = prepareCategory(category);
    const row = this.#one('SELECT id FROM categories WHERE id = ?', [categoryToSave.id]);
    if (row === undefined) throw new ValidationError(`分类 ${categoryToSave.id} 不存在`);
    this.#connection.db.prepare('UPDATE categories SET data = ? WHERE id = ?')
      .run(JSON.stringify(categoryToSave), categoryToSave.id);
    return clone(categoryToSave);
  }

  async deleteCategoryAndMoveTasks(categoryId, destinationCategoryId, { updatedAt, createEvent } = {}) {
    // 与 IndexedDB 一致：事件工厂是迁移的前置条件，在开启事务前校验。
    if (typeof createEvent !== 'function') throw new ValidationError('分类迁移需要事件创建函数');
    return withTransaction(this.#connection, async () => {
      const category = await this.getCategory(categoryId);
      const destination = destinationCategoryId === null ? null : await this.getCategory(destinationCategoryId);
      if (category === undefined || (destinationCategoryId !== null && destination === undefined)) {
        throw new ValidationError('分类不存在');
      }

      // 先完成全部任务的校验与事件生成，再执行写入；任何校验失败都不会留下半迁移数据。
      const migrations = this.#rows('SELECT data FROM tasks WHERE categoryId = ? ORDER BY id ASC', [categoryId])
        .map((row) => {
          const current = taskFromRow(row);
          const task = {
            ...current,
            categoryId: destinationCategoryId,
            updatedAt,
            revision: current.revision + 1,
          };
          validateTask(task);
          return { task, event: prepareEvent(task.id, createEvent(task)) };
        });

      for (const { task, event } of migrations) {
        const taskRow = taskToRow(task);
        this.#connection.db.prepare('UPDATE tasks SET data = ?, categoryId = ? WHERE id = ?')
          .run(taskRow.data, taskRow.categoryId, taskRow.id);
        const eventRow = eventToRow(event);
        try {
          this.#connection.db.prepare('INSERT INTO events (id, taskId, occurredAt, data) VALUES (?, ?, ?, ?)')
            .run(eventRow.id, eventRow.taskId, eventRow.occurredAt, eventRow.data);
        } catch (error) {
          throw asConstraintError(error, `事件 ${event.id} 已存在`);
        }
        this.#replaceSearch(task);
      }
      this.#connection.db.prepare('DELETE FROM categories WHERE id = ?').run(categoryId);
      return clone(migrations);
    });
  }

  async exportAll() {
    return clone({
      tasks: this.#rows('SELECT data FROM tasks ORDER BY id ASC').map(taskFromRow),
      categories: this.#rows('SELECT data FROM categories ORDER BY id ASC').map((row) => JSON.parse(row.data)),
      events: this.#rows('SELECT data FROM events ORDER BY id ASC').map(eventFromRow),
      tags: this.#rows('SELECT data FROM tags ORDER BY id ASC').map((row) => JSON.parse(row.data)),
      recurringTemplates: this.#rows('SELECT data FROM recurring_templates ORDER BY id ASC')
        .map((row) => JSON.parse(row.data)),
    });
  }

  async replaceAll(snapshot) {
    if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      throw new ValidationError('snapshot 必须是对象');
    }
    const tasks = snapshotArray(snapshot.tasks, 'tasks').map((task) => { validateTask(task); return clone(task); });
    const categories = snapshotArray(snapshot.categories, 'categories').map(prepareCategory);
    const events = snapshotArray(snapshot.events, 'events').map((event) => createTaskEvent(event));
    const tags = clone(snapshotArray(snapshot.tags, 'tags'));
    const recurringTemplates = clone(snapshotArray(snapshot.recurringTemplates, 'recurringTemplates'));
    const taskIds = new Set(tasks.map((task) => task.id));
    if (events.some((event) => !taskIds.has(event.taskId))) {
      throw new ValidationError('event.taskId 必须引用快照中的任务');
    }

    return withTransaction(this.#connection, async () => {
      for (const table of ['tasks', 'categories', 'events', 'tags', 'recurring_templates', 'search_grams']) {
        this.#connection.db.exec(`DELETE FROM ${table}`);
      }
      // 唯一约束（任务 id / occurrenceKey、分类与事件 id、标签 id / 名称、模板 id）
      // 由 SQLite schema 裁定；冲突统一为 ConstraintError，并由事务整体回滚。
      try {
        for (const task of tasks) {
          const row = taskToRow(task);
          this.#connection.db.prepare(`INSERT INTO tasks
            (id, data, tagIds, scheduledDate, lifecycle, completedAt, createdAt, categoryId, trashedAt, parentId, seriesId, occurrenceKey)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
            row.id, row.data, row.tagIds, row.scheduledDate, row.lifecycle, row.completedAt,
            row.createdAt, row.categoryId, row.trashedAt, row.parentId, row.seriesId, row.occurrenceKey,
          );
          this.#replaceSearch(task);
        }
        for (const category of categories) {
          this.#connection.db.prepare('INSERT INTO categories (id, data) VALUES (?, ?)')
            .run(category.id, JSON.stringify(category));
        }
        for (const event of events) {
          const row = eventToRow(event);
          this.#connection.db.prepare('INSERT INTO events (id, taskId, occurredAt, data) VALUES (?, ?, ?, ?)')
            .run(row.id, row.taskId, row.occurredAt, row.data);
        }
        for (const tag of tags) {
          this.#connection.db.prepare('INSERT INTO tags (id, name, data) VALUES (?, ?, ?)')
            .run(tag.id, tag.name, JSON.stringify(tag));
        }
        for (const template of recurringTemplates) {
          this.#connection.db.prepare('INSERT INTO recurring_templates (id, active, data) VALUES (?, ?, ?)')
            .run(template.id, template.active === true ? 1 : 0, JSON.stringify(template));
        }
      } catch (error) {
        throw asConstraintError(error, '快照包含重复的 id、occurrenceKey 或标签名称');
      }
    });
  }

  #replaceSearch(task) {
    this.#connection.db.prepare('DELETE FROM search_grams WHERE task_id = ?').run(task.id);
    const insert = this.#connection.db.prepare('INSERT OR IGNORE INTO search_grams (gram, task_id) VALUES (?, ?)');
    for (const gram of createSearchIndexRecord(task).grams) insert.run(gram, task.id);
  }
}
