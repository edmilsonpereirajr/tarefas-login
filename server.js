'use strict';
const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { openDb } = require('./db');

const scrypt = promisify(crypto.scrypt);

const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_BODY = 10 * 1024;
const PRIORITIES = ['alta', 'media', 'baixa'];
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/* ---------- Senhas e sessões ---------- */

const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${key.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  const [saltHex, keyHex] = stored.split(':');
  const expected = Buffer.from(keyHex, 'hex');
  const key = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(key, expected);
}

function createRateLimiter(limit, windowMs) {
  const hits = new Map();
  return {
    // Retorna false quando a chave passou do limite na janela atual.
    hit(key) {
      const now = Date.now();
      if (hits.size > 10000) {
        for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
      }
      const entry = hits.get(key);
      if (!entry || entry.resetAt <= now) {
        hits.set(key, { count: 1, resetAt: now + windowMs });
        return true;
      }
      entry.count += 1;
      return entry.count <= limit;
    },
    reset(key) {
      hits.delete(key);
    },
  };
}

function getCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return null;
      }
    }
  }
  return null;
}

/* ---------- Validação ---------- */

function validEmail(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'Informe um e-mail válido.');
  }
  return email;
}

function validPassword(value) {
  if (typeof value !== 'string' || value.length < 8 || value.length > 128) {
    throw new HttpError(400, 'A senha deve ter de 8 a 128 caracteres.');
  }
  return value;
}

function validName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || name.length > 60) throw new HttpError(400, 'Informe um nome de até 60 caracteres.');
  return name;
}

function validTitle(value) {
  const title = typeof value === 'string' ? value.trim() : '';
  if (!title || title.length > 200) throw new HttpError(400, 'O título deve ter de 1 a 200 caracteres.');
  return title;
}

function validPriority(value) {
  if (!PRIORITIES.includes(value)) throw new HttpError(400, 'Prioridade inválida.');
  return value;
}

function validDescription(value) {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string' || value.trim().length > 500) {
    throw new HttpError(400, 'A descrição deve ter até 500 caracteres.');
  }
  return value.trim();
}

// Etiqueta curta e em minúsculas, para "Trabalho" e "trabalho" serem a mesma.
function validTag(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new HttpError(400, 'Etiqueta inválida.');
  const tag = value.trim().replace(/\s+/g, ' ').toLowerCase();
  if (!tag) return null;
  if (tag.length > 24) throw new HttpError(400, 'A etiqueta deve ter até 24 caracteres.');
  return tag;
}

function validDate(value) {
  if (value === null) return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new HttpError(400, 'Data inválida. Use o formato AAAA-MM-DD.');
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new HttpError(400, 'Data inválida.');
  }
  return value;
}

/* ---------- HTTP ---------- */

function send(res, status, body, headers = {}) {
  if (body === null) {
    res.writeHead(status, headers);
    res.end();
    return;
  }
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        tooBig = true;
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooBig) return reject(new HttpError(413, 'Corpo da requisição muito grande.'));
      if (!chunks.length) return resolve({});
      try {
        const value = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error();
        resolve(value);
      } catch {
        reject(new HttpError(400, 'JSON inválido.'));
      }
    });
    req.on('error', reject);
  });
}

function setSecurityHeaders(res) {
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"
  );
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET') throw new HttpError(405, 'Método não permitido.');
  let decoded;
  try {
    decoded = decodeURIComponent(pathname === '/' ? '/index.html' : pathname);
  } catch {
    throw new HttpError(400, 'URL inválida.');
  }
  const file = path.normalize(path.join(PUBLIC_DIR, decoded));
  if (!file.startsWith(PUBLIC_DIR + path.sep)) throw new HttpError(403, 'Acesso negado.');
  let data;
  try {
    data = await fs.readFile(file);
  } catch {
    throw new HttpError(404, 'Página não encontrada.');
  }
  res.writeHead(200, {
    'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  res.end(data);
}

/* ---------- Aplicação ---------- */

function createApp({
  db,
  secureCookies = process.env.NODE_ENV === 'production',
  trustProxy = process.env.TRUST_PROXY === '1',
}) {
  const loginLimiter = createRateLimiter(10, 15 * 60 * 1000);
  const registerLimiter = createRateLimiter(20, 60 * 60 * 1000);
  // Hash falso: login de e-mail inexistente gasta o mesmo tempo que um real.
  const dummyHash = hashPassword('senha-falsa-para-igualar-o-tempo');

  const q = {
    userByEmail: db.prepare('SELECT id, email, name, password_hash FROM users WHERE email = ?'),
    insertUser: db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)'),
    insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
    sessionUser: db.prepare(
      'SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?'
    ),
    deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
    purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at <= ?'),
    listTasks: db.prepare(
      'SELECT id, title, done, priority, due_date, description, tag, created_at FROM tasks WHERE user_id = ? ORDER BY done ASC, id DESC'
    ),
    getTask: db.prepare(
      'SELECT id, title, done, priority, due_date, description, tag, created_at FROM tasks WHERE id = ? AND user_id = ?'
    ),
    insertTask: db.prepare(
      'INSERT INTO tasks (user_id, title, priority, due_date, description, tag) VALUES (?, ?, ?, ?, ?, ?)'
    ),
    deleteTask: db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?'),
    deleteDone: db.prepare('DELETE FROM tasks WHERE user_id = ? AND done = 1'),
  };

  const taskJson = (row) => ({
    id: Number(row.id),
    title: row.title,
    done: row.done === 1,
    priority: row.priority,
    dueDate: row.due_date,
    description: row.description,
    tag: row.tag,
    createdAt: row.created_at,
  });

  function clientIp(req) {
    if (trustProxy) {
      const forwarded = req.headers['x-forwarded-for'];
      if (forwarded) return String(forwarded).split(',')[0].trim();
    }
    return req.socket.remoteAddress || 'desconhecido';
  }

  function sessionCookie(token, maxAgeSeconds) {
    return `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAgeSeconds}${secureCookies ? '; Secure' : ''}`;
  }

  function createSession(userId) {
    const token = crypto.randomBytes(32).toString('base64url');
    q.insertSession.run(sha256(token), userId, Date.now() + SESSION_MS);
    return token;
  }

  function currentUser(req) {
    const token = getCookie(req, 'sid');
    return token ? q.sessionUser.get(sha256(token), Date.now()) : undefined;
  }

  function requireUser(req) {
    const user = currentUser(req);
    if (!user) throw new HttpError(401, 'Você precisa entrar para continuar.');
    return user;
  }

  async function api(req, res, url) {
    const { pathname, searchParams } = url;
    const method = req.method;

    // Defesa extra contra CSRF: só aceitamos JSON em requisições com corpo.
    // Um site de terceiro não consegue enviar esse tipo sem passar por preflight (CORS).
    if ((method === 'POST' || method === 'PATCH') && !/^application\/json/i.test(req.headers['content-type'] || '')) {
      throw new HttpError(415, 'Use Content-Type: application/json.');
    }

    if (pathname === '/api/register' && method === 'POST') {
      if (!registerLimiter.hit(clientIp(req))) {
        throw new HttpError(429, 'Muitas tentativas. Tente novamente mais tarde.');
      }
      const body = await readJson(req);
      const name = validName(body.name);
      const email = validEmail(body.email);
      const password = validPassword(body.password);
      if (q.userByEmail.get(email)) throw new HttpError(409, 'Este e-mail já está cadastrado.');
      const hash = await hashPassword(password);
      let id;
      try {
        id = Number(q.insertUser.run(email, name, hash).lastInsertRowid);
      } catch (err) {
        if (/UNIQUE/i.test(err.message)) throw new HttpError(409, 'Este e-mail já está cadastrado.');
        throw err;
      }
      const token = createSession(id);
      return send(res, 201, { user: { id, name, email } }, { 'Set-Cookie': sessionCookie(token, SESSION_MS / 1000) });
    }

    if (pathname === '/api/login' && method === 'POST') {
      const body = await readJson(req);
      if (typeof body.email !== 'string' || typeof body.password !== 'string' || body.email.length > 254 || body.password.length > 128) {
        throw new HttpError(400, 'Informe e-mail e senha.');
      }
      const email = body.email.trim().toLowerCase();
      const key = `${clientIp(req)}|${email}`;
      if (!loginLimiter.hit(key)) throw new HttpError(429, 'Muitas tentativas de login. Aguarde alguns minutos.');
      const user = q.userByEmail.get(email);
      const ok = await verifyPassword(body.password, user ? user.password_hash : await dummyHash);
      if (!user || !ok) throw new HttpError(401, 'E-mail ou senha incorretos.');
      loginLimiter.reset(key);
      q.purgeSessions.run(Date.now());
      const token = createSession(user.id);
      return send(
        res,
        200,
        { user: { id: Number(user.id), name: user.name, email: user.email } },
        { 'Set-Cookie': sessionCookie(token, SESSION_MS / 1000) }
      );
    }

    if (pathname === '/api/logout' && method === 'POST') {
      const token = getCookie(req, 'sid');
      if (token) q.deleteSession.run(sha256(token));
      return send(res, 204, null, { 'Set-Cookie': sessionCookie('', 0) });
    }

    if (pathname === '/api/me' && method === 'GET') {
      const user = requireUser(req);
      return send(res, 200, { user: { id: Number(user.id), name: user.name, email: user.email } });
    }

    if (pathname === '/api/tasks' && method === 'GET') {
      const user = requireUser(req);
      return send(res, 200, { tasks: q.listTasks.all(user.id).map(taskJson) });
    }

    if (pathname === '/api/tasks' && method === 'POST') {
      const user = requireUser(req);
      const body = await readJson(req);
      const title = validTitle(body.title);
      const priority = validPriority(body.priority === undefined ? 'media' : body.priority);
      const dueDate = validDate(body.dueDate === undefined ? null : body.dueDate);
      const description = validDescription(body.description);
      const tag = validTag(body.tag);
      const id = q.insertTask.run(user.id, title, priority, dueDate, description, tag).lastInsertRowid;
      return send(res, 201, { task: taskJson(q.getTask.get(id, user.id)) });
    }

    if (pathname === '/api/tasks' && method === 'DELETE') {
      const user = requireUser(req);
      if (searchParams.get('completed') !== '1') throw new HttpError(400, 'Use ?completed=1 para limpar as concluídas.');
      const removed = q.deleteDone.run(user.id).changes;
      return send(res, 200, { removed: Number(removed) });
    }

    const match = pathname.match(/^\/api\/tasks\/(\d{1,15})$/);
    if (match && (method === 'PATCH' || method === 'DELETE')) {
      const user = requireUser(req);
      const id = Number(match[1]);

      if (method === 'DELETE') {
        if (!q.deleteTask.run(id, user.id).changes) throw new HttpError(404, 'Tarefa não encontrada.');
        return send(res, 204, null);
      }

      const body = await readJson(req);
      const fields = [];
      const values = [];
      if ('title' in body) {
        fields.push('title = ?');
        values.push(validTitle(body.title));
      }
      if ('done' in body) {
        if (typeof body.done !== 'boolean') throw new HttpError(400, 'O campo "done" deve ser verdadeiro ou falso.');
        fields.push('done = ?');
        values.push(body.done ? 1 : 0);
      }
      if ('priority' in body) {
        fields.push('priority = ?');
        values.push(validPriority(body.priority));
      }
      if ('dueDate' in body) {
        fields.push('due_date = ?');
        values.push(validDate(body.dueDate));
      }
      if ('description' in body) {
        fields.push('description = ?');
        values.push(validDescription(body.description));
      }
      if ('tag' in body) {
        fields.push('tag = ?');
        values.push(validTag(body.tag));
      }
      if (!fields.length) throw new HttpError(400, 'Nada para atualizar.');
      const result = db
        .prepare(`UPDATE tasks SET ${fields.join(', ')} WHERE id = ? AND user_id = ?`)
        .run(...values, id, user.id);
      if (!result.changes) throw new HttpError(404, 'Tarefa não encontrada.');
      return send(res, 200, { task: taskJson(q.getTask.get(id, user.id)) });
    }

    throw new HttpError(404, 'Rota não encontrada.');
  }

  return async function handler(req, res) {
    setSecurityHeaders(res);
    try {
      let url;
      try {
        url = new URL(req.url, 'http://localhost');
      } catch {
        throw new HttpError(400, 'URL inválida.');
      }
      if (url.pathname.startsWith('/api/')) await api(req, res, url);
      else await serveStatic(req, res, url.pathname);
    } catch (err) {
      if (res.headersSent) {
        res.end();
        return;
      }
      if (err instanceof HttpError) {
        send(res, err.status, { error: err.message }, err.status === 413 ? { Connection: 'close' } : {});
      } else {
        console.error(err);
        send(res, 500, { error: 'Erro interno do servidor.' });
      }
    }
  };
}

function createServer(options = {}) {
  const db = options.db || openDb();
  const server = http.createServer(createApp({ ...options, db }));
  server.on('close', () => {
    try {
      db.close();
    } catch {
      /* já fechado */
    }
  });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 3000;
  const server = createServer();
  server.listen(port, () => console.log(`Servidor rodando em http://localhost:${port}`));
  process.on('SIGTERM', () => server.close(() => process.exit(0)));
  process.on('SIGINT', () => server.close(() => process.exit(0)));
}

module.exports = { createServer, createApp };
