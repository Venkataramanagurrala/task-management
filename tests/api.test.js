import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server.js';

async function startTestServer(seed = false) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'taskflow-test-'));
  const dataFile = path.join(tmpDir, 'tasks.json');
  const { server } = createAppServer({ dataFile, seed });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  async function req(method, urlPath, body) {
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method,
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null, headers: res.headers };
  }

  async function close() {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return { req, close, dataFile, baseUrl };
}

describe('Taskflow REST API full CRUD', () => {
  let ctx;

  beforeEach(async () => {
    ctx = await startTestServer(false);
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('serves health check and starts empty when seed=false', async () => {
    const health = await ctx.req('GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.data.status, 'ok');

    const list = await ctx.req('GET', '/api/tasks');
    assert.equal(list.status, 200);
    assert.deepEqual(list.data.tasks, []);
    assert.equal(list.data.count, 0);
  });

  it('supports Create -> Read -> Update (PATCH & PUT) -> Delete -> Restore', async () => {
    // CREATE
    const created = await ctx.req('POST', '/api/tasks', {
      title: 'Write API tests',
      description: 'Cover all CRUD endpoints',
      status: 'todo',
      priority: 'high',
      project: 'Engineering',
      tags: ['testing', '#api', 'Testing'],
      dueDate: '2027-01-15',
      subtasks: [{ title: 'Create test harness', completed: true }],
    });
    assert.equal(created.status, 201);
    assert.ok(created.data.id);
    assert.equal(created.data.title, 'Write API tests');
    assert.deepEqual(created.data.tags, ['testing', 'api']); // deduped & cleaned
    assert.equal(created.data.subtasks.length, 1);
    assert.equal(created.data.completedAt, null);

    const id = created.data.id;

    // READ
    const fetched = await ctx.req('GET', `/api/tasks/${id}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.data.title, 'Write API tests');

    // PARTIAL UPDATE (PATCH)
    const patched = await ctx.req('PATCH', `/api/tasks/${id}`, {
      status: 'done',
      priority: 'urgent',
    });
    assert.equal(patched.status, 200);
    assert.equal(patched.data.status, 'done');
    assert.equal(patched.data.priority, 'urgent');
    assert.equal(patched.data.title, 'Write API tests');
    assert.ok(patched.data.completedAt);

    // FULL REPLACE (PUT)
    const replaced = await ctx.req('PUT', `/api/tasks/${id}`, {
      title: 'Write complete API test suite',
      description: 'Updated via PUT',
      status: 'in_progress',
      priority: 'medium',
      project: 'QA',
      tags: ['verified'],
      dueDate: null,
      subtasks: [],
    });
    assert.equal(replaced.status, 200);
    assert.equal(replaced.data.title, 'Write complete API test suite');
    assert.equal(replaced.data.project, 'QA');
    assert.equal(replaced.data.completedAt, null);
    assert.deepEqual(replaced.data.tags, ['verified']);

    // DELETE
    const deleted = await ctx.req('DELETE', `/api/tasks/${id}`);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.data.deleted.id, id);

    const missing = await ctx.req('GET', `/api/tasks/${id}`);
    assert.equal(missing.status, 404);

    // RESTORE (Undo)
    const restored = await ctx.req('POST', '/api/tasks/restore', deleted.data.deleted);
    assert.equal(restored.status, 201);
    assert.equal(restored.data.id, id);

    const listAfterRestore = await ctx.req('GET', '/api/tasks');
    assert.equal(listAfterRestore.data.count, 1);
  });

  it('supports subtask CRUD within a task', async () => {
    const { data: task } = await ctx.req('POST', '/api/tasks', { title: 'Parent task' });

    const added = await ctx.req('POST', `/api/tasks/${task.id}/subtasks`, { title: 'Step 1' });
    assert.equal(added.status, 201);
    const subId = added.data.subtask.id;
    assert.equal(added.data.task.subtasks.length, 1);

    const updated = await ctx.req('PATCH', `/api/tasks/${task.id}/subtasks/${subId}`, {
      title: 'Step 1 updated',
      completed: true,
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.data.subtask.title, 'Step 1 updated');
    assert.equal(updated.data.subtask.completed, true);

    const removed = await ctx.req('DELETE', `/api/tasks/${task.id}/subtasks/${subId}`);
    assert.equal(removed.status, 200);
    assert.equal(removed.data.task.subtasks.length, 0);
  });

  it('filters, searches, sorts, and computes stats accurately', async () => {
    await ctx.req('POST', '/api/tasks', {
      title: 'Alpha launch',
      priority: 'urgent',
      project: 'Work',
      tags: ['release'],
      dueDate: '2026-01-01', // overdue relative to current date
    });
    await ctx.req('POST', '/api/tasks', {
      title: 'Beta design',
      priority: 'low',
      project: 'Design',
      tags: ['ui'],
      status: 'done',
    });

    const qRes = await ctx.req('GET', '/api/tasks?q=alpha');
    assert.equal(qRes.data.count, 1);
    assert.equal(qRes.data.tasks[0].title, 'Alpha launch');

    const filterRes = await ctx.req('GET', '/api/tasks?project=Design&status=done');
    assert.equal(filterRes.data.count, 1);
    assert.equal(filterRes.data.tasks[0].title, 'Beta design');

    const sortRes = await ctx.req('GET', '/api/tasks?sort=priority_desc');
    assert.equal(sortRes.data.tasks[0].priority, 'urgent');

    const stats = await ctx.req('GET', '/api/stats');
    assert.equal(stats.data.total, 2);
    assert.equal(stats.data.completionRate, 50);
    assert.equal(stats.data.overdue, 1);
  });

  it('supports bulk operations and reorder', async () => {
    const t1 = (await ctx.req('POST', '/api/tasks', { title: 'Task 1' })).data;
    const t2 = (await ctx.req('POST', '/api/tasks', { title: 'Task 2' })).data;

    const complete = await ctx.req('POST', '/api/tasks/bulk', {
      action: 'complete',
      ids: [t1.id, t2.id],
    });
    assert.equal(complete.status, 200);
    assert.equal(complete.data.affected, 2);

    const reorder = await ctx.req('POST', '/api/tasks/reorder', {
      updates: [
        { id: t2.id, status: 'in_progress', order: 0 },
        { id: t1.id, status: 'in_progress', order: 1 },
      ],
    });
    assert.equal(reorder.status, 200);
    assert.equal(reorder.data.updated, 2);

    const list = await ctx.req('GET', '/api/tasks?status=in_progress&sort=manual');
    assert.deepEqual(list.data.tasks.map((t) => t.id), [t2.id, t1.id]);

    const bulkDelete = await ctx.req('POST', '/api/tasks/bulk', {
      action: 'delete',
      ids: [t1.id, t2.id],
    });
    assert.equal(bulkDelete.data.affected, 2);
    assert.equal((await ctx.req('GET', '/api/tasks')).data.count, 0);
  });

  it('validates invalid inputs and supports export/import', async () => {
    const emptyTitle = await ctx.req('POST', '/api/tasks', { title: '   ' });
    assert.equal(emptyTitle.status, 400);

    const badStatus = await ctx.req('POST', '/api/tasks', { title: 'X', status: 'flying' });
    assert.equal(badStatus.status, 400);

    const badDate = await ctx.req('POST', '/api/tasks', { title: 'X', dueDate: '2027-02-31' });
    assert.equal(badDate.status, 400);

    await ctx.req('POST', '/api/tasks', { title: 'Export me', project: 'Work' });
    const exported = await ctx.req('GET', '/api/export');
    assert.equal(exported.status, 200);
    assert.equal(exported.data.tasks.length, 1);

    const imported = await ctx.req('POST', '/api/import?mode=merge', exported.data);
    assert.equal(imported.status, 200);
    assert.equal(imported.data.imported, 1);
    assert.equal(imported.data.total, 2);
  });

  it('persists tasks across server restarts', async () => {
    const created = await ctx.req('POST', '/api/tasks', { title: 'Survive restart' });
    assert.equal(created.status, 201);

    const { server } = createAppServer({ dataFile: ctx.dataFile, seed: false });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/tasks`);
      const json = await res.json();
      assert.equal(json.count, 1);
      assert.equal(json.tasks[0].title, 'Survive restart');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('serves static frontend index.html', async () => {
    const res = await fetch(`${ctx.baseUrl}/`);
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.ok(html.includes('Taskflow'));
  });

  it('auto-spawns next occurrence when completing a recurring task without duplicates', async () => {
    const { data: task } = await ctx.req('POST', '/api/tasks', {
      title: 'Monthly rent',
      dueDate: '2027-01-31',
      recurrence: 'monthly',
      subtasks: [{ title: 'Check bank balance', completed: true }],
    });
    assert.equal(task.recurrence, 'monthly');
    assert.equal(task.recurrenceSpawned, false);

    // Complete via PATCH -> should clamp Jan 31 + 1 month to Feb 28
    const done = await ctx.req('PATCH', `/api/tasks/${task.id}`, { status: 'done' });
    assert.equal(done.status, 200);
    assert.equal(done.data.recurrenceSpawned, true);
    assert.ok(done.data.nextTask);
    assert.equal(done.data.nextTask.title, 'Monthly rent');
    assert.equal(done.data.nextTask.status, 'todo');
    assert.equal(done.data.nextTask.dueDate, '2027-02-28');
    assert.equal(done.data.nextTask.subtasks[0].completed, false);

    // Reopen and re-complete -> must not duplicate-spawn
    await ctx.req('PATCH', `/api/tasks/${task.id}`, { status: 'todo' });
    const doneAgain = await ctx.req('PATCH', `/api/tasks/${task.id}`, { status: 'done' });
    assert.equal(doneAgain.data.nextTask, undefined);

    const list = await ctx.req('GET', '/api/tasks');
    assert.equal(list.data.count, 2);

    // Invalid recurrence rejected
    const bad = await ctx.req('POST', '/api/tasks', { title: 'Bad', recurrence: 'yearly' });
    assert.equal(bad.status, 400);
  });

  it('spawns recurring occurrences via bulk complete and reorder', async () => {
    const t1 = (await ctx.req('POST', '/api/tasks', {
      title: 'Daily standup',
      dueDate: '2027-01-10',
      recurrence: 'daily',
    })).data;
    const t2 = (await ctx.req('POST', '/api/tasks', {
      title: 'Weekly review',
      dueDate: '2027-01-10',
      recurrence: 'weekly',
    })).data;

    const bulk = await ctx.req('POST', '/api/tasks/bulk', { action: 'complete', ids: [t1.id] });
    assert.equal(bulk.status, 200);
    assert.equal(bulk.data.spawnedTasks.length, 1);
    assert.equal(bulk.data.spawnedTasks[0].dueDate, '2027-01-11');

    const reorder = await ctx.req('POST', '/api/tasks/reorder', {
      updates: [{ id: t2.id, status: 'done', order: 0 }],
    });
    assert.equal(reorder.status, 200);
    assert.equal(reorder.data.spawnedTasks.length, 1);
    assert.equal(reorder.data.spawnedTasks[0].dueDate, '2027-01-17');
  });

  it('supports comments CRUD, activity log, and focus time tracking', async () => {
    const { data: task } = await ctx.req('POST', '/api/tasks', { title: 'Deep work task' });
    assert.ok(task.activity.length >= 1);
    assert.equal(task.timeSpentSeconds, 0);

    const added = await ctx.req('POST', `/api/tasks/${task.id}/comments`, { text: 'Initial notes here' });
    assert.equal(added.status, 201);
    assert.equal(added.data.comment.text, 'Initial notes here');
    assert.equal(added.data.task.comments.length, 1);
    assert.ok(added.data.task.activity.some((a) => a.type === 'comment'));

    const timed = await ctx.req('PATCH', `/api/tasks/${task.id}`, {
      timeSpentSeconds: 1500,
      priority: 'urgent',
    });
    assert.equal(timed.status, 200);
    assert.equal(timed.data.timeSpentSeconds, 1500);
    assert.ok(timed.data.activity.some((a) => a.type === 'priority'));

    const stats = await ctx.req('GET', '/api/stats');
    assert.equal(stats.data.totalTimeSpentSeconds, 1500);

    const deleted = await ctx.req('DELETE', `/api/tasks/${task.id}/comments/${added.data.comment.id}`);
    assert.equal(deleted.status, 200);
    assert.equal(deleted.data.task.comments.length, 0);
  });

  it('exports tasks as RFC 4180 CSV with proper escaping', async () => {
    await ctx.req('POST', '/api/tasks', {
      title: 'Fix "quotes", commas & notes',
      description: 'Line 1\nLine 2',
      project: 'Ops',
      tags: ['alpha', 'beta'],
      dueDate: '2027-02-01',
      recurrence: 'weekly',
    });

    const res = await fetch(`${ctx.baseUrl}/api/export/csv`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/csv/i);
    assert.match(res.headers.get('content-disposition') || '', /taskflow-export\.csv/i);
    const csv = await res.text();
    assert.ok(csv.startsWith('ID,Title,Description,Status,Priority'));
    assert.ok(csv.includes('"Fix ""quotes"", commas & notes"'));
    assert.ok(csv.includes('"Line 1\nLine 2"'));
    assert.ok(csv.includes('alpha; beta'));
    assert.ok(csv.includes('weekly'));
  });
});
