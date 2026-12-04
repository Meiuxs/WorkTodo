import { expectedRevision, resolveTask } from './resolve-task.js';

export async function cancelCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  return context.taskService.cancel(task.id, expectedRevision(parsed, task));
}
