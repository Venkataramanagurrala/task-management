import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const VALID_STATUSES = ['todo', 'in_progress', 'done'];
export const VALID_PRIORITIES = ['low', 'medium', 'high', 'urgent'];

const PRIORITY_RANK = {
  low: 1,
  medium: 2,
  high: 3,
  urgent: 4,
};

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function todayIsoDate() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function offsetIsoDate(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function createSeedTasks() {
  const now = new Date();
  const iso = (minutesAgo) => new Date(now.getTime() - minutesAgo * 60000).toISOString();

  return [
    {
      id: crypto.randomUUID(),
      title: 'Finalize Q1 product roadmap',
      description: 'Align engineering, design, and marketing milestones before Friday review. Highlight top 3 customer-requested features.',
      status: 'in_progress',
      priority: 'high',
      project: 'Work',
      tags: ['planning', 'strategy'],
      dueDate: offsetIsoDate(2),
      subtasks: [
        { id: crypto.randomUUID(), title: 'Gather feedback from support team', completed: true },
        { id: crypto.randomUUID(), title: 'Estimate engineering capacity', completed: true },
        { id: crypto.randomUUID(), title: 'Draft executive summary slide', completed: false },
      ],
      order: 0,
      createdAt: iso(1800),
      updatedAt: iso(90),
      completedAt: null,
    },
    {
      id: crypto.randomUUID(),
      title: 'Fix mobile navigation drawer animation',
      description: 'Users on narrow screens notice a slight jitter when closing the sidebar drawer during rapid scroll.',
      status: 'todo',
      priority: 'urgent',
      project: 'Engineering',
      tags: ['bug', 'frontend'],
      dueDate: offsetIsoDate(0),
      subtasks: [
        { id: crypto.randomUUID(), title: 'Reproduce on Safari & Chrome mobile', completed: true },
        { id: crypto.randomUUID(), title: 'Switch transition to transform only', completed: false },
      ],
      order: 0,
      createdAt: iso(960),
      updatedAt: iso(240),
      completedAt: null,
    },
    {
      id: crypto.randomUUID(),
      title: 'Design empty states and onboarding tooltips',
      description: 'Create clean, helpful illustrations and concise microcopy for empty project views and first-time keyboard shortcut hints.',
      status: 'todo',
      priority: 'medium',
      project: 'Design',
      tags: ['ux', 'ui'],
      dueDate: offsetIsoDate(5),
      subtasks: [
        { id: crypto.randomUUID(), title: 'Review existing empty state copy', completed: false },
        { id: crypto.randomUUID(), title: 'Build Figma component variants', completed: false },
      ],
      order: 1,
      createdAt: iso(1200),
      updatedAt: iso(600),
      completedAt: null,
    },
    {
      id: crypto.randomUUID(),
      title: 'Renew gym membership & schedule checkup',
      description: 'Annual plan renews next week — compare the off-peak tier before auto-renewal kicks in.',
      status: 'todo',
      priority: 'low',
      project: 'Personal',
      tags: ['health', 'errand'],
      dueDate: offsetIsoDate(-1),
      subtasks: [],
      order: 2,
      createdAt: iso(2400),
      updatedAt: iso(1440),
      completedAt: null,
    },
    {
      id: crypto.randomUUID(),
      title: 'Review pull request for auth token refresh',
      description: 'Double-check race condition handling when two parallel requests hit a 401 simultaneously.',
      status: 'in_progress',
      priority: 'medium',
      project: 'Engineering',
      tags: ['security', 'review'],
      dueDate: offsetIsoDate(1),
      subtasks: [
        { id: crypto.randomUUID(), title: 'Read token queue logic', completed: true },
        { id: crypto.randomUUID(), title: 'Verify retry limit edge case', completed: false },
      ],
      order: 1,
      createdAt: iso(720),
      updatedAt: iso(60),
      completedAt: null,
    },
    {
      id: crypto.randomUUID(),
      title: 'Publish release notes for v2.4',
      description: 'Summarize performance wins, keyboard shortcuts, and bug fixes for the changelog email.',
      status: 'done',
      priority: 'medium',
      project: 'Work',
      tags: ['launch', 'docs'],
      dueDate: offsetIsoDate(-2),
      subtasks: [
        { id: crypto.randomUUID(), title: 'Compile merged PR list', completed: true },
        { id: crypto.randomUUID(), title: 'Get sign-off from product lead', completed: true },
      ],
      order: 0,
      createdAt: iso(3600),
      updatedAt: iso(360),
      completedAt: iso(360),
    },
  ];
}

export class ValidationError extends Error {
  constructor(message, details = null) {
    super(message);
    this.name = 'ValidationError';
    this.status = 400;
    this.details = details;
  }
}

export class NotFoundError extends Error {
  constructor(message = 'Resource not found') {
    super(message);
    this.name = 'NotFoundError';
    this.status = 404;
  }
}

function normalizeDate(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') {
    throw new ValidationError('dueDate must be a YYYY-MM-DD string or null');
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!DATE_RE.test(trimmed)) {
    throw new ValidationError('dueDate must use YYYY-MM-DD format');
  }
  const [y, m, d] = trimmed.split('-').map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  if (
    parsed.getUTCFullYear() !== y ||
    parsed.getUTCMonth() !== m - 1 ||
    parsed.getUTCDate() !== d
  ) {
    throw new ValidationError('dueDate is not a valid calendar date');
  }
  return trimmed;
}

function normalizeTags(tags) {
  if (tags === undefined || tags === null) return [];
  if (!Array.isArray(tags)) {
    throw new ValidationError('tags must be an array of strings');
  }
  const seen = new Set();
  const result = [];
  for (const raw of tags) {
    if (typeof raw !== 'string') {
      throw new ValidationError('Each tag must be a string');
    }
    const clean = raw.trim().replace(/^#+/, '').slice(0, 32);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      result.push(clean);
    }
    if (result.length >= 12) break;
  }
  return result;
}

function normalizeSubtasks(subtasks) {
  if (subtasks === undefined || subtasks === null) return [];
  if (!Array.isArray(subtasks)) {
    throw new ValidationError('subtasks must be an array');
  }
  return subtasks.slice(0, 50).map((item) => {
    if (!item || typeof item !== 'object') {
      throw new ValidationError('Each subtask must be an object');
    }
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    if (!title) {
      throw new ValidationError('Each subtask requires a non-empty title');
    }
    return {
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : crypto.randomUUID(),
      title: title.slice(0, 200),
      completed: Boolean(item.completed),
    };
  });
}

function validateProject(project) {
  if (project === undefined || project === null) return 'General';
  if (typeof project !== 'string') {
    throw new ValidationError('project must be a string');
  }
  const trimmed = project.trim().slice(0, 48);
  return trimmed || 'General';
}

function validateTitle(title, required = true) {
  if (title === undefined) {
    if (required) throw new ValidationError('title is required');
    return undefined;
  }
  if (typeof title !== 'string') {
    throw new ValidationError('title must be a string');
  }
  const trimmed = title.trim();
  if (!trimmed) {
    throw new ValidationError('title cannot be empty');
  }
  if (trimmed.length > 200) {
    throw new ValidationError('title must be 200 characters or fewer');
  }
  return trimmed;
}

function validateDescription(description) {
  if (description === undefined || description === null) return '';
  if (typeof description !== 'string') {
    throw new ValidationError('description must be a string');
  }
  if (description.length > 5000) {
    throw new ValidationError('description must be 5000 characters or fewer');
  }
  return description.trim();
}

function validateStatus(status) {
  if (status === undefined || status === null || status === '') return 'todo';
  if (!VALID_STATUSES.includes(status)) {
    throw new ValidationError(`status must be one of: ${VALID_STATUSES.join(', ')}`);
  }
  return status;
}

function validatePriority(priority) {
  if (priority === undefined || priority === null || priority === '') return 'medium';
  if (!VALID_PRIORITIES.includes(priority)) {
    throw new ValidationError(`priority must be one of: ${VALID_PRIORITIES.join(', ')}`);
  }
  return priority;
}

export class TaskStore {
  constructor(dataFile, { seed = true } = {}) {
    this.dataFile = dataFile;
    this.seed = seed;
    this.tasks = [];
    this._ensureLoaded();
  }

  _ensureDir() {
    fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
  }

  _ensureLoaded() {
    this._ensureDir();
    if (!fs.existsSync(this.dataFile)) {
      this.tasks = this.seed ? createSeedTasks() : [];
      this._persist();
      return;
    }
    try {
      const raw = fs.readFileSync(this.dataFile, 'utf8');
      const parsed = JSON.parse(raw);
      this.tasks = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.tasks) ? parsed.tasks : []);
    } catch {
      this.tasks = [];
      this._persist();
    }
  }

  _persist() {
    this._ensureDir();
    const tmpFile = `${this.dataFile}.tmp.${crypto.randomBytes(6).toString('hex')}`;
    fs.writeFileSync(tmpFile, JSON.stringify({ version: 1, tasks: this.tasks }, null, 2), 'utf8');
    fs.renameSync(tmpFile, this.dataFile);
  }

  _nextOrderForStatus(status) {
    const orders = this.tasks
      .filter((t) => t.status === status)
      .map((t) => (typeof t.order === 'number' ? t.order : 0));
    return orders.length ? Math.max(...orders) + 1 : 0;
  }

  list(query = {}) {
    const today = todayIsoDate();
    let result = [...this.tasks];

    if (query.status) {
      const wanted = String(query.status)
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      if (wanted.length) {
        result = result.filter((t) => wanted.includes(t.status));
      }
    }

    if (query.priority) {
      const wanted = String(query.priority)
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean);
      if (wanted.length) {
        result = result.filter((t) => wanted.includes(t.priority));
      }
    }

    if (query.project) {
      const target = String(query.project).trim().toLowerCase();
      result = result.filter((t) => (t.project || '').toLowerCase() === target);
    }

    if (query.tag) {
      const target = String(query.tag).trim().toLowerCase();
      result = result.filter((t) =>
        Array.isArray(t.tags) && t.tags.some((tag) => tag.toLowerCase() === target)
      );
    }

    if (query.due) {
      const due = String(query.due).trim().toLowerCase();
      if (due === 'today') {
        result = result.filter((t) => t.dueDate === today);
      } else if (due === 'overdue') {
        result = result.filter((t) => t.dueDate && t.dueDate < today && t.status !== 'done');
      } else if (due === 'upcoming') {
        result = result.filter((t) => t.dueDate && t.dueDate >= today && t.status !== 'done');
      } else if (due === 'none') {
        result = result.filter((t) => !t.dueDate);
      }
    }

    if (query.q) {
      const needle = String(query.q).trim().toLowerCase();
      if (needle) {
        result = result.filter((t) => {
          const haystack = [
            t.title,
            t.description,
            t.project,
            ...(t.tags || []),
            ...(t.subtasks || []).map((s) => s.title),
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(needle);
        });
      }
    }

    const sort = String(query.sort || 'manual');
    result.sort((a, b) => {
      switch (sort) {
        case 'created_asc':
          return a.createdAt.localeCompare(b.createdAt);
        case 'created_desc':
          return b.createdAt.localeCompare(a.createdAt);
        case 'updated_desc':
          return b.updatedAt.localeCompare(a.updatedAt);
        case 'due_asc': {
          if (!a.dueDate && !b.dueDate) return (a.order ?? 0) - (b.order ?? 0);
          if (!a.dueDate) return 1;
          if (!b.dueDate) return -1;
          return a.dueDate.localeCompare(b.dueDate);
        }
        case 'due_desc': {
          if (!a.dueDate && !b.dueDate) return (a.order ?? 0) - (b.order ?? 0);
          if (!a.dueDate) return 1;
          if (!b.dueDate) return -1;
          return b.dueDate.localeCompare(a.dueDate);
        }
        case 'priority_desc':
          return (PRIORITY_RANK[b.priority] || 0) - (PRIORITY_RANK[a.priority] || 0)
            || a.createdAt.localeCompare(b.createdAt);
        case 'priority_asc':
          return (PRIORITY_RANK[a.priority] || 0) - (PRIORITY_RANK[b.priority] || 0)
            || a.createdAt.localeCompare(b.createdAt);
        case 'title_asc':
          return a.title.localeCompare(b.title);
        case 'title_desc':
          return b.title.localeCompare(a.title);
        case 'manual':
        default: {
          const ao = typeof a.order === 'number' ? a.order : 0;
          const bo = typeof b.order === 'number' ? b.order : 0;
          if (ao !== bo) return ao - bo;
          return b.createdAt.localeCompare(a.createdAt);
        }
      }
    });

    return result;
  }

  getById(id) {
    const task = this.tasks.find((t) => t.id === id);
    if (!task) throw new NotFoundError(`Task "${id}" not found`);
    return task;
  }

  create(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new ValidationError('Request body must be a JSON object');
    }
    const now = new Date().toISOString();
    const status = validateStatus(payload.status);
    const task = {
      id: crypto.randomUUID(),
      title: validateTitle(payload.title, true),
      description: validateDescription(payload.description),
      status,
      priority: validatePriority(payload.priority),
      project: validateProject(payload.project),
      tags: normalizeTags(payload.tags),
      dueDate: normalizeDate(payload.dueDate),
      subtasks: normalizeSubtasks(payload.subtasks),
      order: typeof payload.order === 'number' && Number.isFinite(payload.order)
        ? payload.order
        : this._nextOrderForStatus(status),
      createdAt: now,
      updatedAt: now,
      completedAt: status === 'done' ? now : null,
    };

    this.tasks.push(task);
    this._persist();
    return task;
  }

  restore(snapshot) {
    if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
      throw new ValidationError('Task snapshot must be a JSON object');
    }
    const existingIndex = this.tasks.findIndex((t) => t.id === snapshot.id);
    const status = validateStatus(snapshot.status);
    const now = new Date().toISOString();
    const task = {
      id: typeof snapshot.id === 'string' && snapshot.id.trim() ? snapshot.id.trim() : crypto.randomUUID(),
      title: validateTitle(snapshot.title, true),
      description: validateDescription(snapshot.description),
      status,
      priority: validatePriority(snapshot.priority),
      project: validateProject(snapshot.project),
      tags: normalizeTags(snapshot.tags),
      dueDate: normalizeDate(snapshot.dueDate),
      subtasks: normalizeSubtasks(snapshot.subtasks),
      order: typeof snapshot.order === 'number' && Number.isFinite(snapshot.order)
        ? snapshot.order
        : this._nextOrderForStatus(status),
      createdAt: typeof snapshot.createdAt === 'string' ? snapshot.createdAt : now,
      updatedAt: now,
      completedAt: status === 'done' ? (snapshot.completedAt || now) : null,
    };

    if (existingIndex >= 0) {
      this.tasks[existingIndex] = task;
    } else {
      this.tasks.push(task);
    }
    this._persist();
    return task;
  }

  replace(id, payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new ValidationError('Request body must be a JSON object');
    }
    const index = this.tasks.findIndex((t) => t.id === id);
    if (index === -1) throw new NotFoundError(`Task "${id}" not found`);

    const prev = this.tasks[index];
    const now = new Date().toISOString();
    const status = validateStatus(payload.status);
    const updated = {
      id: prev.id,
      title: validateTitle(payload.title, true),
      description: validateDescription(payload.description),
      status,
      priority: validatePriority(payload.priority),
      project: validateProject(payload.project),
      tags: normalizeTags(payload.tags),
      dueDate: normalizeDate(payload.dueDate),
      subtasks: normalizeSubtasks(payload.subtasks),
      order: typeof payload.order === 'number' && Number.isFinite(payload.order)
        ? payload.order
        : prev.order,
      createdAt: prev.createdAt,
      updatedAt: now,
      completedAt: status === 'done' ? (prev.completedAt || now) : null,
    };

    this.tasks[index] = updated;
    this._persist();
    return updated;
  }

  update(id, patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new ValidationError('Request body must be a JSON object');
    }
    const index = this.tasks.findIndex((t) => t.id === id);
    if (index === -1) throw new NotFoundError(`Task "${id}" not found`);

    const prev = this.tasks[index];
    const now = new Date().toISOString();
    const nextStatus = patch.status !== undefined ? validateStatus(patch.status) : prev.status;

    const updated = {
      ...prev,
      title: patch.title !== undefined ? validateTitle(patch.title, true) : prev.title,
      description: patch.description !== undefined ? validateDescription(patch.description) : prev.description,
      status: nextStatus,
      priority: patch.priority !== undefined ? validatePriority(patch.priority) : prev.priority,
      project: patch.project !== undefined ? validateProject(patch.project) : prev.project,
      tags: patch.tags !== undefined ? normalizeTags(patch.tags) : prev.tags,
      dueDate: patch.dueDate !== undefined ? normalizeDate(patch.dueDate) : prev.dueDate,
      subtasks: patch.subtasks !== undefined ? normalizeSubtasks(patch.subtasks) : prev.subtasks,
      order: typeof patch.order === 'number' && Number.isFinite(patch.order) ? patch.order : prev.order,
      updatedAt: now,
      completedAt: nextStatus === 'done' ? (prev.completedAt || now) : null,
    };

    this.tasks[index] = updated;
    this._persist();
    return updated;
  }

  remove(id) {
    const index = this.tasks.findIndex((t) => t.id === id);
    if (index === -1) throw new NotFoundError(`Task "${id}" not found`);
    const [deleted] = this.tasks.splice(index, 1);
    this._persist();
    return deleted;
  }

  addSubtask(taskId, payload) {
    const task = this.getById(taskId);
    if (!payload || typeof payload !== 'object') {
      throw new ValidationError('Request body must be a JSON object');
    }
    const title = validateTitle(payload.title, true);
    if (task.subtasks.length >= 50) {
      throw new ValidationError('Maximum of 50 subtasks per task');
    }
    const subtask = {
      id: crypto.randomUUID(),
      title,
      completed: Boolean(payload.completed),
    };
    task.subtasks.push(subtask);
    task.updatedAt = new Date().toISOString();
    this._persist();
    return { task, subtask };
  }

  updateSubtask(taskId, subtaskId, patch) {
    const task = this.getById(taskId);
    const subtask = task.subtasks.find((s) => s.id === subtaskId);
    if (!subtask) throw new NotFoundError(`Subtask "${subtaskId}" not found`);
    if (patch.title !== undefined) subtask.title = validateTitle(patch.title, true);
    if (patch.completed !== undefined) subtask.completed = Boolean(patch.completed);
    task.updatedAt = new Date().toISOString();
    this._persist();
    return { task, subtask };
  }

  removeSubtask(taskId, subtaskId) {
    const task = this.getById(taskId);
    const idx = task.subtasks.findIndex((s) => s.id === subtaskId);
    if (idx === -1) throw new NotFoundError(`Subtask "${subtaskId}" not found`);
    const [deleted] = task.subtasks.splice(idx, 1);
    task.updatedAt = new Date().toISOString();
    this._persist();
    return { task, deleted };
  }

  bulk(payload) {
    if (!payload || typeof payload !== 'object') {
      throw new ValidationError('Request body must be a JSON object');
    }
    const { action, ids } = payload;
    if (!Array.isArray(ids) || !ids.length) {
      throw new ValidationError('ids must be a non-empty array');
    }
    const idSet = new Set(ids);
    const now = new Date().toISOString();
    let affected = 0;
    const deleted = [];

    if (action === 'delete') {
      this.tasks = this.tasks.filter((t) => {
        if (idSet.has(t.id)) {
          deleted.push(t);
          affected += 1;
          return false;
        }
        return true;
      });
    } else if (action === 'complete') {
      for (const task of this.tasks) {
        if (idSet.has(task.id)) {
          task.status = 'done';
          task.completedAt = task.completedAt || now;
          task.updatedAt = now;
          affected += 1;
        }
      }
    } else if (action === 'reopen') {
      for (const task of this.tasks) {
        if (idSet.has(task.id)) {
          task.status = 'todo';
          task.completedAt = null;
          task.updatedAt = now;
          affected += 1;
        }
      }
    } else if (action === 'move') {
      const hasStatus = payload.status !== undefined;
      const hasPriority = payload.priority !== undefined;
      const hasProject = payload.project !== undefined;
      const nextStatus = hasStatus ? validateStatus(payload.status) : null;
      const nextPriority = hasPriority ? validatePriority(payload.priority) : null;
      const nextProject = hasProject ? validateProject(payload.project) : null;

      for (const task of this.tasks) {
        if (!idSet.has(task.id)) continue;
        if (hasStatus) {
          task.status = nextStatus;
          task.completedAt = nextStatus === 'done' ? (task.completedAt || now) : null;
        }
        if (hasPriority) task.priority = nextPriority;
        if (hasProject) task.project = nextProject;
        task.updatedAt = now;
        affected += 1;
      }
    } else {
      throw new ValidationError('action must be one of: complete, reopen, delete, move');
    }

    this._persist();
    return { action, affected, deleted };
  }

  reorder(updates) {
    if (!Array.isArray(updates)) {
      throw new ValidationError('updates must be an array');
    }
    const now = new Date().toISOString();
    const byId = new Map(this.tasks.map((t) => [t.id, t]));
    let updatedCount = 0;

    for (const item of updates) {
      if (!item || typeof item.id !== 'string') continue;
      const task = byId.get(item.id);
      if (!task) continue;
      if (item.status !== undefined) {
        const nextStatus = validateStatus(item.status);
        task.status = nextStatus;
        task.completedAt = nextStatus === 'done' ? (task.completedAt || now) : null;
      }
      if (typeof item.order === 'number' && Number.isFinite(item.order)) {
        task.order = item.order;
      }
      task.updatedAt = now;
      updatedCount += 1;
    }

    this._persist();
    return { updated: updatedCount };
  }

  stats() {
    const today = todayIsoDate();
    const byStatus = { todo: 0, in_progress: 0, done: 0 };
    const byPriority = { low: 0, medium: 0, high: 0, urgent: 0 };
    const byProject = {};
    const tags = {};
    let overdue = 0;
    let dueToday = 0;
    let subtasksTotal = 0;
    let subtasksCompleted = 0;

    for (const t of this.tasks) {
      byStatus[t.status] = (byStatus[t.status] || 0) + 1;
      byPriority[t.priority] = (byPriority[t.priority] || 0) + 1;
      const proj = t.project || 'General';
      byProject[proj] = (byProject[proj] || 0) + 1;

      for (const tag of t.tags || []) {
        tags[tag] = (tags[tag] || 0) + 1;
      }
      if (t.dueDate === today && t.status !== 'done') dueToday += 1;
      if (t.dueDate && t.dueDate < today && t.status !== 'done') overdue += 1;
      for (const s of t.subtasks || []) {
        subtasksTotal += 1;
        if (s.completed) subtasksCompleted += 1;
      }
    }

    const total = this.tasks.length;
    const completionRate = total ? Math.round((byStatus.done / total) * 100) : 0;

    return {
      total,
      byStatus,
      byPriority,
      byProject,
      tags,
      overdue,
      dueToday,
      completionRate,
      subtasksTotal,
      subtasksCompleted,
    };
  }

  exportAll() {
    return {
      exportedAt: new Date().toISOString(),
      version: 1,
      tasks: this.tasks,
    };
  }

  importTasks(payload, mode = 'merge') {
    const list = Array.isArray(payload) ? payload : (Array.isArray(payload?.tasks) ? payload.tasks : null);
    if (!list) {
      throw new ValidationError('Import payload must be an array of tasks or an object with a "tasks" array');
    }
    if (list.length > 2000) {
      throw new ValidationError('Cannot import more than 2000 tasks at once');
    }

    const now = new Date().toISOString();
    const normalized = list.map((raw, idx) => {
      if (!raw || typeof raw !== 'object') {
        throw new ValidationError(`Invalid task at index ${idx}`);
      }
      const status = validateStatus(raw.status);
      return {
        id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : crypto.randomUUID(),
        title: validateTitle(raw.title, true),
        description: validateDescription(raw.description),
        status,
        priority: validatePriority(raw.priority),
        project: validateProject(raw.project),
        tags: normalizeTags(raw.tags),
        dueDate: normalizeDate(raw.dueDate),
        subtasks: normalizeSubtasks(raw.subtasks),
        order: typeof raw.order === 'number' && Number.isFinite(raw.order) ? raw.order : idx,
        createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
        updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
        completedAt: status === 'done' ? (raw.completedAt || now) : null,
      };
    });

    if (mode === 'replace') {
      this.tasks = normalized;
    } else {
      const existingIds = new Set(this.tasks.map((t) => t.id));
      for (const task of normalized) {
        if (existingIds.has(task.id)) {
          task.id = crypto.randomUUID();
        }
        this.tasks.push(task);
      }
    }

    this._persist();
    return { imported: normalized.length, total: this.tasks.length, mode };
  }
}
