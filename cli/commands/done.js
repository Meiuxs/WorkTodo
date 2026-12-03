import { expectedRevision, resolveTask } from './resolve-task.js';

export async function doneCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  return context.recurringService.complete(task.id, expectedRevision(parsed, task), { force: parsed.options.force === true });
}
