// Empties the data tables between tests (not `shows`, which tests share). One connection, so the
// FOREIGN_KEY_CHECKS switch applies to every statement and ids start from 1 again.
async function reset(pool) {
  const c = await pool.connect();
  try {
    await c.query('SET FOREIGN_KEY_CHECKS=0');
    for (const t of ['tickets', 'reservations', 'sessions', 'users']) await c.query(`TRUNCATE TABLE ${t}`);
  } finally {
    await c.query('SET FOREIGN_KEY_CHECKS=1');
    c.release();
  }
}

module.exports = { reset };
