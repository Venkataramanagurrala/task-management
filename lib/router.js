import { NotFoundError, ValidationError } from './store.js';

const MAX_BODY_BYTES = 1024 * 1024; // 1 MB

function sendJson(res, status, data, headers = {}) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(body);
}

async function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let total = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        const err = new Error('Payload too large');
        err.status = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (!raw) return resolve({});
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new ValidationError('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function queryToObject(searchParams) {
  const out = {};
  for (const [k, v] of searchParams.entries()) {
    out[k] = v;
  }
  return out;
}

export function createApiRouter(store) {
  return async function handleApi(req, res, url) {
    const method = req.method || 'GET';
    const pathname = url.pathname;

    try {
      // Health check
      if (method === 'GET' && pathname === '/api/health') {
        sendJson(res, 200, { status: 'ok', timestamp: new Date().toISOString() });
        return true;
      }

      // Stats
      if (method === 'GET' && pathname === '/api/stats') {
        sendJson(res, 200, store.stats());
        return true;
      }

      // Export JSON
      if (method === 'GET' && pathname === '/api/export') {
        const data = store.exportAll();
        sendJson(res, 200, data, {
          'Content-Disposition': 'attachment; filename="taskflow-export.json"',
        });
        return true;
      }

      // Export CSV
      if (method === 'GET' && pathname === '/api/export/csv') {
        const csv = store.exportCsv();
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="taskflow-export.csv"',
          'Cache-Control': 'no-store',
        });
        res.end(csv);
        return true;
      }

      // Import
      if (method === 'POST' && pathname === '/api/import') {
        const body = await readJsonBody(req);
        const mode = url.searchParams.get('mode') || body.mode || 'merge';
        const result = store.importTasks(body, mode === 'replace' ? 'replace' : 'merge');
        sendJson(res, 200, result);
        return true;
      }

      // Bulk actions
      if (method === 'POST' && pathname === '/api/tasks/bulk') {
        const body = await readJsonBody(req);
        const result = store.bulk(body);
        sendJson(res, 200, result);
        return true;
      }

      // Reorder
      if (method === 'POST' && pathname === '/api/tasks/reorder') {
        const body = await readJsonBody(req);
        const result = store.reorder(body.updates);
        sendJson(res, 200, result);
        return true;
      }

      // Restore deleted task
      if (method === 'POST' && pathname === '/api/tasks/restore') {
        const body = await readJsonBody(req);
        const task = store.restore(body);
        sendJson(res, 201, task);
        return true;
      }

      // Collection: /api/tasks
      if (pathname === '/api/tasks') {
        if (method === 'GET') {
          const tasks = store.list(queryToObject(url.searchParams));
          sendJson(res, 200, { tasks, count: tasks.length });
          return true;
        }
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const task = store.create(body);
          sendJson(res, 201, task);
          return true;
        }
      }

      // Subtask item: /api/tasks/:id/subtasks/:subtaskId
      const subtaskItemMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/subtasks\/([^/]+)$/);
      if (subtaskItemMatch) {
        const taskId = decodeURIComponent(subtaskItemMatch[1]);
        const subtaskId = decodeURIComponent(subtaskItemMatch[2]);
        if (method === 'PATCH' || method === 'PUT') {
          const body = await readJsonBody(req);
          const result = store.updateSubtask(taskId, subtaskId, body);
          sendJson(res, 200, result);
          return true;
        }
        if (method === 'DELETE') {
          const result = store.removeSubtask(taskId, subtaskId);
          sendJson(res, 200, result);
          return true;
        }
      }

      // Subtask collection: /api/tasks/:id/subtasks
      const subtaskListMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/subtasks$/);
      if (subtaskListMatch) {
        const taskId = decodeURIComponent(subtaskListMatch[1]);
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const result = store.addSubtask(taskId, body);
          sendJson(res, 201, result);
          return true;
        }
      }

      // Comment item: /api/tasks/:id/comments/:commentId
      const commentItemMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/comments\/([^/]+)$/);
      if (commentItemMatch) {
        const taskId = decodeURIComponent(commentItemMatch[1]);
        const commentId = decodeURIComponent(commentItemMatch[2]);
        if (method === 'DELETE') {
          const result = store.removeComment(taskId, commentId);
          sendJson(res, 200, result);
          return true;
        }
      }

      // Comment collection: /api/tasks/:id/comments
      const commentListMatch = pathname.match(/^\/api\/tasks\/([^/]+)\/comments$/);
      if (commentListMatch) {
        const taskId = decodeURIComponent(commentListMatch[1]);
        if (method === 'POST') {
          const body = await readJsonBody(req);
          const result = store.addComment(taskId, body);
          sendJson(res, 201, result);
          return true;
        }
      }

      // Task item: /api/tasks/:id
      const itemMatch = pathname.match(/^\/api\/tasks\/([^/]+)$/);
      if (itemMatch) {
        const id = decodeURIComponent(itemMatch[1]);
        if (method === 'GET') {
          sendJson(res, 200, store.getById(id));
          return true;
        }
        if (method === 'PUT') {
          const body = await readJsonBody(req);
          sendJson(res, 200, store.replace(id, body));
          return true;
        }
        if (method === 'PATCH') {
          const body = await readJsonBody(req);
          sendJson(res, 200, store.update(id, body));
          return true;
        }
        if (method === 'DELETE') {
          const deleted = store.remove(id);
          sendJson(res, 200, { deleted });
          return true;
        }
      }

      sendJson(res, 404, { error: `API route not found: ${method} ${pathname}` });
      return true;
    } catch (err) {
      if (err instanceof ValidationError || err instanceof NotFoundError || err.status) {
        sendJson(res, err.status || 400, {
          error: err.message,
          ...(err.details ? { details: err.details } : {}),
        });
        return true;
      }
      console.error('[API error]', err);
      sendJson(res, 500, { error: 'Internal server error' });
      return true;
    }
  };
}
