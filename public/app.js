'use strict';
const $ = (id) => document.getElementById(id);
const state = { user: null, tasks: [], filter: 'todas', mode: 'login' };
const PRIORITY_LABEL = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };

/* ---------- Tema ---------- */
try {
  const saved = localStorage.getItem('theme');
  if (saved) document.documentElement.dataset.theme = saved;
} catch { /* armazenamento indisponível */ }

$('themeBtn').addEventListener('click', () => {
  const current =
    document.documentElement.dataset.theme ||
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('theme', next); } catch { /* ignora */ }
});

/* ---------- API ---------- */
async function api(method, url, body) {
  const options = { method, headers: {}, credentials: 'same-origin' };
  if (method !== 'GET') {
    options.headers['Content-Type'] = 'application/json';
    if (body !== undefined) options.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(url, options);
  } catch {
    throw new Error('Sem conexão com o servidor.');
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) {
    const err = new Error((data && data.error) || 'Algo deu errado. Tente novamente.');
    err.status = res.status;
    throw err;
  }
  return data;
}

/* ---------- Telas ---------- */
function showAuth(message = '') {
  state.user = null;
  state.tasks = [];
  $('appView').hidden = true;
  $('authView').hidden = false;
  $('logoutBtn').hidden = true;
  $('userName').textContent = '';
  $('authError').textContent = message;
  $('globalError').textContent = '';
}

async function enterApp(user) {
  state.user = user;
  $('authView').hidden = true;
  $('appView').hidden = false;
  $('logoutBtn').hidden = false;
  $('userName').textContent = user.name;
  $('globalError').textContent = '';
  const { tasks } = await api('GET', '/api/tasks');
  state.tasks = tasks;
  render();
}

function setMode(mode) {
  state.mode = mode;
  const registering = mode === 'register';
  $('tabLogin').setAttribute('aria-pressed', String(!registering));
  $('tabRegister').setAttribute('aria-pressed', String(registering));
  $('nameField').hidden = !registering;
  $('name').required = registering;
  $('password').minLength = registering ? 8 : 0;
  $('password').autocomplete = registering ? 'new-password' : 'current-password';
  $('authSubmit').textContent = registering ? 'Criar conta' : 'Entrar';
  $('authError').textContent = '';
}

$('tabLogin').addEventListener('click', () => setMode('login'));
$('tabRegister').addEventListener('click', () => setMode('register'));

$('authForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const registering = state.mode === 'register';
  const body = { email: $('email').value, password: $('password').value };
  if (registering) body.name = $('name').value;
  const button = $('authSubmit');
  button.disabled = true;
  $('authError').textContent = '';
  try {
    const { user } = await api('POST', registering ? '/api/register' : '/api/login', body);
    $('password').value = '';
    await enterApp(user);
  } catch (err) {
    $('authError').textContent = err.message;
  } finally {
    button.disabled = false;
  }
});

$('logoutBtn').addEventListener('click', async () => {
  try { await api('POST', '/api/logout'); } catch { /* sai mesmo assim */ }
  showAuth();
});

/* ---------- Tarefas ---------- */
async function run(action) {
  $('globalError').textContent = '';
  try {
    await action();
  } catch (err) {
    if (err.status === 401) {
      showAuth('Sua sessão expirou. Entre novamente.');
      return;
    }
    $('globalError').textContent = err.message;
    render();
  }
}

function replaceTask(task) {
  const i = state.tasks.findIndex((t) => t.id === task.id);
  if (i !== -1) state.tasks[i] = task;
  render();
}

function formatDate(iso) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function todayIso() {
  return new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD no fuso local
}

function startEdit(titleEl, task) {
  const input = document.createElement('input');
  input.type = 'text';
  input.value = task.title;
  input.maxLength = 200;
  input.className = 'edit-input';
  input.setAttribute('aria-label', 'Editar tarefa');
  titleEl.replaceWith(input);
  input.focus();
  input.select();

  let finished = false;
  const finish = (save) => {
    if (finished) return;
    finished = true;
    const value = input.value.trim();
    if (save && value && value !== task.title) {
      run(async () => {
        const { task: updated } = await api('PATCH', `/api/tasks/${task.id}`, { title: value });
        replaceTask(updated);
      });
    } else {
      render();
    }
  };
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') finish(true);
    if (e.key === 'Escape') finish(false);
  });
  input.addEventListener('blur', () => finish(true));
}

function iconButton(label, text, onClick) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'mini';
  button.textContent = text;
  button.setAttribute('aria-label', label);
  button.title = label;
  button.addEventListener('click', onClick);
  return button;
}

function taskItem(task) {
  const li = document.createElement('li');
  li.className = task.done ? 'task done' : 'task';

  const check = document.createElement('input');
  check.type = 'checkbox';
  check.checked = task.done;
  check.setAttribute('aria-label', `Concluir: ${task.title}`);
  check.addEventListener('change', () =>
    run(async () => {
      const { task: updated } = await api('PATCH', `/api/tasks/${task.id}`, { done: check.checked });
      replaceTask(updated);
    })
  );

  const title = document.createElement('span');
  title.className = 'title';
  title.textContent = task.title; // textContent: nunca interpreta HTML do usuário

  const badge = document.createElement('span');
  badge.className = `badge ${task.priority}`;
  badge.textContent = PRIORITY_LABEL[task.priority] || task.priority;

  li.append(check, title, badge);

  if (task.dueDate) {
    const due = document.createElement('span');
    const overdue = !task.done && task.dueDate < todayIso();
    due.className = overdue ? 'due overdue' : 'due';
    due.textContent = (overdue ? 'Atrasada · ' : '') + formatDate(task.dueDate);
    li.append(due);
  }

  li.append(
    iconButton('Editar tarefa', '✏️', () => startEdit(title, task)),
    iconButton('Excluir tarefa', '🗑️', () =>
      run(async () => {
        await api('DELETE', `/api/tasks/${task.id}`);
        state.tasks = state.tasks.filter((t) => t.id !== task.id);
        render();
      })
    )
  );
  return li;
}

function render() {
  const sorted = [...state.tasks].sort((a, b) => Number(a.done) - Number(b.done) || b.id - a.id);
  const visible = sorted.filter((t) =>
    state.filter === 'todas' ? true : state.filter === 'pendentes' ? !t.done : t.done
  );
  $('list').replaceChildren(...visible.map(taskItem));
  $('empty').hidden = visible.length > 0;
  const pending = state.tasks.filter((t) => !t.done).length;
  $('counter').textContent = pending === 1 ? '1 pendente' : `${pending} pendentes`;
  $('clearDone').hidden = !state.tasks.some((t) => t.done);
  document.querySelectorAll('[data-filter]').forEach((chip) => {
    chip.setAttribute('aria-pressed', String(chip.dataset.filter === state.filter));
  });
}

$('taskForm').addEventListener('submit', (event) => {
  event.preventDefault();
  run(async () => {
    const { task } = await api('POST', '/api/tasks', {
      title: $('title').value,
      priority: $('priority').value,
      dueDate: $('dueDate').value || null,
    });
    state.tasks.unshift(task);
    $('title').value = '';
    $('dueDate').value = '';
    render();
    $('title').focus();
  });
});

document.querySelectorAll('[data-filter]').forEach((chip) => {
  chip.addEventListener('click', () => {
    state.filter = chip.dataset.filter;
    render();
  });
});

$('clearDone').addEventListener('click', () =>
  run(async () => {
    await api('DELETE', '/api/tasks?completed=1');
    state.tasks = state.tasks.filter((t) => !t.done);
    render();
  })
);

/* ---------- Início ---------- */
(async function init() {
  try {
    const { user } = await api('GET', '/api/me');
    await enterApp(user);
  } catch {
    showAuth();
  }
})();
