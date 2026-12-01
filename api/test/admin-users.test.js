// Admin user management. Real Postgres + HTTP; skipped without DATABASE_URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { createApp } = require('../src/app');

const URL_ = process.env.DATABASE_URL;
const opts = { skip: !URL_ && 'DATABASE_URL not set' };
const T0 = Date.parse('2026-12-01T10:00:00Z');
const SLOT = '2026-12-02T20:00:00.000Z';
let pool, server, base;

function client() {
  let cookie = '';
  const call = async (method, path, body) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'content-type': 'application/json', 'x-nipo': '1', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); cookie = kv.endsWith('=') ? '' : kv; }
    let json = null; try { json = await res.json(); } catch {}
    return { status: res.status, body: json };
  };
  return { call, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b ?? {}), patch: (p, b) => call('PATCH', p, b), del: (p) => call('DELETE', p, {}) };
}

let seq = 0;
async function newUser(name = 'Dana') {
  const c = client(); const username = `u${++seq}_${Date.now()}`;
  const r = await c.post('/api/auth/register', { username, name, password: 'password123' });
  assert.equal(r.status, 201);
  c.username = username; c.id = r.body.user.id; return c;
}
async function newAdmin() { const a = await newUser('Boss'); await pool.query('UPDATE users SET is_admin=true WHERE id=$1', [a.id]); return a; }

test.before(async () => {
  if (!URL_) return;
  pool = new Pool({ connectionString: URL_ });
  const app = createApp({ pool, now: () => new Date(T0), registerLimit: 100000 });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => { if (server) await new Promise((r) => server.close(r)); if (pool) await pool.end(); });
test.beforeEach(async () => { if (URL_) await pool.query('TRUNCATE users, sessions, reservations RESTART IDENTITY CASCADE'); });

test('user management is admin only', opts, async () => {
  const u = await newUser();
  for (const [m, p, b] of [['GET', '/api/admin/users'], ['PATCH', `/api/admin/users/${u.id}`, { name: 'x' }], ['DELETE', `/api/admin/users/${u.id}`]]) {
    assert.equal((await client().call(m, p, b)).status, 401, `anon ${m}`);
    const r = await u.call(m, p, b); assert.equal(r.status, 403, `user ${m}`); assert.equal(r.body.error, 'forbidden');
  }
  assert.equal((await pool.query('SELECT count(*)::int n FROM users')).rows[0].n, 1);
  assert.equal((await pool.query('SELECT name FROM users')).rows[0].name, 'Dana');
});

test('list shows everyone with role and upcoming booking count, never password data', opts, async () => {
  const a = await newAdmin(), u = await newUser('Guest');
  await u.post('/api/reservations', { slot: SLOT });
  const list = (await a.get('/api/admin/users')).body.users;
  assert.equal(list.length, 2);
  const guest = list.find((x) => x.username === u.username);
  assert.equal(guest.upcoming, 1); assert.equal(guest.isAdmin, false); assert.match(guest.createdAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(list.find((x) => x.username === a.username).isAdmin, true);
  assert.ok(list.every((x) => !('password_hash' in x) && !('passwordHash' in x)));
});

test('edit name, username and role; invalid input and conflicts are refused', opts, async () => {
  const a = await newAdmin(), u = await newUser('Old Name'), other = await newUser('Other');
  const r = await a.patch(`/api/admin/users/${u.id}`, { name: '  New   Name ', username: 'NewUser', isAdmin: true });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.user, { id: u.id, username: 'newuser', name: 'New Name', isAdmin: true, balance: 0 });
  assert.equal((await u.get('/api/me')).body.user.isAdmin, true); // the user's existing session sees the new role
  const bad = async (body, status, code) => { const x = await a.patch(`/api/admin/users/${other.id}`, body); assert.equal(x.status, status, JSON.stringify(body)); assert.equal(x.body.error, code); };
  await bad({ name: '' }, 400, 'invalid_name');
  await bad({ username: 'a b' }, 400, 'invalid_username');
  await bad({ newPassword: 'short' }, 400, 'invalid_password');
  await bad({ isAdmin: 'yes' }, 400, 'invalid_admin');
  await bad({ username: 'newuser' }, 409, 'username_taken');
  assert.equal((await a.patch('/api/admin/users/999', { name: 'x' })).status, 404);
  assert.equal((await a.patch('/api/admin/users/abc', { name: 'x' })).status, 404);
  assert.equal((await a.patch(`/api/admin/users/${other.id}`, {})).status, 200); // empty edit is a no-op
});

test('password reset works and signs that user out everywhere', opts, async () => {
  const a = await newAdmin(), u = await newUser();
  const second = client(); await second.post('/api/auth/login', { username: u.username, password: 'password123' });
  assert.equal((await a.patch(`/api/admin/users/${u.id}`, { newPassword: 'brand-new-pass' })).status, 200);
  assert.equal((await u.get('/api/me')).status, 401);
  assert.equal((await second.get('/api/me')).status, 401);
  assert.equal((await client().post('/api/auth/login', { username: u.username, password: 'password123' })).status, 401);
  assert.equal((await client().post('/api/auth/login', { username: u.username, password: 'brand-new-pass' })).status, 200);
});

test('an admin cannot demote or delete themselves, but can reset their own password and stay signed in', opts, async () => {
  const a = await newAdmin();
  assert.equal((await a.patch(`/api/admin/users/${a.id}`, { isAdmin: false })).body.error, 'cannot_demote_self');
  assert.equal((await a.del(`/api/admin/users/${a.id}`)).body.error, 'cannot_delete_self');
  assert.equal((await a.patch(`/api/admin/users/${a.id}`, { isAdmin: true, newPassword: 'another-pass-1' })).status, 200);
  assert.equal((await a.get('/api/me')).status, 200);
  assert.equal((await pool.query('SELECT is_admin FROM users WHERE id=$1', [a.id])).rows[0].is_admin, true);
});

test('one admin can demote another, and the demoted admin loses access at once', opts, async () => {
  const a = await newAdmin(), b = await newAdmin();
  assert.equal((await a.patch(`/api/admin/users/${b.id}`, { isAdmin: false })).status, 200);
  assert.equal((await b.get('/api/admin/users')).status, 403);
});

test('deleting a user removes their sessions and reservations, and the slot is freed', opts, async () => {
  const a = await newAdmin(), u = await newUser(), v = await newUser();
  await u.post('/api/reservations', { slot: SLOT });
  assert.equal((await a.del(`/api/admin/users/${u.id}`)).status, 200);
  assert.equal((await u.get('/api/me')).status, 401);
  assert.equal((await pool.query('SELECT count(*)::int n FROM reservations')).rows[0].n, 0);
  assert.equal((await pool.query('SELECT count(*)::int n FROM sessions WHERE user_id=$1', [u.id])).rows[0].n, 0);
  assert.equal((await v.post('/api/reservations', { slot: SLOT })).status, 201);
  assert.equal((await a.del(`/api/admin/users/${u.id}`)).status, 404); // already gone
  assert.equal((await a.del('/api/admin/users/abc')).status, 404);
  assert.equal((await a.get('/api/admin/users')).body.users.length, 3 - 1);
});
