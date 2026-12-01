const crypto = require('crypto');
const { promisify } = require('util');
const scrypt = promisify(crypto.scrypt);

async function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(pw, salt, 64);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

async function verifyPassword(pw, stored) {
  const [alg, saltHex, keyHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !keyHex) return false;
  const key = await scrypt(pw, Buffer.from(saltHex, 'hex'), 64);
  const want = Buffer.from(keyHex, 'hex');
  return key.length === want.length && crypto.timingSafeEqual(key, want);
}

const newToken = () => crypto.randomBytes(32).toString('hex');
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

const normUser = (e) => String(e == null ? '' : e).trim().toLowerCase();
const validUsername = (u) => /^[\p{L}\p{N}._@+-]{3,64}$/u.test(u); // letters, digits and . _ @ + -  (an email address also works)
const validPassword = (p) => typeof p === 'string' && p.length >= 8 && p.length <= 128;
const cleanName = (n) => (typeof n === 'string' ? n.trim().replace(/\s+/g, ' ') : '');
const validName = (n) => n.length >= 1 && n.length <= 80;

// failed-attempt limiter, in memory (per replica)
class Limiter {
  constructor(max, windowMs, now = () => new Date()) { this.max = max; this.windowMs = windowMs; this.now = now; this.m = new Map(); }
  _live(key) {
    const t = this.now().getTime(), e = this.m.get(key);
    if (!e || e.reset <= t) { this.m.delete(key); return null; }
    return e;
  }
  retryAfter(key) { const e = this._live(key); return e && e.n >= this.max ? Math.ceil((e.reset - this.now().getTime()) / 1000) : 0; }
  fail(key) {
    const e = this._live(key) || { n: 0, reset: this.now().getTime() + this.windowMs };
    e.n++; this.m.set(key, e);
    if (this.m.size > 10000) for (const [k, v] of this.m) if (v.reset <= this.now().getTime()) this.m.delete(k);
  }
  reset(key) { this.m.delete(key); }
}

module.exports = { hashPassword, verifyPassword, newToken, hashToken, normUser, validUsername, validPassword, cleanName, validName, Limiter };
