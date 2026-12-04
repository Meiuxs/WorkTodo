import { assertLocalDate, toLocalDate } from '../../src/domain/dates.js';
import { ValidationError } from '../../src/domain/errors.js';
import { resolveDateOption } from '../../cli/args.js';

const PRIORITIES = ['none', 'low', 'medium', 'high'];

function todayLocalDate() {
  return toLocalDate(new Date());
}

function objectSchema(properties = {}, required = []) {
  return {
    type: 'object',
    properties,
    ...(required.length === 0 ? {} : { required }),
    additionalProperties: false,
  };
}

const ID_PROPERTY = { type: 'string', description: '任务 ID' };
const REVISION_PROPERTY = {
  type: 'integer',
  minimum: 0,
  description: '任务当前 revision；用于避免覆盖其他编辑，缺省时读取最新 revision',
};
const FORCE_PROPERTY = {
  type: 'boolean',
  description: '为 true 时级联处理子任务；默认 false，仅在明确确认后使用',
};
const DATE_PROPERTY = {
  type: ['string', 'null'],
  description: '本地日期 YYYY-MM-DD、today、tomorrow 或 inbox；null 或 "inbox" 表示收集箱',
};
const NULLABLE_CATEGORY_PROPERTY = {
  type: ['string', 'null'],
  description: '分类 ID 或名称；null 表示不设置分类，名称不存在时报错，不会自动创建',
};

function requireNonEmptyString(value, message) {
  if (typeof value !== 'string' || value.trim() === '') throw new ValidationError(message);
  return value.trim();
}

function assertRevision(value) {
  if (!Number.isInteger(value) || value < 0) {
    throw new ValidationError('expectedRevision 必须是非负整数');
  }
  return value;
}

// 与 CLI 的 --date 解释保持一致：today/tomorrow 由 resolveDateOption 展开，
// 其余值按本地日期校验；null 与 inbox 都表示收集箱。
function resolveDate(value, fieldName) {
  if (value === null) return null;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError(`${fieldName} 必须是 YYYY-MM-DD、today、tomorrow 或 inbox`);
  }
  const date = resolveDateOption(value.trim());
  if (date === null) return null;
  assertLocalDate(date, fieldName);
  return date;
}

function resolvePostponeDate(value) {
  if (value === undefined || value === null) throw new ValidationError('postpone_task 需要日期');
  if (typeof value !== 'string' || value.trim() === '') throw new ValidationError('postpone_task 需要日期');
  const date = resolveDateOption(value.trim());
  if (date === null) throw new ValidationError('推迟日期不能是收集箱');
  assertLocalDate(date, '推迟日期');
  return date;
}

async function resolveCategoryId(services, value) {
  if (value === null) return null;
  if (typeof value !== 'string' || value.trim() === '') {
    throw new ValidationError(`找不到分类 ${value}`);
  }
  const categories = await services.taskService.listCategories();
  const match = categories.find((item) => item.id === value || item.name === value);
  if (match === undefined) throw new ValidationError(`找不到分类 ${value}`);
  return match.id;
}

async function resolveTagIds(services, value) {
  if (!Array.isArray(value)) throw new ValidationError('tags 必须是字符串数组');
  const tags = await services.tagService.list();
  return value.map((item) => {
    const match = typeof item === 'string'
      ? tags.find((tag) => tag.id === item || tag.name === item)
      : undefined;
    if (match === undefined) throw new ValidationError(`找不到标签 ${item}`);
    return match.id;
  });
}

async function resolveOptionalDateInput(params, key, fieldName) {
  if (params[key] === undefined) return undefined;
  return resolveDate(params[key], fieldName);
}

async function buildChanges(services, input) {
  const changes = {};
  for (const key of ['title', 'description', 'priority', 'startTime', 'dueTime', 'starred']) {
    if (input[key] !== undefined) changes[key] = input[key];
  }
  const scheduledDate = await resolveOptionalDateInput(input, 'date', '计划日期');
  if (scheduledDate !== undefined) changes.scheduledDate = scheduledDate;
  if (input.category !== undefined) {
    changes.categoryId = await resolveCategoryId(services, input.category);
  }
  if (input.tags !== undefined) {
    changes.tagIds = await resolveTagIds(services, input.tags);
  }
  return changes;
}

async function revisionOf(services, id, expectedRevision) {
  if (expectedRevision !== undefined) return assertRevision(expectedRevision);
  return (await services.taskService.getTask(id)).revision;
}

// 冲突必须让调用方看到最新 revision 才能重试；重读失败（任务被删）时不能
// 把异常冒泡成 -32603，否则 AI 拿不到可理解的失败原因。
function createRunner(services) {
  return async function runTool(id, fn) {
    try {
      return await fn();
    } catch (error) {
      if (error?.name !== 'ConflictError') throw error;
      try {
        const task = await services.taskService.getTask(id);
        return {
          text: `任务已被其他编辑更新，最新 revision 是 ${task.revision}，请重新读取后再试。`,
          structuredContent: { task, revision: task.revision },
          isError: true,
        };
      } catch {
        return { text: `任务 ${id} 已被删除，无法读取最新版本。`, isError: true };
      }
    }
  };
}

// 父任务级联拒绝是服务层的固定业务文案；写入工具必须在此基础上告诉 AI
// 下一步可用的参数，否则调用方只能看到“不能做”，不知道如何确认级联。
async function withForceHint(fn, message, hint) {
  try {
    return await fn();
  } catch (error) {
    if (error?.name === 'ValidationError' && error.message === message) {
      throw new ValidationError(`${message}；${hint}`);
    }
    throw error;
  }
}

export function createWriteTools({ services }) {
  const runTool = createRunner(services);

  function createTaskTool() {
    return {
      name: 'create_task',
      description: '新建一个任务；date 缺省为今天，传 null 或 inbox 时放入收集箱',
      inputSchema: objectSchema({
        title: { type: 'string', description: '任务标题' },
        date: DATE_PROPERTY,
        startTime: { type: 'string', description: '开始时间 HH:mm，必须与 dueTime 同时提供' },
        dueTime: { type: 'string', description: '截止时间 HH:mm，必须与 startTime 同时提供' },
        priority: { type: 'string', enum: PRIORITIES, description: '优先级，缺省为 none' },
        category: NULLABLE_CATEGORY_PROPERTY,
        tags: { type: 'array', items: { type: 'string' }, description: '标签 ID 或名称列表；不存在时报错' },
        description: { type: 'string', description: '任务描述' },
      }, ['title']),
      async handler(params = {}) {
        const input = { title: params.title };
        input.scheduledDate = params.date === undefined
          ? todayLocalDate()
          : resolveDate(params.date, '计划日期');
        for (const key of ['startTime', 'dueTime', 'priority', 'description']) {
          if (params[key] !== undefined) input[key] = params[key];
        }
        if (params.category !== undefined) {
          input.categoryId = await resolveCategoryId(services, params.category);
        }
        if (params.tags !== undefined) input.tagIds = await resolveTagIds(services, params.tags);
        const { task } = await services.taskService.create(input);
        return {
          text: `已创建任务：${task.title}`,
          structuredContent: { task },
        };
      },
    };
  }

  function updateTaskTool() {
    return {
      name: 'update_task',
      description: '修改任务字段；必须携带 expectedRevision，避免覆盖其他编辑',
      inputSchema: objectSchema({
        id: ID_PROPERTY,
        expectedRevision: { ...REVISION_PROPERTY, description: '任务当前 revision，必须由调用方提供' },
        title: { type: 'string', description: '任务标题' },
        description: { type: 'string', description: '任务描述' },
        date: DATE_PROPERTY,
        startTime: { type: 'string', description: '开始时间 HH:mm，必须与 dueTime 同时提供' },
        dueTime: { type: 'string', description: '截止时间 HH:mm，必须与 startTime 同时提供' },
        priority: { type: 'string', enum: PRIORITIES, description: '优先级' },
        category: { ...NULLABLE_CATEGORY_PROPERTY, description: '分类 ID 或名称；传 null 清除分类' },
        tags: { type: 'array', items: { type: 'string' }, description: '标签 ID 或名称列表；空数组表示清空' },
        starred: { type: 'boolean', description: '是否星标' },
      }, ['id', 'expectedRevision']),
      async handler(params = {}) {
        const id = requireNonEmptyString(params.id, 'update_task 需要任务 ID');
        const expectedRevision = assertRevision(params.expectedRevision);
        return runTool(id, async () => {
          const changes = await buildChanges(services, params);
          const { task } = await services.taskService.edit(id, changes, expectedRevision);
          return {
            text: `已更新任务：${task.title}`,
            structuredContent: { task },
          };
        });
      },
    };
  }

  function simpleStatusTool({ name, description, apply, summarize }) {
    return {
      name,
      description,
      inputSchema: objectSchema({
        id: ID_PROPERTY,
        expectedRevision: REVISION_PROPERTY,
        force: FORCE_PROPERTY,
      }, ['id']),
      async handler(params = {}) {
        const id = requireNonEmptyString(params.id, `${name} 需要任务 ID`);
        return runTool(id, async () => {
          const revision = await revisionOf(services, id, params.expectedRevision);
          const { task } = await apply(id, revision);
          return {
            text: summarize(task),
            structuredContent: { task },
          };
        });
      },
    };
  }

  function completeTaskTool() {
    return {
      name: 'complete_task',
      description: '完成一个任务；父任务有未完成子任务时需要 force 才会级联完成，nextTaskCreated 表示是否生成了下一实例',
      inputSchema: objectSchema({
        id: ID_PROPERTY,
        expectedRevision: REVISION_PROPERTY,
        force: FORCE_PROPERTY,
      }, ['id']),
      async handler(params = {}) {
        const id = requireNonEmptyString(params.id, 'complete_task 需要任务 ID');
        return runTool(id, async () => {
          const revision = await revisionOf(services, id, params.expectedRevision);
          const result = await withForceHint(
            () => services.recurringService.complete(id, revision, { force: params.force === true }),
            '父任务仍有未完成子任务',
            '如确认级联完成请传 force: true',
          );
          const structuredContent = { task: result.task };
          if (result.completedChildren !== undefined && result.completedChildren.length > 0) {
            structuredContent.completedChildren = result.completedChildren;
          }
          if (result.nextTask !== null && result.nextTask !== undefined) {
            structuredContent.nextTask = result.nextTask;
          }
          structuredContent.nextTaskCreated = result.nextTaskCreated === true;
          const next = result.nextTask === null || result.nextTask === undefined
            ? ''
            : `，下一次安排在 ${result.nextTask.scheduledDate}`;
          return {
            text: `已完成任务：${result.task.title}${next}`,
            structuredContent,
          };
        });
      },
    };
  }

  function restoreTaskTool() {
    return {
      name: 'restore_task',
      description: '恢复已完成或已取消的任务；父任务有已完成子任务时需要 force 才会级联恢复',
      inputSchema: objectSchema({
        id: ID_PROPERTY,
        expectedRevision: REVISION_PROPERTY,
        force: FORCE_PROPERTY,
      }, ['id']),
      async handler(params = {}) {
        const id = requireNonEmptyString(params.id, 'restore_task 需要任务 ID');
        return runTool(id, async () => {
          const revision = await revisionOf(services, id, params.expectedRevision);
          const result = await withForceHint(
            () => services.subtaskService.restoreParent(id, revision, { force: params.force === true }),
            '父任务有已完成子任务',
            '如确认一并恢复请传 force: true',
          );
          const structuredContent = { task: result.task };
          if (result.restoredChildren !== undefined && result.restoredChildren.length > 0) {
            structuredContent.restoredChildren = result.restoredChildren;
          }
          return {
            text: `已恢复任务：${result.task.title}`,
            structuredContent,
          };
        });
      },
    };
  }

  function postponeTaskTool() {
    return {
      name: 'postpone_task',
      description: '把任务推迟到指定日期；日期必须晚于当前计划日期',
      inputSchema: objectSchema({
        id: ID_PROPERTY,
        date: { type: 'string', description: '推迟到的本地日期 YYYY-MM-DD、today 或 tomorrow' },
        expectedRevision: REVISION_PROPERTY,
      }, ['id', 'date']),
      async handler(params = {}) {
        const id = requireNonEmptyString(params.id, 'postpone_task 需要任务 ID');
        const date = resolvePostponeDate(params.date);
        return runTool(id, async () => {
          const revision = await revisionOf(services, id, params.expectedRevision);
          const { task } = await services.taskService.postpone(id, date, revision);
          return {
            text: `已将任务推迟到 ${task.scheduledDate}`,
            structuredContent: { task },
          };
        });
      },
    };
  }

  function createCategoryTool() {
    return {
      name: 'create_category',
      description: '创建一个分类；允许同名，返回新分类',
      inputSchema: objectSchema({
        name: { type: 'string', description: '分类名称' },
      }, ['name']),
      async handler(params = {}) {
        const name = requireNonEmptyString(params.name, 'create_category 需要分类名称');
        const category = await services.taskService.createCategory(name);
        return {
          text: `已创建分类：${category.name}`,
          structuredContent: { category },
        };
      },
    };
  }

  function createTagTool() {
    return {
      name: 'create_tag',
      description: '新建任务标签；重名时返回错误，不会修改现有标签',
      inputSchema: objectSchema({
        name: { type: 'string', description: '标签名称' },
      }, ['name']),
      async handler(params = {}) {
        const name = requireNonEmptyString(params.name, 'create_tag 需要标签名称');
        const tag = await services.tagService.create(name);
        return {
          text: `已创建标签：${tag.name}`,
          structuredContent: { tag },
        };
      },
    };
  }

  return [
    createTaskTool(),
    updateTaskTool(),
    simpleStatusTool({
      name: 'start_task',
      description: '开始一个待办任务',
      apply: (id, revision) => services.taskService.start(id, revision),
      summarize: (task) => `已开始任务：${task.title}`,
    }),
    completeTaskTool(),
    simpleStatusTool({
      name: 'cancel_task',
      description: '取消一个待办任务',
      apply: (id, revision) => services.taskService.cancel(id, revision),
      summarize: (task) => `已取消任务：${task.title}`,
    }),
    simpleStatusTool({
      name: 'trash_task',
      description: '把任务移入回收站，不会永久删除',
      apply: (id, revision) => services.taskService.trash(id, revision),
      summarize: (task) => `已移入回收站：${task.title}`,
    }),
    restoreTaskTool(),
    simpleStatusTool({
      name: 'untrash_task',
      description: '把任务从回收站移回原状态',
      apply: (id, revision) => services.taskService.untrash(id, revision),
      summarize: (task) => `已从回收站恢复：${task.title}`,
    }),
    postponeTaskTool(),
    createCategoryTool(),
    createTagTool(),
  ];
}
