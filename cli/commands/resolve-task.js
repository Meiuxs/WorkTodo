import { UsageError } from '../args.js';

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
  return value === undefined ? task.revision : Number(value);
}
