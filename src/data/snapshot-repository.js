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

/* 快照仓储只做存取与保留份数，不理解备份内容；
   校验、恢复和数据替换仍由 BackupService 统一负责。 */
export class SnapshotRepository {
  #database;

  constructor(database = null) {
    this.#database = database ?? openWorkTodoDatabase();
  }

  async list() {
    const database = await this.#database;
    const snapshots = await requestResult(database.transaction('snapshots').objectStore('snapshots').getAll());
    return snapshots
      .map(clone)
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async get(id) {
    const database = await this.#database;
    const snapshot = await requestResult(database.transaction('snapshots').objectStore('snapshots').get(id));
    return snapshot === undefined ? undefined : clone(snapshot);
  }

  async create(snapshot) {
    const database = await this.#database;
    const transaction = database.transaction('snapshots', 'readwrite');
    transaction.objectStore('snapshots').put(clone(snapshot));
    await transactionResult(transaction);
    return clone(snapshot);
  }

  async remove(id) {
    const database = await this.#database;
    const transaction = database.transaction('snapshots', 'readwrite');
    transaction.objectStore('snapshots').delete(id);
    await transactionResult(transaction);
  }

  /* 只保留最新 keep 份：多删少补都在同一个事务里完成，
     避免并发打开两个工作台时各自删到不同结果。 */
  async prune(keep) {
    const database = await this.#database;
    const transaction = database.transaction('snapshots', 'readwrite');
    const store = transaction.objectStore('snapshots');
    const all = await requestResult(store.getAll());
    const stale = all
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(keep);
    for (const snapshot of stale) store.delete(snapshot.id);
    await transactionResult(transaction);
    return stale.length;
  }
}
