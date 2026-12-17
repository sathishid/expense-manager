const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');
const { OAuth2Client } = require('google-auth-library');

const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const OAUTH_STATE_TTL_MS = 10 * 60 * 1000;
const OAUTH_CALLBACK_PATH = '/api/auth/google/callback';

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

function valuesMatch(left, right) {
  if (typeof left !== 'string' || typeof right !== 'string') return false;
  const leftBytes = Buffer.from(left);
  const rightBytes = Buffer.from(right);
  return leftBytes.length === rightBytes.length && timingSafeEqual(leftBytes, rightBytes);
}

function configureGoogleAuth(app, db, options = {}) {
  const enabled = options.enabled ?? process.env.AUTH_ENABLED === 'true';
  const clientId = options.clientId ?? process.env.GOOGLE_CLIENT_ID;
  const clientSecret = options.clientSecret ?? process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = options.redirectUri ?? process.env.GOOGLE_REDIRECT_URI;
  const allowedEmailConfig = options.allowedEmails ?? options.allowedEmail
    ?? process.env.GOOGLE_ALLOWED_EMAILS ?? process.env.GOOGLE_ALLOWED_EMAIL ?? '';
  const allowedEmails = new Set((Array.isArray(allowedEmailConfig)
    ? allowedEmailConfig
    : String(allowedEmailConfig).split(','))
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean));
  const secureCookies = options.secureCookies ?? process.env.NODE_ENV === 'production';
  const sessionCookieName = secureCookies ? '__Host-expense-session' : 'expense-session';

  if (enabled && (!clientId || !clientSecret || !redirectUri || !allowedEmails.size)) {
    throw new Error('Google sign-in r equires GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REDIRECT_URI, and GOOGLE_ALLOWED_EMAILS');
  }

  const oauthClient = enabled
    ? options.oauthClient || new OAuth2Client(clientId, clientSecret, redirectUri)
    : null;
  const cookieDefaults = {
    httpOnly: true,
    secure: secureCookies,
    sameSite: 'lax',
  };

  function getSession(req) {
    if (!enabled) return null;
    const token = req.cookies?.[sessionCookieName];
    if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;
    const now = new Date().toISOString();
    const session = db.prepare(`
      SELECT users.id AS user_id, users.google_sub, users.email
      FROM auth_sessions
      JOIN users ON users.google_sub = auth_sessions.google_sub
      WHERE auth_sessions.session_hash = ? AND auth_sessions.expires_at > ?
    `).get(hashToken(token), now);
    if (session && allowedEmails.has(session.email.trim().toLowerCase())) return session;
    db.prepare('DELETE FROM auth_sessions WHERE session_hash = ?').run(hashToken(token));
    return null;
  }

  app.get('/api/auth/session', (req, res, next) => {
    if (!enabled) return res.json({ required: false, authenticated: true, email: null });
    try {
      const session = getSession(req);
      res.set('Cache-Control', 'no-store');
      return res.json({
        required: true,
        authenticated: Boolean(session),
        email: session?.email ?? null,
      });
    } catch (error) {
      return next(error);
    }
  });

  app.get('/api/auth/google', (_req, res) => {
    if (!enabled) {
      return res.status(503).json({ error: { code: 'authentication_disabled', message: 'Google sign-in is not configured' } });
    }
    const state = randomBytes(32).toString('hex');
    res.cookie('expense-oauth-state', state, {
      ...cookieDefaults,
      path: OAUTH_CALLBACK_PATH,
      maxAge: OAUTH_STATE_TTL_MS,
    });
    return res.redirect(oauthClient.generateAuthUrl({
      access_type: 'online',
      prompt: 'select_account',
      scope: ['openid', 'email', 'profile'],
      state,
    }));
  });

  app.get(OAUTH_CALLBACK_PATH, async (req, res) => {
    const state = req.cookies?.['expense-oauth-state'];
    res.clearCookie('expense-oauth-state', { ...cookieDefaults, path: OAUTH_CALLBACK_PATH });
    if (!enabled || !valuesMatch(state, req.query.state)) {
      return res.redirect('/?authError=oauth_failed');
    }
    if (req.query.error) return res.redirect('/?authError=cancelled');
    if (typeof req.query.code !== 'string') return res.redirect('/?authError=oauth_failed');

    try {
      const { tokens } = await oauthClient.getToken(req.query.code);
      if (!tokens.id_token) throw new Error('Google did not return an ID token');
      const ticket = await oauthClient.verifyIdToken({ idToken: tokens.id_token, audience: clientId });
      const identity = ticket.getPayload();
      if (!identity?.sub || !identity.email || identity.email_verified !== true) {
        return res.redirect('/?authError=oauth_failed');
      }
      if (!allowedEmails.has(identity.email.trim().toLowerCase())) {
        return res.redirect('/?authError=account_not_allowed');
      }

      const token = randomBytes(32).toString('hex');
      const createdAt = new Date();
      const expiresAt = new Date(createdAt.getTime() + SESSION_TTL_MS).toISOString();
      const createSession = db.transaction(() => {
        db.prepare('DELETE FROM auth_sessions WHERE expires_at <= ?').run(createdAt.toISOString());
        let user = db.prepare('SELECT id FROM users WHERE google_sub = ?').get(identity.sub);
        if (!user) {
          const isFirstUser = db.prepare('SELECT COUNT(*) AS count FROM users').get().count === 0;
          db.prepare('INSERT INTO users (google_sub, email, created_at) VALUES (?, ?, ?)')
            .run(identity.sub, identity.email, createdAt.toISOString());
          user = db.prepare('SELECT id FROM users WHERE google_sub = ?').get(identity.sub);
          if (isFirstUser) {
            db.prepare('UPDATE expenses SET user_id = ? WHERE user_id IS NULL').run(user.id);
          }
        } else {
          db.prepare('UPDATE users SET email = ? WHERE id = ?').run(identity.email, user.id);
        }
        db.prepare(`
          INSERT INTO auth_sessions (session_hash, google_sub, email, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?)
        `).run(hashToken(token), identity.sub, identity.email, createdAt.toISOString(), expiresAt);
      });
      createSession();
      res.cookie(sessionCookieName, token, {
        ...cookieDefaults,
        path: '/',
        maxAge: SESSION_TTL_MS,
      });
      return res.redirect('/');
    } catch (error) {
      console.error('Google sign-in callback failed.', error);
      return res.redirect('/?authError=oauth_failed');
    }
  });

  app.post('/api/auth/logout', (req, res, next) => {
    try {
      const token = req.cookies?.[sessionCookieName];
      if (token && /^[a-f0-9]{64}$/.test(token)) {
        db.prepare('DELETE FROM auth_sessions WHERE session_hash = ?').run(hashToken(token));
      }
      res.clearCookie(sessionCookieName, { ...cookieDefaults, path: '/' });
      return res.status(204).end();
    } catch (error) {
      return next(error);
    }
  });

  return function requireAuthentication(req, res, next) {
    if (!enabled) return next();
    try {
      const session = getSession(req);
      if (!session) {
        return res.status(401).json({ error: { code: 'authentication_required', message: 'Sign in to use the expense manager' } });
      }
      req.authenticatedUser = { userId: session.user_id, googleSub: session.google_sub, email: session.email };
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

module.exports = { configureGoogleAuth };
