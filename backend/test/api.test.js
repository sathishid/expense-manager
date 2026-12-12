const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createDatabase } = require('../src/database');

function setup(options = {}) {
  const db = createDatabase(':memory:');
  const app = createApp({ db, debugLogging: false, ...options });
  return { app, db };
}

const expenseInput = {
  amount: 125.5,
  category: 'Food',
  description: 'Lunch',
  occurredAt: '2026-12-08T12:30:00+05:30',
  transcript: 'மதிய உணவு',
};

test('health and categories endpoints return the agreed contract', async (t) => {
  const { app, db } = setup();
  t.after(() => db.close());

  assert.deepEqual((await request(app).get('/api/health')).body, { status: 'ok' });
  assert.deepEqual((await request(app).get('/api/categories')).body.categories, [
    'Food', 'Transport', 'Utilities', 'Entertainment', 'Health', 'Miscellaneous',
  ]);
});

test('stores expense save preferences and rejects unsupported policies', async (t) => {
  const { app, db } = setup();
  t.after(() => db.close());

  await request(app).get('/api/preferences').expect(200)
    .expect(({ body }) => assert.deepEqual(body, { expenseSavePolicy: 'save_clear_ask_missing' }));
  await request(app).put('/api/preferences').send({ expenseSavePolicy: 'confirm' }).expect(200)
    .expect(({ body }) => assert.deepEqual(body, { expenseSavePolicy: 'confirm' }));
  await request(app).get('/api/preferences').expect(200)
    .expect(({ body }) => assert.deepEqual(body, { expenseSavePolicy: 'confirm' }));
  await request(app).put('/api/preferences').send({ expenseSavePolicy: 'unexpected' }).expect(400);
});

test('creates, filters, updates, and deletes expenses', async (t) => {
  const { app, db } = setup();
  t.after(() => db.close());

  const created = await request(app).post('/api/expenses').send(expenseInput).expect(201);
  assert.deepEqual(Object.keys(created.body.expense).sort(), [
    'amount', 'category', 'createdAt', 'description', 'id', 'occurredAt', 'transcript',
  ]);
  assert.equal(created.body.expense.occurredAt, '2026-12-08T07:00:00.000Z');

  await request(app).get('/api/expenses?from=2026-12-08&to=2026-12-08').expect(200)
    .expect(({ body }) => assert.equal(body.expenses.length, 1));
  await request(app).get('/api/expenses?from=2026-12-09&to=2026-12-09').expect(200)
    .expect(({ body }) => assert.equal(body.expenses.length, 0));

  const updatedInput = { ...expenseInput, amount: 200, transcript: undefined };
  delete updatedInput.transcript;
  const updated = await request(app).put(`/api/expenses/${created.body.expense.id}`).send(updatedInput).expect(200);
  assert.equal(updated.body.expense.amount, 200);
  assert.equal(updated.body.expense.transcript, null);

  await request(app).delete(`/api/expenses/${created.body.expense.id}`).expect(204);
  await request(app).get('/api/expenses').expect(({ body }) => assert.equal(body.expenses.length, 0));
});

test('rejects invalid input and invalid date filters', async (t) => {
  const { app, db } = setup();
  t.after(() => db.close());

  await request(app).post('/api/expenses').send({ ...expenseInput, amount: 0 }).expect(400);
  await request(app).post('/api/expenses').send({ ...expenseInput, category: 'Shopping' }).expect(400);
  await request(app).post('/api/expenses').send({ ...expenseInput, occurredAt: '2026-02-30T12:00:00Z' }).expect(400);
  await request(app).get('/api/expenses?from=2026-02-30').expect(400);
  await request(app).get('/api/expenses?from=2026-12-10&to=2026-12-09').expect(400);
});

test('parses text expense messages through Gemini and validates the request', async (t) => {
  const unavailable = setup({ geminiApiKey: '' });
  t.after(() => unavailable.db.close());
  await request(unavailable.app).post('/api/parse-expense').send({ messages: ['coffee'] }).expect(503)
    .expect(({ body }) => assert.equal(body.error.code, 'transcription_unavailable'));

  let requestBody;
  const configured = setup({
    geminiApiKey: 'test-key',
    fetchImpl: async (_url, options) => {
      requestBody = JSON.parse(options.body);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          candidates: [{
            content: { parts: [{ text: '{"transcript":"coffee 40","expense":{"amount":40,"category":"Food","description":"Coffee"}}' }] },
          }],
        }),
      };
    },
  });
  t.after(() => configured.db.close());

  await request(configured.app).post('/api/parse-expense').send({ messages: ['coffee', '40 rupees'] }).expect(200)
    .expect(({ body }) => {
      assert.equal(body.transcript, 'coffee 40');
      assert.equal(body.expense.amount, 40);
      assert.equal(body.expense.category, 'Food');
    });
  assert.match(requestBody.contents[0].parts[0].text, /coffee\n40 rupees/);
  await request(configured.app).post('/api/parse-expense').send({ messages: [] }).expect(400);
  await request(configured.app).post('/api/parse-expense').send({ messages: ['a'.repeat(501)] }).expect(400);
});

test('transcription reports missing configuration and sends inline audio to Gemini', async (t) => {
  const unavailable = setup({ geminiApiKey: '' });
  t.after(() => unavailable.db.close());
  await request(unavailable.app).post('/api/transcribe').expect(503)
    .expect(({ body }) => assert.equal(body.error.code, 'transcription_unavailable'));

  let requestBody;
  let requestUrl;
  let requestHeaders;
  const configured = setup({
    geminiApiKey: 'test-key',
    fetchImpl: async (url, options) => {
      requestUrl = url;
      requestHeaders = options.headers;
      requestBody = JSON.parse(options.body);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          candidates: [{
            content: { parts: [{ text: '{"transcript":"தேநீர்","expense":{"amount":20,"category":"Food","description":"Tea"}}' }] },
          }],
        }),
      };
    },
  });
  t.after(() => configured.db.close());

  const response = await request(configured.app).post('/api/transcribe')
    .attach('audio', Buffer.from('fake audio'), { filename: 'speech.wav', contentType: 'audio/wav' })
    .expect(200);
  assert.equal(response.body.transcript, 'தேநீர்');
  assert.equal(response.body.expense.amount, 20);
  assert.equal(requestUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent');
  assert.equal(requestHeaders['x-goog-api-key'], 'test-key');
  assert.equal(new URL(requestUrl).search, '');
  assert.equal(requestBody.contents[0].parts[1].inline_data.mime_type, 'audio/wav');
  assert.ok(requestBody.contents[0].parts[1].inline_data.data);
  assert.match(requestBody.contents[0].parts[0].text, /Tamil/);
});

test('reads the Gemini API key from the backend process environment', async (t) => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'environment-test-key';
  t.after(() => {
    if (previousKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = previousKey;
  });

  let apiKeyHeader;
  const { app, db } = setup({
    fetchImpl: async (_url, options) => {
      apiKeyHeader = options.headers['x-goog-api-key'];
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          candidates: [{
            content: { parts: [{ text: '{"transcript":"தேநீர்","expense":{"amount":20,"category":"Food","description":"Tea"}}' }] },
          }],
        }),
      };
    },
  });
  t.after(() => db.close());

  await request(app).post('/api/transcribe')
    .attach('audio', Buffer.from('fake audio'), { filename: 'speech.wav', contentType: 'audio/wav' })
    .expect(200);
  assert.equal(apiKeyHeader, 'environment-test-key');
});

test('stores uploaded audio before Gemini and saves Gemini result when debug logging is enabled', async (t) => {
  const debugLogDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'expense-manager-debug-'));
  t.after(() => fs.rm(debugLogDirectory, { recursive: true, force: true }));

  const audioBytes = Buffer.from('local test audio bytes');
  const geminiResponse = {
    candidates: [{
      content: { parts: [{ text: '{"transcript":"காலை டிபன் 80 ரூபாய்","expense":{"amount":80,"category":"Food","description":"காலை டிபன்"}}' }] },
    }],
  };
  const { app, db } = setup({
    debugLogging: true,
    debugLogDirectory,
    geminiApiKey: 'debug-test-key',
    fetchImpl: async () => {
      const requestDirectories = await fs.readdir(debugLogDirectory);
      assert.equal(requestDirectories.length, 1);
      const requestDirectory = path.join(debugLogDirectory, requestDirectories[0]);
      const inputFiles = (await fs.readdir(requestDirectory)).filter((name) => name.startsWith('input.'));
      assert.equal(inputFiles.length, 1);
      assert.deepEqual(await fs.readFile(path.join(requestDirectory, inputFiles[0])), audioBytes);

      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify(geminiResponse),
      };
    },
  });
  t.after(() => db.close());

  await request(app).post('/api/transcribe')
    .attach('audio', audioBytes, { filename: 'speech.webm', contentType: 'audio/webm' })
    .expect(200)
    .expect(({ body }) => assert.equal(body.transcript, 'காலை டிபன் 80 ரூபாய்'));

  const [requestId] = await fs.readdir(debugLogDirectory);
  const requestDirectory = path.join(debugLogDirectory, requestId);
  const requestLog = JSON.parse(await fs.readFile(path.join(requestDirectory, 'request.json'), 'utf8'));
  const responseLog = JSON.parse(await fs.readFile(path.join(requestDirectory, 'gemini-response.json'), 'utf8'));
  const audioStat = await fs.stat(path.join(requestDirectory, 'input.webm'));

  assert.equal(requestLog.mimeType, 'audio/webm');
  assert.equal(requestLog.sizeBytes, audioBytes.length);
  assert.equal(responseLog.httpStatus, 200);
  assert.deepEqual(responseLog.geminiResponse, geminiResponse);
  assert.equal(responseLog.parsedResult.transcript, 'காலை டிபன் 80 ரூபாய்');
  assert.equal(JSON.stringify(responseLog).includes('debug-test-key'), false);
  assert.equal(audioStat.mode & 0o777, 0o600);
});
