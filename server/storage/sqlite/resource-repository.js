import { ConflictError, ValidationError } from '../../../src/domain/errors.js';
import { validateResource } from '../../../src/domain/resource.js';
import { withTransaction } from './connection.js';
import { asConstraintError } from './mappers.js';

function clone(value) { return structuredClone(value); }

// 与 IndexedDB 适配器一致：资料表只保存 metadata，Blob 单独存 resource_blobs。
function metadata(resource) {
  const copy = clone(resource);
  copy.blob = null;
  copy.copyIncluded = resource.storageMode === 'copy' ? false : null;
  return copy;
}

function groupTaskIds(relations) {
  const grouped = new Map();
  for (const relation of relations) {
    const list = grouped.get(relation.resourceId) ?? [];
    list.push(relation.taskId);
    grouped.set(relation.resourceId, list);
  }
  return grouped;
}

function insertResource(connection, resource) {
  try {
    connection.db.prepare('INSERT INTO resources (id, type, updatedAt, storageMode, data) VALUES (?, ?, ?, ?, ?)')
      .run(resource.id, resource.type, resource.updatedAt, resource.storageMode ?? null, JSON.stringify(metadata(resource)));
  } catch (error) {
    // 只有真正的 UNIQUE 冲突才归一化为 ConstraintError，绑定/类型错误原样抛出。
    throw asConstraintError(error, `资料 ${resource.id} 已存在`);
  }
}

async function insertBlob(connection, resource) {
  if (!(resource.blob instanceof Blob)) return;
  const bytes = new Uint8Array(await resource.blob.arrayBuffer());
  connection.db.prepare('INSERT INTO resource_blobs (id, blob) VALUES (?, ?)').run(resource.id, bytes);
}

// 与 IndexedDB replaceAll 一致：逐条校验关联，未知资料与重复关联都拒绝。
function validateTaskResources(taskResources, resourceIds) {
  const keys = new Set();
  for (const relation of taskResources) {
    if (relation === null || typeof relation !== 'object' || Array.isArray(relation)
      || typeof relation.taskId !== 'string' || typeof relation.resourceId !== 'string'
      || !resourceIds.has(relation.resourceId)) {
      throw new ValidationError('taskResources 必须引用备份中的资料');
    }
    const key = `${relation.taskId}:${relation.resourceId}`;
    if (keys.has(key)) throw new ValidationError('taskResources 不能重复');
    keys.add(key);
  }
  return taskResources.map((relation, index) => ({
    taskId: relation.taskId,
    resourceId: relation.resourceId,
    position: Number.isInteger(relation.position) ? relation.position : index,
    createdAt: typeof relation.createdAt === 'string' ? relation.createdAt : new Date().toISOString(),
  }));
}

export class SqliteResourceRepository {
  #connection;

  constructor({ connection }) { this.#connection = connection; }

  #fromRow(row) { return JSON.parse(row.data); }

  async create(resource) {
    validateResource(resource);
    return withTransaction(this.#connection, async () => {
      insertResource(this.#connection, resource);
      await insertBlob(this.#connection, resource);
      return clone(resource);
    });
  }

  async get(id, { includeBlob = false } = {}) {
    const row = this.#connection.db.prepare('SELECT data FROM resources WHERE id = ?').get(id);
    if (row === undefined) return undefined;
    const resource = this.#fromRow(row);
    if (!includeBlob) return clone(resource);
    const blobRow = this.#connection.db.prepare('SELECT blob FROM resource_blobs WHERE id = ?').get(id);
    return clone({
      ...resource,
      blob: blobRow === undefined ? null : new Blob([blobRow.blob], { type: resource.mimeType ?? '' }),
    });
  }

  async update(resource, expectedRevision = resource.revision - 1) {
    validateResource(resource);
    return withTransaction(this.#connection, async () => {
      const row = this.#connection.db.prepare('SELECT data FROM resources WHERE id = ?').get(resource.id);
      if (row === undefined) throw new ValidationError(`资料 ${resource.id} 不存在`);
      if (JSON.parse(row.data).revision !== expectedRevision) throw new ConflictError(resource.id);
      this.#connection.db.prepare('UPDATE resources SET type = ?, updatedAt = ?, storageMode = ?, data = ? WHERE id = ?')
        .run(resource.type, resource.updatedAt, resource.storageMode ?? null, JSON.stringify(metadata(resource)), resource.id);
      if (resource.blob instanceof Blob) {
        const bytes = new Uint8Array(await resource.blob.arrayBuffer());
        this.#connection.db.prepare('INSERT OR REPLACE INTO resource_blobs (id, blob) VALUES (?, ?)').run(resource.id, bytes);
      } else {
        this.#connection.db.prepare('DELETE FROM resource_blobs WHERE id = ?').run(resource.id);
      }
      return clone(resource);
    });
  }

  async list({ type = null, text = null, unattachedOnly = false, attachedOnly = false, includeTaskIds = false } = {}) {
    const rows = this.#connection.db.prepare('SELECT data FROM resources').all().map((row) => this.#fromRow(row));
    const relations = this.#connection.db
      .prepare('SELECT taskId, resourceId FROM task_resources ORDER BY position ASC, taskId ASC')
      .all();
    const attached = new Set(relations.map((relation) => relation.resourceId));
    const taskIdsByResource = includeTaskIds ? groupTaskIds(relations) : null;
    const normalized = typeof text === 'string' ? text.trim().toLowerCase() : '';
    return rows
      .filter((resource) => type === null || resource.type === type)
      .filter((resource) => !unattachedOnly || !attached.has(resource.id))
      .filter((resource) => !attachedOnly || attached.has(resource.id))
      .filter((resource) => normalized.length === 0 || [resource.title, resource.note, resource.url, resource.fileName, resource.content]
        .filter(Boolean).some((value) => value.toLowerCase().includes(normalized)))
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt) || left.id.localeCompare(right.id))
      .map((resource) => {
        const copy = clone(resource);
        if (taskIdsByResource !== null) copy.taskIds = taskIdsByResource.get(resource.id) ?? [];
        return copy;
      });
  }

  async attachTask(taskId, resourceId) {
    // 与 IndexedDB 一致：先校验 taskId，再进行任何数据库访问。
    if (typeof taskId !== 'string' || taskId.length === 0) throw new ValidationError('taskId 不能为空');
    return withTransaction(this.#connection, async () => {
      if (this.#connection.db.prepare('SELECT id FROM tasks WHERE id = ?').get(taskId) === undefined) {
        throw new ValidationError(`任务 ${taskId} 不存在`);
      }
      if (this.#connection.db.prepare('SELECT id FROM resources WHERE id = ?').get(resourceId) === undefined) {
        throw new ValidationError(`资料 ${resourceId} 不存在`);
      }
      const existing = this.#connection.db
        .prepare('SELECT 1 AS ok FROM task_resources WHERE taskId = ? AND resourceId = ?')
        .get(taskId, resourceId);
      if (existing === undefined) {
        const count = this.#connection.db
          .prepare('SELECT COUNT(*) AS count FROM task_resources WHERE taskId = ?')
          .get(taskId).count;
        this.#connection.db.prepare('INSERT INTO task_resources (taskId, resourceId, position, createdAt) VALUES (?, ?, ?, ?)')
          .run(taskId, resourceId, count, new Date().toISOString());
      }
    });
  }

  async detachTask(taskId, resourceId) {
    this.#connection.db.prepare('DELETE FROM task_resources WHERE taskId = ? AND resourceId = ?').run(taskId, resourceId);
  }

  async listForTask(taskId) {
    return this.#connection.db.prepare(`
      SELECT resources.data FROM task_resources
      JOIN resources ON resources.id = task_resources.resourceId
      WHERE task_resources.taskId = ?
      ORDER BY task_resources.position ASC, task_resources.resourceId ASC`).all(taskId)
      .map((row) => clone(this.#fromRow(row)));
  }

  async listTaskIds(resourceId) {
    return this.#connection.db.prepare(`
      SELECT taskId FROM task_resources WHERE resourceId = ?
      ORDER BY position ASC, taskId ASC`).all(resourceId).map((row) => row.taskId);
  }

  async countsForTasks() {
    const rows = this.#connection.db.prepare(
      'SELECT taskId, COUNT(*) AS count FROM task_resources GROUP BY taskId',
    ).all();
    const counts = {};
    for (const row of rows) counts[row.taskId] = Number(row.count);
    return counts;
  }

  async delete(id) {
    return withTransaction(this.#connection, async () => {
      const row = this.#connection.db.prepare('SELECT data FROM resources WHERE id = ?').get(id);
      if (row === undefined) throw new ValidationError(`资料 ${id} 不存在`);
      this.#connection.db.prepare('DELETE FROM task_resources WHERE resourceId = ?').run(id);
      this.#connection.db.prepare('DELETE FROM resource_blobs WHERE id = ?').run(id);
      this.#connection.db.prepare('DELETE FROM resources WHERE id = ?').run(id);
    });
  }

  async exportAll({ includeBlobs = false } = {}) {
    const resources = this.#connection.db.prepare('SELECT data FROM resources ORDER BY id ASC').all()
      .map((row) => this.#fromRow(row));
    const withBlobs = includeBlobs ? resources.map((resource) => {
      const blobRow = this.#connection.db.prepare('SELECT blob FROM resource_blobs WHERE id = ?').get(resource.id);
      return {
        ...resource,
        blob: blobRow === undefined ? null : new Blob([blobRow.blob], { type: resource.mimeType ?? '' }),
      };
    }) : resources;
    return clone({
      resources: withBlobs,
      taskResources: this.#connection.db
        .prepare('SELECT taskId, resourceId, position, createdAt FROM task_resources ORDER BY taskId ASC, resourceId ASC')
        .all(),
    });
  }

  async replaceAll(snapshot) {
    const resources = snapshot.resources ?? [];
    const taskResources = snapshot.taskResources ?? [];
    // 全部校验在触碰数据库之前完成，非法快照不会破坏现有数据。
    for (const resource of resources) validateResource(resource);
    const preparedResources = resources.map(clone);
    const links = validateTaskResources(taskResources, new Set(preparedResources.map((resource) => resource.id)));
    return withTransaction(this.#connection, async () => {
      for (const table of ['resources', 'task_resources', 'resource_blobs']) this.#connection.db.exec(`DELETE FROM ${table}`);
      for (const resource of preparedResources) {
        insertResource(this.#connection, resource);
        await insertBlob(this.#connection, resource);
      }
      const insertLink = this.#connection.db
        .prepare('INSERT INTO task_resources (taskId, resourceId, position, createdAt) VALUES (?, ?, ?, ?)');
      for (const relation of links) {
        insertLink.run(relation.taskId, relation.resourceId, relation.position, relation.createdAt);
      }
    });
  }
}
