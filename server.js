const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const sqlite3 = require('sqlite3').verbose();

const PORT = process.env.PORT || 3000;
const DB_FILE = process.env.DATABASE_FILE
  ? path.resolve(process.env.DATABASE_FILE)
  : path.join(__dirname, 'tasks.db');

// Ensure DB file exists
if (!fs.existsSync(DB_FILE)) {
  fs.writeFileSync(DB_FILE, '');
}

const db = new sqlite3.Database(DB_FILE);

db.serialize(() => {
  db.run(`CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    notes TEXT,
    dueDateISO TEXT,
    priority TEXT CHECK(priority in ('low','medium','high')) NOT NULL DEFAULT 'medium',
    completed INTEGER NOT NULL DEFAULT 0,
    createdAt INTEGER NOT NULL,
    updatedAt INTEGER NOT NULL
  )`);
  // Lightweight migrations (ignore if columns already exist)
  const addColumn = (table, column, type) => {
    db.run(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`, (err) => {
      // ignore errors when column exists
    });
  };
  addColumn('tasks', 'tags', 'TEXT'); // JSON array
  addColumn('tasks', 'attachments', 'TEXT'); // JSON array
  addColumn('tasks', 'repeatRule', 'TEXT');
  addColumn('tasks', 'parentId', 'TEXT');
  addColumn('tasks', 'sortOrder', 'INTEGER');
  db.run(`CREATE INDEX IF NOT EXISTS ix_tasks_created ON tasks(createdAt DESC)`);
  db.run(`CREATE INDEX IF NOT EXISTS ix_tasks_due ON tasks(dueDateISO)`);
  db.run(`CREATE INDEX IF NOT EXISTS ix_tasks_parent ON tasks(parentId)`);
  db.run(`CREATE INDEX IF NOT EXISTS ix_tasks_sort ON tasks(sortOrder DESC)`);
});

const app = express();
app.use(cors({ origin: true }));
app.use(express.json());

// Serve static frontend (same origin)
app.use(express.static(__dirname));

app.get('/api/health', (_req, res) => res.json({ ok: true }));

app.get('/api/tasks', (_req, res) => {
  db.all('SELECT * FROM tasks ORDER BY (sortOrder IS NULL), sortOrder DESC, createdAt DESC', [], (err, rows) => {
    if (err) return res.status(500).json({ error: 'DB_READ_FAILED' });
    const tasks = rows.map(r => ({
      ...r,
      completed: !!r.completed,
      tags: safeParseJson(r.tags, []),
      attachments: safeParseJson(r.attachments, [])
    }));
    res.json(tasks);
  });
});

app.post('/api/tasks', (req, res) => {
  const body = req.body || {};
  const title = (body.title || '').trim();
  if (!title) return res.status(400).json({ error: 'TITLE_REQUIRED' });

  const id = String(body.id || generateId());
  const notes = String(body.notes || '').trim();
  const dueDateISO = body.dueDateISO ? String(body.dueDateISO) : null;
  const priority = ['low','medium','high'].includes(body.priority) ? body.priority : 'medium';
  const completed = body.completed ? 1 : 0;
  const createdAt = Number(body.createdAt) || Date.now();
  const updatedAt = Number(body.updatedAt) || createdAt;

  const tags = Array.isArray(body.tags) ? JSON.stringify(body.tags.map(String)) : JSON.stringify([]);
  const attachments = Array.isArray(body.attachments) ? JSON.stringify(body.attachments.map(String)) : JSON.stringify([]);
  const repeatRule = body.repeatRule ? String(body.repeatRule) : null;
  const parentId = body.parentId ? String(body.parentId) : null;
  const sortOrder = typeof body.sortOrder === 'number' ? Math.floor(body.sortOrder) : null;

  const sql = `INSERT INTO tasks (id, title, notes, dueDateISO, priority, completed, createdAt, updatedAt, tags, attachments, repeatRule, parentId, sortOrder)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`;
  db.run(sql, [id, title, notes, dueDateISO, priority, completed, createdAt, updatedAt, tags, attachments, repeatRule, parentId, sortOrder], (err) => {
    if (err) return res.status(500).json({ error: 'DB_INSERT_FAILED' });
    res.status(201).json({ id, title, notes, dueDateISO, priority, completed: !!completed, createdAt, updatedAt, tags: JSON.parse(tags), attachments: JSON.parse(attachments), repeatRule, parentId, sortOrder });
  });
});

app.put('/api/tasks/:id', (req, res) => {
  const id = String(req.params.id);
  const allowed = ['title','notes','dueDateISO','priority','completed','createdAt','updatedAt','tags','attachments','repeatRule','parentId','sortOrder'];
  const data = req.body || {};
  const keys = allowed.filter(k => typeof data[k] !== 'undefined');
  if (keys.length === 0) return res.status(400).json({ error: 'NO_FIELDS' });

  // normalize values
  const norm = { ...data };
  if (typeof norm.title === 'string') norm.title = norm.title.trim();
  if (typeof norm.notes === 'string') norm.notes = norm.notes.trim();
  if (typeof norm.priority !== 'undefined' && !['low','medium','high'].includes(norm.priority)) {
    norm.priority = 'medium';
  }
  if (typeof norm.completed !== 'undefined') norm.completed = norm.completed ? 1 : 0;
  if (typeof norm.updatedAt === 'undefined') norm.updatedAt = Date.now();
  if (typeof norm.tags !== 'undefined') norm.tags = JSON.stringify(Array.isArray(norm.tags) ? norm.tags.map(String) : []);
  if (typeof norm.attachments !== 'undefined') norm.attachments = JSON.stringify(Array.isArray(norm.attachments) ? norm.attachments.map(String) : []);
  if (typeof norm.repeatRule !== 'undefined') norm.repeatRule = norm.repeatRule == null ? null : String(norm.repeatRule);
  if (typeof norm.parentId !== 'undefined') norm.parentId = norm.parentId == null ? null : String(norm.parentId);
  if (typeof norm.sortOrder !== 'undefined') norm.sortOrder = norm.sortOrder == null ? null : Math.floor(norm.sortOrder);

  const sets = keys.map(k => `${k} = ?`).join(', ');
  const values = keys.map(k => norm[k]);
  const sql = `UPDATE tasks SET ${sets} WHERE id = ?`;
  db.run(sql, [...values, id], function(err) {
    if (err) return res.status(500).json({ error: 'DB_UPDATE_FAILED' });
    if (this.changes === 0) return res.status(404).json({ error: 'NOT_FOUND' });
    // return the updated row
    db.get('SELECT * FROM tasks WHERE id = ?', [id], (err2, row) => {
      if (err2 || !row) return res.status(500).json({ error: 'DB_READ_FAILED' });
      res.json({ 
        ...row, 
        completed: !!row.completed,
        tags: safeParseJson(row.tags, []),
        attachments: safeParseJson(row.attachments, [])
      });
    });
  });
});

app.delete('/api/tasks/:id', (req, res) => {
  const id = String(req.params.id);
  db.run('DELETE FROM tasks WHERE id = ?', [id], function(err) {
    if (err) return res.status(500).json({ error: 'DB_DELETE_FAILED' });
    if (this.changes === 0) return res.status(404).json({ error: 'NOT_FOUND' });
    res.status(204).end();
  });
});

app.delete('/api/tasks', (req, res) => {
  const completed = String(req.query.completed || '').toLowerCase() === 'true';
  if (!completed) return res.status(400).json({ error: 'UNSUPPORTED' });
  db.run('DELETE FROM tasks WHERE completed = 1', [], function(err) {
    if (err) return res.status(500).json({ error: 'DB_DELETE_FAILED' });
    res.status(204).end();
  });
});

// Fallback to index.html for root
app.get('/', (_req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.listen(PORT, '0.0.0.0', () => {
  const host = process.env.RENDER ? '0.0.0.0' : 'localhost';
  console.log(`Server listening on http://${host}:${PORT}`);
  console.log(`Using database file: ${DB_FILE}`);
});

function generateId() {
  try {
    return require('crypto').randomUUID();
  } catch {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }
}

function safeParseJson(str, fallback) {
  try {
    if (str == null || str === '') return fallback;
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}


