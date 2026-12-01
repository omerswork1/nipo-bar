// Wallet, shows and tickets. Real Postgres + HTTP; skipped without DATABASE_URL.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { createApp } = require('../src/app');

const URL_ = process.env.DATABASE_URL;
const opts = { skip: !URL_ && 'DATABASE_URL not set' };
const T0 = Date.parse('2026-12-01T10:00:00Z');
let pool, server, base, showSeq = 0;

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
  return { call, get: (p) => call('GET', p), post: (p, b) => call('POST', p, b ?? {}), del: (p) => call('DELETE', p, {}) };
}
let seq = 0;
async function newUser(balance = 0) {
  const c = client(); const username = `t${++seq}_${Date.now()}`;
  const r = await c.post('/api/auth/register', { username, name: 'Dana', password: 'password123' });
  assert.equal(r.status, 201);
  c.id = r.body.user.id; c.username = username;
  if (balance) await pool.query('UPDATE users SET balance=$2 WHERE id=$1', [c.id, balance]);
  return c;
}
// a show the test owns; starts after the fake clock unless told otherwise
async function newShow({ price = 100, capacity = 10, startsAt = '2026-12-10T19:00:00Z' } = {}) {
  const slug = `test-${++showSeq}-${Date.now()}`;
  const { rows: [s] } = await pool.query(
    `INSERT INTO shows(slug,title_he,title_en,blurb_he,blurb_en,glyph,hue,price,capacity,starts_at) VALUES($1,'ה','T','ב','B','T',100,$2,$3,$4) RETURNING id`,
    [slug, price, capacity, startsAt]);
  return Number(s.id);
}

test.before(async () => {
  if (!URL_) return;
  pool = new Pool({ connectionString: URL_ });
  const app = createApp({ pool, now: () => new Date(T0), registerLimit: 100000 });
  await new Promise((r) => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(async () => {
  if (pool) await pool.query("DELETE FROM shows WHERE slug LIKE 'test-%'");
  if (server) await new Promise((r) => server.close(r));
  if (pool) await pool.end();
});
test.beforeEach(async () => { if (URL_) await pool.query('TRUNCATE users, sessions, reservations RESTART IDENTITY CASCADE'); });

test('wallet needs a login, starts empty and tops up by click', opts, async () => {
  assert.equal((await client().post('/api/wallet/topup', { amount: 100 })).status, 401);
  const u = await newUser();
  assert.equal((await u.get('/api/me')).body.user.balance, 0);
  const r = await u.post('/api/wallet/topup', { amount: 250 });
  assert.equal(r.status, 200); assert.equal(r.body.balance, 250);
  assert.equal((await u.get('/api/me')).body.user.balance, 250);
});

test('top-ups never take the balance above 1000', opts, async () => {
  const u = await newUser();
  assert.equal((await u.post('/api/wallet/topup', { amount: 1000 })).body.balance, 1000);
  const over = await u.post('/api/wallet/topup', { amount: 1 });
  assert.equal(over.status, 409); assert.equal(over.body.error, 'wallet_limit'); assert.equal(over.body.max, 1000); assert.equal(over.body.balance, 1000);
  const v = await newUser(); await v.post('/api/wallet/topup', { amount: 600 });
  assert.equal((await v.post('/api/wallet/topup', { amount: 500 })).status, 409);
  assert.equal((await v.post('/api/wallet/topup', { amount: 400 })).body.balance, 1000);
  for (const amount of [0, -5, 1001, 1.5, '100', null, undefined]) {
    const x = await newUser().then((n) => n.post('/api/wallet/topup', { amount }));
    assert.equal(x.status, 400, String(amount)); assert.equal(x.body.error, 'invalid_amount');
  }
});

test('parallel top-ups cannot beat the cap', opts, async () => {
  const u = await newUser();
  const rs = await Promise.all(Array.from({ length: 6 }, () => u.post('/api/wallet/topup', { amount: 400 })));
  assert.equal(rs.filter((r) => r.status === 200).length, 2);
  assert.equal((await pool.query('SELECT balance FROM users WHERE id=$1', [u.id])).rows[0].balance, 800);
});

test('shows are public, list upcoming only, and show seats left', opts, async () => {
  const past = await newShow({ startsAt: '2026-11-30T19:00:00Z' }), up = await newShow({ capacity: 3 });
  const buyer = await newUser(500); await buyer.post(`/api/shows/${up}/tickets`);
  const { status, body } = await client().get('/api/shows');
  assert.equal(status, 200);
  assert.ok(!body.shows.some((s) => s.id === past), 'past show hidden');
  const s = body.shows.find((x) => x.id === up);
  assert.equal(s.left, 2); assert.equal(s.capacity, 3); assert.equal(s.price, 100); assert.equal(s.title.en, 'T');
  assert.equal(body.maxPerShow, 4); assert.equal(body.walletMax, 1000);
});

test('buying takes the price, issues a ticket with a code, and lists it', opts, async () => {
  const show = await newShow({ price: 120 }), u = await newUser(500);
  const r = await u.post(`/api/shows/${show}/tickets`);
  assert.equal(r.status, 201); assert.equal(r.body.balance, 380);
  assert.match(r.body.ticket.code, /^NP-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.equal(r.body.ticket.price, 120); assert.equal(r.body.ticket.canSell, true); assert.equal(r.body.ticket.show.id, show);
  const list = (await u.get('/api/tickets')).body.tickets;
  assert.equal(list.length, 1); assert.equal(list[0].code, r.body.ticket.code);
  assert.equal((await client().get('/api/tickets')).status, 401);
  assert.equal((await client().post(`/api/shows/${show}/tickets`)).status, 401);
});

test('not enough money, unknown or finished shows, and the per-show limit are refused', opts, async () => {
  const show = await newShow({ price: 300 }), poor = await newUser(299);
  const r = await poor.post(`/api/shows/${show}/tickets`);
  assert.equal(r.status, 409); assert.equal(r.body.error, 'insufficient_funds'); assert.equal(r.body.price, 300); assert.equal(r.body.balance, 299);
  assert.equal((await pool.query('SELECT count(*)::int n FROM tickets')).rows[0].n, 0);
  assert.equal((await poor.post('/api/shows/99999999/tickets')).status, 404);
  assert.equal((await poor.post('/api/shows/abc/tickets')).status, 404);
  const gone = await newShow({ startsAt: '2026-11-30T19:00:00Z', price: 1 }), rich = await newUser(1000);
  assert.equal((await rich.post(`/api/shows/${gone}/tickets`)).body.error, 'show_over');
  const cheap = await newShow({ price: 10 });
  for (let i = 0; i < 4; i++) assert.equal((await rich.post(`/api/shows/${cheap}/tickets`)).status, 201);
  const fifth = await rich.post(`/api/shows/${cheap}/tickets`);
  assert.equal(fifth.status, 409); assert.equal(fifth.body.error, 'ticket_limit');
  assert.equal((await pool.query('SELECT balance FROM users WHERE id=$1', [rich.id])).rows[0].balance, 960);
});

test('the last seat goes to exactly one buyer', opts, async () => {
  const show = await newShow({ price: 50, capacity: 2 });
  const buyers = await Promise.all(Array.from({ length: 6 }, () => newUser(100)));
  const rs = await Promise.all(buyers.map((b) => b.post(`/api/shows/${show}/tickets`)));
  assert.equal(rs.filter((r) => r.status === 201).length, 2);
  assert.ok(rs.filter((r) => r.status !== 201).every((r) => r.body.error === 'sold_out'));
  assert.equal((await pool.query("SELECT count(*)::int n FROM tickets WHERE show_id=$1 AND status='valid'", [show])).rows[0].n, 2);
  const spent = (await pool.query('SELECT sum(100-balance)::int s FROM users')).rows[0].s;
  assert.equal(spent, 100); // only the two winners paid
});

test('parallel buys cannot spend the same money twice', opts, async () => {
  const a = await newShow({ price: 100 }), b = await newShow({ price: 100 }), u = await newUser(150);
  const rs = await Promise.all([u.post(`/api/shows/${a}/tickets`), u.post(`/api/shows/${b}/tickets`), u.post(`/api/shows/${a}/tickets`)]);
  assert.equal(rs.filter((r) => r.status === 201).length, 1);
  assert.equal((await pool.query('SELECT balance FROM users WHERE id=$1', [u.id])).rows[0].balance, 50);
});

test('selling back refunds what was paid and frees the seat', opts, async () => {
  const show = await newShow({ price: 70, capacity: 1 }), u = await newUser(200), v = await newUser(200);
  const t = (await u.post(`/api/shows/${show}/tickets`)).body.ticket;
  assert.equal((await v.post(`/api/shows/${show}/tickets`)).body.error, 'sold_out');
  const r = await u.del(`/api/tickets/${t.id}`);
  assert.equal(r.status, 200); assert.equal(r.body.refunded, 70); assert.equal(r.body.balance, 200);
  assert.equal((await u.get('/api/tickets')).body.tickets.length, 0);
  assert.equal((await v.post(`/api/shows/${show}/tickets`)).status, 201); // the seat is free again
});

test('a ticket can be sold once, only by its owner, and not after the show starts', opts, async () => {
  const show = await newShow({ price: 70 }), u = await newUser(200), other = await newUser(0);
  const t = (await u.post(`/api/shows/${show}/tickets`)).body.ticket;
  assert.equal((await other.del(`/api/tickets/${t.id}`)).status, 404);
  assert.equal((await client().del(`/api/tickets/${t.id}`)).status, 401);
  assert.equal((await u.del('/api/tickets/abc')).status, 404);
  // two sell-backs at once: one refund
  const rs = await Promise.all([u.del(`/api/tickets/${t.id}`), u.del(`/api/tickets/${t.id}`)]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
  assert.equal(rs.find((r) => r.status === 409).body.error, 'already_sold');
  assert.equal((await pool.query('SELECT balance FROM users WHERE id=$1', [u.id])).rows[0].balance, 200);
  // start time passes: ticket stays, no refund
  const t2 = (await u.post(`/api/shows/${show}/tickets`)).body.ticket;
  await pool.query("UPDATE shows SET starts_at='2026-11-30T19:00:00Z' WHERE id=$1", [show]);
  const late = await u.del(`/api/tickets/${t2.id}`);
  assert.equal(late.status, 409); assert.equal(late.body.error, 'show_started');
  const mine = (await u.get('/api/tickets')).body.tickets;
  assert.equal(mine.length, 1); assert.equal(mine[0].canSell, false);
});

test('deleting a user removes their tickets', opts, async () => {
  const show = await newShow(), u = await newUser(500);
  await u.post(`/api/shows/${show}/tickets`);
  await pool.query('DELETE FROM users WHERE id=$1', [u.id]);
  assert.equal((await pool.query('SELECT count(*)::int n FROM tickets')).rows[0].n, 0);
});

test('several tickets can be bought at once, for the total price, all or nothing', opts, async () => {
  const show = await newShow({ price: 100, capacity: 5 }), u = await newUser(1000);
  const r = await u.post(`/api/shows/${show}/tickets`, { quantity: 3 });
  assert.equal(r.status, 201); assert.equal(r.body.balance, 700);
  assert.equal(r.body.tickets.length, 3); assert.equal(new Set(r.body.tickets.map((t) => t.code)).size, 3);
  assert.equal(r.body.ticket.id, r.body.tickets[0].id);
  assert.equal((await u.get('/api/tickets')).body.tickets.length, 3);
  // 3 held, 4 is the limit: 2 more is refused and nothing changes
  const over = await u.post(`/api/shows/${show}/tickets`, { quantity: 2 });
  assert.equal(over.status, 409); assert.equal(over.body.error, 'ticket_limit'); assert.equal(over.body.mine, 3);
  assert.equal((await pool.query('SELECT balance FROM users WHERE id=$1', [u.id])).rows[0].balance, 700);
  assert.equal((await u.post(`/api/shows/${show}/tickets`, { quantity: 1 })).status, 201);
});

test('bad quantities, too few seats and too little money refuse the whole order', opts, async () => {
  const show = await newShow({ price: 100, capacity: 2 }), u = await newUser(1000);
  for (const quantity of [0, 5, -1, 1.5, '2', null]) {
    const x = await u.post(`/api/shows/${show}/tickets`, { quantity });
    assert.equal(x.status, 400, String(quantity)); assert.equal(x.body.error, 'invalid_quantity');
  }
  const seats = await u.post(`/api/shows/${show}/tickets`, { quantity: 3 });
  assert.equal(seats.status, 409); assert.equal(seats.body.error, 'not_enough_seats'); assert.equal(seats.body.left, 2);
  const poor = await newUser(250), big = await newShow({ price: 100, capacity: 10 });
  const m = await poor.post(`/api/shows/${big}/tickets`, { quantity: 3 });
  assert.equal(m.status, 409); assert.equal(m.body.error, 'insufficient_funds'); assert.equal(m.body.price, 300);
  assert.equal((await pool.query('SELECT count(*)::int n FROM tickets')).rows[0].n, 0);
  assert.equal((await pool.query('SELECT balance FROM users WHERE id=$1', [poor.id])).rows[0].balance, 250);
});

test('several tickets can be sold back at once; any problem sells none', opts, async () => {
  const a = await newShow({ price: 40 }), b = await newShow({ price: 60 }), u = await newUser(1000), other = await newUser(1000);
  const ta = (await u.post(`/api/shows/${a}/tickets`, { quantity: 3 })).body.tickets;
  const tb = (await u.post(`/api/shows/${b}/tickets`)).body.ticket;
  const foreign = (await other.post(`/api/shows/${a}/tickets`)).body.ticket;
  assert.equal((await u.post('/api/tickets/sell', { ids: [ta[0].id, foreign.id] })).status, 404); // not all theirs: nothing sells
  assert.equal((await u.get('/api/tickets')).body.tickets.length, 4);
  for (const ids of [[], 'x', [1, 1], [0], [1.5], [ta[0].id, '2'], Array.from({ length: 51 }, (_, i) => i + 1)]) {
    const x = await u.post('/api/tickets/sell', { ids });
    assert.equal(x.status, 400, JSON.stringify(ids)); assert.equal(x.body.error, 'invalid_ids');
  }
  assert.equal((await client().post('/api/tickets/sell', { ids: [ta[0].id] })).status, 401);
  const before = (await pool.query('SELECT balance FROM users WHERE id=$1', [u.id])).rows[0].balance; // 1000-120-60
  const r = await u.post('/api/tickets/sell', { ids: [ta[0].id, ta[1].id, tb.id] });
  assert.equal(r.status, 200); assert.equal(r.body.sold, 3); assert.equal(r.body.refunded, 140); assert.equal(r.body.balance, before + 140);
  assert.deepEqual((await u.get('/api/tickets')).body.tickets.map((t) => t.id), [ta[2].id]);
  const again = await u.post('/api/tickets/sell', { ids: [ta[0].id, ta[2].id] });
  assert.equal(again.status, 409); assert.equal(again.body.error, 'already_sold');
  assert.equal((await u.get('/api/tickets')).body.tickets.length, 1); // the valid one was not sold with the bad batch
  await pool.query("UPDATE shows SET starts_at='2026-11-30T19:00:00Z' WHERE id=$1", [a]);
  assert.equal((await u.post('/api/tickets/sell', { ids: [ta[2].id] })).body.error, 'show_started');
});

test('admin can list tickets and cancel one, which refunds the buyer and frees the seat', opts, async () => {
  const show = await newShow({ price: 90, capacity: 1 }), u = await newUser(500), v = await newUser(500);
  const admin = await newUser(0); await pool.query('UPDATE users SET is_admin=true WHERE id=$1', [admin.id]);
  const t = (await u.post(`/api/shows/${show}/tickets`)).body.ticket;
  for (const [who, status] of [[client(), 401], [u, 403]]) {
    assert.equal((await who.get('/api/admin/tickets')).status, status);
    assert.equal((await who.del(`/api/admin/tickets/${t.id}`)).status, status);
  }
  const list = (await admin.get(`/api/admin/tickets?show=${show}`)).body;
  assert.equal(list.tickets.length, 1); assert.equal(list.tickets[0].code, t.code); assert.equal(list.tickets[0].status, 'valid');
  assert.ok(list.shows.some((s) => s.id === show));
  assert.equal((await admin.get('/api/admin/tickets?status=sold')).body.tickets.filter((x) => x.show.id === show).length, 0);
  assert.equal((await admin.get('/api/admin/tickets?show=abc')).status, 404);
  const r = await admin.del(`/api/admin/tickets/${t.id}`);
  assert.equal(r.status, 200); assert.equal(r.body.refunded, 90);
  assert.equal((await pool.query('SELECT balance FROM users WHERE id=$1', [u.id])).rows[0].balance, 500);
  assert.equal((await u.get('/api/tickets')).body.tickets.length, 0);
  assert.equal((await admin.del(`/api/admin/tickets/${t.id}`)).body.error, 'already_sold');
  assert.equal((await admin.del('/api/admin/tickets/999999')).status, 404);
  assert.equal((await admin.get(`/api/admin/tickets?show=${show}&status=cancelled`)).body.tickets.length, 1);
  assert.equal((await v.post(`/api/shows/${show}/tickets`)).status, 201); // the seat is free again
  // after the show started the user cannot sell back, but an admin can still cancel and refund
  const late = (await u.post(`/api/shows/${await newShow({ price: 50 })}/tickets`)).body.ticket;
  await pool.query("UPDATE shows SET starts_at='2026-11-30T19:00:00Z' WHERE id=$1", [late.show.id]);
  assert.equal((await u.del(`/api/tickets/${late.id}`)).status, 409);
  assert.equal((await admin.del(`/api/admin/tickets/${late.id}`)).status, 200);
});

test('admin can refund several tickets of several users at once, or none; and search tickets', opts, async () => {
  const a = await newShow({ price: 40 }), b = await newShow({ price: 60 });
  const u = await newUser(500), v = await newUser(500);
  const admin = await newUser(0); await pool.query('UPDATE users SET is_admin=true WHERE id=$1', [admin.id]);
  const ua = (await u.post(`/api/shows/${a}/tickets`, { quantity: 3 })).body.tickets;
  const vb = (await v.post(`/api/shows/${b}/tickets`, { quantity: 2 })).body.tickets;
  assert.equal((await u.post('/api/admin/tickets/refund', { ids: [ua[0].id] })).status, 403);
  assert.equal((await client().post('/api/admin/tickets/refund', { ids: [ua[0].id] })).status, 401);
  for (const ids of [[], 'x', [1, 1], [0], [1.5], Array.from({ length: 201 }, (_, i) => i + 1)]) {
    const x = await admin.post('/api/admin/tickets/refund', { ids });
    assert.equal(x.status, 400, JSON.stringify(ids)); assert.equal(x.body.error, 'invalid_ids');
  }
  assert.equal((await admin.post('/api/admin/tickets/refund', { ids: [ua[0].id, 99999999] })).status, 404); // one unknown: nothing happens
  assert.equal((await u.get('/api/tickets')).body.tickets.length, 3);
  const r = await admin.post('/api/admin/tickets/refund', { ids: [ua[0].id, ua[1].id, vb[0].id] });
  assert.equal(r.status, 200); assert.equal(r.body.cancelled, 3); assert.equal(r.body.refunded, 140);
  const bal = async (x) => (await pool.query('SELECT balance FROM users WHERE id=$1', [x.id])).rows[0].balance;
  assert.equal(await bal(u), 500 - 120 + 80); assert.equal(await bal(v), 500 - 120 + 60);
  const again = await admin.post('/api/admin/tickets/refund', { ids: [ua[2].id, ua[0].id] });
  assert.equal(again.status, 409); assert.equal(again.body.error, 'already_sold');
  assert.equal((await u.get('/api/tickets')).body.tickets.length, 1); // ua[2] was not touched by the failed batch
  // search by user (name or username) and by show title, wildcards are literal
  const findUser = async (text) => (await admin.get(`/api/admin/tickets?status=valid&user=${encodeURIComponent(text)}`)).body.tickets;
  assert.ok((await findUser(u.username)).every((x) => x.user.username === u.username));
  assert.equal((await findUser(u.username)).length, 1);
  assert.equal((await findUser('%')).length, 0);
  assert.equal((await findUser('no-such-person')).length, 0);
  assert.ok((await admin.get(`/api/admin/tickets?title=${encodeURIComponent('T')}&show=${b}`)).body.tickets.every((x) => x.show.id === b));
  assert.equal((await admin.get(`/api/admin/tickets?title=${encodeURIComponent('zzzz-none')}`)).body.tickets.length, 0);
});
