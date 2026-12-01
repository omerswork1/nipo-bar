const express = require('express');
const slots = require('./slots');
const A = require('./auth');

const COOKIE = 'nipo_sid';
const SESSION_DAYS = 14;
const MAX_ACTIVE_FUTURE = 10; // sanity cap per user (one per night anyway)

class HttpError extends Error {
  constructor(status, code, extra) { super(code); this.status = status; this.code = code; this.extra = extra; }
}
const fail = (status, code, extra) => { throw new HttpError(status, code, extra); };

function readCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

function createApp({ pool, now = () => new Date(), cookieSecure = false, trustProxy = 1, registerLimit = 20 } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxy);
  const loginLimiter = new A.Limiter(8, 15 * 60 * 1000, now);
  const registerLimiter = new A.Limiter(registerLimit, 60 * 60 * 1000, now);
  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

  app.use(express.json({ limit: '10kb' }));
  // a custom header cannot be sent cross-site without a CORS preflight, which we never grant
  app.use((req, res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-nipo') !== '1') return next(new HttpError(403, 'csrf'));
    next();
  });
  app.use((req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });

  const q = (text, params) => pool.query(text, params);

  // ---- session helpers
  async function startSession(res, userId) {
    const token = A.newToken();
    const expires = new Date(now().getTime() + SESSION_DAYS * 86400000);
    await q('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES($1,$2,$3)', [A.hashToken(token), userId, expires]);
    res.append('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DAYS * 86400}${cookieSecure ? '; Secure' : ''}`);
  }
  const clearCookie = (res) => res.append('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${cookieSecure ? '; Secure' : ''}`);

  const requireAuth = wrap(async (req, res, next) => {
    const token = readCookie(req, COOKIE);
    if (!token || !/^[0-9a-f]{64}$/.test(token)) fail(401, 'unauthenticated');
    const hash = A.hashToken(token);
    const { rows } = await q(
      'SELECT u.id,u.username,u.name,u.is_admin FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>$2', [hash, now()]);
    if (!rows[0]) { clearCookie(res); fail(401, 'unauthenticated'); }
    req.user = rows[0]; req.sessionHash = hash;
    next();
  });

  const publicUser = (u) => ({ id: Number(u.id), username: u.username, name: u.name, isAdmin: !!u.is_admin });
  const view = (r) => ({
    id: Number(r.id), slot: new Date(r.slot_start).toISOString(), night: r.night_str || r.night,
    status: r.status, canModify: r.status === 'active' && new Date(r.slot_start).getTime() > now().getTime(),
  });
  const SELECT_RES = "SELECT id, slot_start, to_char(night,'YYYY-MM-DD') AS night_str, status";

  // ---- health
  app.get('/api/livez', (req, res) => res.json({ ok: true }));
  app.get('/api/health', wrap(async (req, res) => {
    try { await q('SELECT 1'); res.json({ ok: true }); } catch { res.status(503).json({ error: 'db_unavailable' }); }
  }));

  // ---- auth
  app.post('/api/auth/register', wrap(async (req, res) => {
    const ip = req.ip;
    const wait = registerLimiter.retryAfter(ip);
    if (wait) { res.set('Retry-After', String(wait)); fail(429, 'rate_limited'); }
    registerLimiter.fail(ip);
    const username = A.normUser(req.body.username), name = A.cleanName(req.body.name), pw = req.body.password;
    if (!A.validUsername(username)) fail(400, 'invalid_username');
    if (!A.validName(name)) fail(400, 'invalid_name');
    if (!A.validPassword(pw)) fail(400, 'invalid_password');
    const hash = await A.hashPassword(pw);
    let user;
    try {
      ({ rows: [user] } = await q('INSERT INTO users(username,name,password_hash) VALUES($1,$2,$3) RETURNING id,username,name', [username, name, hash]));
    } catch (e) { if (e.code === '23505') fail(409, 'username_taken'); throw e; }
    await startSession(res, user.id);
    res.status(201).json({ user: publicUser(user) });
  }));

  const DUMMY = A.hashPassword('not-a-real-password'); // equalises timing for unknown usernames
  app.post('/api/auth/login', wrap(async (req, res) => {
    const username = A.normUser(req.body.username), pw = req.body.password;
    const key = `${req.ip}:${username}`;
    const wait = loginLimiter.retryAfter(key);
    if (wait) { res.set('Retry-After', String(wait)); fail(429, 'rate_limited'); }
    if (typeof pw !== 'string' || pw.length > 128 || !username || username.length > 254) { loginLimiter.fail(key); fail(401, 'bad_credentials'); }
    const { rows: [u] } = await q('SELECT id,username,name,password_hash,is_admin FROM users WHERE username=$1', [username]);
    const ok = await A.verifyPassword(pw, u ? u.password_hash : await DUMMY);
    if (!u || !ok) { loginLimiter.fail(key); fail(401, 'bad_credentials'); }
    loginLimiter.reset(key);
    await startSession(res, u.id);
    res.json({ user: publicUser(u) });
  }));

  app.post('/api/auth/logout', wrap(async (req, res) => {
    const token = readCookie(req, COOKIE);
    if (token) await q('DELETE FROM sessions WHERE token_hash=$1', [A.hashToken(token)]);
    clearCookie(res);
    res.json({ ok: true });
  }));

  // ---- me
  app.get('/api/me', requireAuth, (req, res) => res.json({ user: publicUser(req.user) }));

  app.patch('/api/me', requireAuth, wrap(async (req, res) => {
    const b = req.body, sets = [], vals = [];
    let newHash = null;
    if (b.name !== undefined) {
      const name = A.cleanName(b.name);
      if (!A.validName(name)) fail(400, 'invalid_name');
      vals.push(name); sets.push(`name=$${vals.length}`);
    }
    const wantsUsername = b.username !== undefined && A.normUser(b.username) !== req.user.username;
    const wantsPw = b.newPassword !== undefined;
    if (wantsUsername || wantsPw) { // sensitive changes need the current password
      const { rows: [u] } = await q('SELECT password_hash FROM users WHERE id=$1', [req.user.id]);
      if (typeof b.currentPassword !== 'string' || !(await A.verifyPassword(b.currentPassword, u.password_hash))) fail(403, 'wrong_password');
    }
    if (wantsUsername) {
      const username = A.normUser(b.username);
      if (!A.validUsername(username)) fail(400, 'invalid_username');
      vals.push(username); sets.push(`username=$${vals.length}`);
    }
    if (wantsPw) {
      if (!A.validPassword(b.newPassword)) fail(400, 'invalid_password');
      newHash = await A.hashPassword(b.newPassword);
      vals.push(newHash); sets.push(`password_hash=$${vals.length}`);
    }
    if (!sets.length) return res.json({ user: publicUser(req.user) });
    vals.push(req.user.id);
    let user;
    try { ({ rows: [user] } = await q(`UPDATE users SET ${sets.join(',')} WHERE id=$${vals.length} RETURNING id,username,name,is_admin`, vals)); }
    catch (e) { if (e.code === '23505') fail(409, 'username_taken'); throw e; }
    if (newHash) await q('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2', [req.user.id, req.sessionHash]);
    res.json({ user: publicUser(user) });
  }));

  app.delete('/api/me', requireAuth, wrap(async (req, res) => {
    const { rows: [u] } = await q('SELECT password_hash FROM users WHERE id=$1', [req.user.id]);
    if (typeof req.body.password !== 'string' || !(await A.verifyPassword(req.body.password, u.password_hash))) fail(403, 'wrong_password');
    await q('DELETE FROM users WHERE id=$1', [req.user.id]); // sessions and reservations cascade
    clearCookie(res);
    res.json({ ok: true });
  }));

  // ---- availability (public)
  app.get('/api/nights', (req, res) => res.json({ nights: slots.upcomingNights(now()) }));

  app.get('/api/slots', wrap(async (req, res) => {
    const night = req.query.night;
    if (!slots.parseNight(night)) fail(400, 'bad_night');
    const list = slots.nightSlots(night);
    if (!list.length) fail(404, 'closed');
    const { rows } = await q(
      "SELECT slot_start, count(*)::int AS n FROM reservations WHERE status='active' AND slot_start = ANY($1::timestamptz[]) GROUP BY slot_start", [list]);
    const taken = new Map(rows.map((r) => [new Date(r.slot_start).getTime(), r.n]));
    res.json({
      night, capacity: slots.CAPACITY,
      slots: list.map((s) => {
        const left = Math.max(0, slots.CAPACITY - (taken.get(s.getTime()) || 0));
        return { start: s.toISOString(), left, past: s.getTime() <= now().getTime() };
      }),
    });
  }));

  // ---- reservations
  app.get('/api/reservations', requireAuth, wrap(async (req, res) => {
    const { rows } = await q(`${SELECT_RES} FROM reservations WHERE user_id=$1 ORDER BY slot_start DESC LIMIT 50`, [req.user.id]);
    res.json({ reservations: rows.map(view) });
  }));

  // take the per-slot lock, count, and run `write` — all inside one transaction so 3 is a hard cap
  async function withSlot(slotStart, excludeId, write) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      await c.query('SELECT pg_advisory_xact_lock($1)', [Math.floor(slotStart.getTime() / 1000)]);
      const { rows: [{ n }] } = await c.query(
        "SELECT count(*)::int AS n FROM reservations WHERE slot_start=$1 AND status='active' AND id<>$2", [slotStart, excludeId]);
      if (n >= slots.CAPACITY) fail(409, 'slot_full');
      const out = await write(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      if (e.code === '23505') throw new HttpError(409, 'already_booked_that_night');
      throw e;
    } finally { c.release(); }
  }

  const slotFromBody = (body) => {
    const r = slots.resolveSlot(body.slot, now());
    if (!r.ok) fail(400, r.error);
    return r;
  };

  app.post('/api/reservations', requireAuth, wrap(async (req, res) => {
    const r = slotFromBody(req.body);
    const { rows: [{ n }] } = await q("SELECT count(*)::int AS n FROM reservations WHERE user_id=$1 AND status='active' AND slot_start>$2", [req.user.id, now()]);
    if (n >= MAX_ACTIVE_FUTURE) fail(409, 'too_many_reservations');
    const row = await withSlot(r.slotStart, 0, async (c) =>
      (await c.query(`INSERT INTO reservations(user_id,slot_start,night) VALUES($1,$2,$3) RETURNING id, slot_start, to_char(night,'YYYY-MM-DD') AS night_str, status`,
        [req.user.id, r.slotStart, r.night])).rows[0]);
    res.status(201).json({ reservation: view(row) });
  }));

  const parseId = (s) => { if (!/^\d{1,15}$/.test(s)) fail(404, 'not_found'); return Number(s); };

  app.patch('/api/reservations/:id', requireAuth, wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const r = slotFromBody(req.body);
    const { rows: [cur] } = await q(`${SELECT_RES} FROM reservations WHERE id=$1 AND user_id=$2`, [id, req.user.id]);
    if (!cur) fail(404, 'not_found');
    if (cur.status !== 'active') fail(409, 'reservation_cancelled');
    if (new Date(cur.slot_start).getTime() <= now().getTime()) fail(409, 'reservation_in_past');
    if (new Date(cur.slot_start).getTime() === r.slotStart.getTime()) return res.json({ reservation: view(cur) });
    const row = await withSlot(r.slotStart, id, async (c) => {
      // re-check under the lock: it may have been cancelled meanwhile
      const upd = await c.query(
        `UPDATE reservations SET slot_start=$1, night=$2, updated_at=now() WHERE id=$3 AND user_id=$4 AND status='active'
         RETURNING id, slot_start, to_char(night,'YYYY-MM-DD') AS night_str, status`, [r.slotStart, r.night, id, req.user.id]);
      if (!upd.rows[0]) fail(409, 'reservation_cancelled');
      return upd.rows[0];
    });
    res.json({ reservation: view(row) });
  }));

  app.delete('/api/reservations/:id', requireAuth, wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const { rows: [cur] } = await q(`${SELECT_RES} FROM reservations WHERE id=$1 AND user_id=$2`, [id, req.user.id]);
    if (!cur) fail(404, 'not_found');
    if (cur.status === 'cancelled') return res.json({ reservation: view(cur) }); // idempotent
    if (new Date(cur.slot_start).getTime() <= now().getTime()) fail(409, 'reservation_in_past');
    const { rows: [row] } = await q(
      `UPDATE reservations SET status='cancelled', updated_at=now() WHERE id=$1 AND user_id=$2
       RETURNING id, slot_start, to_char(night,'YYYY-MM-DD') AS night_str, status`, [id, req.user.id]);
    res.json({ reservation: view(row) });
  }));

  // ---- admin (is_admin users only)
  const requireAdmin = [requireAuth, (req, res, next) => (req.user.is_admin ? next() : next(new HttpError(403, 'forbidden')))];
  const adminView = (r) => ({ ...view(r), user: { name: r.user_name, username: r.user_username } });
  const ADMIN_SELECT = `SELECT r.id, r.slot_start, to_char(r.night,'YYYY-MM-DD') AS night_str, r.status, u.name AS user_name, u.username AS user_username
                        FROM reservations r JOIN users u ON u.id=r.user_id`;

  app.get('/api/admin/reservations', requireAdmin, wrap(async (req, res) => {
    const where = [], vals = [];
    const add = (sql, v) => { vals.push(v); where.push(sql.replace('?', `$${vals.length}`)); };
    if (req.query.status === 'active' || req.query.status === 'cancelled') add('r.status = ?', req.query.status);
    if (req.query.when === 'upcoming') add('r.slot_start > ?', now());
    if (req.query.when === 'past') add('r.slot_start <= ?', now());
    if (req.query.night !== undefined) { if (!slots.parseNight(req.query.night)) fail(400, 'bad_night'); add('r.night = ?', req.query.night); }
    const { rows } = await q(`${ADMIN_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY r.slot_start ${req.query.when === 'past' ? 'DESC' : 'ASC'}, r.id LIMIT 500`, vals);
    res.json({ reservations: rows.map(adminView) });
  }));

  app.patch('/api/admin/reservations/:id', requireAdmin, wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const r = slotFromBody(req.body);
    const { rows: [cur] } = await q('SELECT status, slot_start FROM reservations WHERE id=$1', [id]);
    if (!cur) fail(404, 'not_found');
    if (cur.status !== 'active') fail(409, 'reservation_cancelled');
    if (new Date(cur.slot_start).getTime() <= now().getTime()) fail(409, 'reservation_in_past');
    if (new Date(cur.slot_start).getTime() !== r.slotStart.getTime()) {
      await withSlot(r.slotStart, id, async (c) => {
        const upd = await c.query("UPDATE reservations SET slot_start=$1, night=$2, updated_at=now() WHERE id=$3 AND status='active' RETURNING id", [r.slotStart, r.night, id]);
        if (!upd.rows[0]) fail(409, 'reservation_cancelled');
      });
    }
    const { rows: [row] } = await q(`${ADMIN_SELECT} WHERE r.id=$1`, [id]);
    res.json({ reservation: adminView(row) });
  }));

  app.delete('/api/admin/reservations/:id', requireAdmin, wrap(async (req, res) => {
    const { rowCount } = await q('DELETE FROM reservations WHERE id=$1', [parseId(req.params.id)]);
    if (!rowCount) fail(404, 'not_found');
    res.json({ ok: true });
  }));

  // admin: user management
  app.get('/api/admin/users', requireAdmin, wrap(async (req, res) => {
    const { rows } = await q(
      `SELECT u.id, u.username, u.name, u.is_admin, u.created_at,
              (SELECT count(*)::int FROM reservations r WHERE r.user_id=u.id AND r.status='active' AND r.slot_start>$1) AS upcoming
       FROM users u ORDER BY u.id LIMIT 1000`, [now()]);
    res.json({ users: rows.map((u) => ({ ...publicUser(u), createdAt: new Date(u.created_at).toISOString(), upcoming: u.upcoming })) });
  }));

  app.patch('/api/admin/users/:id', requireAdmin, wrap(async (req, res) => {
    const id = parseId(req.params.id), b = req.body, sets = [], vals = [];
    const { rows: [cur] } = await q('SELECT id FROM users WHERE id=$1', [id]);
    if (!cur) fail(404, 'not_found');
    if (b.name !== undefined) {
      const name = A.cleanName(b.name);
      if (!A.validName(name)) fail(400, 'invalid_name');
      vals.push(name); sets.push(`name=$${vals.length}`);
    }
    if (b.username !== undefined) {
      const username = A.normUser(b.username);
      if (!A.validUsername(username)) fail(400, 'invalid_username');
      vals.push(username); sets.push(`username=$${vals.length}`);
    }
    if (b.newPassword !== undefined) {
      if (!A.validPassword(b.newPassword)) fail(400, 'invalid_password');
      vals.push(await A.hashPassword(b.newPassword)); sets.push(`password_hash=$${vals.length}`);
    }
    if (b.isAdmin !== undefined) {
      if (typeof b.isAdmin !== 'boolean') fail(400, 'invalid_admin');
      if (b.isAdmin === false && id === Number(req.user.id)) fail(409, 'cannot_demote_self'); // there is always one admin left: you
      vals.push(b.isAdmin); sets.push(`is_admin=$${vals.length}`);
    }
    if (sets.length) {
      vals.push(id);
      try { await q(`UPDATE users SET ${sets.join(',')} WHERE id=$${vals.length}`, vals); }
      catch (e) { if (e.code === '23505') fail(409, 'username_taken'); throw e; }
      if (b.newPassword !== undefined) await q('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2', [id, id === Number(req.user.id) ? req.sessionHash : '']);
    }
    const { rows: [u] } = await q('SELECT id, username, name, is_admin, created_at FROM users WHERE id=$1', [id]);
    res.json({ user: publicUser(u) });
  }));

  app.delete('/api/admin/users/:id', requireAdmin, wrap(async (req, res) => {
    const id = parseId(req.params.id);
    if (id === Number(req.user.id)) fail(409, 'cannot_delete_self');
    const { rowCount } = await q('DELETE FROM users WHERE id=$1', [id]); // sessions and reservations cascade
    if (!rowCount) fail(404, 'not_found');
    res.json({ ok: true });
  }));

  app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof HttpError) return res.status(err.status).json({ error: err.code, ...err.extra });
    if (err.type === 'entity.parse.failed' || err.type === 'entity.too.large') return res.status(err.status || 400).json({ error: 'bad_request' });
    console.error(err);
    res.status(500).json({ error: 'internal' });
  });

  return app;
}

module.exports = { createApp };
