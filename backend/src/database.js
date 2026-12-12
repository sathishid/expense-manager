const fs = require('node:fs');
const path = require('node:path');
const Database = require('better-sqlite3');

function createDatabase(filename = process.env.DATABASE_PATH || path.join(__dirname, '..', 'data', 'expenses.sqlite')) {
  if (filename !== ':memory:') {
    fs.mkdirSync(path.dirname(path.resolve(filename)), { recursive: true });
  }

  const db = new Database(filename);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(`
    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      amount REAL NOT NULL CHECK (amount > 0),
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      transcript TEXT,
      created_at TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      google_sub TEXT NOT NULL UNIQUE,
      email TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `);
  const expenseColumns = db.pragma('table_info(expenses)');
  if (!expenseColumns.some((column) => column.name === 'user_id')) {
    db.exec('ALTER TABLE expenses ADD COLUMN user_id INTEGER REFERENCES users(id)');
  }
  db.exec('CREATE INDEX IF NOT EXISTS expenses_occurred_at_idx ON expenses(occurred_at)');
  db.exec('CREATE INDEX IF NOT EXISTS expenses_user_occurred_at_idx ON expenses(user_id, occurred_at)');
  db.exec(`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      session_hash TEXT PRIMARY KEY,
      google_sub TEXT NOT NULL,
      email TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )
  `);
  db.exec('CREATE INDEX IF NOT EXISTS auth_sessions_expires_at_idx ON auth_sessions(expires_at)');
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_preferences (
      preference_key TEXT PRIMARY KEY,
      expense_save_policy TEXT NOT NULL CHECK (
        expense_save_policy IN ('save_clear_ask_missing', 'save_best_effort', 'confirm')
      ),
      updated_at TEXT NOT NULL
    )
  `);
  return db;
}

module.exports = { createDatabase };
