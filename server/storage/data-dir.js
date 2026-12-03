import { chmodSync, existsSync, mkdirSync } from 'node:fs';

// chmod 是尽力而为：Windows 忽略 POSIX 权限位，部分虚拟文件系统也不支持。
// 权限收紧失败不应阻止数据库启动，但真正需要权限的写入仍会按各自错误暴露。
function chmodBestEffort(target, mode) {
  try {
    chmodSync(target, mode);
  } catch (error) {
    if (['EPERM', 'ENOSYS', 'EACCES'].includes(error?.code)) return;
    throw error;
  }
}

// spec §7.1：数据目录与数据库只允许当前用户访问。
export function ensurePrivateDirectory(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  chmodBestEffort(directory, 0o700);
}

export function secureDatabaseFiles(dbPath) {
  chmodBestEffort(dbPath, 0o600);
  for (const suffix of ['-wal', '-shm']) {
    const companion = `${dbPath}${suffix}`;
    if (existsSync(companion)) chmodBestEffort(companion, 0o600);
  }
}
