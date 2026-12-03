// 与 IndexedDB 设置仓储一致：任务数组绝不能写进设置，先递归拒绝再落库。
function assertNoTaskArray(value) {
  if (value === null || typeof value !== 'object') return;
  for (const [key, child] of Object.entries(value)) {
    if (key === 'tasks' && Array.isArray(child)) {
      throw new TypeError('任务数据必须保存到 SQLite，不能保存到设置');
    }
    assertNoTaskArray(child);
  }
}

export class SqliteSettingsRepository {
  #connection;

  constructor({ connection }) { this.#connection = connection; }

  #read(key) {
    const row = this.#connection.db.prepare('SELECT value FROM app_state WHERE key = ?').get(key);
    return row === undefined ? undefined : JSON.parse(row.value);
  }

  #write(key, value) {
    assertNoTaskArray(value);
    this.#connection.db.prepare('INSERT OR REPLACE INTO app_state (key, value) VALUES (?, ?)')
      .run(key, JSON.stringify(value));
    return structuredClone(value);
  }

  async getSettings() { return this.#read('settings'); }
  async saveSettings(settings) { return this.#write('settings', settings); }
  async getMetadata() { return this.#read('metadata'); }
  async saveMetadata(metadata) { return this.#write('metadata', metadata); }
}
