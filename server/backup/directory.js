import { lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { ValidationError } from '../../src/domain/errors.js';
import { MAX_RESOURCE_COPY_BYTES } from '../../src/domain/resource.js';

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

// 导出与导入共用同一条标识校验：这类文件路径直接来自备份内容或数据库，
// 任何允许 `/`、`\` 或 `..` 的 id 都必须拒绝，并再次确认解析结果仍在 blobs/ 内。
async function blobPath(blobsDir, id) {
  if (typeof id !== 'string' || !SAFE_ID.test(id)) {
    throw new ValidationError(`资料 ID 不安全：${id}`);
  }
  const base = path.resolve(blobsDir);
  const target = path.resolve(base, id);
  if (!target.startsWith(base + path.sep)) {
    throw new ValidationError(`资料路径越界：${id}`);
  }
  return target;
}

async function pathExists(target) {
  try {
    await stat(target);
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}

/**
 * blobs/ 是备份目录的直接子目录。导入前先确认它本身不是链接，
 * 再用 realpath 兜底，避免父路径或目录被替换后读到备份目录之外的文件。
 * 返回 null 表示 blobs/ 不存在，调用方应按“全部副本缺失”处理。
 */
async function resolveBlobsDirectory(resolvedSource) {
  const blobsDir = path.join(resolvedSource, 'blobs');
  let info;
  try {
    info = await lstat(blobsDir);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  if (info.isSymbolicLink() || !info.isDirectory()) {
    throw new ValidationError('blobs 必须是目录且不能是符号链接');
  }
  const [realSource, realBlobs] = await Promise.all([
    realpath(resolvedSource),
    realpath(blobsDir),
  ]);
  if (path.relative(realSource, realBlobs) !== 'blobs') {
    throw new ValidationError('blobs 必须是目录且不能是符号链接');
  }
  return blobsDir;
}

/**
 * 导出目录备份：backup.json 保存元数据，blobs/<resourceId> 保存文件副本。
 * 先写入目标父目录下的临时目录，成功后原子 rename；失败则删除临时目录，
 * 避免留下半份备份或覆盖已存在的目标目录。
 */
export async function exportDirectoryBackup({ targetDir, backupService, withTransaction }) {
  const resolvedTarget = path.resolve(targetDir);
  if (await pathExists(resolvedTarget)) {
    throw new ValidationError('目标目录已存在');
  }
  const parentDir = path.dirname(resolvedTarget);
  let parentInfo;
  try {
    parentInfo = await stat(parentDir);
  } catch (error) {
    if (error.code === 'ENOENT') throw new ValidationError('目标目录的父目录不存在');
    throw error;
  }
  if (!parentInfo.isDirectory()) throw new ValidationError('目标目录的父目录不存在');

  const temp = await mkdtemp(path.join(parentDir, '.worktodo-export-'));
  try {
    // createBackup 会写 lastExportedAt 元数据；与 HTTP 导出相同，必须一开始就
    // 取得写锁，否则 DEFERRED 读快照在 WAL 下升级写锁会报 SQLITE_BUSY_SNAPSHOT。
    const snapshot = await withTransaction(
      () => backupService.createBackup({ includeBlobs: true }),
      'IMMEDIATE',
    );
    const blobsDir = path.join(temp, 'blobs');
    await mkdir(blobsDir);
    let fileCount = 0;
    for (const resource of snapshot.resources) {
      if (!(resource.blob instanceof Blob)) continue;
      const buffer = Buffer.from(await resource.blob.arrayBuffer());
      await writeFile(await blobPath(blobsDir, resource.id), buffer);
      fileCount += 1;
    }
    const metadata = {
      ...snapshot,
      resources: snapshot.resources.map(({ blob: _blob, ...rest }) => ({
        ...rest,
        blob: null,
        copyIncluded: rest.storageMode === 'copy' ? false : null,
      })),
      // createBackup 已按“copy 但缺 Blob”统计；这里只透传，不能再硬编码为 0。
      resourceCopyWarnings: snapshot.resourceCopyWarnings ?? 0,
    };
    await writeFile(path.join(temp, 'backup.json'), backupService.serializeBackup(metadata));
    await rename(temp, resolvedTarget);
    return {
      fileCount,
      taskCount: snapshot.tasks.length,
      resourceCopyWarnings: snapshot.resourceCopyWarnings ?? 0,
    };
  } catch (error) {
    await rm(temp, { recursive: true, force: true });
    throw error;
  }
}

/**
 * 导入目录备份：backup.json 中的文件资源不含 Blob，副本从 blobs/<resourceId> 读入后
 * 以 Map 注入 replace 导入。缺失文件不阻断导入，只在结果中报告 missingBlobs。
 */
export async function importDirectoryBackup({ sourceDir, backupService, withTransaction }) {
  const resolvedSource = path.resolve(sourceDir);
  let text;
  try {
    text = await readFile(path.join(resolvedSource, 'backup.json'), 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') throw new ValidationError('备份目录缺少 backup.json');
    throw error;
  }
  const backup = backupService.validateBackup(text);
  const blobsDir = await resolveBlobsDirectory(resolvedSource);
  const blobs = new Map();
  const missingBlobs = [];
  if (blobsDir === null) {
    for (const resource of backup.resources) {
      if (resource.storageMode === 'copy') missingBlobs.push(resource.id);
    }
  } else {
    for (const resource of backup.resources) {
      if (resource.storageMode !== 'copy') continue;
      const file = await blobPath(blobsDir, resource.id);
      try {
        // 必须先 lstat：readFile 会跟随符号链接，可能把备份目录之外的文件读进数据库。
        const info = await lstat(file);
        if (info.isSymbolicLink()) {
          throw new ValidationError(`资料文件不能是符号链接：${resource.id}`);
        }
        if (!info.isFile()) {
          throw new ValidationError(`资料文件必须是普通文件：${resource.id}`);
        }
        if (info.size > MAX_RESOURCE_COPY_BYTES) {
          throw new ValidationError(`资料文件超过 20MB：${resource.id}`);
        }
        const buffer = await readFile(file);
        // lstat 与 readFile 之间文件可能被替换，读取后再按实际字节数兜底。
        if (buffer.length > MAX_RESOURCE_COPY_BYTES) {
          throw new ValidationError(`资料文件超过 20MB：${resource.id}`);
        }
        blobs.set(resource.id, new Blob([buffer], { type: resource.mimeType ?? '' }));
      } catch (error) {
        if (error.code === 'ENOENT') {
          missingBlobs.push(resource.id);
          continue;
        }
        throw error;
      }
    }
  }
  const result = await withTransaction(
    () => backupService.importBackup(text, 'replace', { blobs }),
    'IMMEDIATE',
  );
  return { ...result, missingBlobs };
}
