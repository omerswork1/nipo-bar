const { Pool } = require('pg');
const { createApp } = require('./app');
const { ensureAdmin } = require('./admin');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.PG_POOL_MAX || 10),
  ssl: process.env.PG_SSL === 'true' ? { rejectUnauthorized: process.env.PG_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined, // RDS: PG_SSL=true
});
pool.on('error', (e) => console.error('pg pool error', e.message));

if (process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
  ensureAdmin(pool, process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD).then(() => console.log('admin account ready'), (e) => { console.error(e.message); process.exit(1); });
}

const app = createApp({ pool, cookieSecure: process.env.COOKIE_SECURE === 'true' });
const server = app.listen(Number(process.env.PORT || 3000), () => console.log('nipo-api listening'));

const stop = () => server.close(() => pool.end().finally(() => process.exit(0)));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
