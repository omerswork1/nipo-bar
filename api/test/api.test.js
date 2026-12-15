// Integration tests: real Postgres, real HTTP. Skipped unless DATABASE_URL is set (compose / CI provide it).
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPool } = require('../src/db');
const { reset } = require('./helpers');
const { createApp } = require('../src/app');

const URL_ = process.env.DATABASE_URL;
const opts = { skip: !URL_ && 'DATABASE_URL not set' };

let pool, server, base, nowMs;
const T0 = Date.parse('2026-12-01T10:00:00Z'); // Tuesday
const SLOT = '2026-12-02T20:00:00.000Z';       // Wed 22:00 local
const SLOT2 = '2026-12-02T20:30:00.000Z';
const SLOT_THU = '2026-12-03T20:00:00.000Z';

// tiny cookie-jar client
function client() {
  let cookie = '';
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-nipo': '1', ...(cookie ? { cookie } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) {
      const [kv] = c.split(';');
      cookie = kv.endsWith('=') ? '' : kv;
    }
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, body: json, headers: res.headers };
  };
  return { call, get cookie() { return cookie; }, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b ?? {}),
    patch: (p, b) => call('PATCH', p, b), del: (p, b) => call('DELETE', p, b ?? {}) };
}

let seq = 0;
async function newUser(name = 'Dana') {
  const c = client(); const username = `u${++seq}-${Date.now()}@example.com`;
  const r = await c.post('/api/auth/register', { username, name, password: 'password123' });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  c.username = username; return c;
}
const book = (c, slot = SLOT) => c.post('/api/reservations', { slot });

test.before(async () => {
  if (!URL_) return;
  pool = createPool(URL_);
  const app = createApp({ pool, now: () => new Date(nowMs), registerLimit: 100000 });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { if (server) await new Promise((r) => server.close(r)); if (pool) await pool.end(); });
test.beforeEach(async () => { if (!URL_) return; nowMs = T0; await reset(pool); });

// ---------- auth
test('register -> session cookie is httpOnly, /me works, logout kills the session', opts, async () => {
  const c = client();
  const r = await c.post('/api/auth/register', { username: ' Dana@Example.com ', name: '  Dana  ', password: 'password123' });
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.user, { id: 1, username: 'dana@example.com', name: 'Dana', isAdmin: false, balance: 0 });
  const setCookie = r.headers.getSetCookie()[0];
  assert.match(setCookie, /HttpOnly/); assert.match(setCookie, /SameSite=Lax/);
  assert.equal((await c.get('/api/me')).status, 200);
  const old = c.cookie;
  assert.equal((await c.post('/api/auth/logout')).status, 200);
  const stale = await fetch(base + '/api/me', { headers: { cookie: old } });
  assert.equal(stale.status, 401);
  const { rows } = await pool.query('SELECT token_hash FROM sessions');
  assert.equal(rows.length, 0);
});

test('register validation and duplicates', opts, async () => {
  const c = client();
  const bad = async (body, code) => { const r = await c.post('/api/auth/register', body); assert.equal(r.status, code === 'username_taken' ? 409 : 400, JSON.stringify(body)); assert.equal(r.body.error, code); };
  await bad({ username: 'ab', name: 'A', password: 'password123' }, 'invalid_username');
  await bad({ username: 'has space', name: 'A', password: 'password123' }, 'invalid_username');
  await bad({ name: 'A', password: 'password123' }, 'invalid_username');
  await bad({ username: 'a@b.co', name: '   ', password: 'password123' }, 'invalid_name');
  await bad({ username: 'a@b.co', name: 'x'.repeat(81), password: 'password123' }, 'invalid_name');
  await bad({ username: 'a@b.co', name: 'A', password: 'short' }, 'invalid_password');
  await bad({ username: 'a@b.co', name: 'A', password: ['password123'] }, 'invalid_password');
  await bad({ username: { $ne: '' }, name: 'A', password: 'password123' }, 'invalid_username');
  assert.equal((await c.post('/api/auth/register', { username: 'a@b.co', name: 'A', password: 'password123' })).status, 201);
  await bad({ username: 'A@B.CO', name: 'B', password: 'password123' }, 'username_taken'); // case-insensitive
  assert.equal((await pool.query('SELECT count(*) n FROM users')).rows[0].n, 1);
});

test('hebrew and unicode names survive', opts, async () => {
  const c = client();
  const r = await c.post('/api/auth/register', { username: 'he@example.com', name: 'דנה כהן', password: 'password123' });
  assert.equal(r.body.user.name, 'דנה כהן');
});

test('login: wrong password and unknown username look identical; correct works; passwords are never stored plain', opts, async () => {
  const u = await newUser();
  const c = client();
  const a = await c.post('/api/auth/login', { username: u.username, password: 'wrongwrong' });
  const b = await c.post('/api/auth/login', { username: 'ghost@example.com', password: 'wrongwrong' });
  assert.equal(a.status, 401); assert.equal(b.status, 401); assert.deepEqual(a.body, b.body);
  assert.equal((await c.post('/api/auth/login', { username: u.username.toUpperCase(), password: 'password123' })).status, 200);
  assert.equal((await c.get('/api/me')).status, 200);
  assert.equal((await c.post('/api/auth/login', { username: u.username, password: 123 })).status, 401);
  assert.equal((await c.post('/api/auth/login', {})).status, 401);
  const { rows } = await pool.query('SELECT password_hash FROM users');
  assert.ok(rows.every((r) => r.password_hash.startsWith('scrypt$') && !r.password_hash.includes('password123')));
});

test('login is rate limited after 8 failures, even for the right password, and recovers', opts, async () => {
  const u = await newUser();
  const c = client();
  for (let i = 0; i < 8; i++) assert.equal((await c.post('/api/auth/login', { username: u.username, password: 'wrongwrong' })).status, 401);
  const blocked = await c.post('/api/auth/login', { username: u.username, password: 'password123' });
  assert.equal(blocked.status, 429); assert.ok(Number(blocked.headers.get('retry-after')) > 0);
  nowMs += 16 * 60 * 1000;
  assert.equal((await c.post('/api/auth/login', { username: u.username, password: 'password123' })).status, 200);
});

test('csrf: state-changing requests need the custom header; malformed bodies are 400', opts, async () => {
  const u = await newUser();
  const r = await fetch(base + '/api/reservations', { method: 'POST', headers: { 'content-type': 'application/json', cookie: u.cookie }, body: JSON.stringify({ slot: SLOT }) });
  assert.equal(r.status, 403);
  const form = await fetch(base + '/api/reservations', { method: 'POST', headers: { 'content-type': 'text/plain', cookie: u.cookie }, body: JSON.stringify({ slot: SLOT }) });
  assert.equal(form.status, 403);
  assert.equal((await u.call('POST', '/api/reservations', '{not json')).status, 400);
  assert.equal((await u.call('POST', '/api/auth/login', JSON.stringify({ x: 'y'.repeat(20000) }))).status, 413);
  assert.equal((await pool.query('SELECT count(*) n FROM reservations')).rows[0].n, 0);
});

test('protected routes need a valid, unexpired session', opts, async () => {
  const anon = client();
  for (const [m, p] of [['GET', '/api/me'], ['GET', '/api/reservations'], ['POST', '/api/reservations'], ['PATCH', '/api/reservations/1'], ['DELETE', '/api/reservations/1'], ['PATCH', '/api/me'], ['DELETE', '/api/me']])
    assert.equal((await anon.call(m, p, m === 'GET' ? undefined : {})).status, 401, `${m} ${p}`);
  const forged = await fetch(base + '/api/me', { headers: { cookie: `nipo_sid=${'a'.repeat(64)}` } });
  assert.equal(forged.status, 401);
  const u = await newUser();
  nowMs += 15 * 86400000; // sessions last 14 days
  assert.equal((await u.get('/api/me')).status, 401);
});

test('profile: rename, username change and password change need the current password', opts, async () => {
  const u = await newUser(); const other = await newUser('Other');
  assert.equal((await u.patch('/api/me', { name: ' New  Name ' })).body.user.name, 'New Name');
  assert.equal((await u.patch('/api/me', { name: '' })).status, 400);
  assert.equal((await u.patch('/api/me', { username: 'new@example.com' })).status, 403);
  assert.equal((await u.patch('/api/me', { username: 'new@example.com', currentPassword: 'wrong-wrong' })).status, 403);
  assert.equal((await u.patch('/api/me', { username: other.username, currentPassword: 'password123' })).body.error, 'username_taken');
  assert.equal((await u.patch('/api/me', { username: 'b d', currentPassword: 'password123' })).status, 400);
  assert.equal((await u.patch('/api/me', { username: 'NEW@example.com', currentPassword: 'password123' })).body.user.username, 'new@example.com');
  assert.equal((await u.patch('/api/me', { newPassword: 'short', currentPassword: 'password123' })).status, 400);

  const second = client(); // a second device
  assert.equal((await second.post('/api/auth/login', { username: 'new@example.com', password: 'password123' })).status, 200);
  assert.equal((await u.patch('/api/me', { newPassword: 'brandnew-pass', currentPassword: 'password123' })).status, 200);
  assert.equal((await u.get('/api/me')).status, 200);       // this session stays
  assert.equal((await second.get('/api/me')).status, 401);  // other sessions are revoked
  assert.equal((await client().post('/api/auth/login', { username: 'new@example.com', password: 'password123' })).status, 401);
  assert.equal((await client().post('/api/auth/login', { username: 'new@example.com', password: 'brandnew-pass' })).status, 200);
});

test('deleting an account needs the password and removes its reservations and sessions', opts, async () => {
  const u = await newUser(); await book(u);
  assert.equal((await u.del('/api/me', { password: 'nope-nope' })).status, 403);
  assert.equal((await u.del('/api/me', { password: 'password123' })).status, 200);
  assert.equal((await u.get('/api/me')).status, 401);
  for (const t of ['users', 'sessions', 'reservations']) assert.equal((await pool.query(`SELECT count(*) n FROM ${t}`)).rows[0].n, 0, t);
});

// ---------- availability
test('slots endpoint: counts, closed days, bad input, public access', opts, async () => {
  const anon = client();
  const r = await anon.get('/api/slots?night=2026-12-02');
  assert.equal(r.status, 200); assert.equal(r.body.slots.length, 8); assert.equal(r.body.capacity, 3);
  assert.ok(r.body.slots.every((s) => s.left === 3 && !s.past));
  const u = await newUser(); await book(u);
  assert.equal((await anon.get('/api/slots?night=2026-12-02')).body.slots[0].left, 2);
  assert.equal((await anon.get('/api/slots?night=2026-12-05')).status, 404);
  for (const n of ['', 'x', '2026-02-30', undefined]) assert.equal((await anon.get('/api/slots' + (n === undefined ? '' : `?night=${n}`))).status, 400, String(n));
  nowMs = Date.parse('2026-12-02T20:10:00Z'); // 22:10 local: the 22:00 slot is past
  const late = (await anon.get('/api/slots?night=2026-12-02')).body.slots;
  assert.equal(late[0].past, true); assert.equal(late[1].past, false);
  assert.ok((await anon.get('/api/nights')).body.nights.includes('2026-12-02'));
});

// ---------- reservations
test('create, list, and the reservation shape', opts, async () => {
  const u = await newUser();
  const r = await book(u);
  assert.equal(r.status, 201);
  assert.deepEqual(r.body.reservation, { id: 1, slot: SLOT, night: '2026-12-02', status: 'active', canModify: true });
  const list = await u.get('/api/reservations');
  assert.equal(list.body.reservations.length, 1);
  const other = await newUser();
  assert.equal((await other.get('/api/reservations')).body.reservations.length, 0); // not leaked
});

test('after-midnight slot belongs to the night that opened the evening before', opts, async () => {
  const u = await newUser();
  const r = await book(u, '2026-12-02T23:30:00.000Z'); // 01:30 Thursday local
  assert.equal(r.status, 201); assert.equal(r.body.reservation.night, '2026-12-02');
  assert.equal((await book(u, SLOT)).body.error, 'already_booked_that_night');
});

test('invalid slots are refused and nothing is written', opts, async () => {
  const u = await newUser();
  const cases = [[undefined, 'bad_slot'], [null, 'bad_slot'], [123, 'bad_slot'], ['garbage', 'bad_slot'], ['2026-12-02T20:00:00', 'bad_slot'],
    ['2026-12-02T20:15:00Z', 'not_a_slot'], ['2026-12-05T20:00:00Z', 'not_a_slot'], ['2026-11-30T20:00:00Z', 'slot_in_past'], ['2027-06-02T20:00:00Z', 'too_far']];
  for (const [slot, code] of cases) { const r = await u.post('/api/reservations', { slot }); assert.equal(r.status, 400, String(slot)); assert.equal(r.body.error, code, String(slot)); }
  assert.equal((await pool.query('SELECT count(*) n FROM reservations')).rows[0].n, 0);
});

test('capacity: the 4th person for a slot is refused; a cancellation frees the place', opts, async () => {
  const us = []; for (let i = 0; i < 4; i++) us.push(await newUser());
  for (let i = 0; i < 3; i++) assert.equal((await book(us[i])).status, 201);
  const full = await book(us[3]);
  assert.equal(full.status, 409); assert.equal(full.body.error, 'slot_full');
  assert.equal((await book(us[3], SLOT2)).status, 201); // the next slot is a different pool
});

test('capacity frees on cancel', opts, async () => {
  const us = []; for (let i = 0; i < 4; i++) us.push(await newUser());
  for (let i = 0; i < 3; i++) await book(us[i]);
  assert.equal((await book(us[3])).body.error, 'slot_full');
  await us[0].del('/api/reservations/1');
  assert.equal((await book(us[3])).status, 201);
  assert.equal((await pool.query("SELECT count(*) n FROM reservations WHERE status='active' AND slot_start=$1", [new Date(SLOT)])).rows[0].n, 3);
});

test('concurrency: 8 people racing for one slot -> exactly 3 win', opts, async () => {
  const us = []; for (let i = 0; i < 8; i++) us.push(await newUser());
  const results = await Promise.all(us.map((u) => book(u)));
  const won = results.filter((r) => r.status === 201).length;
  assert.equal(won, 3, results.map((r) => r.status).join());
  assert.ok(results.filter((r) => r.status !== 201).every((r) => r.status === 409 && r.body.error === 'slot_full'));
  assert.equal((await pool.query("SELECT count(*) n FROM reservations WHERE status='active'")).rows[0].n, 3);
});

test('concurrency: the same person double-clicking books once', opts, async () => {
  const u = await newUser();
  const rs = await Promise.all([book(u), book(u), book(u), book(u, SLOT2)]);
  assert.equal(rs.filter((r) => r.status === 201).length, 1);
  assert.ok(rs.filter((r) => r.status !== 201).every((r) => r.status === 409));
});

test('concurrency: racing moves into a slot with one place left admit only one', opts, async () => {
  const a = await newUser(), b = await newUser(), c = await newUser(), d = await newUser(), e = await newUser();
  await book(a); await book(b); // SLOT has 2/3
  await book(c, SLOT2); await book(d, SLOT2); await book(e, SLOT2);
  const moves = await Promise.all([c, d, e].map((u, i) => u.patch(`/api/reservations/${i + 3}`, { slot: SLOT })));
  assert.equal(moves.filter((r) => r.status === 200).length, 1, moves.map((r) => r.status).join());
  assert.equal((await pool.query("SELECT count(*) n FROM reservations WHERE status='active' AND slot_start=$1", [new Date(SLOT)])).rows[0].n, 3);
});

test('one active reservation per night; another night is fine; cancelled ones do not count', opts, async () => {
  const u = await newUser();
  assert.equal((await book(u)).status, 201);
  assert.equal((await book(u, SLOT2)).body.error, 'already_booked_that_night');
  assert.equal((await book(u, SLOT_THU)).status, 201);
  await u.del('/api/reservations/1');
  assert.equal((await book(u, SLOT2)).status, 201);
});

test('modify: move within the night, to another night, to a full slot (original kept), no-op', opts, async () => {
  const u = await newUser(); await book(u);
  const m = await u.patch('/api/reservations/1', { slot: SLOT2 });
  assert.equal(m.status, 200); assert.equal(m.body.reservation.slot, SLOT2);
  assert.equal((await u.patch('/api/reservations/1', { slot: SLOT2 })).status, 200); // same slot
  assert.equal((await u.patch('/api/reservations/1', { slot: SLOT_THU })).body.reservation.night, '2026-12-03');

  for (let i = 0; i < 3; i++) await book(await newUser(), SLOT); // fill Wed 22:00
  const full = await u.patch('/api/reservations/1', { slot: SLOT });
  assert.equal(full.status, 409); assert.equal(full.body.error, 'slot_full');
  assert.equal((await u.get('/api/reservations')).body.reservations[0].slot, SLOT_THU); // unchanged

  assert.equal((await u.patch('/api/reservations/1', { slot: 'junk' })).status, 400);
  assert.equal((await u.patch('/api/reservations/1', {})).status, 400);
});

test('modify into a night where you already have a booking is refused and nothing changes', opts, async () => {
  const u = await newUser(); await book(u); await book(u, SLOT_THU);
  const r = await u.patch('/api/reservations/2', { slot: SLOT2 });
  assert.equal(r.status, 409); assert.equal(r.body.error, 'already_booked_that_night');
  assert.equal((await u.get('/api/reservations')).body.reservations.find((x) => x.id === 2).slot, SLOT_THU);
});

test("nobody can read, move or cancel someone else's reservation", opts, async () => {
  const a = await newUser(), b = await newUser(); await book(a);
  assert.equal((await b.patch('/api/reservations/1', { slot: SLOT2 })).status, 404);
  assert.equal((await b.del('/api/reservations/1')).status, 404);
  assert.equal((await a.get('/api/reservations')).body.reservations[0].status, 'active');
  assert.equal((await a.get('/api/reservations')).body.reservations[0].slot, SLOT);
});

test('bad ids', opts, async () => {
  const u = await newUser();
  for (const id of ['abc', '-1', '1.5', '99999999999999999999', '0', '999']) {
    assert.equal((await u.del(`/api/reservations/${id}`)).status, 404, id);
    assert.equal((await u.patch(`/api/reservations/${id}`, { slot: SLOT })).status, 404, id);
  }
});

test('cancel: idempotent, cannot modify afterwards, past reservations are frozen', opts, async () => {
  const u = await newUser(); await book(u);
  const c1 = await u.del('/api/reservations/1');
  assert.equal(c1.status, 200); assert.equal(c1.body.reservation.status, 'cancelled'); assert.equal(c1.body.reservation.canModify, false);
  assert.equal((await u.del('/api/reservations/1')).status, 200);
  assert.equal((await u.patch('/api/reservations/1', { slot: SLOT2 })).body.error, 'reservation_cancelled');

  await book(u, SLOT_THU);
  nowMs = Date.parse('2026-12-03T20:00:00Z'); // the night has started
  assert.equal((await u.del('/api/reservations/2')).body.error, 'reservation_in_past');
  assert.equal((await u.patch('/api/reservations/2', { slot: '2026-12-03T20:30:00Z' })).body.error, 'reservation_in_past');
  const mine = (await u.get('/api/reservations')).body.reservations.find((r) => r.id === 2);
  assert.equal(mine.status, 'active'); assert.equal(mine.canModify, false);
});

test('database constraints hold even if the API is bypassed', opts, async () => {
  const u = await newUser();
  await pool.query("INSERT INTO reservations(user_id,slot_start,night) VALUES(1,$1,'2026-12-02')", [new Date(SLOT)]);
  await assert.rejects(pool.query("INSERT INTO reservations(user_id,slot_start,night) VALUES(1,$1,'2026-12-02')", [new Date(SLOT2)]), { code: 'ER_DUP_ENTRY' });
  await assert.rejects(pool.query("INSERT INTO reservations(user_id,slot_start,night,status) VALUES(1,$1,'2026-12-03','weird')", [new Date(SLOT_THU)]), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
  await assert.rejects(pool.query("INSERT INTO users(username,name,password_hash) VALUES('Upper@X.com','x','h')"), { code: 'ER_CHECK_CONSTRAINT_VIOLATED' });
});

test('health and unknown routes', opts, async () => {
  const c = client();
  assert.equal((await c.get('/api/health')).status, 200);
  assert.equal((await c.get('/api/livez')).status, 200);
  assert.equal((await c.get('/api/nope')).status, 404);
  assert.equal((await c.get('/api/me')).headers.get('cache-control'), 'no-store');
  assert.equal((await c.get('/api/me')).headers.get('x-powered-by'), null);
});

test('registration is rate limited per IP', opts, async () => {
  const app = createApp({ pool, now: () => new Date(nowMs), registerLimit: 3 });
  const srv = await new Promise((r) => { const s = app.listen(0, () => r(s)); });
  try {
    const b = `http://127.0.0.1:${srv.address().port}`;
    const reg = (i) => fetch(b + '/api/auth/register', { method: 'POST', headers: { 'content-type': 'application/json', 'x-nipo': '1' }, body: JSON.stringify({ username: `r${i}@example.com`, name: 'R', password: 'password123' }) });
    for (let i = 0; i < 3; i++) assert.equal((await reg(i)).status, 201);
    const r = await reg(9);
    assert.equal(r.status, 429); assert.ok(Number(r.headers.get('retry-after')) > 0);
  } finally { await new Promise((r) => srv.close(r)); }
});

// ---------- admin
async function newAdmin() {
  const a = await newUser('Boss');
  await pool.query('UPDATE users SET is_admin=true WHERE username=$1', [a.username]);
  return a;
}

test('admin routes: anonymous 401, regular user 403, nothing changes', opts, async () => {
  const u = await newUser(); await book(u);
  for (const [m, p] of [['GET', '/api/admin/reservations'], ['PATCH', '/api/admin/reservations/1'], ['DELETE', '/api/admin/reservations/1']]) {
    assert.equal((await client().call(m, p, m === 'GET' ? undefined : { slot: SLOT2 })).status, 401, `anon ${m}`);
    const r = await u.call(m, p, m === 'GET' ? undefined : { slot: SLOT2 });
    assert.equal(r.status, 403, `user ${m}`); assert.equal(r.body.error, 'forbidden');
  }
  assert.equal((await u.get('/api/me')).body.user.isAdmin, false);
  assert.equal((await pool.query('SELECT slot_start FROM reservations')).rows.length, 1);
});

test('admin sees everyone\'s reservations with filters, can move and delete', opts, async () => {
  const a = await newAdmin(), u1 = await newUser('One'), u2 = await newUser('Two');
  await book(u1); await book(u2, SLOT2); await book(u2, SLOT_THU);
  await u2.del('/api/reservations/3'); // cancelled
  assert.equal((await a.get('/api/me')).body.user.isAdmin, true);
  const all = (await a.get('/api/admin/reservations')).body.reservations;
  assert.equal(all.length, 3);
  assert.deepEqual(all[0].user, { name: 'One', username: u1.username });
  assert.equal((await a.get('/api/admin/reservations?status=cancelled')).body.reservations.length, 1);
  assert.equal((await a.get('/api/admin/reservations?night=2026-12-02')).body.reservations.length, 2);
  assert.equal((await a.get('/api/admin/reservations?night=junk')).status, 400);
  nowMs = Date.parse('2026-12-02T20:10:00Z'); // first slot has started
  assert.equal((await a.get('/api/admin/reservations?when=past')).body.reservations.length, 1);
  assert.equal((await a.get('/api/admin/reservations?when=upcoming')).body.reservations.length, 2);
  nowMs = T0;

  const moved = await a.patch('/api/admin/reservations/1', { slot: '2026-12-02T21:00:00.000Z' });
  assert.equal(moved.status, 200); assert.equal(moved.body.reservation.slot, '2026-12-02T21:00:00.000Z'); assert.equal(moved.body.reservation.user.name, 'One');
  assert.equal((await u1.get('/api/reservations')).body.reservations[0].slot, '2026-12-02T21:00:00.000Z'); // the user sees the change
  assert.equal((await a.patch('/api/admin/reservations/1', { slot: 'junk' })).status, 400);
  assert.equal((await a.patch('/api/admin/reservations/3', { slot: SLOT })).body.error, 'reservation_cancelled');
  assert.equal((await a.patch('/api/admin/reservations/999', { slot: SLOT })).status, 404);

  assert.equal((await a.del('/api/admin/reservations/1')).status, 200);
  assert.equal((await a.del('/api/admin/reservations/1')).status, 404);
  assert.equal((await u1.get('/api/reservations')).body.reservations.length, 0);
});

test('admin moves still respect capacity and the one-per-night rule', opts, async () => {
  const a = await newAdmin(), us = []; for (let i = 0; i < 4; i++) us.push(await newUser());
  for (let i = 0; i < 3; i++) await book(us[i]);          // SLOT full (ids 1-3)
  await book(us[3], SLOT_THU);                             // id 4
  const full = await a.patch('/api/admin/reservations/4', { slot: SLOT });
  assert.equal(full.status, 409); assert.equal(full.body.error, 'slot_full');
  await book(us[0], SLOT_THU);                             // us[0] now has Wed (1) and Thu (5)
  const dup = await a.patch('/api/admin/reservations/5', { slot: '2026-12-02T21:30:00.000Z' });
  assert.equal(dup.body.error, 'already_booked_that_night');
});

test('ensureAdmin creates, promotes and refreshes the password', opts, async () => {
  const { ensureAdmin } = require('../src/admin');
  await ensureAdmin(pool, 'Boss@Example.com', 'first-pass-1');
  const c = client();
  assert.equal((await c.post('/api/auth/login', { username: 'boss@example.com', password: 'first-pass-1' })).body.user.isAdmin, true);
  await ensureAdmin(pool, 'boss@example.com', 'second-pass-2');
  assert.equal((await client().post('/api/auth/login', { username: 'boss@example.com', password: 'first-pass-1' })).status, 401);
  assert.equal((await client().post('/api/auth/login', { username: 'boss@example.com', password: 'second-pass-2' })).status, 200);
  const reg = await newUser(); await ensureAdmin(pool, reg.username, 'promoted-pass-3');
  assert.equal((await pool.query('SELECT is_admin FROM users WHERE username=$1', [reg.username])).rows[0].is_admin, 1);
  await assert.rejects(ensureAdmin(pool, 'bad', 'short'));
});
