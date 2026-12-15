const express = require('express');
const slots = require('./slots');
const A = require('./auth');
const crypto = require('crypto');

const COOKIE = 'nipo_sid';
const SESSION_DAYS = 14;
const MAX_ACTIVE_FUTURE = 10; // sanity cap per user (one per night anyway)
const WALLET_MAX = 1000;       // fake money: top-ups stop at this balance
const MAX_TICKETS_PER_SHOW = 4;
const DUP = 'ER_DUP_ENTRY';    // MySQL: a unique index was violated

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
      'SELECT u.id,u.username,u.name,u.is_admin,u.balance FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=$1 AND s.expires_at>$2', [hash, now()]);
    if (!rows[0]) { clearCookie(res); fail(401, 'unauthenticated'); }
    req.user = rows[0]; req.sessionHash = hash;
    next();
  });

  const publicUser = (u) => ({ id: Number(u.id), username: u.username, name: u.name, isAdmin: !!u.is_admin, balance: Number(u.balance || 0) });
  const view = (r) => ({
    id: Number(r.id), slot: new Date(r.slot_start).toISOString(), night: r.night_str || r.night,
    status: r.status, canModify: r.status === 'active' && new Date(r.slot_start).getTime() > now().getTime(),
  });
  const SELECT_RES = "SELECT id, slot_start, DATE_FORMAT(night,'%Y-%m-%d') AS night_str, status";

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
      const ins = await q('INSERT INTO users(username,name,password_hash) VALUES($1,$2,$3)', [username, name, hash]);
      user = { id: ins.insertId, username, name, balance: 0, is_admin: 0 };
    } catch (e) { if (e.code === DUP) fail(409, 'username_taken'); throw e; }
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
    const { rows: [u] } = await q('SELECT id,username,name,password_hash,is_admin,balance FROM users WHERE username=$1', [username]);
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
    try { await q(`UPDATE users SET ${sets.join(',')} WHERE id=$${vals.length}`, vals); }
    catch (e) { if (e.code === DUP) fail(409, 'username_taken'); throw e; }
    const { rows: [user] } = await q('SELECT id,username,name,is_admin,balance FROM users WHERE id=$1', [req.user.id]);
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
      "SELECT slot_start, count(*) AS n FROM reservations WHERE status='active' AND slot_start IN ($1) GROUP BY slot_start", [list]);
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

  // take the per-slot lock, count, and run `write` — all inside one transaction so 3 is a hard cap.
  // The lock is a MySQL named lock: held by this connection from before BEGIN until after COMMIT.
  async function withSlot(slotStart, excludeId, write) {
    const c = await pool.connect();
    const lock = `nipo:slot:${Math.floor(slotStart.getTime() / 1000)}`;
    let locked = false;
    try {
      const { rows: [g] } = await c.query('SELECT GET_LOCK($1, 10) AS ok', [lock]);
      if (g.ok !== 1) fail(503, 'busy');
      locked = true;
      await c.query('BEGIN');
      const { rows: [{ n }] } = await c.query(
        "SELECT count(*) AS n FROM reservations WHERE slot_start=$1 AND status='active' AND id<>$2", [slotStart, excludeId]);
      if (n >= slots.CAPACITY) fail(409, 'slot_full');
      const out = await write(c);
      await c.query('COMMIT');
      return out;
    } catch (e) {
      await c.query('ROLLBACK').catch(() => {});
      if (e.code === DUP) throw new HttpError(409, 'already_booked_that_night');
      throw e;
    } finally {
      if (locked) await c.query('SELECT RELEASE_LOCK($1)', [lock]).catch(() => {});
      c.release();
    }
  }

  const slotFromBody = (body) => {
    const r = slots.resolveSlot(body.slot, now());
    if (!r.ok) fail(400, r.error);
    return r;
  };

  app.post('/api/reservations', requireAuth, wrap(async (req, res) => {
    const r = slotFromBody(req.body);
    const { rows: [{ n }] } = await q("SELECT count(*) AS n FROM reservations WHERE user_id=$1 AND status='active' AND slot_start>$2", [req.user.id, now()]);
    if (n >= MAX_ACTIVE_FUTURE) fail(409, 'too_many_reservations');
    const row = await withSlot(r.slotStart, 0, async (c) => {
      const ins = await c.query('INSERT INTO reservations(user_id,slot_start,night) VALUES($1,$2,$3)', [req.user.id, r.slotStart, r.night]);
      return (await c.query(`${SELECT_RES} FROM reservations WHERE id=$1`, [ins.insertId])).rows[0];
    });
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
        `UPDATE reservations SET slot_start=$1, night=$2, updated_at=now(3) WHERE id=$3 AND user_id=$4 AND status='active'`, [r.slotStart, r.night, id, req.user.id]);
      if (!upd.rowCount) fail(409, 'reservation_cancelled');
      return (await c.query(`${SELECT_RES} FROM reservations WHERE id=$1`, [id])).rows[0];
    });
    res.json({ reservation: view(row) });
  }));

  app.delete('/api/reservations/:id', requireAuth, wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const { rows: [cur] } = await q(`${SELECT_RES} FROM reservations WHERE id=$1 AND user_id=$2`, [id, req.user.id]);
    if (!cur) fail(404, 'not_found');
    if (cur.status === 'cancelled') return res.json({ reservation: view(cur) }); // idempotent
    if (new Date(cur.slot_start).getTime() <= now().getTime()) fail(409, 'reservation_in_past');
    await q("UPDATE reservations SET status='cancelled', updated_at=now(3) WHERE id=$1 AND user_id=$2", [id, req.user.id]);
    const { rows: [row] } = await q(`${SELECT_RES} FROM reservations WHERE id=$1`, [id]);
    res.json({ reservation: view(row) });
  }));

  // ---- wallet (fake money), shows and tickets
  async function tx(fn) {
    const c = await pool.connect();
    try { await c.query('BEGIN'); const out = await fn(c); await c.query('COMMIT'); return out; }
    catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
    finally { c.release(); }
  }
  const showView = (s, taken) => ({
    id: Number(s.id), slug: s.slug, title: { he: s.title_he, en: s.title_en }, blurb: { he: s.blurb_he, en: s.blurb_en },
    glyph: s.glyph, hue: s.hue, price: s.price, capacity: s.capacity, startsAt: new Date(s.starts_at).toISOString(),
    ...(taken === undefined ? {} : { left: Math.max(0, s.capacity - taken) }),
  });
  const ticketView = (t) => ({
    id: Number(t.id), code: t.code, price: t.price, boughtAt: new Date(t.created_at).toISOString(),
    canSell: new Date(t.starts_at).getTime() > now().getTime(),
    show: showView({ id: t.show_id, slug: t.slug, title_he: t.title_he, title_en: t.title_en, blurb_he: t.blurb_he, blurb_en: t.blurb_en,
      glyph: t.glyph, hue: t.hue, price: t.show_price, capacity: t.capacity, starts_at: t.starts_at }),
  });
  const TICKET_SELECT = `SELECT t.id, t.code, t.price, t.created_at, s.id AS show_id, s.slug, s.title_he, s.title_en, s.blurb_he, s.blurb_en,
                                s.glyph, s.hue, s.price AS show_price, s.capacity, s.starts_at
                         FROM tickets t JOIN shows s ON s.id=t.show_id`;
  const newCode = () => {
    const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', b = crypto.randomBytes(8);
    const c = Array.from(b, (x) => a[x % a.length]).join('');
    return `NP-${c.slice(0, 4)}-${c.slice(4)}`;
  };

  // top up with a click; the balance can never go above WALLET_MAX
  app.post('/api/wallet/topup', requireAuth, wrap(async (req, res) => {
    const amount = req.body.amount;
    if (!Number.isInteger(amount) || amount < 1 || amount > WALLET_MAX) fail(400, 'invalid_amount');
    const upd = await q('UPDATE users SET balance=balance+$1 WHERE id=$2 AND balance+$1<=$3', [amount, req.user.id, WALLET_MAX]);
    const { rows: [cur] } = await q('SELECT balance FROM users WHERE id=$1', [req.user.id]);
    if (!upd.rowCount) fail(409, 'wallet_limit', { max: WALLET_MAX, balance: cur.balance });
    res.json({ balance: cur.balance, max: WALLET_MAX });
  }));

  app.get('/api/shows', wrap(async (req, res) => {
    const { rows } = await q(
      `SELECT s.*, (SELECT count(*) FROM tickets t WHERE t.show_id=s.id AND t.status='valid') AS taken
       FROM shows s WHERE s.starts_at>$1 ORDER BY s.starts_at, s.id`, [now()]);
    res.json({ shows: rows.map((s) => showView(s, s.taken)), maxPerShow: MAX_TICKETS_PER_SHOW, walletMax: WALLET_MAX });
  }));

  app.post('/api/shows/:id/tickets', requireAuth, wrap(async (req, res) => {
    const id = parseId(req.params.id);
    const qty = req.body.quantity === undefined ? 1 : req.body.quantity;
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_TICKETS_PER_SHOW) fail(400, 'invalid_quantity', { max: MAX_TICKETS_PER_SHOW });
    const out = await tx(async (c) => {
      // lock order is always user, then show (or tickets), so concurrent buys and sell-backs cannot deadlock
      const { rows: [u] } = await c.query('SELECT balance FROM users WHERE id=$1 FOR UPDATE', [req.user.id]);
      if (!u) fail(401, 'unauthenticated');
      const { rows: [s] } = await c.query('SELECT * FROM shows WHERE id=$1 FOR UPDATE', [id]);
      if (!s) fail(404, 'not_found');
      if (new Date(s.starts_at).getTime() <= now().getTime()) fail(409, 'show_over');
      const { rows: [k] } = await c.query(
        "SELECT count(*) AS total, count(CASE WHEN user_id=$2 THEN 1 END) AS mine FROM tickets WHERE show_id=$1 AND status='valid'", [id, req.user.id]);
      const left = s.capacity - k.total;
      if (left <= 0) fail(409, 'sold_out');
      if (qty > left) fail(409, 'not_enough_seats', { left });
      if (k.mine + qty > MAX_TICKETS_PER_SHOW) fail(409, 'ticket_limit', { max: MAX_TICKETS_PER_SHOW, mine: k.mine });
      const cost = s.price * qty;
      if (u.balance < cost) fail(409, 'insufficient_funds', { balance: u.balance, price: cost });
      const ids = [];
      for (let n = 0; n < qty; n++) {
        let ticketId = null;
        for (let i = 0; i < 5 && !ticketId; i++) { // a code collision is a duplicate key: try another code
          try { ticketId = (await c.query('INSERT INTO tickets(code,user_id,show_id,price) VALUES($1,$2,$3,$4)', [newCode(), req.user.id, id, s.price])).insertId; }
          catch (e) { if (e.code !== DUP) throw e; }
        }
        if (!ticketId) fail(500, 'internal');
        ids.push(ticketId);
      }
      await c.query('UPDATE users SET balance=balance-$1 WHERE id=$2', [cost, req.user.id]);
      const balance = u.balance - cost; // the row is locked, so this is exact
      const { rows } = await c.query(`${TICKET_SELECT} WHERE t.id IN ($1) ORDER BY t.id`, [ids]);
      const tickets = rows.map(ticketView);
      return { ticket: tickets[0], tickets, balance };
    });
    res.status(201).json(out);
  }));

  app.get('/api/tickets', requireAuth, wrap(async (req, res) => {
    const { rows } = await q(`${TICKET_SELECT} WHERE t.user_id=$1 AND t.status='valid' ORDER BY s.starts_at, t.id LIMIT 200`, [req.user.id]);
    res.json({ tickets: rows.map(ticketView) });
  }));

  // sell back: full refund of what was paid, until the show starts. All the given tickets are sold or none are.
  async function sellTickets(userId, ids) {
    return tx(async (c) => {
      const { rows: [u] } = await c.query('SELECT balance FROM users WHERE id=$1 FOR UPDATE', [userId]);
      if (!u) fail(401, 'unauthenticated');
      const { rows } = await c.query('SELECT id, price, status, show_id FROM tickets WHERE id IN ($1) AND user_id=$2 ORDER BY id FOR UPDATE', [ids, userId]);
      if (rows.length !== ids.length) fail(404, 'not_found');
      if (rows.some((t) => t.status !== 'valid')) fail(409, 'already_sold');
      const { rows: shows } = await c.query('SELECT starts_at FROM shows WHERE id IN ($1)', [[...new Set(rows.map((t) => t.show_id))]]);
      if (shows.some((s) => new Date(s.starts_at).getTime() <= now().getTime())) fail(409, 'show_started');
      await c.query("UPDATE tickets SET status='sold', sold_at=now(3) WHERE id IN ($1)", [ids]);
      const refunded = rows.reduce((sum, t) => sum + t.price, 0);
      await c.query('UPDATE users SET balance=balance+$1 WHERE id=$2', [refunded, userId]);
      return { sold: rows.length, refunded, balance: u.balance + refunded };
    });
  }

  app.delete('/api/tickets/:id', requireAuth, wrap(async (req, res) => {
    res.json(await sellTickets(req.user.id, [parseId(req.params.id)]));
  }));

  app.post('/api/tickets/sell', requireAuth, wrap(async (req, res) => {
    const ids = req.body.ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 50 || new Set(ids).size !== ids.length
        || !ids.every((x) => Number.isSafeInteger(x) && x > 0)) fail(400, 'invalid_ids');
    res.json(await sellTickets(req.user.id, ids));
  }));

  // ---- admin (is_admin users only)
  const requireAdmin = [requireAuth, (req, res, next) => (req.user.is_admin ? next() : next(new HttpError(403, 'forbidden')))];
  const adminView = (r) => ({ ...view(r), user: { name: r.user_name, username: r.user_username } });
  const ADMIN_SELECT = `SELECT r.id, r.slot_start, DATE_FORMAT(r.night,'%Y-%m-%d') AS night_str, r.status, u.name AS user_name, u.username AS user_username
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
        const upd = await c.query("UPDATE reservations SET slot_start=$1, night=$2, updated_at=now(3) WHERE id=$3 AND status='active'", [r.slotStart, r.night, id]);
        if (!upd.rowCount) fail(409, 'reservation_cancelled');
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
      `SELECT u.id, u.username, u.name, u.is_admin, u.balance, u.created_at,
              (SELECT count(*) FROM reservations r WHERE r.user_id=u.id AND r.status='active' AND r.slot_start>$1) AS upcoming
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
      catch (e) { if (e.code === DUP) fail(409, 'username_taken'); throw e; }
      if (b.newPassword !== undefined) await q('DELETE FROM sessions WHERE user_id=$1 AND token_hash<>$2', [id, id === Number(req.user.id) ? req.sessionHash : '']);
    }
    const { rows: [u] } = await q('SELECT id, username, name, is_admin, balance, created_at FROM users WHERE id=$1', [id]);
    res.json({ user: publicUser(u) });
  }));

  // admin: tickets
  app.get('/api/admin/tickets', requireAdmin, wrap(async (req, res) => {
    const where = [], vals = [];
    const add = (sql, v) => { vals.push(v); where.push(sql.replace('?', `$${vals.length}`)); };
    if (['valid', 'sold', 'cancelled'].includes(req.query.status)) add('t.status = ?', req.query.status);
    if (req.query.show !== undefined) add('t.show_id = ?', parseId(String(req.query.show)));
    const like = (v) => `%${String(v).trim().slice(0, 80).replace(/[\\%_]/g, '\\$&')}%`;
    if (typeof req.query.user === 'string' && req.query.user.trim()) {
      vals.push(like(req.query.user)); where.push(`(u.name LIKE $${vals.length} OR u.username COLLATE utf8mb4_unicode_ci LIKE $${vals.length})`);
    }
    if (typeof req.query.title === 'string' && req.query.title.trim()) {
      vals.push(like(req.query.title)); where.push(`(s.title_he LIKE $${vals.length} OR s.title_en LIKE $${vals.length})`);
    }
    const { rows } = await q(
      `SELECT t.id, t.code, t.price, t.status, t.created_at, u.name AS user_name, u.username AS user_username,
              s.id AS show_id, s.title_he, s.title_en, s.starts_at
       FROM tickets t JOIN users u ON u.id=t.user_id JOIN shows s ON s.id=t.show_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.starts_at, t.id LIMIT 500`, vals);
    const { rows: shows } = await q('SELECT id, title_he, title_en, starts_at FROM shows ORDER BY starts_at, id');
    res.json({
      tickets: rows.map((t) => ({
        id: Number(t.id), code: t.code, price: t.price, status: t.status, boughtAt: new Date(t.created_at).toISOString(),
        user: { name: t.user_name, username: t.user_username },
        show: { id: Number(t.show_id), title: { he: t.title_he, en: t.title_en }, startsAt: new Date(t.starts_at).toISOString() },
      })),
      shows: shows.map((s) => ({ id: Number(s.id), title: { he: s.title_he, en: s.title_en }, startsAt: new Date(s.starts_at).toISOString() })),
    });
  }));

  // cancel tickets and refund their buyers (allowed even after the show started). All of them or none.
  async function refundTickets(ids) {
    return tx(async (c) => {
      const { rows: owners } = await c.query('SELECT DISTINCT user_id FROM tickets WHERE id IN ($1) ORDER BY user_id', [ids]);
      for (const o of owners) await c.query('SELECT 1 FROM users WHERE id=$1 FOR UPDATE', [o.user_id]); // users in id order, then tickets
      const { rows } = await c.query('SELECT id, user_id, price, status FROM tickets WHERE id IN ($1) ORDER BY id FOR UPDATE', [ids]);
      if (rows.length !== ids.length) fail(404, 'not_found');
      if (rows.some((t) => t.status !== 'valid')) fail(409, 'already_sold');
      await c.query("UPDATE tickets SET status='cancelled', sold_at=now(3) WHERE id IN ($1)", [ids]);
      const perUser = new Map();
      for (const t of rows) perUser.set(t.user_id, (perUser.get(t.user_id) || 0) + t.price);
      for (const [uid, sum] of perUser) await c.query('UPDATE users SET balance=balance+$1 WHERE id=$2', [sum, uid]);
      return { ok: true, cancelled: rows.length, refunded: rows.reduce((n, t) => n + t.price, 0) };
    });
  }

  app.delete('/api/admin/tickets/:id', requireAdmin, wrap(async (req, res) => {
    res.json(await refundTickets([parseId(req.params.id)]));
  }));

  app.post('/api/admin/tickets/refund', requireAdmin, wrap(async (req, res) => {
    const ids = req.body.ids;
    if (!Array.isArray(ids) || ids.length < 1 || ids.length > 200 || new Set(ids).size !== ids.length
        || !ids.every((x) => Number.isSafeInteger(x) && x > 0)) fail(400, 'invalid_ids');
    res.json(await refundTickets(ids));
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
