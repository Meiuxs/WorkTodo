import { createSearchIndexRecord } from '../../src/data/search-index.js';

export function installIdbKeyRange() {
  globalThis.IDBKeyRange = {
    only: (value) => ({ includes: (key) => key === value }),
    bound: (lower, upper, lowerOpen = false, upperOpen = false) => ({
      includes: (key) => (
        (lowerOpen ? key > lower : key >= lower)
        && (upperOpen ? key < upper : key <= upper)
      ),
    }),
  };
}

export function asyncRequest(result) {
  const request = { result: structuredClone(result) };
  queueMicrotask(() => request.onsuccess?.());
  return request;
}

function keysFor(record, keyPath, multiEntry) {
  const value = record[keyPath];
  if (value === null || value === undefined) return [];
  if (multiEntry && Array.isArray(value)) return value;
  return [value];
}

export class IndexedDbFake {
  #stores;

  constructor({ tasks = [], events = [], tags = [], taskResources = [] } = {}) {
    this.indexReads = [];
    this.transactionLog = [];
    this.#stores = new Map([
      ['tasks', new Map(tasks.map((task) => [task.id, structuredClone(task)]))],
      ['categories', new Map()],
      ['events', new Map(events.map((event) => [event.id, structuredClone(event)]))],
      ['tags', new Map(tags.map((tag) => [tag.id, structuredClone(tag)]))],
      ['recurringTemplates', new Map()],
      ['taskResources', new Map(taskResources.map((relation) => [`${relation.taskId}:${relation.resourceId}`, structuredClone(relation)]))],
      ['resources', new Map()],
      ['resourceBlobs', new Map()],
      [
        'searchIndex',
        new Map(tasks.map((task) => {
          const record = createSearchIndexRecord(task);
          return [record.taskId, record];
        })),
      ],
    ]);
  }

  transaction(names, mode = 'readonly') {
    const storeNames = Array.isArray(names) ? [...names] : [names];
    for (const name of storeNames) {
      if (!this.#stores.has(name)) throw new Error(`store 不存在: ${name}`);
    }
    this.transactionLog.push({ storeNames, mode });
    const transaction = { aborted: false };
    transaction.abort = () => {
      if (transaction.aborted) return;
      transaction.aborted = true;
      transaction.error ??= new Error('IndexedDB 事务已中止');
      queueMicrotask(() => transaction.onabort?.());
    };
    setTimeout(() => {
      if (!transaction.aborted) transaction.oncomplete?.();
    }, 0);
    transaction.objectStore = (name) => this.#store(name);
    return transaction;
  }

  #store(name) {
    const database = this;
    const records = this.#stores.get(name);
    const keyPath = name === 'searchIndex' || name === 'taskResources' ? 'taskId' : 'id';
    const indexes = name === 'searchIndex'
      ? { grams: { keyPath: 'grams', multiEntry: true } }
      : {
          scheduledDate: { keyPath: 'scheduledDate' },
          lifecycle: { keyPath: 'lifecycle' },
          completedAt: { keyPath: 'completedAt' },
          createdAt: { keyPath: 'createdAt' },
          categoryId: { keyPath: 'categoryId' },
          trashedAt: { keyPath: 'trashedAt' },
          tagIds: { keyPath: 'tagIds', multiEntry: true },
          occurrenceKey: { keyPath: 'occurrenceKey' },
          parentId: { keyPath: 'parentId' },
          taskId: { keyPath: 'taskId' },
          occurredAt: { keyPath: 'occurredAt' },
          resourceId: { keyPath: 'resourceId' },
        };
    const getRecords = (range) => [...records.values()]
      .filter((record) => range === undefined || range.includes(record[keyPath]))
      .sort((left, right) => compareIndexedKeys(left[keyPath], right[keyPath]))
      .map((record) => structuredClone(record));

    return {
      get(key) {
        const record = records.get(Array.isArray(key) ? key.join(':') : key);
        return asyncRequest(record);
      },
      getAll(range) {
        return asyncRequest(getRecords(range));
      },
      getAllKeys(range) {
        const values = [...records.values()]
          .filter((record) => range === undefined || range.includes(record[keyPath]))
          .map((record) => record[keyPath])
          .sort();
        return asyncRequest(values);
      },
      add(record) {
        const primaryKey = name === 'taskResources' ? `${record.taskId}:${record.resourceId}` : record[keyPath];
        if (records.has(primaryKey)) throw new Error('主键已存在');
        records.set(primaryKey, structuredClone(record));
      },
      put(record) {
        const primaryKey = name === 'taskResources' ? `${record.taskId}:${record.resourceId}` : record[keyPath];
        records.set(primaryKey, structuredClone(record));
      },
      clear() {
        records.clear();
      },
      delete(key) {
        records.delete(Array.isArray(key) ? key.join(':') : key);
      },
      index(indexName) {
        const definition = indexes[indexName];
        if (definition === undefined) throw new Error(`索引不存在: ${indexName}`);
        const matching = (range) => {
          database.indexReads.push({ storeName: name, indexName, range });
          return [...records.entries()]
            .map(([primaryKey, record]) => {
              const matchingKeys = keysFor(record, definition.keyPath, definition.multiEntry)
                .filter((key) => range === undefined || range.includes(key))
                .sort(compareIndexedKeys);
              return matchingKeys.length === 0
                ? null
                : { indexKey: matchingKeys[0], primaryKey, record };
            })
            .filter((entry) => entry !== null)
            .sort((left, right) => (
              compareIndexedKeys(left.indexKey, right.indexKey)
              || compareIndexedKeys(left.primaryKey, right.primaryKey)
            ));
        };
        return {
          get(range) {
            return asyncRequest(matching(range).at(0)?.record);
          },
          getAll(range) {
            return asyncRequest(matching(range).map(({ record }) => record));
          },
          getAllKeys(range) {
            const keys = matching(range)
              .map(({ primaryKey }) => primaryKey);
            return asyncRequest(keys);
          },
        };
      },
    };
  }

  snapshot() {
    return Object.fromEntries(
      [...this.#stores].map(([name, records]) => [
        name,
        structuredClone([...records.values()]),
      ]),
    );
  }
}

function compareIndexedKeys(left, right) {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}
