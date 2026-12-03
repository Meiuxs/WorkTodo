import { UsageError } from '../args.js';
import { ValidationError } from '../../src/domain/errors.js';

export async function resolveTask(context, prefix) {
  if (typeof prefix !== 'string' || prefix.length < 4) throw new UsageError('任务 ID 至少需要 4 位');
  const tasks = await context.repositories.tasks.list();
  const matches = tasks.filter((task) => task.id.startsWith(prefix));
  if (matches.length === 0) throw new UsageError(`找不到任务 ${prefix}`);
  if (matches.length > 1) throw new UsageError(`任务前缀 ${prefix} 不唯一：${matches.map((task) => task.id.slice(0, 8)).join(', ')}`);
  return matches[0];
}

export function expectedRevision(parsed, task) {
  const value = parsed.options['expect-revision'];
  if (value === undefined) return task.revision;
  // 在命令层先归一化并校验，避免 done 的 SubtaskService 先做 revision 比较时
  // 把非法输入误报成 ConflictError；非法值必须稳定映射为 ValidationError（退出 3）。
  const revision = typeof value === 'string' && value.trim() !== '' ? Number(value) : Number.NaN;
  if (!Number.isInteger(revision) || revision < 0) {
    throw new ValidationError('expectedRevision 必须是非负整数');
  }
  return revision;
}
