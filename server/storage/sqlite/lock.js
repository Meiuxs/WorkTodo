import { closeSync, mkdirSync, openSync, readFileSync, unlinkSync, writeSync } from 'node:fs';
import path from 'node:path';

const MAX_ACQUIRE_ATTEMPTS = 5;

function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

function readOwner(file, name) {
  let owner;
  try {
    owner = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    throw new Error(`锁文件 ${name} 无法读取，请手动检查 ${file}`);
  }
  return owner;
}

export function acquireLock(dataDir, name) {
  mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, name);
  for (let attempt = 0; attempt < MAX_ACQUIRE_ATTEMPTS; attempt += 1) {
    let fd;
    try {
      fd = openSync(file, 'wx');
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const owner = readOwner(file, name);
      if (isAlive(owner?.pid)) {
        throw new Error(`另一个 WorkTodo 进程正在使用数据目录（PID ${owner.pid}）`);
      }
      try {
        unlinkSync(file);
      } catch (unlinkError) {
        // 另一个进程可能已先一步清理了陈旧锁文件。
        if (unlinkError.code !== 'ENOENT') throw unlinkError;
      }
      continue;
    }
    try {
      writeSync(fd, JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }));
    } catch (error) {
      try { closeSync(fd); } catch {}
      try { unlinkSync(file); } catch {}
      throw error;
    }
    try {
      closeSync(fd);
    } catch (error) {
      try { unlinkSync(file); } catch {}
      throw error;
    }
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
