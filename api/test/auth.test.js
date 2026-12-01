const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../src/auth');

test('password hashing: salted, verifies, rejects wrong and malformed', async () => {
  const h1 = await A.hashPassword('correct horse'), h2 = await A.hashPassword('correct horse');
  assert.notEqual(h1, h2);
  assert.equal(await A.verifyPassword('correct horse', h1), true);
  assert.equal(await A.verifyPassword('correct horsf', h1), false);
  assert.equal(await A.verifyPassword('', h1), false);
  for (const bad of ['', 'x', 'scrypt$', 'scrypt$zz$zz', 'md5$aa$bb', null, undefined])
    assert.equal(await A.verifyPassword('correct horse', bad), false, String(bad));
});

test('tokens are random and stored only as hashes', () => {
  const a = A.newToken(), b = A.newToken();
  assert.match(a, /^[0-9a-f]{64}$/); assert.notEqual(a, b);
  assert.notEqual(A.hashToken(a), a); assert.equal(A.hashToken(a), A.hashToken(a));
});

test('input validation edge cases', () => {
  assert.equal(A.normUser('  Foo@Bar.COM '), 'foo@bar.com');
  assert.equal(A.normUser(null), ''); assert.equal(A.normUser({}), '[object object]');
  for (const ok of ['a@b.co', 'first.last+tag@sub.example.com', 'dana', 'dana_67', 'דנה.כהן', 'abc', 'x'.repeat(64)]) assert.equal(A.validUsername(ok), true, ok);
  for (const bad of ['', 'a', 'ab', 'a b', 'bad!name', '<script>', "o'brien", 'x'.repeat(65), 'tab	here']) assert.equal(A.validUsername(bad), false, bad);
  assert.equal(A.validPassword('1234567'), false);
  assert.equal(A.validPassword('12345678'), true);
  assert.equal(A.validPassword('x'.repeat(128)), true);
  assert.equal(A.validPassword('x'.repeat(129)), false);
  assert.equal(A.validPassword(12345678), false); assert.equal(A.validPassword(null), false);
  assert.equal(A.cleanName('  Dana   Levi '), 'Dana Levi');
  assert.equal(A.cleanName(42), ''); assert.equal(A.validName(''), false); assert.equal(A.validName('x'.repeat(81)), false);
  assert.equal(A.validName(A.cleanName('דנה כהן')), true);
});

test('limiter blocks after max failures, expires, and resets', () => {
  let t = 0; const now = () => new Date(t);
  const l = new A.Limiter(3, 1000, now);
  for (let i = 0; i < 2; i++) l.fail('k');
  assert.equal(l.retryAfter('k'), 0);
  l.fail('k');
  assert.ok(l.retryAfter('k') > 0);
  assert.equal(l.retryAfter('other'), 0);
  t = 1001; assert.equal(l.retryAfter('k'), 0);
  l.fail('k'); l.fail('k'); l.fail('k'); assert.ok(l.retryAfter('k') > 0);
  l.reset('k'); assert.equal(l.retryAfter('k'), 0);
});
