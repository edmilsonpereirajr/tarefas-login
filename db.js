'use strict';
const { DatabaseSync } = require('node:sqlite');

// Adiciona uma coluna se ela ainda não existir. Isso mantém funcionando
// bancos criados por versões anteriores do app (sem apagar nenhum dado).
// Os nomes aqui são constantes do código, nunca vêm do usuário.
function ensureColumn(db, table, column, definition) {
  const columns = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!columns.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

function openDb(file = process.env.DB_FILE || 'data.db') {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS users (
      id            INTEGER PRIMARY KEY AUTOINCREMENT,
      email         TEXT NOT NULL UNIQUE,
      name          TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at    TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id          INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title       TEXT NOT NULL,
      done        INTEGER NOT NULL DEFAULT 0,
      priority    TEXT NOT NULL DEFAULT 'media',
      due_date    TEXT,
      description TEXT NOT NULL DEFAULT '',
      tag         TEXT,
      created_at  TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id);
  `);

  // Migração: bancos antigos não têm estas duas colunas.
  ensureColumn(db, 'tasks', 'description', "TEXT NOT NULL DEFAULT ''");
  ensureColumn(db, 'tasks', 'tag', 'TEXT');

  return db;
}

module.exports = { openDb };
