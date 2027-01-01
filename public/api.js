// Thin REST API client for Taskflow backend

async function request(url, options = {}) {
  const headers = {
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...options.headers,
  };

  const res = await fetch(url, {
    ...options,
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });

  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = { raw: text };
    }
  }

  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

export const api = {
  listTasks(params = {}) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== '') {
        qs.set(k, String(v));
      }
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request(`/api/tasks${suffix}`);
  },

  getTask(id) {
    return request(`/api/tasks/${encodeURIComponent(id)}`);
  },

  createTask(payload) {
    return request('/api/tasks', { method: 'POST', body: payload });
  },

  replaceTask(id, payload) {
    return request(`/api/tasks/${encodeURIComponent(id)}`, { method: 'PUT', body: payload });
  },

  updateTask(id, patch) {
    return request(`/api/tasks/${encodeURIComponent(id)}`, { method: 'PATCH', body: patch });
  },

  deleteTask(id) {
    return request(`/api/tasks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  },

  restoreTask(snapshot) {
    return request('/api/tasks/restore', { method: 'POST', body: snapshot });
  },

  addSubtask(taskId, payload) {
    return request(`/api/tasks/${encodeURIComponent(taskId)}/subtasks`, {
      method: 'POST',
      body: payload,
    });
  },

  updateSubtask(taskId, subtaskId, patch) {
    return request(
      `/api/tasks/${encodeURIComponent(taskId)}/subtasks/${encodeURIComponent(subtaskId)}`,
      { method: 'PATCH', body: patch }
    );
  },

  deleteSubtask(taskId, subtaskId) {
    return request(
      `/api/tasks/${encodeURIComponent(taskId)}/subtasks/${encodeURIComponent(subtaskId)}`,
      { method: 'DELETE' }
    );
  },

  addComment(taskId, text) {
    return request(`/api/tasks/${encodeURIComponent(taskId)}/comments`, {
      method: 'POST',
      body: { text },
    });
  },

  deleteComment(taskId, commentId) {
    return request(
      `/api/tasks/${encodeURIComponent(taskId)}/comments/${encodeURIComponent(commentId)}`,
      { method: 'DELETE' }
    );
  },

  bulk(payload) {
    return request('/api/tasks/bulk', { method: 'POST', body: payload });
  },

  reorder(updates) {
    return request('/api/tasks/reorder', { method: 'POST', body: { updates } });
  },

  getStats() {
    return request('/api/stats');
  },

  importTasks(payload, mode = 'merge') {
    return request(`/api/import?mode=${encodeURIComponent(mode)}`, {
      method: 'POST',
      body: payload,
    });
  },
};
