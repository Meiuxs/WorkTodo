export const REPOSITORY_METHODS = Object.freeze({
  tasks: ['create', 'findByOccurrenceKey', 'createIfOccurrenceAbsent', 'get', 'update', 'list',
    'listTrashed', 'permanentlyDelete', 'deleteCreated', 'listScheduled', 'listCompleted',
    'listCreated', 'listByLifecycle', 'listByParent', 'listEventsByOccurredAt', 'getMany',
    'search', 'createCategory', 'getCategory', 'listCategories', 'updateCategory',
    'deleteCategoryAndMoveTasks', 'exportAll', 'replaceAll'],
  tags: ['create', 'get', 'list', 'update', 'deleteAndDetach'],
  templates: ['createWithTask', 'get', 'list', 'update', 'exportAll'],
  resources: ['create', 'get', 'update', 'list', 'attachTask', 'detachTask', 'listForTask',
    'listTaskIds', 'countsForTasks', 'delete', 'exportAll', 'replaceAll'],
  settings: ['getSettings', 'saveSettings', 'getMetadata', 'saveMetadata'],
});

export const NULLABLE_METHODS = new Set([
  'tasks.get', 'tasks.findByOccurrenceKey', 'tasks.getCategory',
  'tags.get', 'templates.get', 'resources.get',
  'settings.getSettings', 'settings.getMetadata',
]);

export const VOID_METHODS = new Set([
  'tasks.replaceAll', 'tags.deleteAndDetach',
  'resources.replaceAll', 'resources.attachTask', 'resources.detachTask', 'resources.delete',
]);

export const HTTP_COMMAND_METHODS = new Set([
  'tasks.create', 'tasks.findByOccurrenceKey', 'tasks.createIfOccurrenceAbsent', 'tasks.get',
  'tasks.update', 'tasks.list', 'tasks.listTrashed', 'tasks.permanentlyDelete', 'tasks.deleteCreated',
  'tasks.listScheduled', 'tasks.listCompleted', 'tasks.listCreated', 'tasks.listByLifecycle',
  'tasks.listByParent', 'tasks.listEventsByOccurredAt', 'tasks.getMany', 'tasks.search',
  'tasks.createCategory', 'tasks.getCategory', 'tasks.listCategories', 'tasks.updateCategory',
  'tasks.deleteCategoryAndMoveTasks',
  'tags.create', 'tags.get', 'tags.list', 'tags.update', 'tags.deleteAndDetach',
  'templates.createWithTask', 'templates.get', 'templates.list', 'templates.update',
  'resources.create', 'resources.get', 'resources.update', 'resources.list', 'resources.attachTask',
  'resources.detachTask', 'resources.listForTask', 'resources.listTaskIds',
  'resources.countsForTasks', 'resources.delete',
  'settings.getSettings', 'settings.saveSettings', 'settings.getMetadata', 'settings.saveMetadata',
]);
