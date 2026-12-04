import { ValidationError } from '../../src/domain/errors.js';
import { expectedRevision, resolveTask } from './resolve-task.js';

export async function restoreCommand(parsed, context) {
  const task = await resolveTask(context, parsed.positionals[0]);
  try {
    return await context.subtaskService.restoreParent(task.id, expectedRevision(parsed, task), {
      force: parsed.options.force === true,
    });
  } catch (error) {
    // 服务的原始文案只说“有已完成子任务”，CLI 用户需要知道下一步该加什么参数。
    if (error instanceof ValidationError && /已完成子任务/.test(error.message)) {
      throw new ValidationError('父任务有已完成子任务，请加 --force 级联恢复');
    }
    throw error;
  }
}
