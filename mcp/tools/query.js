import { startOfMonth, toLocalDate } from '../../src/domain/dates.js';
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

function tasksSummary(prefix, count) {
  return count === 0 ? `${prefix}没有任务` : `${prefix}有 ${count} 个任务`;
}

// 工具只做查询与结果整形，业务校验（例如日期格式、任务不存在）仍交给服务层，
// 由协议层统一转换为 isError 响应，避免两处错误语义漂移。
export function createQueryTools({ services }) {
  function listTodayTool() {
    return {
      name: 'list_today',
      description: '列出今天需要处理的任务，包含今天到期和已经逾期的任务',
      inputSchema: emptySchema({ date: DATE_PROPERTY }),
      async handler(params = {}) {
        const date = params.date ?? todayLocalDate();
        const tasks = await services.query.today(date);
        return {
          text: tasksSummary(`今天（${date}）`, tasks.length),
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
        const date = params.date ?? todayLocalDate();
        const { startDate, endDate, tasks } = await services.query.week(date);
        return {
          text: tasks.length === 0
            ? `本周（${startDate} 至 ${endDate}）没有任务`
            : `本周（${startDate} 至 ${endDate}）有 ${tasks.length} 个任务`,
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
        const today = todayLocalDate();
        const from = params.from ?? startOfMonth(today);
        const to = params.to ?? today;
        const tasks = await services.query.completed({ completedFrom: from, completedTo: to });
        return {
          text: tasks.length === 0
            ? `没有已完成任务（${from} 至 ${to}）`
            : `完成 ${tasks.length} 个任务（${from} 至 ${to}）`,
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
        const query = params.query ?? '';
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
        const task = await services.taskService.getTask(params.id);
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
        const parentId = params.parentId;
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
        const period = params.period ?? 'month';
        const date = params.date ?? todayLocalDate();
        if (period !== 'week' && period !== 'month') {
          // 与日期参数一致，交给调用方看到明确的参数错误；协议层会包成 isError。
          throw new ValidationError('period 必须是 week 或 month');
        }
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
