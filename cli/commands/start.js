import { expectedRevision, resolveTask } from './resolve-task.js';

export async function startCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  return context.taskService.start(task.id, expectedRevision(parsed, task));
}
