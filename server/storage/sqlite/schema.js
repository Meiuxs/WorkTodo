export const SERVER_SCHEMA_VERSION = 1;

export const SCHEMA_V1 = `
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,
  tagIds TEXT NOT NULL,
  scheduledDate TEXT,
  lifecycle TEXT NOT NULL,
  completedAt TEXT,
  createdAt TEXT NOT NULL,
  categoryId TEXT,
  trashedAt TEXT,
  parentId TEXT,
  seriesId TEXT,
  occurrenceKey TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS idx_tasks_scheduledDate ON tasks(scheduledDate);
CREATE INDEX IF NOT EXISTS idx_tasks_lifecycle ON tasks(lifecycle);
CREATE INDEX IF NOT EXISTS idx_tasks_completedAt ON tasks(completedAt);
CREATE INDEX IF NOT EXISTS idx_tasks_createdAt ON tasks(createdAt);
CREATE INDEX IF NOT EXISTS idx_tasks_categoryId ON tasks(categoryId);
CREATE INDEX IF NOT EXISTS idx_tasks_trashedAt ON tasks(trashedAt);
CREATE INDEX IF NOT EXISTS idx_tasks_parentId ON tasks(parentId);
CREATE INDEX IF NOT EXISTS idx_tasks_seriesId ON tasks(seriesId);

CREATE TABLE IF NOT EXISTS categories (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY, taskId TEXT NOT NULL, occurredAt TEXT NOT NULL, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_events_taskId ON events(taskId);
CREATE INDEX IF NOT EXISTS idx_events_occurredAt ON events(occurredAt);
CREATE TABLE IF NOT EXISTS tags (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS recurring_templates (
  id TEXT PRIMARY KEY, active INTEGER NOT NULL, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_templates_active ON recurring_templates(active);
CREATE TABLE IF NOT EXISTS resources (
  id TEXT PRIMARY KEY, type TEXT NOT NULL, updatedAt TEXT NOT NULL, storageMode TEXT, data TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_resources_type ON resources(type);
CREATE INDEX IF NOT EXISTS idx_resources_updatedAt ON resources(updatedAt);
CREATE INDEX IF NOT EXISTS idx_resources_storageMode ON resources(storageMode);
CREATE TABLE IF NOT EXISTS resource_blobs (id TEXT PRIMARY KEY, blob BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS task_resources (
  taskId TEXT NOT NULL, resourceId TEXT NOT NULL, position INTEGER NOT NULL, createdAt TEXT NOT NULL,
  PRIMARY KEY (taskId, resourceId)
);
CREATE INDEX IF NOT EXISTS idx_task_resources_taskId ON task_resources(taskId);
CREATE INDEX IF NOT EXISTS idx_task_resources_resourceId ON task_resources(resourceId);
CREATE TABLE IF NOT EXISTS search_grams (
  gram TEXT NOT NULL, task_id TEXT NOT NULL, PRIMARY KEY (gram, task_id)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_search_grams_task ON search_grams(task_id);
CREATE TABLE IF NOT EXISTS app_state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;
