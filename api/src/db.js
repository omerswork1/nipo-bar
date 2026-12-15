const mysql = require('mysql2/promise');

// A thin layer over mysql2 so the queries read the same everywhere:
//  - placeholders are written $1, $2 ... (a number may repeat) and become ?
//  - a result is { rows, rowCount, insertId }; rowCount is the number of rows read or matched by a write
function toMySql(text, params = []) {
  const args = [];
  const sql = text.replace(/\$(\d+)/g, (_, n) => { args.push(params[n - 1]); return '?'; });
  return [sql, args];
}

const run = (conn) => async (text, params) => {
  const [sql, args] = toMySql(text, params);
  const [res] = await conn.query(sql, args);
  return Array.isArray(res) ? { rows: res, rowCount: res.length } : { rows: [], rowCount: res.affectedRows, insertId: res.insertId };
};

// url: mysql://user:password@host:3306/database
function createPool(url, { max = 10, ssl } = {}) {
  const u = new URL(url);
  const pool = mysql.createPool({
    host: u.hostname, port: Number(u.port || 3306), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.slice(1)), connectionLimit: max, ssl,
    charset: 'utf8mb4', timezone: 'Z', decimalNumbers: true,   // dates are UTC, SUM() is a number
  });
  // every connection: UTC clock, and each statement sees the latest committed data (what the capacity locks rely on)
  pool.pool.on('connection', (c) => { c.query("SET time_zone='+00:00'"); c.query('SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED'); });
  return {
    query: run(pool),
    async connect() { const c = await pool.getConnection(); return { query: run(c), release: () => c.release() }; },
    end: () => pool.end(),
  };
}

module.exports = { createPool };
