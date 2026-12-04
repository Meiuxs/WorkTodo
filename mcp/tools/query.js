import { assertLocalDate, startOfMonth, startOfWeek, toLocalDate } from '../../src/domain/dates.js';
import { ValidationError } from '../../src/domain/errors.js';

function todayLocalDate() {
  return toLocalDate(new Date());
}

function emptySchema(properties = {}, required = []) {
  return {
    type: 'object',
    properties,
    ...(required.length === 0 ? {} : { required }),
    additionalProperties: false,
  };
}

const DATE_PROPERTY = { type: 'string', description: '本地日期，格式 YYYY-MM-DD，缺省为今天' };

function assertOptionalLocalDate(value, fieldName) {
  if (value === undefined) return;
  assertLocalDate(value, fieldName);
}

function requireNonEmptyString(value, message) {
  if (typeof value !== 'string' || value.trim() === '') throw new ValidationError(message);
  return value.trim();
}

function tasksSummary(prefix, count) {
  return count === 0 ? `${prefix}没有任务` : `${prefix}有 ${count} 个任务`;
}

// 工具只做查询与结果整形；参数缺失、类型错误和业务校验都抛 ValidationError，
// 由协议层统一转换为 isError 响应，避免两处错误语义漂移。
export function createQueryTools({ services }) {
  function listTodayTool() {
    return {
      name: 'list_today',
      description: '列出今天需要处理的任务，包含今天到期和已经逾期的任务',
      inputSchema: emptySchema({ date: DATE_PROPERTY }),
      async handler(params = {}) {
        assertOptionalLocalDate(params.date, '查询日期');
        const today = todayLocalDate();
        const date = params.date ?? today;
        const tasks = await services.query.today(date);
        const prefix = date === today ? `今天（${date}）` : `该日（${date}）`;
        return {
          text: tasksSummary(prefix, tasks.length),
          structuredContent: { date, tasks },
        };
      },
    };
  }

  function listInboxTool() {
    return {
      name: 'list_inbox',
      description: '列出收集箱中没有计划日期的待办任务',
      inputSchema: emptySchema(),
      async handler() {
        const tasks = await services.query.inbox();
        return {
          text: tasksSummary('收集箱', tasks.length),
          structuredContent: { tasks },
        };
      },
    };
  }

  function listWeekTool() {
    return {
      name: 'list_week',
      description: '列出指定日期所在自然周（周一至周日）安排的任务',
      inputSchema: emptySchema({ date: DATE_PROPERTY }),
      async handler(params = {}) {
        assertOptionalLocalDate(params.date, '周查询日期');
        const today = todayLocalDate();
        const date = params.date ?? today;
        const { startDate, endDate, tasks } = await services.query.week(date);
        const prefix = startDate === startOfWeek(today)
          ? `本周（${startDate} 至 ${endDate}）`
          : `该周（${startDate} 至 ${endDate}）`;
        return {
          text: tasksSummary(prefix, tasks.length),
          structuredContent: { startDate, endDate, tasks },
        };
      },
    };
  }

  function listCompletedTool() {
    return {
      name: 'list_completed',
      description: '列出指定完成日期区间内已完成的任务，缺省为本月至今',
      inputSchema: emptySchema({
        from: { type: 'string', description: '完成日期下限，格式 YYYY-MM-DD，缺省为今天所在月首日' },
        to: { type: 'string', description: '完成日期上限，格式 YYYY-MM-DD，缺省为今天' },
      }),
      async handler(params = {}) {
        assertOptionalLocalDate(params.from, '完成日期下限');
        assertOptionalLocalDate(params.to, '完成日期上限');
        const today = todayLocalDate();
        const from = params.from ?? startOfMonth(today);
        const to = params.to ?? today;
        const tasks = await services.query.completed({ completedFrom: from, completedTo: to });
        const isCurrentMonth = from === startOfMonth(today) && to === today;
        const prefix = isCurrentMonth ? '本月' : `该区间（${from} 至 ${to}）`;
        return {
          text: tasks.length === 0
            ? `${prefix}没有已完成任务`
            : `${prefix}完成 ${tasks.length} 个任务`,
          structuredContent: { from, to, tasks },
        };
      },
    };
  }

  function searchTasksTool() {
    return {
      name: 'search_tasks',
      description: '按关键词搜索任务标题和描述，不返回回收站中的任务',
      inputSchema: emptySchema({
        query: { type: 'string', description: '搜索关键词' },
      }, ['query']),
      async handler(params = {}) {
        const query = requireNonEmptyString(params.query, 'search_tasks 需要非空关键词');
        const tasks = await services.query.search({ text: query });
        return {
          text: tasks.length === 0
            ? `没有找到与“${query}”相关的任务`
            : `搜索“${query}”找到 ${tasks.length} 个任务`,
          structuredContent: { query, tasks },
        };
      },
    };
  }

  function getTaskTool() {
    return {
      name: 'get_task',
      description: '按任务 ID 读取单个任务的完整信息',
      inputSchema: emptySchema({
        id: { type: 'string', description: '任务 ID' },
      }, ['id']),
      async handler(params = {}) {
        const id = requireNonEmptyString(params.id, 'get_task 需要任务 ID');
        const task = await services.taskService.getTask(id);
        return {
          text: `任务：${task.title}`,
          structuredContent: { task },
        };
      },
    };
  }

  function listSubtasksTool() {
    return {
      name: 'list_subtasks',
      description: '列出指定父任务下的所有子任务',
      inputSchema: emptySchema({
        parentId: { type: 'string', description: '父任务 ID' },
      }, ['parentId']),
      async handler(params = {}) {
        const parentId = requireNonEmptyString(params.parentId, 'list_subtasks 需要父任务 ID');
        const grouped = await services.query.subtasksByParent([parentId]);
        const tasks = grouped.get(parentId) ?? [];
        return {
          text: tasks.length === 0 ? '父任务没有子任务' : `父任务有 ${tasks.length} 个子任务`,
          structuredContent: { parentId, tasks },
        };
      },
    };
  }

  function listCategoriesTool() {
    return {
      name: 'list_categories',
      description: '列出所有任务分类',
      inputSchema: emptySchema(),
      async handler() {
        const categories = await services.taskService.listCategories();
        return {
          text: categories.length === 0 ? '没有分类' : `共有 ${categories.length} 个分类`,
          structuredContent: { categories },
        };
      },
    };
  }

  function listTagsTool() {
    return {
      name: 'list_tags',
      description: '列出所有任务标签',
      inputSchema: emptySchema(),
      async handler() {
        const tags = await services.tagService.list();
        return {
          text: tags.length === 0 ? '没有标签' : `共有 ${tags.length} 个标签`,
          structuredContent: { tags },
        };
      },
    };
  }

  function getSummaryTool() {
    return {
      name: 'get_summary',
      description: '获取本周或本月的工作总结，包含完成数、计划数和完成率',
      inputSchema: emptySchema({
        period: {
          type: 'string',
          enum: ['week', 'month'],
          description: '总结周期：week 表示本周，month 表示本月，缺省为本月',
        },
        date: DATE_PROPERTY,
      }),
      async handler(params = {}) {
        assertOptionalLocalDate(params.date, '总结日期');
        const period = params.period === undefined ? 'month' : params.period;
        if (period !== 'week' && period !== 'month') {
          throw new ValidationError('period 必须是 week 或 month');
        }
        const date = params.date ?? todayLocalDate();
        const summary = period === 'week'
          ? await services.summaryService.weekly(date)
          : await services.summaryService.monthly(date);
        return {
          text: summary.text,
          structuredContent: summary,
        };
      },
    };
  }

  return [
    listTodayTool(),
    listInboxTool(),
    listWeekTool(),
    listCompletedTool(),
    searchTasksTool(),
    getTaskTool(),
    listSubtasksTool(),
    listCategoriesTool(),
    listTagsTool(),
    getSummaryTool(),
  ];
}
