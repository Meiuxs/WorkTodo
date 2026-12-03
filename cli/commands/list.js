import { UsageError } from '../args.js';
import { toLocalDate } from '../../src/domain/dates.js';

export async function listCommand(parsed, context) {
  const scope = parsed.positionals[0] ?? 'today';
  const today = toLocalDate(new Date());
  const tasks = scope === 'today' ? await context.query.today(today)
    : scope === 'inbox' ? await context.query.inbox()
    : scope === 'week' ? (await context.query.week(today)).tasks
    : scope === 'completed' ? await context.query.completed()
    : scope === 'trash' ? await context.query.trashed()
    : scope === 'all' ? await context.query.search({})
    : (() => { throw new UsageError(`未知列表：${scope}`); })();
  return tasks.map((task) => ({
    id: task.id.slice(0, 8),
    title: task.title,
    lifecycle: task.lifecycle,
    scheduledDate: task.scheduledDate,
  }));
}
