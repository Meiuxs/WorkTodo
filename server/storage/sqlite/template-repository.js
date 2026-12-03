import { ValidationError } from '../../../src/domain/errors.js';
import { validateRecurringTemplate } from '../../../src/domain/recurring-template.js';
import { createTaskEvent } from '../../../src/domain/task-event.js';
import { validateTask } from '../../../src/domain/task.js';
import { withTransaction } from './connection.js';
import { asConstraintError } from './mappers.js';

function clone(value) { return structuredClone(value); }

export class SqliteTemplateRepository {
  #connection;
  #taskRepository;

  constructor({ connection, taskRepository }) {
    this.#connection = connection;
    this.#taskRepository = taskRepository;
  }

  async createWithTask(template, task, event) {
    // 与 IndexedDB 顺序一致：模板、任务、事件依次校验；归属不匹配抛 TypeError。
    validateRecurringTemplate(template);
    validateTask(task);
    const eventToSave = createTaskEvent(event);
    if (eventToSave.taskId !== task.id) throw new TypeError('event.taskId 必须与任务一致');
    // 事务前先拒绝重复模板，保证不会因为模板冲突留下任务、事件或搜索行。
    if (this.#connection.db.prepare('SELECT id FROM recurring_templates WHERE id = ?').get(template.id) !== undefined) {
      const error = new Error(`重复模板 ${template.id} 已存在`);
      error.name = 'ConstraintError';
      throw error;
    }

    return withTransaction(this.#connection, async () => {
      await this.#taskRepository.create(task, eventToSave);
      try {
        this.#connection.db.prepare('INSERT INTO recurring_templates (id, active, data) VALUES (?, ?, ?)')
          .run(template.id, template.active === true ? 1 : 0, JSON.stringify(template));
      } catch (error) {
        throw asConstraintError(error, `模板 ${template.id} 已存在`);
      }
      return { template: clone(template), task: clone(task) };
    });
  }

  async get(id) {
    const row = this.#connection.db.prepare('SELECT data FROM recurring_templates WHERE id = ?').get(id);
    return row === undefined ? undefined : clone(JSON.parse(row.data));
  }

  async list() {
    return this.#connection.db.prepare('SELECT data FROM recurring_templates ORDER BY id ASC').all()
      .map((row) => clone(JSON.parse(row.data)));
  }

  async update(template) {
    validateRecurringTemplate(template);
    const current = this.#connection.db.prepare('SELECT id FROM recurring_templates WHERE id = ?').get(template.id);
    if (current === undefined) throw new ValidationError(`模板 ${template.id} 不存在`);
    this.#connection.db.prepare('UPDATE recurring_templates SET active = ?, data = ? WHERE id = ?')
      .run(template.active === true ? 1 : 0, JSON.stringify(template), template.id);
    return clone(template);
  }

  async exportAll() { return { templates: await this.list() }; }
}
