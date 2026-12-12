const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const fs = require('node:fs');
const multer = require('multer');
const path = require('node:path');
const { CATEGORIES } = require('./categories');
const { createDatabase } = require('./database');
const { parseExpenseText, transcribeAudio } = require('./gemini');
const { configureGoogleAuth } = require('./auth');
const { isCalendarDate, validateExpenseInput } = require('./validation');

const AUDIO_LIMIT_BYTES = 15 * 1024 * 1024;
const AUDIO_MIME_PATTERN = /^audio\/[a-z0-9.+-]+$/i;
const EXPENSE_SAVE_POLICIES = new Set(['save_clear_ask_missing', 'save_best_effort', 'confirm']);

function preferenceKey(req) {
  return req.authenticatedUser ? `user:${req.authenticatedUser.userId}` : 'anonymous';
}

function expenseFromRow(row) {
  return {
    id: row.id,
    amount: row.amount,
    category: row.category,
    description: row.description,
    occurredAt: new Date(row.occurred_at).toISOString(),
    transcript: row.transcript,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

function createApp(options = {}) {
  const db = options.db || createDatabase(options.databasePath);
  const app = express();
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: AUDIO_LIMIT_BYTES, files: 1, fields: 0 },
  });
  const insertExpense = db.prepare(`
    INSERT INTO expenses (user_id, amount, category, description, occurred_at, transcript, created_at)
    VALUES (@userId, @amount, @category, @description, @occurredAt, @transcript, @createdAt)
  `);

  app.locals.db = db;
  app.use(cors({
    origin(origin, callback) {
      if (!origin || /^https?:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin) || origin === process.env.FRONTEND_ORIGIN) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
  }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

  app.use('/api', configureGoogleAuth(app, db, {
    enabled: options.authEnabled,
    clientId: options.googleClientId,
    clientSecret: options.googleClientSecret,
    redirectUri: options.googleRedirectUri,
    allowedEmails: options.googleAllowedEmails ?? options.googleAllowedEmail,
    secureCookies: options.secureCookies,
    oauthClient: options.googleOAuthClient,
  }));

  app.get('/api/categories', (_req, res) => res.json({ categories: CATEGORIES }));

  app.get('/api/preferences', (req, res, next) => {
    try {
      const row = db.prepare('SELECT expense_save_policy FROM user_preferences WHERE preference_key = ?')
        .get(preferenceKey(req));
      return res.json({ expenseSavePolicy: row?.expense_save_policy ?? 'save_clear_ask_missing' });
    } catch (error) {
      return next(error);
    }
  });

  app.put('/api/preferences', (req, res, next) => {
    const policy = req.body?.expenseSavePolicy;
    if (!EXPENSE_SAVE_POLICIES.has(policy)) {
      return res.status(400).json({
        error: { code: 'validation_error', message: 'expenseSavePolicy must be a supported save policy' },
      });
    }
    try {
      db.prepare(`
        INSERT INTO user_preferences (preference_key, expense_save_policy, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(preference_key) DO UPDATE SET
          expense_save_policy = excluded.expense_save_policy,
          updated_at = excluded.updated_at
      `).run(preferenceKey(req), policy, new Date().toISOString());
      return res.json({ expenseSavePolicy: policy });
    } catch (error) {
      return next(error);
    }
  });

  app.post('/api/parse-expense', async (req, res, next) => {
    const messages = req.body?.messages;
    if (!Array.isArray(messages) || messages.length < 1 || messages.length > 12
      || messages.some((message) => typeof message !== 'string' || !message.trim() || message.length > 500)) {
      return res.status(400).json({
        error: { code: 'validation_error', message: 'messages must contain 1 to 12 non-empty strings of at most 500 characters' },
      });
    }
    const apiKey = options.geminiApiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        error: { code: 'transcription_unavailable', message: 'Expense parsing is unavailable: GEMINI_API_KEY is not configured' },
      });
    }
    try {
      return res.json(await parseExpenseText(messages, apiKey, options.fetchImpl));
    } catch (error) {
      return next(error);
    }
  });

  app.get('/api/expenses', (req, res, next) => {
    const { from, to } = req.query;
    if ((from !== undefined && !isCalendarDate(from)) || (to !== undefined && !isCalendarDate(to))) {
      return res.status(400).json({ error: { code: 'validation_error', message: 'from and to must be valid YYYY-MM-DD dates' } });
    }
    if (from && to && from > to) {
      return res.status(400).json({ error: { code: 'validation_error', message: 'from must not be after to' } });
    }

    try {
      const filters = [];
      const values = [];
      if (req.authenticatedUser) {
        filters.push('user_id = ?');
        values.push(req.authenticatedUser.userId);
      }
      if (from) {
        filters.push('date(occurred_at) >= ?');
        values.push(from);
      }
      if (to) {
        filters.push('date(occurred_at) <= ?');
        values.push(to);
      }
      const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
      const rows = db.prepare(`
        SELECT * FROM expenses ${where}
        ORDER BY occurred_at DESC, id DESC
      `).all(...values);
      return res.json({ expenses: rows.map(expenseFromRow) });
    } catch (error) {
      return next(error);
    }
  });

  app.post('/api/expenses', (req, res, next) => {
    const result = validateExpenseInput(req.body);
    if (result.errors) {
      return res.status(400).json({ error: { code: 'validation_error', message: result.errors.join('; ') } });
    }

    try {
      const createdAt = new Date().toISOString();
      const inserted = insertExpense.run({
        ...result.value,
        userId: req.authenticatedUser?.userId ?? null,
        createdAt,
      });
      const row = db.prepare('SELECT * FROM expenses WHERE id = ?').get(inserted.lastInsertRowid);
      return res.status(201).json({ expense: expenseFromRow(row) });
    } catch (error) {
      return next(error);
    }
  });

  app.put('/api/expenses/:id', (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({ error: { code: 'validation_error', message: 'id must be a positive integer' } });
    }
    const result = validateExpenseInput(req.body);
    if (result.errors) {
      return res.status(400).json({ error: { code: 'validation_error', message: result.errors.join('; ') } });
    }

    try {
      const ownershipFilter = req.authenticatedUser ? 'AND user_id = @userId' : '';
      const update = db.prepare(`
        UPDATE expenses
        SET amount = @amount, category = @category, description = @description,
            occurred_at = @occurredAt, transcript = @transcript
        WHERE id = @id ${ownershipFilter}
      `).run({ ...result.value, id, userId: req.authenticatedUser?.userId });
      if (!update.changes) {
        return res.status(404).json({ error: { code: 'not_found', message: 'Expense not found' } });
      }
      const row = req.authenticatedUser
        ? db.prepare('SELECT * FROM expenses WHERE id = ? AND user_id = ?').get(id, req.authenticatedUser.userId)
        : db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
      return res.json({ expense: expenseFromRow(row) });
    } catch (error) {
      return next(error);
    }
  });

  app.delete('/api/expenses/:id', (req, res, next) => {
    const id = Number(req.params.id);
    if (!Number.isSafeInteger(id) || id < 1) {
      return res.status(400).json({ error: { code: 'validation_error', message: 'id must be a positive integer' } });
    }
    try {
      const result = req.authenticatedUser
        ? db.prepare('DELETE FROM expenses WHERE id = ? AND user_id = ?').run(id, req.authenticatedUser.userId)
        : db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
      if (!result.changes) {
        return res.status(404).json({ error: { code: 'not_found', message: 'Expense not found' } });
      }
      return res.status(204).end();
    } catch (error) {
      return next(error);
    }
  });

  app.post('/api/transcribe', (req, res, next) => {
    const apiKey = options.geminiApiKey ?? process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return res.status(503).json({
        error: { code: 'transcription_unavailable', message: 'Transcription is unavailable: GEMINI_API_KEY is not configured' },
      });
    }

    upload.single('audio')(req, res, async (uploadError) => {
      if (uploadError) return next(uploadError);
      if (!req.file) {
        return res.status(400).json({ error: { code: 'validation_error', message: 'An audio file is required in the audio field' } });
      }
      if (!AUDIO_MIME_PATTERN.test(req.file.mimetype)) {
        return res.status(400).json({ error: { code: 'validation_error', message: 'The uploaded file must have an audio MIME type' } });
      }
      try {
        const result = await transcribeAudio(req.file, apiKey, options.fetchImpl, {
          debugLogging: options.debugLogging ?? process.env.DEBUG_AUDIO_LOGGING === 'true',
          debugLogDirectory: options.debugLogDirectory,
        });
        return res.json(result);
      } catch (error) {
        return next(error);
      }
    });
  });

  const frontendDistPath = options.frontendDistPath || path.resolve(__dirname, '../../frontend/dist');
  if (fs.existsSync(path.join(frontendDistPath, 'index.html'))) {
    app.use(express.static(frontendDistPath));
  }

  app.use((req, res) => {
    res.status(404).json({ error: { code: 'not_found', message: 'Route not found' } });
  });

  app.use((error, _req, res, _next) => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: { code: 'file_too_large', message: 'Audio file must be 15 MB or smaller' } });
    }
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ error: { code: 'invalid_upload', message: 'Upload exactly one file in the audio field' } });
    }
    if (error instanceof SyntaxError && error.status === 400 && 'body' in error) {
      return res.status(400).json({ error: { code: 'invalid_json', message: 'Request body must be valid JSON' } });
    }
    const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
    const code = error.code || 'internal_error';
    const message = status === 500 ? 'An unexpected server error occurred' : error.message;
    return res.status(status).json({ error: { code, message } });
  });

  return app;
}

module.exports = { AUDIO_LIMIT_BYTES, createApp };
