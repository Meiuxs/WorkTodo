import { toLocalDate } from '../domain/dates.js';

function defaultNow() {
  return new Date();
}

function snapshotMeta(snapshot) {
  return {
    id: snapshot.id,
    createdAt: snapshot.createdAt,
    appVersion: snapshot.appVersion,
    taskCount: snapshot.taskCount,
    resourceCount: snapshot.resourceCount,
    size: snapshot.size,
  };
}

/* 本地快照：每天首次打开工作台时留一份完整恢复点，只保留最近 N 份。
   快照与“导出备份”分开计数，恢复走 BackupService 的覆盖导入，保留文件副本。 */
export class SnapshotService {
  #backupService;
  #repository;
  #now;
  #generateId;
  #appVersion;
  #keep;

  constructor({
    backupService,
    repository,
    now = defaultNow,
    generateId,
    appVersion = '0.1.0',
    keep = 7,
  }) {
    this.#backupService = backupService;
    this.#repository = repository;
    this.#now = now;
    this.#generateId = generateId;
    this.#appVersion = appVersion;
    this.#keep = keep;
  }

  async list() {
    return (await this.#repository.list()).map(snapshotMeta);
  }

  async create() {
    const backup = await this.#backupService.createBackup({ trackExport: false });
    const json = this.#backupService.serializeBackup(backup);
    const blobs = await this.#backupService.exportBlobCopies?.() ?? [];
    const snapshot = {
      id: this.#generateId(),
      createdAt: backup.exportedAt,
      appVersion: this.#appVersion,
      taskCount: backup.tasks.length,
      resourceCount: backup.resources.length,
      size: json.length,
      json,
      blobs,
    };
    await this.#repository.create(snapshot);
    await this.#repository.prune(this.#keep);
    return snapshotMeta(snapshot);
  }

  /* 每天最多一次：同一本地日期已有快照就跳过，避免每开一次工作台就写一份。
     跨天判断按本地日期，用户在 23:59 与次日 00:01 打开会得到两份，这是预期行为。 */
  async ensureDaily() {
    const today = toLocalDate(this.#now());
    const latest = (await this.#repository.list())[0];
    if (latest !== undefined && toLocalDate(new Date(latest.createdAt)) === today) return null;
    return this.create();
  }

  async restore(id) {
    const snapshot = await this.#repository.get(id);
    if (snapshot === undefined) throw new Error('这份本地快照已经不存在');
    const blobs = new Map(snapshot.blobs ?? []);
    return this.#backupService.importBackup(snapshot.json, 'replace', { blobs });
  }

  async remove(id) {
    await this.#repository.remove(id);
  }
}
