const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Database = require('better-sqlite3');
const { createDatabase } = require('../src/database');

test('adds per-user ownership to an existing database without losing expenses', (t) => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'expense-manager-migration-'));
  const filename = path.join(directory, 'expenses.sqlite');
  let db;
  t.after(() => {
    db?.close();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  const legacyDb = new Database(filename);
  legacyDb.exec(`
    CREATE TABLE expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      amount REAL NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL,
      occurred_at TEXT NOT NULL,
      transcript TEXT,
      created_at TEXT NOT NULL
    )
  `);
  legacyDb.prepare(`
    INSERT INTO expenses (amount, category, description, occurred_at, transcript, created_at)
    VALUES (80, 'Food', 'Existing breakfast', '2026-12-08T06:30:00.000Z', NULL, '2026-12-08T06:30:00.000Z')
  `).run();
  legacyDb.close();

  db = createDatabase(filename);
  const row = db.prepare('SELECT user_id, description FROM expenses').get();
  assert.equal(row.user_id, null);
  assert.equal(row.description, 'Existing breakfast');
  assert.ok(db.pragma('table_info(expenses)').some((column) => column.name === 'user_id'));
});
