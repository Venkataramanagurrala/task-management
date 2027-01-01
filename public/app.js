import { api } from './api.js';

const STATUS_LABELS = {
  todo: 'To Do',
  in_progress: 'In Progress',
  done: 'Done',
};

const PRIORITY_LABELS = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

const RECURRENCE_LABELS = {
  daily: 'Daily',
  weekly: 'Weekly',
  monthly: 'Monthly',
};

const BASE_TITLE = 'Taskflow — Task Management';

const PROJECT_COLORS = [
  '#4f46e5', '#0ea5e9', '#10b981', '#f59e0b',
  '#ec4899', '#8b5cf6', '#14b8a6', '#f97316',
];

const state = {
  allTasks: [],
  tasks: [],
  stats: null,
  view: localStorage.getItem('taskflow_view') || 'list',
  theme: localStorage.getItem('taskflow_theme') || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  filters: {
    smart: 'all', // all | today | upcoming | overdue | done
    project: '',
    tag: '',
    status: '',
    priority: '',
    q: '',
    sort: localStorage.getItem('taskflow_sort') || 'manual',
  },
  calendarMonth: (() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  })(),
  reminderDismissed: false,
  selectedIds: new Set(),
  modal: {
    open: false,
    mode: 'create', // create | edit
    editingId: null,
    tags: [],
    subtasks: [], // used in create mode; in edit mode synced directly with server
    comments: [],
    activity: [],
    timeSpentSeconds: 0,
  },
  timer: {
    open: false,
    running: false,
    mode: 'focus', // focus | break
    taskId: null,
    taskTitle: '',
    remainingSeconds: 25 * 60,
    elapsedFocusSeconds: 0,
    intervalId: null,
  },
  dragTaskId: null,
};

// DOM helper
const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function projectColor(name) {
  let hash = 0;
  const s = String(name || 'General');
  for (let i = 0; i < s.length; i++) {
    hash = (hash * 31 + s.charCodeAt(i)) >>> 0;
  }
  return PROJECT_COLORS[hash % PROJECT_COLORS.length];
}

function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function offsetIso(days) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function formatDueDate(dueDate, status) {
  if (!dueDate) return null;
  const today = todayIso();
  const tomorrow = offsetIso(1);
  const yesterday = offsetIso(-1);
  let cls = '';
  let label = dueDate;

  if (status !== 'done' && dueDate < today) {
    cls = 'overdue';
    label = dueDate === yesterday ? 'Yesterday' : formatShortDate(dueDate);
  } else if (dueDate === today) {
    cls = status === 'done' ? '' : 'today';
    label = 'Today';
  } else if (dueDate === tomorrow) {
    label = 'Tomorrow';
  } else {
    label = formatShortDate(dueDate);
  }
  return { label, cls };
}

function formatShortDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const sameYear = y === new Date().getFullYear();
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  });
}

function formatDateTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatDuration(seconds) {
  const s = Math.max(0, Math.floor(Number(seconds) || 0));
  if (s === 0) return '0m';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return `${m}m`;
  return `${sec}s`;
}

function formatTimerClock(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function playChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(783.99, ctx.currentTime + 0.18);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.55);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.55);
  } catch {
    // Ignore audio errors if blocked by browser autoplay policy
  }
}

function updateNotifyButtonState() {
  const btn = $('notifyBtn');
  if (!btn) return;
  const supported = typeof Notification !== 'undefined';
  if (!supported) {
    btn.classList.add('hidden');
    return;
  }
  const enabled = Notification.permission === 'granted' && localStorage.getItem('taskflow_notify') !== 'off';
  btn.classList.toggle('is-enabled', enabled);
  btn.title = enabled ? 'Due-date reminders enabled (click to mute)' : 'Enable browser due-date reminders';
}

function maybeSendBrowserReminder() {
  if (!state.stats || typeof Notification === 'undefined') return;
  if (Notification.permission !== 'granted') return;
  if (localStorage.getItem('taskflow_notify') === 'off') return;
  if (sessionStorage.getItem('taskflow_reminded')) return;
  const { overdue, dueToday } = state.stats;
  if (overdue === 0 && dueToday === 0) return;

  const parts = [];
  if (overdue > 0) parts.push(`${overdue} overdue`);
  if (dueToday > 0) parts.push(`${dueToday} due today`);
  try {
    new Notification('Taskflow Reminders', {
      body: `You have ${parts.join(' and ')} task${(overdue + dueToday) === 1 ? '' : 's'}.`,
    });
    sessionStorage.setItem('taskflow_reminded', '1');
  } catch {
    // Ignore notification restrictions
  }
}

// Theme
function applyTheme() {
  document.documentElement.setAttribute('data-theme', state.theme);
  localStorage.setItem('taskflow_theme', state.theme);
}

function toggleTheme() {
  state.theme = state.theme === 'dark' ? 'light' : 'dark';
  applyTheme();
}

// Toast notifications
function showToast(message, { type = 'info', undoAction = null, duration = 4200 } = {}) {
  const container = $('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${type === 'error' ? 'toast-error' : ''}`;

  const span = document.createElement('span');
  span.textContent = message;
  el.appendChild(span);

  if (undoAction) {
    const btn = document.createElement('button');
    btn.className = 'toast-undo-btn';
    btn.textContent = 'Undo';
    btn.addEventListener('click', async () => {
      el.remove();
      try {
        await undoAction();
      } catch (err) {
        showToast(err.message || 'Undo failed', { type: 'error' });
      }
    });
    el.appendChild(btn);
  }

  container.appendChild(el);
  const timer = setTimeout(() => el.remove(), duration);
  el.addEventListener('dblclick', () => {
    clearTimeout(timer);
    el.remove();
  });
}

// Data loading
function buildQueryParams() {
  const f = state.filters;
  const params = { sort: f.sort };
  if (f.smart === 'today') params.due = 'today';
  if (f.smart === 'upcoming') params.due = 'upcoming';
  if (f.smart === 'overdue') params.due = 'overdue';
  if (f.smart === 'done') params.status = 'done';

  // Explicit status filter overrides smart=done only when chosen
  if (f.status) params.status = f.status;
  if (f.priority) params.priority = f.priority;
  if (f.project) params.project = f.project;
  if (f.tag) params.tag = f.tag;
  if (f.q.trim()) params.q = f.q.trim();
  return params;
}

// Rendering
function renderAll() {
  renderSidebar();
  renderHeader();
  renderReminderBanner();
  renderBulkBar();
  renderActiveView();
  updateNotifyButtonState();
}

function renderReminderBanner() {
  const banner = $('reminderBanner');
  if (!banner || !state.stats) return;
  const { overdue, dueToday } = state.stats;
  if (state.reminderDismissed || (overdue === 0 && dueToday === 0)) {
    banner.classList.add('hidden');
    return;
  }
  const parts = [];
  if (overdue > 0) parts.push(`<strong>${overdue}</strong> overdue`);
  if (dueToday > 0) parts.push(`<strong>${dueToday}</strong> due today`);

  banner.classList.remove('hidden');
  banner.classList.toggle('is-overdue', overdue > 0);
  banner.innerHTML = `
    <div class="reminder-banner-left">
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>
      <span>Reminder: You have ${parts.join(' and ')} task${overdue + dueToday === 1 ? '' : 's'}.</span>
    </div>
    <div class="reminder-banner-actions">
      ${overdue > 0 ? '<button type="button" class="btn btn-secondary btn-xs" data-reminder-view="overdue">View overdue</button>' : ''}
      ${dueToday > 0 ? '<button type="button" class="btn btn-secondary btn-xs" data-reminder-view="today">View today</button>' : ''}
      <button type="button" class="icon-btn" id="dismissReminderBtn" title="Dismiss" style="width:24px;height:24px;">×</button>
    </div>
  `;
}

function renderSidebar() {
  const s = state.stats;
  if (!s) return;

  $('count-all').textContent = s.total;
  $('count-today').textContent = s.dueToday;
  $('count-upcoming').textContent = state.upcomingTotal ?? s.dueToday;
  $('count-overdue').textContent = s.overdue;
  $('count-done').textContent = s.byStatus.done || 0;

  document.querySelectorAll('.nav-item[data-smart]').forEach((btn) => {
    const active = !state.filters.project && !state.filters.tag && state.filters.smart === btn.dataset.smart;
    btn.classList.toggle('active', active);
  });

  // Projects list + datalist
  const projects = Object.entries(s.byProject || {}).sort((a, b) => a[0].localeCompare(b[0]));
  const projContainer = $('projectList');
  if (!projects.length) {
    projContainer.innerHTML = `<div style="padding:4px 10px;font-size:12px;color:var(--text-muted)">No projects yet</div>`;
  } else {
    projContainer.innerHTML = projects.map(([name, count]) => {
      const isActive = state.filters.project.toLowerCase() === name.toLowerCase();
      return `
        <button class="nav-item ${isActive ? 'active' : ''}" data-project="${escapeHtml(name)}">
          <span class="nav-item-left">
            <span class="project-dot" style="background:${projectColor(name)}"></span>
            <span>${escapeHtml(name)}</span>
          </span>
          <span class="nav-count">${count}</span>
        </button>
      `;
    }).join('');
  }

  $('projectSuggestions').innerHTML = projects
    .map(([name]) => `<option value="${escapeHtml(name)}"></option>`)
    .join('');

  // Tags cloud
  const tags = Object.entries(s.tags || {}).sort((a, b) => b[1] - a[1]);
  $('tagsGroup').classList.toggle('hidden', tags.length === 0);
  $('tagCloud').innerHTML = tags.map(([name, count]) => {
    const isActive = state.filters.tag.toLowerCase() === name.toLowerCase();
    return `
      <button class="sidebar-tag ${isActive ? 'active' : ''}" data-tag="${escapeHtml(name)}">
        #${escapeHtml(name)} <span style="opacity:.7">${count}</span>
      </button>
    `;
  }).join('');
}

async function refreshCountsAndData() {
  const [filteredRes, upcomingRes, stats] = await Promise.all([
    api.listTasks(buildQueryParams()),
    api.listTasks({ due: 'upcoming' }),
    api.getStats(),
  ]);
  state.tasks = filteredRes.tasks;
  state.upcomingTotal = upcomingRes.count;
  state.stats = stats;

  const visibleIds = new Set(state.tasks.map((t) => t.id));
  for (const id of state.selectedIds) {
    if (!visibleIds.has(id)) state.selectedIds.delete(id);
  }

  renderAll();
  maybeSendBrowserReminder();
}

function renderHeader() {
  const f = state.filters;
  let title = 'All Tasks';
  if (f.project) {
    title = f.project;
  } else if (f.tag) {
    title = `#${f.tag}`;
  } else if (f.smart === 'today') {
    title = 'Today';
  } else if (f.smart === 'upcoming') {
    title = 'Upcoming';
  } else if (f.smart === 'overdue') {
    title = 'Overdue';
  } else if (f.smart === 'done') {
    title = 'Completed';
  }

  $('viewTitle').textContent = title;
  $('visibleCount').textContent = state.tasks.length;

  // View toggle state
  document.querySelectorAll('.seg-btn[data-view]').forEach((btn) => {
    const active = btn.dataset.view === state.view;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });

  // Sync selects
  $('statusFilter').value = f.status;
  $('priorityFilter').value = f.priority;
  $('sortSelect').value = f.sort;

  // Active filter chips
  const chips = [];
  if (f.status) chips.push({ key: 'status', label: `Status: ${STATUS_LABELS[f.status]}` });
  if (f.priority) chips.push({ key: 'priority', label: `Priority: ${PRIORITY_LABELS[f.priority]}` });
  if (f.project) chips.push({ key: 'project', label: `Project: ${f.project}` });
  if (f.tag) chips.push({ key: 'tag', label: `Tag: #${f.tag}` });
  if (f.q.trim()) chips.push({ key: 'q', label: `Search: "${f.q.trim()}"` });

  $('activeFilterChips').innerHTML = chips.map((c) => `
    <span class="filter-chip">
      ${escapeHtml(c.label)}
      <button type="button" data-clear-chip="${c.key}" aria-label="Remove filter">×</button>
    </span>
  `).join('');

  $('clearFiltersBtn').classList.toggle('hidden', chips.length === 0);

  // Hide toolbar/quick-add in stats view
  $('toolbar').classList.toggle('hidden', state.view === 'stats');
  $('quickAddForm').classList.toggle('hidden', state.view !== 'list');
}

function renderBulkBar() {
  const count = state.selectedIds.size;
  $('bulkBar').classList.toggle('hidden', count === 0 || state.view !== 'list');
  $('bulkCount').textContent = count;
}

function renderActiveView() {
  $('listView').classList.toggle('hidden', state.view !== 'list');
  $('boardView').classList.toggle('hidden', state.view !== 'board');
  $('calendarView').classList.toggle('hidden', state.view !== 'calendar');
  $('statsView').classList.toggle('hidden', state.view !== 'stats');

  if (state.view === 'list') {
    renderListView();
  } else if (state.view === 'board') {
    renderBoardView();
  } else if (state.view === 'calendar') {
    renderCalendarView();
  } else {
    renderStatsView();
  }
}

function renderEmptyState() {
  const hasFilters = Boolean(
    state.filters.q || state.filters.status || state.filters.priority ||
    state.filters.project || state.filters.tag || state.filters.smart !== 'all'
  );
  return `
    <div class="empty-state">
      <div class="empty-icon">
        <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>
        </svg>
      </div>
      <h3>${hasFilters ? 'No matching tasks' : 'You’re all caught up!'}</h3>
      <p>${hasFilters ? 'Try adjusting your search or clearing active filters.' : 'Create your first task using the quick-add bar above or click New Task.'}</p>
      <div style="display:flex;gap:8px;margin-top:6px;">
        ${hasFilters ? `<button class="btn btn-secondary btn-sm" data-action="reset-filters">Clear filters</button>` : ''}
        <button class="btn btn-primary btn-sm" data-action="open-create">Create Task</button>
      </div>
    </div>
  `;
}

function renderSubtaskPill(task) {
  const total = task.subtasks?.length || 0;
  if (!total) return '';
  const done = task.subtasks.filter((s) => s.completed).length;
  const pct = Math.round((done / total) * 100);
  return `
    <span class="subtask-pill" title="${done} of ${total} subtasks completed">
      <span class="mini-progress"><span class="mini-progress-fill" style="width:${pct}%"></span></span>
      <span>${done}/${total}</span>
    </span>
  `;
}

function renderListView() {
  const container = $('listView');
  if (!state.tasks.length) {
    container.innerHTML = renderEmptyState();
    return;
  }

  container.innerHTML = state.tasks.map((task) => {
    const isDone = task.status === 'done';
    const isSelected = state.selectedIds.has(task.id);
    const due = formatDueDate(task.dueDate, task.status);
    const tagsHtml = (task.tags || []).slice(0, 4).map((t) =>
      `<span class="badge badge-tag">#${escapeHtml(t)}</span>`
    ).join('');

    return `
      <article class="task-row ${isDone ? 'is-done' : ''} ${isSelected ? 'selected' : ''}" data-task-id="${escapeHtml(task.id)}">
        <span class="priority-stripe priority-${escapeHtml(task.priority)}"></span>

        <input
          type="checkbox"
          class="select-box"
          data-select-id="${escapeHtml(task.id)}"
          ${isSelected ? 'checked' : ''}
          aria-label="Select ${escapeHtml(task.title)}"
        />

        <button
          type="button"
          class="status-toggle status-${escapeHtml(task.status)}"
          data-toggle-status="${escapeHtml(task.id)}"
          title="Status: ${STATUS_LABELS[task.status]} (click to toggle done)"
          aria-label="Toggle status for ${escapeHtml(task.title)}"
        >
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
        </button>

        <div class="task-main" data-open-id="${escapeHtml(task.id)}">
          <div class="task-title-line">
            <span class="task-title">${escapeHtml(task.title)}</span>
          </div>
          ${task.description ? `<div class="task-desc-preview">${escapeHtml(task.description)}</div>` : ''}
          <div class="task-meta">
            <span class="badge badge-status-${escapeHtml(task.status)}">${STATUS_LABELS[task.status]}</span>
            <span class="badge badge-priority-${escapeHtml(task.priority)}">${PRIORITY_LABELS[task.priority]}</span>
            <span class="badge badge-project">
              <span class="project-dot" style="width:7px;height:7px;background:${projectColor(task.project)}"></span>
              ${escapeHtml(task.project)}
            </span>
            ${due ? `<span class="badge badge-due ${due.cls}">${escapeHtml(due.label)}</span>` : ''}
            ${task.recurrence ? `<span class="badge badge-repeat" title="Repeats ${escapeHtml(task.recurrence)}">↻ ${escapeHtml(RECURRENCE_LABELS[task.recurrence] || task.recurrence)}</span>` : ''}
            ${task.timeSpentSeconds > 0 ? `<span class="badge badge-time" title="Focus time logged">⏱ ${escapeHtml(formatDuration(task.timeSpentSeconds))}</span>` : ''}
            ${renderSubtaskPill(task)}
            ${tagsHtml}
          </div>
        </div>

        <div class="task-actions">
          <button type="button" class="icon-btn" data-timer-id="${escapeHtml(task.id)}" title="Start focus timer">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
          </button>
          <button type="button" class="icon-btn" data-edit-id="${escapeHtml(task.id)}" title="Edit">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4 12.5-12.5z"/></svg>
          </button>
          <button type="button" class="icon-btn" data-dup-id="${escapeHtml(task.id)}" title="Duplicate">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
          </button>
          <button type="button" class="icon-btn icon-btn-danger" data-delete-id="${escapeHtml(task.id)}" title="Delete">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/></svg>
          </button>
        </div>
      </article>
    `;
  }).join('');
}

function renderBoardView() {
  const container = $('boardView');
  const columns = ['todo', 'in_progress', 'done'];

  container.innerHTML = columns.map((status) => {
    const colTasks = state.tasks.filter((t) => t.status === status);
    const cardsHtml = colTasks.length
      ? colTasks.map((task) => {
        const due = formatDueDate(task.dueDate, task.status);
        const tagsHtml = (task.tags || []).slice(0, 3).map((t) =>
          `<span class="badge badge-tag">#${escapeHtml(t)}</span>`
        ).join('');
        return `
          <article
            class="board-card ${task.status === 'done' ? 'is-done' : ''}"
            draggable="true"
            data-task-id="${escapeHtml(task.id)}"
            data-open-id="${escapeHtml(task.id)}"
          >
            <div class="board-card-top">
              <span class="badge badge-priority-${escapeHtml(task.priority)}">${PRIORITY_LABELS[task.priority]}</span>
              <span class="badge badge-project">
                <span class="project-dot" style="width:6px;height:6px;background:${projectColor(task.project)}"></span>
                ${escapeHtml(task.project)}
              </span>
            </div>
            <div class="board-card-title">${escapeHtml(task.title)}</div>
            ${task.description ? `<div class="board-card-desc">${escapeHtml(task.description)}</div>` : ''}
            <div class="board-card-footer">
              <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center;">
                ${due ? `<span class="badge badge-due ${due.cls}">${escapeHtml(due.label)}</span>` : ''}
                ${task.recurrence ? `<span class="badge badge-repeat">↻ ${escapeHtml(RECURRENCE_LABELS[task.recurrence] || task.recurrence)}</span>` : ''}
                ${task.timeSpentSeconds > 0 ? `<span class="badge badge-time">⏱ ${escapeHtml(formatDuration(task.timeSpentSeconds))}</span>` : ''}
                ${renderSubtaskPill(task)}
              </div>
              <div style="display:flex;gap:4px;flex-wrap:wrap;">${tagsHtml}</div>
            </div>
          </article>
        `;
      }).join('')
      : `<div class="board-empty">Drop a task here</div>`;

    return `
      <div class="board-column" data-column-status="${status}">
        <div class="board-col-header">
          <div class="board-col-title-wrap">
            <span class="col-dot col-dot-${status}"></span>
            <span class="board-col-title">${STATUS_LABELS[status]}</span>
            <span class="nav-count">${colTasks.length}</span>
          </div>
          <button type="button" class="icon-btn" data-add-status="${status}" title="Add task to ${STATUS_LABELS[status]}">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>
          </button>
        </div>
        <div class="board-cards" data-cards-status="${status}">${cardsHtml}</div>
      </div>
    `;
  }).join('');

  bindBoardDragAndDrop();
}

function bindBoardDragAndDrop() {
  const container = $('boardView');

  container.querySelectorAll('.board-card').forEach((card) => {
    card.addEventListener('dragstart', (e) => {
      state.dragTaskId = card.dataset.taskId;
      card.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', state.dragTaskId);
    });
    card.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      container.querySelectorAll('.board-column').forEach((c) => c.classList.remove('drag-over'));
      state.dragTaskId = null;
    });
  });

  container.querySelectorAll('.board-column').forEach((col) => {
    const targetStatus = col.dataset.columnStatus;
    const cardsList = col.querySelector('.board-cards');

    col.addEventListener('dragover', (e) => {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      col.classList.add('drag-over');

      const dragging = container.querySelector('.board-card.dragging');
      if (!dragging) return;
      const afterEl = getDragAfterElement(cardsList, e.clientY);
      if (afterEl == null) {
        cardsList.appendChild(dragging);
      } else {
        cardsList.insertBefore(dragging, afterEl);
      }
    });

    col.addEventListener('dragleave', (e) => {
      if (!col.contains(e.relatedTarget)) {
        col.classList.remove('drag-over');
      }
    });

    col.addEventListener('drop', async (e) => {
      e.preventDefault();
      col.classList.remove('drag-over');
      const id = state.dragTaskId || e.dataTransfer.getData('text/plain');
      if (!id) return;

      const emptyNote = cardsList.querySelector('.board-empty');
      if (emptyNote) emptyNote.remove();

      const orderedIds = Array.from(cardsList.querySelectorAll('.board-card'))
        .map((c) => c.dataset.taskId);
      const updates = orderedIds.map((taskId, idx) => ({
        id: taskId,
        status: targetStatus,
        order: idx,
      }));

      try {
        const res = await api.reorder(updates);
        await refreshCountsAndData();
        if (res.spawnedTasks?.length) {
          const next = res.spawnedTasks[0];
          showToast(`Next occurrence scheduled${next.dueDate ? ` for ${formatShortDate(next.dueDate)}` : ''}`);
        }
      } catch (err) {
        showToast(err.message || 'Could not reorder tasks', { type: 'error' });
        await refreshCountsAndData();
      }
    });
  });
}

function getDragAfterElement(container, y) {
  const draggableElements = [...container.querySelectorAll('.board-card:not(.dragging)')];
  return draggableElements.reduce(
    (closest, child) => {
      const box = child.getBoundingClientRect();
      const offset = y - box.top - box.height / 2;
      if (offset < 0 && offset > closest.offset) {
        return { offset, element: child };
      }
      return closest;
    },
    { offset: Number.NEGATIVE_INFINITY, element: null }
  ).element;
}

function renderCalendarView() {
  const container = $('calendarView');
  const { year, month } = state.calendarMonth;
  const firstOfMonth = new Date(year, month, 1);
  const startWeekday = firstOfMonth.getDay(); // 0 = Sun
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const prevMonthDays = new Date(year, month, 0).getDate();
  const monthLabel = firstOfMonth.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
  const today = todayIso();

  const tasksByDate = new Map();
  const unscheduled = [];
  for (const t of state.tasks) {
    if (!t.dueDate) {
      unscheduled.push(t);
      continue;
    }
    if (!tasksByDate.has(t.dueDate)) tasksByDate.set(t.dueDate, []);
    tasksByDate.get(t.dueDate).push(t);
  }

  const totalCells = Math.ceil((startWeekday + daysInMonth) / 7) * 7;
  const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const headerCells = weekdays.map((d) => `<div class="calendar-weekday">${d}</div>`).join('');

  const cellHtml = [];
  for (let i = 0; i < totalCells; i++) {
    const dayOffset = i - startWeekday + 1;
    let cellDate;
    let isOutside = false;
    if (dayOffset <= 0) {
      cellDate = new Date(year, month - 1, prevMonthDays + dayOffset);
      isOutside = true;
    } else if (dayOffset > daysInMonth) {
      cellDate = new Date(year, month + 1, dayOffset - daysInMonth);
      isOutside = true;
    } else {
      cellDate = new Date(year, month, dayOffset);
    }

    const iso = `${cellDate.getFullYear()}-${String(cellDate.getMonth() + 1).padStart(2, '0')}-${String(cellDate.getDate()).padStart(2, '0')}`;
    const weekday = cellDate.getDay();
    const isWeekend = weekday === 0 || weekday === 6;
    const isToday = iso === today;
    const dayTasks = tasksByDate.get(iso) || [];
    const shown = dayTasks.slice(0, 3);
    const extraCount = dayTasks.length - shown.length;

    const pills = shown.map((t) => `
      <button
        type="button"
        class="calendar-task-pill prio-${escapeHtml(t.priority)} ${t.status === 'done' ? 'is-done' : ''}"
        data-open-id="${escapeHtml(t.id)}"
        title="${escapeHtml(t.title)}"
      >
        ${t.recurrence ? '↻ ' : ''}<span>${escapeHtml(t.title)}</span>
      </button>
    `).join('');

    cellHtml.push(`
      <div class="calendar-cell ${isOutside ? 'is-outside' : ''} ${isWeekend ? 'is-weekend' : ''} ${isToday ? 'is-today' : ''}">
        <div class="calendar-cell-top">
          <span class="calendar-day-num">${cellDate.getDate()}</span>
          <button type="button" class="calendar-add-btn" data-cal-add-date="${iso}" title="Add task for ${iso}">+</button>
        </div>
        ${pills}
        ${extraCount > 0 ? `<div class="calendar-more">+${extraCount} more</div>` : ''}
      </div>
    `);
  }

  const unscheduledHtml = unscheduled.length
    ? `
      <div class="calendar-unscheduled">
        <h3>No due date (${unscheduled.length})</h3>
        <div class="calendar-unscheduled-list">
          ${unscheduled.map((t) => `
            <button type="button" class="calendar-unscheduled-chip" data-open-id="${escapeHtml(t.id)}">
              <span class="project-dot" style="width:7px;height:7px;background:${projectColor(t.project)}"></span>
              <span>${escapeHtml(t.title)}</span>
            </button>
          `).join('')}
        </div>
      </div>
    `
    : '';

  container.innerHTML = `
    <div class="calendar-header">
      <h2 class="calendar-month-title">${escapeHtml(monthLabel)}</h2>
      <div class="calendar-nav">
        <button type="button" class="btn btn-secondary btn-xs" data-cal-nav="-1">‹ Prev</button>
        <button type="button" class="btn btn-secondary btn-xs" data-cal-nav="0">Today</button>
        <button type="button" class="btn btn-secondary btn-xs" data-cal-nav="1">Next ›</button>
      </div>
    </div>
    <div class="calendar-grid">
      ${headerCells}
      ${cellHtml.join('')}
    </div>
    ${unscheduledHtml}
  `;
}

function renderStatsView() {
  const s = state.stats;
  if (!s) return;
  const max = (val) => Math.max(1, val);
  const subPct = s.subtasksTotal ? Math.round((s.subtasksCompleted / s.subtasksTotal) * 100) : 0;

  const statusRows = [
    { label: 'To Do', value: s.byStatus.todo || 0, color: '#64748b' },
    { label: 'In Progress', value: s.byStatus.in_progress || 0, color: '#2563eb' },
    { label: 'Done', value: s.byStatus.done || 0, color: '#10b981' },
  ];

  const priorityRows = [
    { label: 'Urgent', value: s.byPriority.urgent || 0, color: '#e11d48' },
    { label: 'High', value: s.byPriority.high || 0, color: '#ea580c' },
    { label: 'Medium', value: s.byPriority.medium || 0, color: '#d97706' },
    { label: 'Low', value: s.byPriority.low || 0, color: '#64748b' },
  ];

  const projectRows = Object.entries(s.byProject || {})
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => ({ label: name, value: count, color: projectColor(name) }));

  const makeBars = (rows, total) => rows.map((r) => `
    <div class="bar-row">
      <div class="bar-row-top">
        <span>${escapeHtml(r.label)}</span>
        <span style="color:var(--text-muted)">${r.value} (${total ? Math.round((r.value / total) * 100) : 0}%)</span>
      </div>
      <div class="bar-track">
        <div class="bar-fill" style="width:${(r.value / max(total)) * 100}%;background:${r.color}"></div>
      </div>
    </div>
  `).join('');

  $('statsView').innerHTML = `
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">Total Tasks</div>
        <div class="kpi-value">${s.total}</div>
        <div class="kpi-sub">${s.byStatus.todo + s.byStatus.in_progress} active</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Completion Rate</div>
        <div class="kpi-value" style="color:var(--success)">${s.completionRate}%</div>
        <div class="kpi-sub">${s.byStatus.done} completed</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Due Today</div>
        <div class="kpi-value" style="color:var(--warning)">${s.dueToday}</div>
        <div class="kpi-sub">Active tasks due today</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Overdue</div>
        <div class="kpi-value" style="color:${s.overdue ? 'var(--danger)' : 'var(--text)'}">${s.overdue}</div>
        <div class="kpi-sub">Needs attention</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Focus Time</div>
        <div class="kpi-value" style="color:var(--info)">${escapeHtml(formatDuration(s.totalTimeSpentSeconds || 0))}</div>
        <div class="kpi-sub">${s.recurringCount || 0} active recurring</div>
      </div>
    </div>

    <div class="charts-grid">
      <div class="chart-card">
        <h3>By Status</h3>
        <div class="bar-list">${makeBars(statusRows, s.total)}</div>
      </div>
      <div class="chart-card">
        <h3>By Priority</h3>
        <div class="bar-list">${makeBars(priorityRows, s.total)}</div>
      </div>
      <div class="chart-card">
        <h3>By Project</h3>
        <div class="bar-list">
          ${projectRows.length ? makeBars(projectRows, s.total) : '<div style="color:var(--text-muted);font-size:13px">No projects yet.</div>'}
        </div>
      </div>
      <div class="chart-card">
        <h3>Subtasks Progress</h3>
        <div style="font-size:28px;font-weight:700;margin-bottom:8px;">${subPct}%</div>
        <div class="bar-track" style="height:12px;margin-bottom:10px;">
          <div class="bar-fill" style="width:${subPct}%;background:var(--success)"></div>
        </div>
        <div style="font-size:13px;color:var(--text-muted)">
          ${s.subtasksCompleted} of ${s.subtasksTotal} subtasks completed across all tasks
        </div>
      </div>
    </div>
  `;
}

// Modal / Drawer (Create & Edit Task)
function openCreateModal({ status = 'todo', project = '', dueDate = '' } = {}) {
  state.modal = {
    open: true,
    mode: 'create',
    editingId: null,
    tags: [],
    subtasks: [],
    comments: [],
    activity: [],
    timeSpentSeconds: 0,
  };

  $('taskModalTitle').textContent = 'New Task';
  $('saveTaskBtn').textContent = 'Create Task';
  $('taskModalIdBadge').classList.add('hidden');
  $('modalTimerBtn').classList.add('hidden');
  $('startTimerInlineBtn').classList.add('hidden');
  $('duplicateTaskBtn').classList.add('hidden');
  $('deleteTaskBtn').classList.add('hidden');
  $('commentsSection').classList.add('hidden');
  $('activitySection').classList.add('hidden');
  $('taskMetaInfo').classList.add('hidden');
  $('titleError').classList.add('hidden');

  $('fieldTitle').value = '';
  $('fieldDescription').value = '';
  $('fieldStatus').value = status;
  $('fieldPriority').value = 'medium';
  $('fieldProject').value = project || state.filters.project || 'General';
  $('fieldDueDate').value = dueDate || (state.filters.smart === 'today' ? todayIso() : '');
  $('fieldRecurrence').value = '';
  $('fieldTimeSpentLabel').textContent = '0m';
  $('fieldTagInput').value = '';
  $('newSubtaskInput').value = '';
  $('newCommentInput').value = '';

  renderFormTags();
  renderFormSubtasks();
  showModalOverlay();
  setTimeout(() => $('fieldTitle').focus(), 40);
}

async function openEditModal(taskId) {
  let task;
  try {
    task = await api.getTask(taskId);
  } catch (err) {
    showToast(err.message || 'Could not load task', { type: 'error' });
    return;
  }

  state.modal = {
    open: true,
    mode: 'edit',
    editingId: task.id,
    tags: [...(task.tags || [])],
    subtasks: (task.subtasks || []).map((s) => ({ ...s })),
    comments: (task.comments || []).map((c) => ({ ...c })),
    activity: (task.activity || []).map((a) => ({ ...a })),
    timeSpentSeconds: task.timeSpentSeconds || 0,
  };

  $('taskModalTitle').textContent = 'Edit Task';
  $('saveTaskBtn').textContent = 'Save Changes';
  $('taskModalIdBadge').textContent = `#${task.id.slice(0, 6)}`;
  $('taskModalIdBadge').classList.remove('hidden');
  $('modalTimerBtn').classList.remove('hidden');
  $('startTimerInlineBtn').classList.remove('hidden');
  $('duplicateTaskBtn').classList.remove('hidden');
  $('deleteTaskBtn').classList.remove('hidden');
  $('commentsSection').classList.remove('hidden');
  $('activitySection').classList.remove('hidden');
  $('titleError').classList.add('hidden');

  $('fieldTitle').value = task.title;
  $('fieldDescription').value = task.description || '';
  $('fieldStatus').value = task.status;
  $('fieldPriority').value = task.priority;
  $('fieldProject').value = task.project || 'General';
  $('fieldDueDate').value = task.dueDate || '';
  $('fieldRecurrence').value = task.recurrence || '';
  $('fieldTimeSpentLabel').textContent = formatDuration(task.timeSpentSeconds || 0);
  $('fieldTagInput').value = '';
  $('newSubtaskInput').value = '';
  $('newCommentInput').value = '';

  $('taskMetaInfo').classList.remove('hidden');
  $('taskMetaInfo').innerHTML = `
    <span>Created: ${escapeHtml(formatDateTime(task.createdAt))}</span>
    <span>Updated: ${escapeHtml(formatDateTime(task.updatedAt))}</span>
  `;

  renderFormTags();
  renderFormSubtasks();
  renderFormComments();
  renderFormActivity();
  showModalOverlay();
}

function showModalOverlay() {
  const overlay = $('taskModalOverlay');
  overlay.classList.remove('hidden');
  overlay.setAttribute('aria-hidden', 'false');
}

function closeTaskModal() {
  state.modal.open = false;
  const overlay = $('taskModalOverlay');
  overlay.classList.add('hidden');
  overlay.setAttribute('aria-hidden', 'true');
}

function renderFormTags() {
  $('formTagsList').innerHTML = state.modal.tags.map((tag, idx) => `
    <span class="tag-chip-edit">
      #${escapeHtml(tag)}
      <button type="button" data-remove-tag="${idx}" aria-label="Remove tag ${escapeHtml(tag)}">×</button>
    </span>
  `).join('');
}

function addTagFromInput() {
  const input = $('fieldTagInput');
  const raw = input.value.trim().replace(/^#+/, '');
  if (!raw) return;
  const clean = raw.slice(0, 32);
  if (!state.modal.tags.some((t) => t.toLowerCase() === clean.toLowerCase())) {
    if (state.modal.tags.length < 12) {
      state.modal.tags.push(clean);
    }
  }
  input.value = '';
  renderFormTags();
}

function renderFormSubtasks() {
  const list = state.modal.subtasks;
  const doneCount = list.filter((s) => s.completed).length;
  $('formSubtaskSummary').textContent = list.length ? `${doneCount}/${list.length} done` : '';

  $('formSubtasksList').innerHTML = list.map((sub, idx) => `
    <div class="subtask-item ${sub.completed ? 'completed' : ''}" data-sub-idx="${idx}" data-sub-id="${escapeHtml(sub.id || '')}">
      <input type="checkbox" data-sub-toggle="${idx}" ${sub.completed ? 'checked' : ''} />
      <input type="text" class="subtask-item-title" data-sub-title="${idx}" value="${escapeHtml(sub.title)}" maxlength="200" />
      <button type="button" class="icon-btn icon-btn-danger" data-sub-remove="${idx}" title="Remove subtask" style="width:26px;height:26px;">×</button>
    </div>
  `).join('');
}

function renderFormComments() {
  const list = state.modal.comments || [];
  $('formCommentsCount').textContent = list.length ? `${list.length}` : '';
  if (!list.length) {
    $('formCommentsList').innerHTML = `<div style="font-size:12px;color:var(--text-muted)">No notes yet.</div>`;
    return;
  }
  $('formCommentsList').innerHTML = list.map((c) => `
    <div class="comment-item">
      <div class="comment-text">${escapeHtml(c.text)}</div>
      <div class="comment-meta">
        <span>${escapeHtml(formatDateTime(c.createdAt))}</span>
        <button type="button" class="btn-link-sm" data-remove-comment="${escapeHtml(c.id)}" style="color:var(--danger);padding:0;font-size:11px;">Delete</button>
      </div>
    </div>
  `).join('');
}

function renderFormActivity() {
  const list = state.modal.activity || [];
  if (!list.length) {
    $('formActivityList').innerHTML = `<div style="font-size:12px;color:var(--text-muted)">No activity recorded yet.</div>`;
    return;
  }
  $('formActivityList').innerHTML = list.map((a) => `
    <div class="activity-item">
      <span class="activity-dot type-${escapeHtml(a.type)}"></span>
      <span>${escapeHtml(a.message)}</span>
      <span class="activity-time">${escapeHtml(formatDateTime(a.createdAt))}</span>
    </div>
  `).join('');
}

async function addCommentFromInput() {
  const input = $('newCommentInput');
  const text = input.value.trim();
  if (!text || !state.modal.editingId) return;
  try {
    const res = await api.addComment(state.modal.editingId, text);
    state.modal.comments = (res.task.comments || []).map((c) => ({ ...c }));
    state.modal.activity = (res.task.activity || []).map((a) => ({ ...a }));
    input.value = '';
    renderFormComments();
    renderFormActivity();
    await refreshCountsAndData();
  } catch (err) {
    showToast(err.message || 'Could not add note', { type: 'error' });
  }
}

// Focus / Pomodoro Timer
function renderTimerWidget() {
  const widget = $('timerWidget');
  const t = state.timer;
  widget.classList.toggle('hidden', !t.open);
  if (!t.open) {
    document.title = BASE_TITLE;
    return;
  }
  const clock = formatTimerClock(t.remainingSeconds);
  $('timerTaskName').textContent = t.taskTitle || 'Focus session';
  $('timerDisplay').textContent = clock;
  $('timerToggleBtn').textContent = t.running ? 'Pause' : 'Resume';
  document.querySelectorAll('.timer-mode-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.timerMode === t.mode);
  });
  document.title = t.running ? `${clock} • Taskflow` : BASE_TITLE;
}

function stopTimerInterval() {
  if (state.timer.intervalId) {
    clearInterval(state.timer.intervalId);
    state.timer.intervalId = null;
  }
  state.timer.running = false;
}

function startTimerInterval() {
  stopTimerInterval();
  state.timer.running = true;
  state.timer.intervalId = setInterval(async () => {
    state.timer.remainingSeconds -= 1;
    if (state.timer.mode === 'focus') {
      state.timer.elapsedFocusSeconds += 1;
    }
    if (state.timer.remainingSeconds <= 0) {
      stopTimerInterval();
      state.timer.remainingSeconds = 0;
      playChime();
      const finishedMode = state.timer.mode;
      await persistTimerElapsed();
      showToast(finishedMode === 'focus' ? 'Focus session complete! Time for a break.' : 'Break finished! Ready to focus?');
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && localStorage.getItem('taskflow_notify') !== 'off') {
        try {
          new Notification('Taskflow Timer', {
            body: finishedMode === 'focus' ? `Finished focus session for "${state.timer.taskTitle}"` : 'Break finished!',
          });
        } catch {
          // ignore
        }
      }
    }
    renderTimerWidget();
  }, 1000);
  renderTimerWidget();
}

async function persistTimerElapsed() {
  const { taskId, elapsedFocusSeconds } = state.timer;
  if (!taskId || elapsedFocusSeconds <= 0) return;
  const toAdd = elapsedFocusSeconds;
  state.timer.elapsedFocusSeconds = 0;
  try {
    const task = await api.getTask(taskId);
    const nextTotal = (task.timeSpentSeconds || 0) + toAdd;
    await api.updateTask(taskId, { timeSpentSeconds: nextTotal });
    if (state.modal.open && state.modal.editingId === taskId) {
      state.modal.timeSpentSeconds = nextTotal;
      $('fieldTimeSpentLabel').textContent = formatDuration(nextTotal);
    }
    await refreshCountsAndData();
  } catch (err) {
    showToast(err.message || 'Could not save focus time', { type: 'error' });
  }
}

async function startFocusTimerForTask(taskId) {
  const task = state.tasks.find((t) => t.id === taskId) || (state.modal.editingId === taskId ? { id: taskId, title: $('fieldTitle').value.trim() } : null);
  if (!task) return;
  if (state.timer.open && state.timer.elapsedFocusSeconds > 0) {
    await persistTimerElapsed();
  }
  state.timer.open = true;
  state.timer.mode = 'focus';
  state.timer.taskId = task.id;
  state.timer.taskTitle = task.title;
  state.timer.remainingSeconds = 25 * 60;
  state.timer.elapsedFocusSeconds = 0;
  startTimerInterval();
}

async function addSubtaskFromInput() {
  const input = $('newSubtaskInput');
  const title = input.value.trim();
  if (!title) return;

  if (state.modal.mode === 'edit' && state.modal.editingId) {
    try {
      const res = await api.addSubtask(state.modal.editingId, { title });
      state.modal.subtasks = res.task.subtasks.map((s) => ({ ...s }));
      input.value = '';
      renderFormSubtasks();
      await refreshCountsAndData();
    } catch (err) {
      showToast(err.message || 'Could not add subtask', { type: 'error' });
    }
  } else {
    state.modal.subtasks.push({ id: `tmp-${Date.now()}-${Math.random()}`, title, completed: false });
    input.value = '';
    renderFormSubtasks();
  }
}

async function handleTaskFormSubmit(e) {
  e.preventDefault();
  addTagFromInput(); // flush any pending typed tag

  const title = $('fieldTitle').value.trim();
  if (!title) {
    $('titleError').textContent = 'Please enter a task title.';
    $('titleError').classList.remove('hidden');
    $('fieldTitle').focus();
    return;
  }
  $('titleError').classList.add('hidden');

  const payload = {
    title,
    description: $('fieldDescription').value.trim(),
    status: $('fieldStatus').value,
    priority: $('fieldPriority').value,
    project: $('fieldProject').value.trim() || 'General',
    dueDate: $('fieldDueDate').value || null,
    recurrence: $('fieldRecurrence').value || null,
    tags: state.modal.tags,
    subtasks: state.modal.subtasks
      .filter((s) => s.title.trim())
      .map((s) => ({
        ...(s.id && !String(s.id).startsWith('tmp-') ? { id: s.id } : {}),
        title: s.title.trim(),
        completed: Boolean(s.completed),
      })),
  };

  try {
    if (state.modal.mode === 'edit' && state.modal.editingId) {
      const updated = await api.updateTask(state.modal.editingId, payload);
      if (updated.nextTask) {
        showToast(`Task updated! Next occurrence scheduled${updated.nextTask.dueDate ? ` for ${formatShortDate(updated.nextTask.dueDate)}` : ''}`);
      } else {
        showToast('Task updated');
      }
    } else {
      await api.createTask(payload);
      showToast('Task created');
    }
    closeTaskModal();
    await refreshCountsAndData();
  } catch (err) {
    $('titleError').textContent = err.message || 'Could not save task';
    $('titleError').classList.remove('hidden');
  }
}

// Actions
async function toggleTaskStatus(taskId) {
  const task = state.tasks.find((t) => t.id === taskId);
  if (!task) return;
  const nextStatus = task.status === 'done' ? 'todo' : 'done';
  try {
    const updated = await api.updateTask(taskId, { status: nextStatus });
    await refreshCountsAndData();
    if (updated.nextTask) {
      showToast(`Done! Next ${updated.nextTask.recurrence} task due ${formatShortDate(updated.nextTask.dueDate)}`);
    }
  } catch (err) {
    showToast(err.message || 'Failed to update status', { type: 'error' });
  }
}

async function duplicateTask(taskId) {
  try {
    const src = await api.getTask(taskId);
    await api.createTask({
      title: `${src.title} (copy)`,
      description: src.description,
      status: 'todo',
      priority: src.priority,
      project: src.project,
      tags: src.tags,
      dueDate: src.dueDate,
      subtasks: (src.subtasks || []).map((s) => ({ title: s.title, completed: false })),
    });
    showToast('Task duplicated');
    await refreshCountsAndData();
  } catch (err) {
    showToast(err.message || 'Could not duplicate task', { type: 'error' });
  }
}

async function deleteTask(taskId) {
  try {
    const { deleted } = await api.deleteTask(taskId);
    state.selectedIds.delete(taskId);
    if (state.modal.open && state.modal.editingId === taskId) {
      closeTaskModal();
    }
    await refreshCountsAndData();
    showToast(`Deleted "${deleted.title}"`, {
      undoAction: async () => {
        await api.restoreTask(deleted);
        await refreshCountsAndData();
        showToast('Task restored');
      },
    });
  } catch (err) {
    showToast(err.message || 'Could not delete task', { type: 'error' });
  }
}

async function handleBulkAction(action, extra = {}) {
  const ids = Array.from(state.selectedIds);
  if (!ids.length) return;
  try {
    const res = await api.bulk({ action, ids, ...extra });
    state.selectedIds.clear();
    await refreshCountsAndData();

    if (action === 'delete' && res.deleted?.length) {
      const snapshots = res.deleted;
      showToast(`Deleted ${snapshots.length} task${snapshots.length === 1 ? '' : 's'}`, {
        undoAction: async () => {
          for (const snap of snapshots) {
            await api.restoreTask(snap);
          }
          await refreshCountsAndData();
          showToast('Tasks restored');
        },
      });
    } else {
      const extra = res.spawnedTasks?.length ? ` (${res.spawnedTasks.length} recurring scheduled)` : '';
      showToast(`Updated ${res.affected} task${res.affected === 1 ? '' : 's'}${extra}`);
    }
  } catch (err) {
    showToast(err.message || 'Bulk action failed', { type: 'error' });
  }
}

function resetFilters() {
  state.filters.smart = 'all';
  state.filters.project = '';
  state.filters.tag = '';
  state.filters.status = '';
  state.filters.priority = '';
  state.filters.q = '';
  $('searchInput').value = '';
  refreshCountsAndData();
}

function setView(view) {
  state.view = view;
  localStorage.setItem('taskflow_view', view);
  renderHeader();
  renderBulkBar();
  renderActiveView();
}

function closeMobileSidebar() {
  $('sidebar').classList.remove('open');
  $('sidebarBackdrop').classList.remove('open');
}

// Event wiring
function bindEvents() {
  // Mobile sidebar
  $('openSidebarBtn').addEventListener('click', () => {
    $('sidebar').classList.add('open');
    $('sidebarBackdrop').classList.add('open');
  });
  $('closeSidebarBtn').addEventListener('click', closeMobileSidebar);
  $('sidebarBackdrop').addEventListener('click', closeMobileSidebar);

  // Theme & shortcuts
  $('themeToggleBtn').addEventListener('click', toggleTheme);
  $('shortcutsBtn').addEventListener('click', () => {
    $('shortcutsModalOverlay').classList.remove('hidden');
    $('shortcutsModalOverlay').setAttribute('aria-hidden', 'false');
  });
  $('closeShortcutsBtn').addEventListener('click', () => {
    $('shortcutsModalOverlay').classList.add('hidden');
    $('shortcutsModalOverlay').setAttribute('aria-hidden', 'true');
  });
  $('shortcutsModalOverlay').addEventListener('click', (e) => {
    if (e.target === $('shortcutsModalOverlay')) {
      $('shortcutsModalOverlay').classList.add('hidden');
      $('shortcutsModalOverlay').setAttribute('aria-hidden', 'true');
    }
  });

  // New task buttons
  $('sidebarNewTaskBtn').addEventListener('click', () => {
    closeMobileSidebar();
    openCreateModal();
  });
  $('mobileNewTaskBtn').addEventListener('click', () => openCreateModal());

  // Export & Import
  $('exportBtn').addEventListener('click', () => {
    window.location.href = '/api/export';
  });
  $('exportCsvBtn').addEventListener('click', () => {
    window.location.href = '/api/export/csv';
  });
  $('notifyBtn').addEventListener('click', async () => {
    if (typeof Notification === 'undefined') {
      showToast('Browser notifications are not supported here', { type: 'error' });
      return;
    }
    if (Notification.permission === 'granted') {
      const currentlyOff = localStorage.getItem('taskflow_notify') === 'off';
      localStorage.setItem('taskflow_notify', currentlyOff ? 'on' : 'off');
      updateNotifyButtonState();
      showToast(currentlyOff ? 'Due-date reminders enabled' : 'Due-date reminders muted');
      return;
    }
    if (Notification.permission === 'denied') {
      showToast('Notifications blocked in browser settings', { type: 'error' });
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      localStorage.setItem('taskflow_notify', 'on');
      sessionStorage.removeItem('taskflow_reminded');
      showToast('Due-date reminders enabled');
      maybeSendBrowserReminder();
    } else {
      showToast('Notification permission not granted');
    }
    updateNotifyButtonState();
  });
  $('importBtn').addEventListener('click', () => $('importFileInput').click());
  $('importFileInput').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const res = await api.importTasks(parsed, 'merge');
      await refreshCountsAndData();
      showToast(`Imported ${res.imported} task${res.imported === 1 ? '' : 's'}`);
    } catch (err) {
      showToast(err.message || 'Invalid JSON import file', { type: 'error' });
    } finally {
      e.target.value = '';
    }
  });

  // Sidebar navigation (delegated)
  $('sidebar').addEventListener('click', (e) => {
    const smartBtn = e.target.closest('[data-smart]');
    if (smartBtn) {
      state.filters.smart = smartBtn.dataset.smart;
      state.filters.project = '';
      state.filters.tag = '';
      state.filters.status = '';
      closeMobileSidebar();
      refreshCountsAndData();
      return;
    }
    const projBtn = e.target.closest('[data-project]');
    if (projBtn) {
      state.filters.project = projBtn.dataset.project;
      state.filters.smart = 'all';
      state.filters.tag = '';
      closeMobileSidebar();
      refreshCountsAndData();
      return;
    }
    const tagBtn = e.target.closest('[data-tag]');
    if (tagBtn) {
      const next = tagBtn.dataset.tag;
      state.filters.tag = state.filters.tag.toLowerCase() === next.toLowerCase() ? '' : next;
      state.filters.smart = 'all';
      closeMobileSidebar();
      refreshCountsAndData();
    }
  });

  // Active filter chips clear
  $('activeFilterChips').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-clear-chip]');
    if (!btn) return;
    const key = btn.dataset.clearChip;
    state.filters[key] = '';
    if (key === 'q') $('searchInput').value = '';
    refreshCountsAndData();
  });

  // Search (debounced)
  let searchTimer = null;
  $('searchInput').addEventListener('input', (e) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.filters.q = e.target.value;
      refreshCountsAndData();
    }, 160);
  });

  // Filters & sort
  $('statusFilter').addEventListener('change', (e) => {
    state.filters.status = e.target.value;
    refreshCountsAndData();
  });
  $('priorityFilter').addEventListener('change', (e) => {
    state.filters.priority = e.target.value;
    refreshCountsAndData();
  });
  $('sortSelect').addEventListener('change', (e) => {
    state.filters.sort = e.target.value;
    localStorage.setItem('taskflow_sort', state.filters.sort);
    refreshCountsAndData();
  });
  $('clearFiltersBtn').addEventListener('click', resetFilters);

  // View segmented switch
  document.querySelectorAll('.seg-btn[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => setView(btn.dataset.view));
  });

  // Quick add form
  $('quickAddForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = $('quickAddInput');
    const title = input.value.trim();
    if (!title) {
      input.focus();
      return;
    }
    try {
      await api.createTask({
        title,
        priority: $('quickAddPriority').value,
        dueDate: $('quickAddDue').value || (state.filters.smart === 'today' ? todayIso() : null),
        recurrence: $('quickAddRecurrence').value || null,
        project: state.filters.project || 'General',
        status: state.filters.smart === 'done' ? 'done' : 'todo',
        tags: state.filters.tag ? [state.filters.tag] : [],
      });
      input.value = '';
      $('quickAddDue').value = '';
      $('quickAddRecurrence').value = '';
      await refreshCountsAndData();
      showToast('Task added');
    } catch (err) {
      showToast(err.message || 'Could not add task', { type: 'error' });
    }
  });

  // Bulk bar
  $('bulkSelectAllBtn').addEventListener('click', () => {
    state.tasks.forEach((t) => state.selectedIds.add(t.id));
    renderListView();
    renderBulkBar();
  });
  $('bulkCompleteBtn').addEventListener('click', () => handleBulkAction('complete'));
  $('bulkInProgressBtn').addEventListener('click', () => handleBulkAction('move', { status: 'in_progress' }));
  $('bulkReopenBtn').addEventListener('click', () => handleBulkAction('reopen'));
  $('bulkDeleteBtn').addEventListener('click', () => handleBulkAction('delete'));
  $('bulkClearBtn').addEventListener('click', () => {
    state.selectedIds.clear();
    renderListView();
    renderBulkBar();
  });

  // List view delegation
  $('listView').addEventListener('click', (e) => {
    const resetBtn = e.target.closest('[data-action="reset-filters"]');
    if (resetBtn) return resetFilters();
    const createBtn = e.target.closest('[data-action="open-create"]');
    if (createBtn) return openCreateModal();

    const selectBox = e.target.closest('[data-select-id]');
    if (selectBox) {
      const id = selectBox.dataset.selectId;
      if (selectBox.checked) state.selectedIds.add(id);
      else state.selectedIds.delete(id);
      selectBox.closest('.task-row')?.classList.toggle('selected', selectBox.checked);
      renderBulkBar();
      return;
    }

    const toggleBtn = e.target.closest('[data-toggle-status]');
    if (toggleBtn) {
      e.stopPropagation();
      toggleTaskStatus(toggleBtn.dataset.toggleStatus);
      return;
    }

    const delBtn = e.target.closest('[data-delete-id]');
    if (delBtn) {
      e.stopPropagation();
      deleteTask(delBtn.dataset.deleteId);
      return;
    }

    const dupBtn = e.target.closest('[data-dup-id]');
    if (dupBtn) {
      e.stopPropagation();
      duplicateTask(dupBtn.dataset.dupId);
      return;
    }

    const timerBtn = e.target.closest('[data-timer-id]');
    if (timerBtn) {
      e.stopPropagation();
      startFocusTimerForTask(timerBtn.dataset.timerId);
      return;
    }

    const editBtn = e.target.closest('[data-edit-id]');
    if (editBtn) {
      e.stopPropagation();
      openEditModal(editBtn.dataset.editId);
      return;
    }

    const openTarget = e.target.closest('[data-open-id]');
    if (openTarget) {
      openEditModal(openTarget.dataset.openId);
    }
  });

  // Board view delegation
  $('boardView').addEventListener('click', (e) => {
    const addBtn = e.target.closest('[data-add-status]');
    if (addBtn) {
      openCreateModal({ status: addBtn.dataset.addStatus });
      return;
    }
    const card = e.target.closest('[data-open-id]');
    if (card) {
      openEditModal(card.dataset.openId);
    }
  });

  // Calendar view delegation
  $('calendarView').addEventListener('click', (e) => {
    const navBtn = e.target.closest('[data-cal-nav]');
    if (navBtn) {
      const delta = Number(navBtn.dataset.calNav);
      if (delta === 0) {
        const now = new Date();
        state.calendarMonth = { year: now.getFullYear(), month: now.getMonth() };
      } else {
        const d = new Date(state.calendarMonth.year, state.calendarMonth.month + delta, 1);
        state.calendarMonth = { year: d.getFullYear(), month: d.getMonth() };
      }
      renderCalendarView();
      return;
    }
    const addDateBtn = e.target.closest('[data-cal-add-date]');
    if (addDateBtn) {
      openCreateModal({ dueDate: addDateBtn.dataset.calAddDate });
      return;
    }
    const taskEl = e.target.closest('[data-open-id]');
    if (taskEl) {
      openEditModal(taskEl.dataset.openId);
    }
  });

  // Reminder banner delegation
  $('reminderBanner').addEventListener('click', (e) => {
    if (e.target.closest('#dismissReminderBtn')) {
      state.reminderDismissed = true;
      renderReminderBanner();
      return;
    }
    const viewBtn = e.target.closest('[data-reminder-view]');
    if (viewBtn) {
      state.filters.smart = viewBtn.dataset.reminderView;
      state.filters.project = '';
      state.filters.tag = '';
      state.filters.status = '';
      if (state.view === 'stats') state.view = 'list';
      refreshCountsAndData();
    }
  });

  // Focus timer widget controls
  $('timerToggleBtn').addEventListener('click', () => {
    if (state.timer.running) {
      stopTimerInterval();
      renderTimerWidget();
    } else {
      if (state.timer.remainingSeconds <= 0) {
        state.timer.remainingSeconds = state.timer.mode === 'focus' ? 25 * 60 : 5 * 60;
      }
      startTimerInterval();
    }
  });
  $('timerResetBtn').addEventListener('click', () => {
    stopTimerInterval();
    state.timer.remainingSeconds = state.timer.mode === 'focus' ? 25 * 60 : 5 * 60;
    renderTimerWidget();
  });
  $('timerSaveStopBtn').addEventListener('click', async () => {
    stopTimerInterval();
    await persistTimerElapsed();
    state.timer.open = false;
    renderTimerWidget();
    showToast('Focus time saved');
  });
  $('timerCloseBtn').addEventListener('click', async () => {
    stopTimerInterval();
    await persistTimerElapsed();
    state.timer.open = false;
    renderTimerWidget();
  });
  document.querySelectorAll('.timer-mode-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextMode = btn.dataset.timerMode;
      if (state.timer.elapsedFocusSeconds > 0) {
        await persistTimerElapsed();
      }
      stopTimerInterval();
      state.timer.mode = nextMode;
      state.timer.remainingSeconds = nextMode === 'focus' ? 25 * 60 : 5 * 60;
      renderTimerWidget();
    });
  });

  // Modal timer & comments
  $('modalTimerBtn').addEventListener('click', () => {
    if (state.modal.editingId) startFocusTimerForTask(state.modal.editingId);
  });
  $('startTimerInlineBtn').addEventListener('click', () => {
    if (state.modal.editingId) startFocusTimerForTask(state.modal.editingId);
  });
  $('addCommentBtn').addEventListener('click', addCommentFromInput);
  $('newCommentInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addCommentFromInput();
    }
  });
  $('formCommentsList').addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-remove-comment]');
    if (!delBtn || !state.modal.editingId) return;
    try {
      const res = await api.deleteComment(state.modal.editingId, delBtn.dataset.removeComment);
      state.modal.comments = (res.task.comments || []).map((c) => ({ ...c }));
      renderFormComments();
      await refreshCountsAndData();
    } catch (err) {
      showToast(err.message || 'Could not delete note', { type: 'error' });
    }
  });

  // Modal / Drawer controls
  $('closeTaskModalBtn').addEventListener('click', closeTaskModal);
  $('cancelTaskBtn').addEventListener('click', closeTaskModal);
  $('taskModalOverlay').addEventListener('click', (e) => {
    if (e.target === $('taskModalOverlay')) closeTaskModal();
  });
  $('taskForm').addEventListener('submit', handleTaskFormSubmit);
  $('duplicateTaskBtn').addEventListener('click', async () => {
    if (!state.modal.editingId) return;
    await duplicateTask(state.modal.editingId);
    closeTaskModal();
  });
  $('deleteTaskBtn').addEventListener('click', async () => {
    if (!state.modal.editingId) return;
    await deleteTask(state.modal.editingId);
  });

  // Quick date buttons
  document.querySelectorAll('.chip-btn[data-due-offset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('fieldDueDate').value = offsetIso(Number(btn.dataset.dueOffset));
    });
  });
  document.querySelectorAll('.chip-btn[data-due-clear]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('fieldDueDate').value = '';
    });
  });

  // Tag editor
  $('fieldTagInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addTagFromInput();
    } else if (e.key === 'Backspace' && !$('fieldTagInput').value && state.modal.tags.length) {
      state.modal.tags.pop();
      renderFormTags();
    }
  });
  $('formTagsList').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-remove-tag]');
    if (!btn) return;
    state.modal.tags.splice(Number(btn.dataset.removeTag), 1);
    renderFormTags();
  });

  // Subtasks editor
  $('addSubtaskBtn').addEventListener('click', addSubtaskFromInput);
  $('newSubtaskInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addSubtaskFromInput();
    }
  });

  $('formSubtasksList').addEventListener('change', async (e) => {
    const toggle = e.target.closest('[data-sub-toggle]');
    if (toggle) {
      const idx = Number(toggle.dataset.subToggle);
      const sub = state.modal.subtasks[idx];
      if (!sub) return;
      sub.completed = toggle.checked;
      toggle.closest('.subtask-item')?.classList.toggle('completed', sub.completed);
      if (state.modal.mode === 'edit' && state.modal.editingId && sub.id && !String(sub.id).startsWith('tmp-')) {
        try {
          await api.updateSubtask(state.modal.editingId, sub.id, { completed: sub.completed });
          await refreshCountsAndData();
        } catch (err) {
          showToast(err.message || 'Could not update subtask', { type: 'error' });
        }
      }
      renderFormSubtasks();
      return;
    }

    const titleInput = e.target.closest('[data-sub-title]');
    if (titleInput) {
      const idx = Number(titleInput.dataset.subTitle);
      const sub = state.modal.subtasks[idx];
      if (!sub) return;
      const next = titleInput.value.trim();
      if (!next) {
        titleInput.value = sub.title;
        return;
      }
      sub.title = next;
      if (state.modal.mode === 'edit' && state.modal.editingId && sub.id && !String(sub.id).startsWith('tmp-')) {
        try {
          await api.updateSubtask(state.modal.editingId, sub.id, { title: next });
          await refreshCountsAndData();
        } catch (err) {
          showToast(err.message || 'Could not rename subtask', { type: 'error' });
        }
      }
    }
  });

  $('formSubtasksList').addEventListener('click', async (e) => {
    const removeBtn = e.target.closest('[data-sub-remove]');
    if (!removeBtn) return;
    const idx = Number(removeBtn.dataset.subRemove);
    const sub = state.modal.subtasks[idx];
    if (!sub) return;

    if (state.modal.mode === 'edit' && state.modal.editingId && sub.id && !String(sub.id).startsWith('tmp-')) {
      try {
        await api.deleteSubtask(state.modal.editingId, sub.id);
        state.modal.subtasks.splice(idx, 1);
        renderFormSubtasks();
        await refreshCountsAndData();
      } catch (err) {
        showToast(err.message || 'Could not delete subtask', { type: 'error' });
      }
    } else {
      state.modal.subtasks.splice(idx, 1);
      renderFormSubtasks();
    }
  });

  // Global keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (state.modal.open) closeTaskModal();
      $('shortcutsModalOverlay').classList.add('hidden');
      closeMobileSidebar();
      return;
    }

    const tag = (e.target.tagName || '').toLowerCase();
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
    if (isTyping || e.ctrlKey || e.metaKey || e.altKey) return;

    if (e.key === 'n' || e.key === 'N') {
      e.preventDefault();
      openCreateModal();
    } else if (e.key === '/') {
      e.preventDefault();
      $('searchInput').focus();
    } else if (e.key === '1') {
      setView('list');
    } else if (e.key === '2') {
      setView('board');
    } else if (e.key === '3') {
      setView('calendar');
    } else if (e.key === '4') {
      setView('stats');
    } else if (e.key === 't' || e.key === 'T') {
      toggleTheme();
    } else if (e.key === '?') {
      $('shortcutsModalOverlay').classList.remove('hidden');
      $('shortcutsModalOverlay').setAttribute('aria-hidden', 'false');
    }
  });
}

// Init
applyTheme();
bindEvents();
refreshCountsAndData().catch((err) => {
  showToast(err.message || 'Failed to connect to server', { type: 'error' });
});
