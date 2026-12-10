import { ConflictError } from './task-repository.js';
import { ValidationError } from '../domain/errors.js';
import { validateResource } from '../domain/resource.js';
import { openWorkTodoDatabase } from './database.js';

function clone(value) {
  return structuredClone(value);
}

function requestResult(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function transactionResult(transaction) {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error('IndexedDB 事务已中止'));
    transaction.onerror = () => reject(transaction.error ?? new Error('IndexedDB 事务失败'));
  });
}

function prepare(resource) {
  const copy = clone(resource);
  validateResource(copy);
  return copy;
}

function metadata(resource) {
  const copy = clone(resource);
  copy.blob = null;
  copy.copyIncluded = resource.storageMode === 'copy' ? false : null;
  return copy;
}

/* 资料页要显示每条资料关联的任务：按资源汇总并按关联顺序排列，
   与 listTaskIds 的顺序保持一致。 */
function groupTaskIds(relations) {
  const grouped = new Map();
  for (const relation of [...relations].sort((left, right) => (
    left.position - right.position || left.taskId.localeCompare(right.taskId)
  ))) {
    const list = grouped.get(relation.resourceId) ?? [];
    list.push(relation.taskId);
    grouped.set(relation.resourceId, list);
  }
  return grouped;
}

export class ResourceRepository {
  #database;

  constructor(database = null) {
    this.#database = database ?? openWorkTodoDatabase();
  }

  async #getDatabase() {
    return this.#database;
  }

  async create(resource) {
    const resourceToSave = prepare(resource);
    const database = await this.#getDatabase();
    const transaction = database.transaction(['resources', 'resourceBlobs'], 'readwrite');
    transaction.objectStore('resources').add(metadata(resourceToSave));
    if (resourceToSave.blob instanceof Blob) transaction.objectStore('resourceBlobs').put({ id: resourceToSave.id, blob: resourceToSave.blob });
    await transactionResult(transaction);
    return clone(resourceToSave);
  }

  async get(id, { includeBlob = false } = {}) {
    const database = await this.#getDatabase();
    const transaction = database.transaction(includeBlob ? ['resources', 'resourceBlobs'] : 'resources', 'readonly');
    const resource = await requestResult(transaction.objectStore('resources').get(id));
    const blobRecord = includeBlob && resource !== undefined
      ? await requestResult(transaction.objectStore('resourceBlobs').get(id))
      : undefined;
    await transactionResult(transaction);
    if (resource === undefined) return undefined;
    return clone(blobRecord?.blob === undefined ? resource : { ...resource, blob: blobRecord.blob });
  }

  async update(resource, expectedRevision = resource.revision - 1) {
    const resourceToSave = prepare(resource);
    const database = await this.#getDatabase();
    const transaction = database.transaction(['resources', 'resourceBlobs'], 'readwrite');
    const store = transaction.objectStore('resources');
    const current = await requestResult(store.get(resourceToSave.id));
    if (current === undefined) {
      transaction.abort();
      try { await transactionResult(transaction); } catch { /* expected abort */ }
      throw new ValidationError(`资料 ${resourceToSave.id} 不存在`);
    }
    if (current.revision !== expectedRevision) {
      transaction.abort();
      try { await transactionResult(transaction); } catch { /* expected abort */ }
      throw new ConflictError(resourceToSave.id);
    }
    store.put(metadata(resourceToSave));
    const blobs = transaction.objectStore('resourceBlobs');
    if (resourceToSave.blob instanceof Blob) blobs.put({ id: resourceToSave.id, blob: resourceToSave.blob });
    else blobs.delete(resourceToSave.id);
    await transactionResult(transaction);
    return clone(resourceToSave);
  }

  async list({ type = null, text = null, unattachedOnly = false, attachedOnly = false, includeTaskIds = false } = {}) {
    const database = await this.#getDatabase();
    const transaction = database.transaction(['resources', 'taskResources'], 'readonly');
    const resources = await requestResult(transaction.objectStore('resources').getAll());
    const relations = await requestResult(transaction.objectStore('taskResources').getAll());
    await transactionResult(transaction);
    const attached = new Set(relations.map((relation) => relation.resourceId));
    const taskIdsByResource = includeTaskIds ? groupTaskIds(relations) : null;
    const normalizedText = typeof text === 'string' ? text.trim().toLowerCase() : '';
    return resources
      .filter((resource) => type === null || resource.type === type)
      .filter((resource) => !unattachedOnly || !attached.has(resource.id))
      .filter((resource) => !attachedOnly || attached.has(resource.id))
      .filter((resource) => {
        if (normalizedText.length === 0) return true;
        return [resource.title, resource.note, resource.url, resource.fileName, resource.content]
          .filter(Boolean)
          .some((value) => value.toLowerCase().includes(normalizedText));
      })
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
      .map((resource) => {
        const copy = clone(resource);
        if (taskIdsByResource !== null) copy.taskIds = taskIdsByResource.get(resource.id) ?? [];
        return copy;
      });
  }

  async attachTask(taskId, resourceId) {
    if (typeof taskId !== 'string' || taskId.length === 0) throw new ValidationError('taskId 不能为空');
    const database = await this.#getDatabase();
    const transaction = database.transaction(['tasks', 'resources', 'taskResources', 'resourceBlobs'], 'readwrite');
    const task = await requestResult(transaction.objectStore('tasks').get(taskId));
    if (task === undefined) {
      transaction.abort();
      try { await transactionResult(transaction); } catch { /* expected abort */ }
      throw new ValidationError(`任务 ${taskId} 不存在`);
    }
    const resource = await requestResult(transaction.objectStore('resources').get(resourceId));
    if (resource === undefined) {
      transaction.abort();
      try { await transactionResult(transaction); } catch { /* expected abort */ }
      throw new ValidationError(`资料 ${resourceId} 不存在`);
    }
    const links = transaction.objectStore('taskResources');
    const existing = await requestResult(links.get([taskId, resourceId]));
    if (existing === undefined) {
      const taskLinks = await requestResult(links.index('taskId').getAll(taskId));
      links.put({ taskId, resourceId, position: taskLinks.length, createdAt: new Date().toISOString() });
    }
    await transactionResult(transaction);
  }

  async detachTask(taskId, resourceId) {
    const database = await this.#getDatabase();
    const transaction = database.transaction('taskResources', 'readwrite');
    transaction.objectStore('taskResources').delete([taskId, resourceId]);
    await transactionResult(transaction);
  }

  async listForTask(taskId) {
    const database = await this.#getDatabase();
    const transaction = database.transaction(['resources', 'taskResources'], 'readonly');
    const links = await requestResult(transaction.objectStore('taskResources').index('taskId').getAll(taskId));
    const resourcesStore = transaction.objectStore('resources');
    const resources = await Promise.all(links
      .sort((left, right) => left.position - right.position)
      .map((link) => requestResult(resourcesStore.get(link.resourceId))));
    await transactionResult(transaction);
    return resources.filter(Boolean).map(clone);
  }

  async listTaskIds(resourceId) {
    const database = await this.#getDatabase();
    const transaction = database.transaction('taskResources', 'readonly');
    const links = await requestResult(transaction.objectStore('taskResources').index('resourceId').getAll(resourceId));
    await transactionResult(transaction);
    return links.sort((left, right) => left.position - right.position).map((link) => link.taskId);
  }

  async countsForTasks() {
    const database = await this.#getDatabase();
    const transaction = database.transaction('taskResources', 'readonly');
    const links = await requestResult(transaction.objectStore('taskResources').index('taskId').getAll());
    await transactionResult(transaction);
    const counts = {};
    for (const link of links) counts[link.taskId] = (counts[link.taskId] ?? 0) + 1;
    return counts;
  }

  async delete(id) {
    const database = await this.#getDatabase();
    const transaction = database.transaction(['resources', 'taskResources', 'resourceBlobs'], 'readwrite');
    const resources = transaction.objectStore('resources');
    const resource = await requestResult(resources.get(id));
    if (resource === undefined) {
      transaction.abort();
      try { await transactionResult(transaction); } catch { /* expected abort */ }
      throw new ValidationError(`资料 ${id} 不存在`);
    }
    const links = transaction.objectStore('taskResources');
    const relations = await requestResult(links.index('resourceId').getAll(id));
    relations.forEach((relation) => links.delete([relation.taskId, relation.resourceId]));
    resources.delete(id);
    transaction.objectStore('resourceBlobs').delete(id);
    await transactionResult(transaction);
  }

  async exportAll({ includeBlobs = false } = {}) {
    const database = await this.#getDatabase();
    const stores = includeBlobs
      ? ['resources', 'taskResources', 'resourceBlobs']
      : ['resources', 'taskResources'];
    const transaction = database.transaction(stores, 'readonly');
    const [resources, taskResources, blobs = []] = await Promise.all([
      requestResult(transaction.objectStore('resources').getAll()),
      requestResult(transaction.objectStore('taskResources').getAll()),
      includeBlobs ? requestResult(transaction.objectStore('resourceBlobs').getAll()) : Promise.resolve([]),
    ]);
    await transactionResult(transaction);
    if (!includeBlobs) return clone({ resources, taskResources });
    const blobsById = new Map(blobs.map((entry) => [entry.id, entry.blob]));
    return clone({
      resources: resources.map((resource) => ({ ...resource, blob: blobsById.get(resource.id) ?? null })),
      taskResources,
    });
  }

  async replaceAll(snapshot) {
    const resources = (snapshot.resources ?? []).map(prepare);
    const taskResources = clone(snapshot.taskResources ?? []);
    const resourceIds = new Set(resources.map((resource) => resource.id));
    const taskResourceKeys = new Set();
    for (const relation of taskResources) {
      if (relation === null || typeof relation !== 'object'
        || typeof relation.taskId !== 'string' || typeof relation.resourceId !== 'string'
        || !resourceIds.has(relation.resourceId)) {
        throw new ValidationError('taskResources 必须引用备份中的资料');
      }
      const key = `${relation.taskId}:${relation.resourceId}`;
      if (taskResourceKeys.has(key)) throw new ValidationError('taskResources 不能重复');
      taskResourceKeys.add(key);
    }
    const database = await this.#getDatabase();
    const transaction = database.transaction(['resources', 'taskResources', 'resourceBlobs'], 'readwrite');
    const resourcesStore = transaction.objectStore('resources');
    const linksStore = transaction.objectStore('taskResources');
    const blobsStore = transaction.objectStore('resourceBlobs');
    resourcesStore.clear();
    linksStore.clear();
    blobsStore.clear();
    resources.forEach((resource) => {
      resourcesStore.put(metadata(resource));
      if (resource.blob instanceof Blob) blobsStore.put({ id: resource.id, blob: resource.blob });
    });
    taskResources.forEach((relation) => linksStore.put(relation));
    await transactionResult(transaction);
  }
}
