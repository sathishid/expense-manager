const test = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const { createApp } = require('../src/app');
const { createDatabase } = require('../src/database');

const authConfig = {
  authEnabled: true,
  googleClientId: 'test-client-id',
  googleClientSecret: 'test-client-secret',
  googleRedirectUri: 'https://expenses.example/api/auth/google/callback',
  googleAllowedEmails: ['owner@example.com'],
  secureCookies: false,
};

function createTestApp(db, identity, allowedEmails, authOptions = {}) {
  const oauthClient = {
    generateAuthUrl(options) {
      authOptions.authorization = options;
      return 'https://accounts.google.com/o/oauth2/v2/auth?test=1';
    },
    async getToken(code) {
      authOptions.authorizationCode = code;
      return { tokens: { id_token: 'test-id-token', access_token: 'unused-access-token' } };
    },
    async verifyIdToken(options) {
      authOptions.verification = options;
      return { getPayload: () => identity };
    },
  };
  const app = createApp({
    db,
    googleOAuthClient: oauthClient,
    ...authConfig,
    googleAllowedEmails: allowedEmails,
  });
  return { app, authOptions };
}

function setup(t, identity = {
  sub: 'google-subject-1',
  email: 'owner@example.com',
  email_verified: true,
}, allowedEmails = ['owner@example.com']) {
  const db = createDatabase(':memory:');
  t.after(() => db.close());
  const { app, authOptions } = createTestApp(db, identity, allowedEmails);
  return { app, db, authOptions };
}

function cookiePair(setCookieHeaders, cookieName) {
  const cookie = setCookieHeaders.find((header) => header.startsWith(`${cookieName}=`));
  assert.ok(cookie, `Expected ${cookieName} cookie`);
  return cookie.split(';', 1)[0];
}

async function signIn(app) {
  const start = await request(app).get('/api/auth/google').expect(302);
  const stateCookie = cookiePair(start.headers['set-cookie'], 'expense-oauth-state');
  const state = stateCookie.slice('expense-oauth-state='.length);
  const callback = await request(app)
    .get(`/api/auth/google/callback?state=${encodeURIComponent(state)}&code=sample-code`)
    .set('Cookie', stateCookie)
    .expect(302);
  return { callback, sessionCookie: cookiePair(callback.headers['set-cookie'], 'expense-session') };
}

test('requires a valid Google session and assigns legacy expenses to the first authorized user', async (t) => {
  const { app, db, authOptions } = setup(t);
  db.prepare(`
    INSERT INTO expenses (amount, category, description, occurred_at, transcript, created_at)
    VALUES (80, 'Food', 'Existing breakfast', '2026-12-08T06:30:00.000Z', NULL, '2026-12-08T06:30:00.000Z')
  `).run();

  await request(app).get('/api/health').expect(200);
  await request(app).get('/api/categories').expect(401);
  await request(app).get('/api/preferences').expect(401);
  await request(app).get('/api/expenses').expect(401);
  await request(app).post('/api/parse-expense').send({ messages: ['coffee 40'] }).expect(401);
  await request(app).post('/api/transcribe').expect(401);
  await request(app).get('/api/auth/session').expect(200).expect(({ body }) => {
    assert.deepEqual(body, { required: true, authenticated: false, email: null });
  });

  const { callback, sessionCookie } = await signIn(app);
  assert.equal(callback.headers.location, '/');
  assert.deepEqual(authOptions.authorization.scope, ['openid', 'email', 'profile']);
  assert.equal(authOptions.authorization.access_type, 'online');
  assert.equal(authOptions.authorizationCode, 'sample-code');
  assert.deepEqual(authOptions.verification, { idToken: 'test-id-token', audience: 'test-client-id' });

  await request(app).get('/api/auth/session').set('Cookie', sessionCookie).expect(200).expect(({ body }) => {
    assert.deepEqual(body, { required: true, authenticated: true, email: 'owner@example.com' });
  });
  await request(app).get('/api/expenses').set('Cookie', sessionCookie).expect(200).expect(({ body }) => {
    assert.equal(body.expenses.length, 1);
    assert.equal(body.expenses[0].description, 'Existing breakfast');
  });
  const firstUser = db.prepare('SELECT id FROM users WHERE google_sub = ?').get('google-subject-1');
  assert.equal(db.prepare('SELECT user_id FROM expenses').get().user_id, firstUser.id);

  const storedSession = db.prepare('SELECT session_hash FROM auth_sessions').get();
  assert.notEqual(storedSession.session_hash, sessionCookie.split('=')[1]);

  await request(app).post('/api/auth/logout').set('Cookie', sessionCookie).expect(204);
  await request(app).get('/api/expenses').set('Cookie', sessionCookie).expect(401);
});

test('isolates expense lists, reports, updates, and deletes between authorized users', async (t) => {
  const allowedEmails = ['owner@example.com', 'other@example.com'];
  const { app: ownerApp, db } = setup(t, {
    sub: 'google-subject-1',
    email: 'owner@example.com',
    email_verified: true,
  }, allowedEmails);
  const { sessionCookie: ownerCookie } = await signIn(ownerApp);
  await request(ownerApp).put('/api/preferences').set('Cookie', ownerCookie)
    .send({ expenseSavePolicy: 'confirm' }).expect(200);
  const ownerExpense = await request(ownerApp).post('/api/expenses').set('Cookie', ownerCookie).send({
    amount: 80,
    category: 'Food',
    description: 'Owner breakfast',
    occurredAt: '2026-12-08T06:30:00.000Z',
  }).expect(201);
  const expenseId = ownerExpense.body.expense.id;

  const { app: otherApp } = createTestApp(db, {
    sub: 'other-google-subject',
    email: 'other@example.com',
    email_verified: true,
  }, allowedEmails);
  const { sessionCookie: otherCookie } = await signIn(otherApp);

  await request(otherApp).get('/api/preferences').set('Cookie', otherCookie).expect(200)
    .expect(({ body }) => assert.deepEqual(body, { expenseSavePolicy: 'save_clear_ask_missing' }));
  await request(otherApp).put('/api/preferences').set('Cookie', otherCookie)
    .send({ expenseSavePolicy: 'save_best_effort' }).expect(200);
  await request(ownerApp).get('/api/preferences').set('Cookie', ownerCookie).expect(200)
    .expect(({ body }) => assert.deepEqual(body, { expenseSavePolicy: 'confirm' }));

  await request(otherApp).get('/api/expenses').set('Cookie', otherCookie).expect(200)
    .expect(({ body }) => assert.equal(body.expenses.length, 0));
  await request(otherApp).put(`/api/expenses/${expenseId}`).set('Cookie', otherCookie).send({
    amount: 100,
    category: 'Food',
    description: 'Changed by another user',
    occurredAt: '2026-12-08T06:30:00.000Z',
  }).expect(404);
  await request(otherApp).delete(`/api/expenses/${expenseId}`).set('Cookie', otherCookie).expect(404);

  await request(otherApp).post('/api/expenses').set('Cookie', otherCookie).send({
    amount: 40,
    category: 'Transport',
    description: 'Other user bus',
    occurredAt: '2026-12-08T07:30:00.000Z',
  }).expect(201);
  await request(otherApp).get('/api/expenses').set('Cookie', otherCookie).expect(200)
    .expect(({ body }) => {
      assert.equal(body.expenses.length, 1);
      assert.equal(body.expenses[0].description, 'Other user bus');
    });
  await request(ownerApp).get('/api/expenses').set('Cookie', ownerCookie).expect(200)
    .expect(({ body }) => {
      assert.equal(body.expenses.length, 1);
      assert.equal(body.expenses[0].description, 'Owner breakfast');
    });
});

test('rejects a Google account not included in the authorized email list', async (t) => {
  const { app, db } = setup(t, {
    sub: 'other-google-subject',
    email: 'other@example.com',
    email_verified: true,
  });
  const start = await request(app).get('/api/auth/google').expect(302);
  const stateCookie = cookiePair(start.headers['set-cookie'], 'expense-oauth-state');
  const state = stateCookie.slice('expense-oauth-state='.length);
  const callback = await request(app)
    .get(`/api/auth/google/callback?state=${encodeURIComponent(state)}&code=sample-code`)
    .set('Cookie', stateCookie)
    .expect(302);
  assert.equal(callback.headers.location, '/?authError=account_not_allowed');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM auth_sessions').get().count, 0);
});

test('rejects OAuth callbacks without a matching state cookie', async (t) => {
  const { app, db } = setup(t);
  await request(app).get('/api/auth/google/callback?state=wrong&code=sample-code').expect(302)
    .expect('Location', '/?authError=oauth_failed');
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM auth_sessions').get().count, 0);
});
