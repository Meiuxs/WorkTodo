import {
  createRecurringTemplate,
  createOccurrenceKey,
  nextOccurrenceDate,
  validateRecurringTemplate,
} from '../domain/recurring-template.js';
import { createTask } from '../domain/task.js';
import { createTaskEvent } from '../domain/task-event.js';
import { ValidationError } from '../domain/errors.js';

export class RecurringService {
  #taskService;
  #taskRepository;
  #templateRepository;
  #subtaskService;
  #now;
  #generateId;

  constructor({
    taskService,
    taskRepository,
    templateRepository,
    subtaskService = null,
    now = () => new Date().toISOString(),
    generateId,
  }) {
    this.#taskService = taskService;
    this.#taskRepository = taskRepository;
    this.#templateRepository = templateRepository;
    this.#subtaskService = subtaskService;
    this.#now = now;
    this.#generateId = generateId;
  }

  async createTemplate(input) {
    const now = this.#now();
    const template = createRecurringTemplate(input, now, this.#generateId());
    const task = createTask({
      ...input,
      seriesId: template.id,
      occurrenceKey: createOccurrenceKey(template.id, input.scheduledDate),
    }, now, this.#generateId());
    const event = createTaskEvent({
      id: this.#generateId(),
      taskId: task.id,
      type: 'CREATE',
      occurredAt: now,
      detail: { recurringTemplateId: template.id },
    });
    return this.#templateRepository.createWithTask(template, task, event);
  }

  async listTemplates() {
    return this.#templateRepository.list();
  }

  async getTemplate(id) {
    return this.#templateRepository.get(id);
  }

  async #template(id) {
    const template = await this.#templateRepository.get(id);
    if (template === undefined) throw new ValidationError(`重复规则 ${id} 不存在`);
    return template;
  }

  /* 修改规则从当前这一条之后生效：已生成的实例保留自己的标题与时间，
     模板只负责下一次 createTemplate 的默认值，避免回写历史任务。 */
  async updateTemplate(id, recurrence) {
    const template = await this.#template(id);
    const next = {
      ...template,
      active: true,
      recurrence: { interval: 1, ...(recurrence ?? {}) },
      updatedAt: this.#now(),
    };
    validateRecurringTemplate(next);
    return this.#templateRepository.update(next);
  }

  /* 停止重复是软停用：模板保留，当前任务与历史实例都不变；
     之后在编辑器里重新勾选即可恢复，不需要重新创建。 */
  async stopTemplate(id) {
    const template = await this.#template(id);
    const next = { ...template, active: false, updatedAt: this.#now() };
    validateRecurringTemplate(next);
    return this.#templateRepository.update(next);
  }

  async generateNext(templateId, currentDate, { returnMeta = false } = {}) {
    const template = await this.#templateRepository.get(templateId);
    if (template === undefined || !template.active) return returnMeta ? { task: null, created: false } : null;
    const nextDate = nextOccurrenceDate(template, currentDate);
    const occurrenceKey = createOccurrenceKey(template.id, nextDate);
    const existing = await this.#taskRepository.findByOccurrenceKey(occurrenceKey);
    if (existing !== undefined) return returnMeta ? { task: existing, created: false } : existing;

    const now = this.#now();
    const nextTask = createTask({
      title: template.title,
      description: template.description,
      priority: template.priority,
      categoryId: template.categoryId,
      tagIds: template.tagIds,
      startTime: template.startTime,
      dueTime: template.dueTime,
      scheduledDate: nextDate,
      seriesId: template.id,
      occurrenceKey,
    }, now, this.#generateId());
    const event = createTaskEvent({
      id: this.#generateId(),
      taskId: nextTask.id,
      type: 'CREATE',
      occurredAt: now,
      detail: { recurringTemplateId: template.id, previousOccurrence: currentDate },
    });
    const result = await this.#taskRepository.createIfOccurrenceAbsent(nextTask, event);
    return returnMeta ? { task: result.task, created: result.created === true } : result.task;
  }

  async #completeTask(taskId, revision, options) {
    return this.#subtaskService === null
      ? this.#taskService.complete(taskId, revision)
      : this.#subtaskService.completeParent(taskId, revision, options);
  }

  async complete(taskId, revision, options = {}) {
    const current = await this.#taskService.getTask(taskId);
    const result = await this.#completeTask(taskId, revision, options);
    let next;
    try {
      next = current.seriesId === null
        ? { task: null, created: false }
        : await this.generateNext(current.seriesId, current.scheduledDate, { returnMeta: true });
    } catch (error) {
      // 下一实例写入失败时撤回本次完成，避免重复任务已经完成但用户看不到后续实例。
      try { await this.#taskService.restore(result.task.id, result.task.revision); } catch { /* best effort rollback */ }
      for (const child of [...(result.completedChildren ?? [])].reverse()) {
        try { await this.#taskService.restore(child.id, child.revision); } catch { /* best effort rollback */ }
      }
      throw error;
    }
    return { ...result, nextTask: next.task, nextTaskCreated: next.created };
  }
}
