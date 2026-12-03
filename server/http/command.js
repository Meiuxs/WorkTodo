import { HTTP_COMMAND_METHODS } from '../../src/data/contracts.js';
import { ValidationError } from '../../src/domain/errors.js';
import { createTaskEvent } from '../../src/domain/task-event.js';

/**
 * 创建 HTTP 仓储指令处理器。
 *
 * HTTP 请求可以并发到达，而同一 SQLite 连接上的顶层事务必须串行执行；服务层的
 * 读-改-写也需要按指令整体串行，否则两个请求会交错读写同一任务。这里用一条
 * promise 链把“进入指令 → 完成指令”整体排队：只有前一条指令 settle 后，下一条
 * 才开始执行。链上单个失败不会中断后续指令。
 */
export function createCommandHandler({ repositories, now = () => new Date().toISOString(), generateId }) {
  let tail = Promise.resolve();

  function execute({ repo, method, args }) {
    const key = `${repo}.${method}`;
    if (!HTTP_COMMAND_METHODS.has(key)) {
      throw new ValidationError(`不支持的仓储方法：${key}`);
    }
    const target = repositories[repo];
    if (target === undefined || typeof target[method] !== 'function') {
      throw new ValidationError(`不支持的仓储方法：${key}`);
    }
    if (key === 'tasks.deleteCategoryAndMoveTasks') {
      const [categoryId, destinationCategoryId, options = {}] = args;
      const updatedAt = options.updatedAt ?? now();
      return target[method](categoryId, destinationCategoryId, {
        updatedAt,
        createEvent: (task) => createTaskEvent({
          id: generateId(), taskId: task.id, type: 'EDIT', occurredAt: updatedAt,
          detail: { fromCategoryId: categoryId, toCategoryId: destinationCategoryId },
        }),
      });
    }
    if (key === 'tags.deleteAndDetach') {
      const [id, options = {}] = args;
      const updatedAt = options.updatedAt ?? now();
      return target[method](id, {
        updatedAt,
        createEvent: (task) => createTaskEvent({
          id: generateId(), taskId: task.id, type: 'EDIT', occurredAt: updatedAt,
          detail: { removedTagId: id },
        }),
      });
    }
    return target[method](...args);
  }

  return function handle(command) {
    const run = tail.then(() => execute(command));
    // 队列尾部吞掉错误，避免一次失败让后续指令永远无法执行；调用方仍拿到原始 rejection。
    tail = run.catch(() => {});
    return run;
  };
}

export { HTTP_COMMAND_METHODS };
