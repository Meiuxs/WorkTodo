import { UsageError, resolveDateOption } from '../args.js';

export async function addCommand(parsed, context) {
  const [title] = parsed.positionals;
  if (title === undefined) throw new UsageError('add 需要任务标题');
  return context.taskService.create({
    title,
    scheduledDate: resolveDateOption(parsed.options.date ?? 'today'),
    startTime: parsed.options.time ?? null,
    dueTime: parsed.options['due-time'] ?? null,
  });
}
