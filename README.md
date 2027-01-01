# Taskflow

A zero-dependency, full-CRUD task management web app built with Node.js (ES modules) and vanilla HTML/CSS/JavaScript.

## Features

- **Full CRUD** for tasks and subtasks with atomic JSON file persistence (`data/tasks.json`)
- **Multiple Views**: List view (with inline quick-add & bulk actions), Drag-and-Drop Kanban Board (`To Do` / `In Progress` / `Done`), and Stats overview
- **Smart Views & Filters**: All Tasks, Today, Upcoming, Overdue, Completed, Projects, Tags, Status, Priority, full-text search, and 8 sort options
- **Rich Task Editor**: Title, description, status, priority, project autocomplete, due dates (with quick offsets), tag chips, inline subtask CRUD, duplicate, and delete
- **Undo Delete**: Single and bulk deletes show a toast with one-click Undo restoration
- **Import / Export**: Download or import tasks as JSON
- **Dark & Light Themes**: Toggle with the moon/sun button or press `T`
- **Keyboard Shortcuts**: `N` (new task), `/` (search), `1`/`2`/`3` (views), `T` (theme), `?` (help), `Esc` (close)

## Quick Start

Requires **Node.js 18+** (no `npm install` needed).

```bash
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000).

For development with auto-reload:

```bash
npm run dev
```

Run the automated CRUD & persistence test suite:

```bash
npm test
```

## REST API

| Method | Endpoint | Description |
|--------|----------|-------------|
| `GET` | `/api/health` | Health check |
| `GET` | `/api/tasks` | List tasks (supports `q`, `status`, `priority`, `project`, `tag`, `due`, `sort`) |
| `GET` | `/api/tasks/:id` | Get a single task |
| `POST` | `/api/tasks` | Create a task |
| `PUT` | `/api/tasks/:id` | Replace a task |
| `PATCH` | `/api/tasks/:id` | Partially update a task |
| `DELETE` | `/api/tasks/:id` | Delete a task (returns deleted snapshot for undo) |
| `POST` | `/api/tasks/restore` | Restore a deleted task snapshot |
| `POST` | `/api/tasks/:id/subtasks` | Add a subtask |
| `PATCH` | `/api/tasks/:id/subtasks/:subtaskId` | Update/toggle a subtask |
| `DELETE` | `/api/tasks/:id/subtasks/:subtaskId` | Delete a subtask |
| `POST` | `/api/tasks/bulk` | Bulk `complete`, `reopen`, `move`, or `delete` |
| `POST` | `/api/tasks/reorder` | Batch update task `status` and `order` |
| `GET` | `/api/stats` | Aggregated task & subtask statistics |
| `GET` | `/api/export` | Export all tasks as JSON |
| `POST` | `/api/import` | Import tasks (`?mode=merge` or `?mode=replace`) |
