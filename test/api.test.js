'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createServer } = require('../server');
const { openDb } = require('../db');

let server;
let base;
let port;

test.before(async () => {
  server = createServer({ db: openDb(':memory:') });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = server.address().port;
  base = `http://127.0.0.1:${port}`;
});

test.after(() => {
  server.closeAllConnections();
  server.close();
});

async function call(method, path, { body, cookie, headers = {} } = {}) {
  const h = { ...headers };
  if (method !== 'GET' && !h['content-type']) h['content-type'] = 'application/json';
  if (cookie) h.cookie = cookie;
  const res = await fetch(base + path, {
    method,
    headers: h,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const setCookie = res.headers.getSetCookie()[0];
  return {
    status: res.status,
    headers: res.headers,
    data: text ? JSON.parse(text) : null,
    setCookie,
    cookie: setCookie ? setCookie.split(';')[0] : undefined,
  };
}

let counter = 0;
async function newUser(prefix = 'user') {
  counter += 1;
  const email = `${prefix}${counter}@exemplo.com`;
  const res = await call('POST', '/api/register', { body: { name: 'Teste', email, password: 'senha-segura-123' } });
  assert.equal(res.status, 201);
  return { email, cookie: res.cookie };
}

test('cadastro cria usuário e sessão com cookie HttpOnly', async () => {
  const res = await call('POST', '/api/register', {
    body: { name: 'Maria', email: 'Maria@Exemplo.com', password: 'senha-segura-123' },
  });
  assert.equal(res.status, 201);
  assert.equal(res.data.user.email, 'maria@exemplo.com');
  assert.match(res.setCookie, /HttpOnly/);
  assert.match(res.setCookie, /SameSite=Lax/);
  assert.ok(!JSON.stringify(res.data).includes('password'));

  const me = await call('GET', '/api/me', { cookie: res.cookie });
  assert.equal(me.status, 200);
  assert.equal(me.data.user.name, 'Maria');
});

test('cadastro rejeita e-mail repetido, e-mail inválido e senha curta', async () => {
  const { email } = await newUser('dup');
  const dup = await call('POST', '/api/register', { body: { name: 'X', email, password: 'senha-segura-123' } });
  assert.equal(dup.status, 409);

  const badEmail = await call('POST', '/api/register', { body: { name: 'X', email: 'nao-e-email', password: 'senha-segura-123' } });
  assert.equal(badEmail.status, 400);

  const shortPass = await call('POST', '/api/register', { body: { name: 'X', email: 'curta@exemplo.com', password: '123' } });
  assert.equal(shortPass.status, 400);
});

test('login: senha errada e e-mail inexistente dão a mesma resposta', async () => {
  const { email } = await newUser('login');
  const wrong = await call('POST', '/api/login', { body: { email, password: 'senha-errada-123' } });
  const unknown = await call('POST', '/api/login', { body: { email: 'ninguem@exemplo.com', password: 'senha-errada-123' } });
  assert.equal(wrong.status, 401);
  assert.equal(unknown.status, 401);
  assert.deepEqual(wrong.data, unknown.data);

  const ok = await call('POST', '/api/login', { body: { email, password: 'senha-segura-123' } });
  assert.equal(ok.status, 200);
  assert.ok(ok.cookie);
});

test('rotas de tarefas exigem login', async () => {
  assert.equal((await call('GET', '/api/tasks')).status, 401);
  assert.equal((await call('POST', '/api/tasks', { body: { title: 'x' } })).status, 401);
  assert.equal((await call('GET', '/api/me')).status, 401);
});

test('CRUD completo de tarefas', async () => {
  const { cookie } = await newUser('crud');

  const created = await call('POST', '/api/tasks', {
    cookie,
    body: { title: '  Estudar Node  ', priority: 'alta', dueDate: '2026-12-31' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.task.title, 'Estudar Node');
  assert.equal(created.data.task.done, false);
  assert.equal(created.data.task.priority, 'alta');
  assert.equal(created.data.task.dueDate, '2026-12-31');
  const id = created.data.task.id;

  const done = await call('PATCH', `/api/tasks/${id}`, { cookie, body: { done: true } });
  assert.equal(done.status, 200);
  assert.equal(done.data.task.done, true);

  const edited = await call('PATCH', `/api/tasks/${id}`, { cookie, body: { title: 'Estudar SQLite', dueDate: null } });
  assert.equal(edited.data.task.title, 'Estudar SQLite');
  assert.equal(edited.data.task.dueDate, null);

  const list = await call('GET', '/api/tasks', { cookie });
  assert.equal(list.data.tasks.length, 1);

  const cleared = await call('DELETE', '/api/tasks?completed=1', { cookie });
  assert.equal(cleared.data.removed, 1);

  const again = await call('POST', '/api/tasks', { cookie, body: { title: 'Outra' } });
  assert.equal(again.data.task.priority, 'media');
  const del = await call('DELETE', `/api/tasks/${again.data.task.id}`, { cookie });
  assert.equal(del.status, 204);
  assert.equal((await call('GET', '/api/tasks', { cookie })).data.tasks.length, 0);
});

test('um usuário não enxerga nem altera tarefas de outro', async () => {
  const a = await newUser('iso-a');
  const b = await newUser('iso-b');
  const task = (await call('POST', '/api/tasks', { cookie: a.cookie, body: { title: 'Segredo da A' } })).data.task;

  assert.equal((await call('GET', '/api/tasks', { cookie: b.cookie })).data.tasks.length, 0);
  assert.equal((await call('PATCH', `/api/tasks/${task.id}`, { cookie: b.cookie, body: { done: true } })).status, 404);
  assert.equal((await call('DELETE', `/api/tasks/${task.id}`, { cookie: b.cookie })).status, 404);

  const still = await call('GET', '/api/tasks', { cookie: a.cookie });
  assert.equal(still.data.tasks[0].done, false);
});

test('validação de tarefas', async () => {
  const { cookie } = await newUser('valid');
  const bad = [
    { title: '   ' },
    { title: 'x'.repeat(201) },
    { title: 'ok', priority: 'urgentissima' },
    { title: 'ok', dueDate: '2026-02-30' },
    { title: 'ok', dueDate: 'amanhã' },
  ];
  for (const body of bad) {
    const res = await call('POST', '/api/tasks', { cookie, body });
    assert.equal(res.status, 400, JSON.stringify(body));
  }
  const task = (await call('POST', '/api/tasks', { cookie, body: { title: 'ok' } })).data.task;
  assert.equal((await call('PATCH', `/api/tasks/${task.id}`, { cookie, body: { done: 'sim' } })).status, 400);
  assert.equal((await call('PATCH', `/api/tasks/${task.id}`, { cookie, body: {} })).status, 400);
});

test('logout invalida a sessão', async () => {
  const { cookie } = await newUser('logout');
  assert.equal((await call('GET', '/api/me', { cookie })).status, 200);
  assert.equal((await call('POST', '/api/logout', { cookie })).status, 204);
  assert.equal((await call('GET', '/api/me', { cookie })).status, 401);
});

test('limite de tentativas de login (429)', async () => {
  const { email } = await newUser('rate');
  let last;
  for (let i = 0; i < 11; i += 1) {
    last = await call('POST', '/api/login', { body: { email, password: 'errada-errada' } });
  }
  assert.equal(last.status, 429);
});

test('rejeita POST sem JSON e corpo malformado', async () => {
  const noJson = await call('POST', '/api/login', { headers: { 'content-type': 'text/plain' }, body: {} });
  assert.equal(noJson.status, 415);

  const res = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{quebrado',
  });
  assert.equal(res.status, 400);
});

test('serve o front-end com cabeçalhos de segurança', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/html/);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('path traversal não vaza arquivos fora de /public', async () => {
  const status = await new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: '/%2e%2e/server.js' }, (res) => {
        res.resume();
        resolve(res.statusCode);
      })
      .on('error', reject);
  });
  assert.ok(status === 403 || status === 404, `status inesperado: ${status}`);
});

test('descrição e etiqueta: criar, normalizar, editar e limpar', async () => {
  const { cookie } = await newUser('extras');

  const created = await call('POST', '/api/tasks', {
    cookie,
    body: { title: 'Estudar', description: '  Capítulo 3 do livro  ', tag: '  Estudo  Node ' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.data.task.description, 'Capítulo 3 do livro');
  assert.equal(created.data.task.tag, 'estudo node');
  const id = created.data.task.id;

  // sem os campos, o padrão é descrição vazia e sem etiqueta
  const plain = await call('POST', '/api/tasks', { cookie, body: { title: 'Simples' } });
  assert.equal(plain.data.task.description, '');
  assert.equal(plain.data.task.tag, null);

  // edição completa de uma vez
  const edited = await call('PATCH', `/api/tasks/${id}`, {
    cookie,
    body: { title: 'Estudar mais', priority: 'baixa', dueDate: '2027-01-10', description: 'Novo texto', tag: 'TRABALHO' },
  });
  assert.equal(edited.status, 200);
  assert.deepEqual(
    [edited.data.task.title, edited.data.task.priority, edited.data.task.dueDate, edited.data.task.description, edited.data.task.tag],
    ['Estudar mais', 'baixa', '2027-01-10', 'Novo texto', 'trabalho']
  );

  // limpar etiqueta e descrição
  const cleared = await call('PATCH', `/api/tasks/${id}`, { cookie, body: { tag: '   ', description: '' } });
  assert.equal(cleared.data.task.tag, null);
  assert.equal(cleared.data.task.description, '');
});

test('validação de descrição e etiqueta', async () => {
  const { cookie } = await newUser('extras-val');
  const bad = [
    { title: 'x', description: 'a'.repeat(501) },
    { title: 'x', description: 123 },
    { title: 'x', tag: 'e'.repeat(25) },
    { title: 'x', tag: ['lista'] },
  ];
  for (const body of bad) {
    assert.equal((await call('POST', '/api/tasks', { cookie, body })).status, 400, JSON.stringify(body));
  }
});

test('migração: banco antigo (sem descrição e etiqueta) continua funcionando', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tarefas-')), 'antigo.db');
  const old = new DatabaseSync(file);
  old.exec(`
    CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT NOT NULL UNIQUE, name TEXT NOT NULL, password_hash TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    CREATE TABLE tasks (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, title TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, priority TEXT NOT NULL DEFAULT 'media', due_date TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP);
    INSERT INTO users (email, name, password_hash) VALUES ('velho@exemplo.com', 'Velho', 'x:y');
    INSERT INTO tasks (user_id, title) VALUES (1, 'Tarefa antiga');
  `);
  old.close();

  const db = openDb(file);
  const row = db.prepare('SELECT title, description, tag FROM tasks').get();
  assert.equal(row.title, 'Tarefa antiga');
  assert.equal(row.description, '');
  assert.equal(row.tag, null);
  db.close();
  openDb(file).close(); // rodar a migração duas vezes não pode falhar
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
