import { expectedRevision, resolveTask } from './resolve-task.js';

export async function untrashCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  return context.taskService.untrash(task.id, expectedRevision(parsed, task));
}
