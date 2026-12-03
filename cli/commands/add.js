import { UsageError } from '../args.js';
import { addLocalDays, toLocalDate } from '../../src/domain/dates.js';

export async function addCommand(parsed, context) {
  const [title] = parsed.positionals;
  if (title === undefined) throw new UsageError('add 需要任务标题');
  const today = toLocalDate(new Date());
  const date = parsed.options.date ?? 'today';
  const scheduledDate = date === 'inbox' ? null
    : date === 'today' ? today
    : date === 'tomorrow' ? addLocalDays(today, 1)
    : date;
  return context.taskService.create({
    title,
    scheduledDate,
    startTime: parsed.options.time ?? null,
    dueTime: parsed.options['due-time'] ?? null,
  });
}
