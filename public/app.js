'use strict';
const $ = (id) => document.getElementById(id);

const state = {
  user: null,
  tasks: [],
  filter: 'todas',
  tag: null,
  query: '',
  mode: 'login',
  editingId: null,
  focusEditor: false,
  flash: null, // { id, kind: 'enter' | 'done' }: qual linha anima no próximo render
};
const PRIORITY_LABEL = { alta: 'Alta', media: 'Média', baixa: 'Baixa' };
let editorEl = null; // formulário de edição, preservado entre renders para não perder o que foi digitado

/* ---------- Utilidades ---------- */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text; // textContent: nunca interpreta HTML do usuário
  return node;
}
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return 'Bom dia';
  if (hour < 18) return 'Boa tarde';
  return 'Boa noite';
}

function formatDate(iso) {
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

function todayIso() {
  return new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD no fuso local
}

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
  state.tag = null;
  state.query = '';
  state.editingId = null;
  editorEl = null;
  $('search').value = '';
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

/* ---------- Ações nas tarefas ---------- */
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

function replaceTask(task, flash = null) {
  const i = state.tasks.findIndex((t) => t.id === task.id);
  if (i !== -1) state.tasks[i] = task;
  state.flash = flash;
  render();
}

function toggleTag(tag) {
  state.tag = state.tag === tag ? null : tag;
  render();
}

function closeEditor() {
  state.editingId = null;
  editorEl = null;
  render();
}

/* ---------- Resumo e progresso ---------- */
function renderSummary() {
  const today = todayIso();
  const total = state.tasks.length;
  const done = state.tasks.filter((t) => t.done).length;
  const open = state.tasks.filter((t) => !t.done);
  const overdue = open.filter((t) => t.dueDate && t.dueDate < today).length;
  const dueToday = open.filter((t) => t.dueDate === today).length;
  const firstName = state.user ? state.user.name.split(' ')[0] : '';

  $('hello').textContent = `${greeting()}, ${firstName}`;

  let text;
  if (total === 0) {
    text = 'Você ainda não tem tarefas. Adicione a primeira logo abaixo.';
  } else if (open.length === 0) {
    text = 'Tudo concluído. Bom trabalho!';
  } else {
    const extras = [];
    if (overdue) extras.push(plural(overdue, 'atrasada', 'atrasadas'));
    if (dueToday) extras.push(`${dueToday} para hoje`);
    text = `${plural(open.length, 'tarefa pendente', 'tarefas pendentes')}${extras.length ? `: ${extras.join(' e ')}` : ''}.`;
  }
  $('summaryText').textContent = text;

  const percent = total ? Math.round((done / total) * 100) : 0;
  $('progressLabel').textContent = `${done} de ${total}`;
  $('bar').setAttribute('aria-valuenow', String(percent));
  $('bar').setAttribute('aria-valuetext', `${done} de ${total} tarefas concluídas`);
  $('barFill').style.width = `${percent}%`;
}

/* ---------- Etiquetas ---------- */
function allTags() {
  const tags = new Set(state.tasks.map((t) => t.tag).filter(Boolean));
  return [...tags].sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

function renderTags() {
  const tags = allTags();
  if (state.tag && !tags.includes(state.tag)) state.tag = null; // a última tarefa dessa etiqueta saiu

  $('tagList').replaceChildren(
    ...tags.map((tag) => {
      const option = document.createElement('option');
      option.value = tag;
      return option;
    })
  );

  $('tagBar').hidden = tags.length === 0;
  $('tagBar').replaceChildren(
    ...tags.map((tag) => {
      const chip = el('button', 'chip tagchip', tag);
      chip.type = 'button';
      chip.setAttribute('aria-pressed', String(state.tag === tag));
      chip.addEventListener('click', () => toggleTag(tag));
      return chip;
    })
  );
}

/* ---------- Lista ---------- */
function iconButton(label, text, onClick) {
  const button = el('button', 'mini', text);
  button.type = 'button';
  button.setAttribute('aria-label', label);
  button.title = label;
  button.addEventListener('click', onClick);
  return button;
}

function taskItem(task, flash) {
  const li = el('li', 'task');
  if (task.done) li.classList.add('done');
  if (flash && flash.id === task.id) li.classList.add(flash.kind === 'done' ? 'just-done' : 'enter');

  const check = document.createElement('input');
  check.type = 'checkbox';
  check.checked = task.done;
  check.setAttribute('aria-label', `Concluir: ${task.title}`);
  check.addEventListener('change', () =>
    run(async () => {
      const { task: updated } = await api('PATCH', `/api/tasks/${task.id}`, { done: check.checked });
      replaceTask(updated, updated.done ? { id: updated.id, kind: 'done' } : null);
    })
  );

  const body = el('div', 'body');
  body.append(el('span', 'title', task.title));
  if (task.description) body.append(el('p', 'desc', task.description));

  const meta = el('div', 'meta');
  if (task.tag) {
    const tagButton = el('button', task.tag === state.tag ? 'tag active' : 'tag', task.tag);
    tagButton.type = 'button';
    tagButton.setAttribute('aria-label', `Filtrar pela etiqueta ${task.tag}`);
    tagButton.addEventListener('click', () => toggleTag(task.tag));
    meta.append(tagButton);
  }
  meta.append(el('span', `badge ${task.priority}`, PRIORITY_LABEL[task.priority] || task.priority));
  if (task.dueDate) {
    const overdue = !task.done && task.dueDate < todayIso();
    meta.append(el('span', overdue ? 'due overdue' : 'due', (overdue ? 'Atrasada · ' : '') + formatDate(task.dueDate)));
  }

  const tools = el('div', 'tools');
  tools.append(
    iconButton('Editar tarefa', '✏️', () => {
      state.editingId = task.id;
      state.focusEditor = true;
      render();
    }),
    iconButton('Excluir tarefa', '🗑️', () =>
      run(async () => {
        await api('DELETE', `/api/tasks/${task.id}`);
        state.tasks = state.tasks.filter((t) => t.id !== task.id);
        render();
      })
    )
  );

  li.append(check, body, meta, tools);
  return li;
}

function editorItem(task) {
  if (editorEl && editorEl.dataset.id === String(task.id)) return editorEl;

  const li = el('li', 'task editing');
  li.dataset.id = String(task.id);
  const form = el('form', 'editor');

  const field = (label, control) => {
    const wrap = el('label');
    wrap.append(el('span', undefined, label), control);
    return wrap;
  };

  const title = Object.assign(el('input'), { type: 'text', value: task.title, maxLength: 200, required: true });
  const tag = Object.assign(el('input'), { type: 'text', value: task.tag || '', maxLength: 24 });
  tag.setAttribute('list', 'tagList');
  tag.autocomplete = 'off';
  const priority = el('select');
  for (const key of ['alta', 'media', 'baixa']) {
    const option = el('option', undefined, PRIORITY_LABEL[key]);
    option.value = key;
    priority.append(option);
  }
  priority.value = task.priority;
  const due = Object.assign(el('input'), { type: 'date', value: task.dueDate || '' });
  const description = Object.assign(el('textarea'), { value: task.description, maxLength: 500, rows: 3 });

  const grid = el('div', 'editor-grid');
  grid.append(field('Etiqueta', tag), field('Prioridade', priority), field('Prazo', due));

  const actions = el('div', 'editor-actions');
  const cancel = el('button', 'ghost', 'Cancelar');
  cancel.type = 'button';
  cancel.addEventListener('click', closeEditor);
  const save = el('button', undefined, 'Salvar');
  save.type = 'submit';
  actions.append(cancel, save);

  form.append(field('Título', title), grid, field('Descrição', description), actions);
  form.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') closeEditor();
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    run(async () => {
      const { task: updated } = await api('PATCH', `/api/tasks/${task.id}`, {
        title: title.value,
        tag: tag.value,
        priority: priority.value,
        dueDate: due.value || null,
        description: description.value,
      });
      state.editingId = null;
      editorEl = null;
      replaceTask(updated);
    });
  });

  li.append(form);
  editorEl = li;
  return li;
}

function matches(task) {
  if (state.filter === 'pendentes' && task.done) return false;
  if (state.filter === 'concluidas' && !task.done) return false;
  if (state.tag && task.tag !== state.tag) return false;
  const query = state.query.trim().toLowerCase();
  if (!query) return true;
  return [task.title, task.description, task.tag || ''].some((text) => text.toLowerCase().includes(query));
}

function render() {
  const flash = state.flash;
  state.flash = null;

  renderTags();
  renderSummary();

  const sorted = [...state.tasks].sort((a, b) => Number(a.done) - Number(b.done) || b.id - a.id);
  const visible = sorted.filter((t) => matches(t) || t.id === state.editingId);
  $('list').replaceChildren(
    ...visible.map((t) => (t.id === state.editingId ? editorItem(t) : taskItem(t, flash)))
  );

  $('empty').hidden = visible.length > 0;
  $('empty').textContent =
    state.tasks.length === 0
      ? 'Nada por aqui. Adicione sua primeira tarefa acima.'
      : 'Nenhuma tarefa encontrada com esses filtros.';

  const pending = state.tasks.filter((t) => !t.done).length;
  $('counter').textContent = plural(pending, 'pendente', 'pendentes');
  $('clearDone').hidden = !state.tasks.some((t) => t.done);
  document.querySelectorAll('[data-filter]').forEach((chip) => {
    chip.setAttribute('aria-pressed', String(chip.dataset.filter === state.filter));
  });

  if (state.focusEditor) {
    state.focusEditor = false;
    const first = $('list').querySelector('.editor input');
    if (first) {
      first.focus();
      first.select();
    }
  }
}

/* ---------- Eventos ---------- */
$('taskForm').addEventListener('submit', (event) => {
  event.preventDefault();
  run(async () => {
    const { task } = await api('POST', '/api/tasks', {
      title: $('title').value,
      tag: $('tag').value,
      priority: $('priority').value,
      dueDate: $('dueDate').value || null,
    });
    state.tasks.unshift(task);
    // Se os filtros escondessem a tarefa nova, limpa eles para ela aparecer.
    if (!matches(task)) {
      state.filter = 'todas';
      state.tag = null;
      state.query = '';
      $('search').value = '';
    }
    $('taskForm').reset();
    replaceTask(task, { id: task.id, kind: 'enter' });
    $('title').focus();
  });
});

document.querySelectorAll('[data-filter]').forEach((chip) => {
  chip.addEventListener('click', () => {
    state.filter = chip.dataset.filter;
    render();
  });
});

$('search').addEventListener('input', () => {
  state.query = $('search').value;
  render();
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
