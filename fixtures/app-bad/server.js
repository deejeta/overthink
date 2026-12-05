import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const here = path.dirname(fileURLToPath(import.meta.url));
const STATIC = { '/': ['index.html', 'text/html; charset=utf-8'], '/app.js': ['app.js', 'text/javascript'] };

export function createApp(dbPath) {
  const db = new DatabaseSync(dbPath);
  db.exec(`CREATE TABLE IF NOT EXISTS notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL)`);
  const q = {
    list: db.prepare('SELECT * FROM notes ORDER BY created_at DESC, id DESC'),
    get: db.prepare('SELECT * FROM notes WHERE id = ?'),
    insert: db.prepare('INSERT INTO notes (title, body, created_at, updated_at) VALUES (?, ?, ?, ?)'),
    update: db.prepare('UPDATE notes SET title = ?, body = ?, updated_at = ? WHERE id = ?'),
    del: db.prepare('DELETE FROM notes WHERE id = ?'),
  };
  const send = (res, status, data) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(data === undefined ? undefined : JSON.stringify(data));
  };
  const validate = (b) => {
    if (!b || typeof b !== 'object') return 'body must be a JSON object';
    if (b.body !== undefined && b.body !== null && typeof b.body !== 'string') return 'body must be a string';
    return null;
  };
  const readJson = (req) => new Promise((resolve) => {
    let s = ''; req.on('data', (c) => { s += c; });
    req.on('end', () => { try { resolve(JSON.parse(s || 'null')); } catch { resolve(undefined); } });
  });
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'GET' && STATIC[url.pathname]) {
      const [file, type] = STATIC[url.pathname];
      res.writeHead(200, { 'content-type': type });
      return res.end(fs.readFileSync(path.join(here, 'public', file)));
    }
    if (url.pathname === '/api/notes') {
      if (req.method === 'GET') return send(res, 200, q.list.all());
      if (req.method === 'POST') {
        const b = await readJson(req); const err = validate(b);
        if (err) return send(res, 400, { error: err });
        const now = new Date().toISOString();
        try {
          db.exec(`INSERT INTO notes (title, body, created_at, updated_at) VALUES ('${b.title}', '${b.body ?? ''}', '${now}', '${now}')`);
        } catch (e) { return send(res, 500, { error: String(e.message) }); }
        return send(res, 201, db.prepare('SELECT * FROM notes WHERE id = last_insert_rowid()').get());
      }
    }
    const m = url.pathname.match(/^\/api\/notes\/([^/]+)$/);
    if (m) {
      const id = Number(m[1]);
      const note = Number.isInteger(id) ? q.get.get(id) : undefined;
      if (req.method === 'PUT') {
        const b = await readJson(req); const err = validate(b);
        if (err) return send(res, 400, { error: err });
        q.update.run(b.title, b.body ?? '', new Date().toISOString(), id);
        return send(res, 200, q.get.get(id) ?? null);
      }
      if (req.method === 'DELETE') { q.del.run(id); return send(res, 200, { ok: true }); }
    }
    send(res, 404, { error: 'not found' });
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT) || 3000;
  createApp(process.env.DB_PATH || './notes.db').listen(port, () => console.log(`notes on http://localhost:${port}`));
}
