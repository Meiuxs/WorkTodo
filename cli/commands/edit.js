import { UsageError, resolveDateOption } from '../args.js';
import { expectedRevision, resolveTask } from './resolve-task.js';

export async function editCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  const changes = {};
  for (const key of ['title', 'description', 'priority', 'startTime', 'dueTime']) {
    const option = key === 'startTime' ? 'time' : key === 'dueTime' ? 'due-time' : key;
    if (parsed.options[option] !== undefined) changes[key] = parsed.options[option];
  }
  if (parsed.options.date !== undefined) changes.scheduledDate = resolveDateOption(parsed.options.date);
  if (parsed.options.starred !== undefined) {
    if (!['true', 'false'].includes(parsed.options.starred)) throw new UsageError('--starred 只接受 true 或 false');
    changes.starred = parsed.options.starred === 'true';
  }
  if (parsed.options.category !== undefined) {
    const categories = await context.taskService.listCategories();
    const match = categories.find((item) => item.id === parsed.options.category || item.name === parsed.options.category);
    if (match === undefined) throw new UsageError(`找不到分类 ${parsed.options.category}`);
    changes.categoryId = match.id;
  }
  if (parsed.options.tags !== undefined) {
    const tags = await context.tagService.list();
    changes.tagIds = parsed.options.tags.split(',').filter(Boolean).map((value) => {
      const match = tags.find((tag) => tag.id === value || tag.name === value);
      if (match === undefined) throw new UsageError(`找不到标签 ${value}`);
      return match.id;
    });
  }
  return context.taskService.edit(task.id, changes, expectedRevision(parsed, task));
}
