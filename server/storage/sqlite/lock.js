import { closeSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, statSync, unlinkSync, writeSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

const MAX_ACQUIRE_ATTEMPTS = 5;
// 无法解析的锁文件在写入窗口内可能只是另一个进程还没写完；超过该阈值才按陈旧锁回收。
const CORRUPT_LOCK_GRACE_MS = 1000;

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function statOrNull(file) {
  try {
    return statSync(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function readOwner(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw new Error(`锁文件无法读取，请检查文件权限：${file}`, { cause: error });
  }
  if (text.trim() === '') return null;
  try {
    const owner = JSON.parse(text);
    if (owner === null || typeof owner !== 'object' || Array.isArray(owner)) return null;
    return owner;
  } catch {
    return null;
  }
}

function sameOwner(left, right) {
  return left?.pid === right?.pid && left?.createdAt === right?.createdAt;
}

function createLockFile(file, name, contents) {
  // 先写同目录临时文件并落盘，再用硬链接原子发布；目标存在时 linkSync 以 EEXIST 失败，
  // 因此其他进程永远不会读到半写的锁文件。
  const temporary = path.join(path.dirname(file), `.${name}.${process.pid}.${randomUUID()}.tmp`);
  let fd;
  try {
    fd = openSync(temporary, 'wx', 0o600);
    writeSync(fd, contents);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    linkSync(temporary, file);
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
    try { unlinkSync(temporary); } catch {}
  }
}

/**
 * 回收陈旧锁。删除前重新读取并核对 pid 与 createdAt，避免把另一个进程刚刚建立的活锁删掉。
 * 返回 true 表示锁文件已不存在或由本次调用安全删除；false 表示文件已变化，调用方应重试。
 * expectedOwner 为 null 表示锁文件内容无法解析（需同时满足 mtime 超过宽限期）。
 */
export function recoverStaleLock(file, expectedOwner) {
  const stat = statOrNull(file);
  if (stat === null) return true;
  const current = readOwner(file);
  if (current === undefined) return true;
  if (expectedOwner === null) {
    if (current !== null) return false;
    if (Date.now() - stat.mtimeMs < CORRUPT_LOCK_GRACE_MS) return false;
  } else {
    if (current === null || !sameOwner(current, expectedOwner)) return false;
    if (isAlive(current.pid)) return false;
  }
  try {
    unlinkSync(file);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return true;
}

function createLockHandle(file) {
  return {
    file,
    release: () => {
      try {
        const owner = JSON.parse(readFileSync(file, 'utf8'));
        if (owner?.pid !== process.pid) return;
      } catch {}
      try { unlinkSync(file); } catch {}
    },
  };
}

export function acquireLock(dataDir, name) {
  mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, name);
  const contents = JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() });
  for (let attempt = 0; attempt < MAX_ACQUIRE_ATTEMPTS; attempt += 1) {
    if (createLockFile(file, name, contents)) return createLockHandle(file);

    const owner = readOwner(file);
    if (owner === undefined) continue;
    if (owner === null) {
      const stat = statOrNull(file);
      if (stat === null) continue;
      if (Date.now() - stat.mtimeMs < CORRUPT_LOCK_GRACE_MS) {
        throw new Error(`锁文件 ${name} 内容不完整，可能正由另一个进程创建，请稍后重试或检查 ${file}`);
      }
      if (!recoverStaleLock(file, null)) continue;
      continue;
    }
    if (isAlive(owner.pid)) {
      throw new Error(`另一个 WorkTodo 进程正在使用数据目录（PID ${owner.pid}）`);
    }
    if (!recoverStaleLock(file, owner)) continue;
    continue;
  }
  throw new Error(`无法获取锁文件 ${name}，请手动检查 ${file}`);
}

export function releaseLock(lock) {
  lock?.release();
}

export function acquireServerLock(dataDir) { return acquireLock(dataDir, 'server.lock'); }
export function acquireMigrationLock(dataDir) { return acquireLock(dataDir, 'migration.lock'); }
export function isServerRunning(dataDir) {
  try {
    const owner = JSON.parse(readFileSync(path.join(dataDir, 'server.lock'), 'utf8'));
    return isAlive(owner?.pid);
  } catch {
    return false;
  }
}
