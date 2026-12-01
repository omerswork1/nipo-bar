const A = require('./auth');

// Creates or refreshes the admin account from ADMIN_USERNAME / ADMIN_PASSWORD (run at API start).
async function ensureAdmin(pool, username, password) {
  const e = A.normUser(username);
  if (!A.validUsername(e) || !A.validPassword(password)) throw new Error('ADMIN_USERNAME / ADMIN_PASSWORD invalid (password needs 8+ chars)');
  const hash = await A.hashPassword(password);
  await pool.query(
    `INSERT INTO users(username,name,password_hash,is_admin) VALUES($1,'Admin',$2,true)
     ON CONFLICT (username) DO UPDATE SET is_admin=true, password_hash=EXCLUDED.password_hash`, [e, hash]);
}
module.exports = { ensureAdmin };
