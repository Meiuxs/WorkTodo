import { resolveTask } from './resolve-task.js';

export async function showCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  return { task };
}
