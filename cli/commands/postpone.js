import { UsageError } from '../args.js';
import { expectedRevision, resolveTask } from './resolve-task.js';

export async function postponeCommand(parsed, context) {
  const [prefix, date] = parsed.positionals;
  if (date === undefined) throw new UsageError('postpone 需要任务 ID 与日期');
  const task = await resolveTask(context, prefix);
  return context.taskService.postpone(task.id, date, expectedRevision(parsed, task));
}
