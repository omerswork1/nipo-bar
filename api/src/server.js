const { createPool } = require('./db');
const { createApp } = require('./app');
const { ensureAdmin } = require('./admin');

if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is not set (mysql://user:pass@host:3306/db)'); process.exit(1); }

const pool = createPool(process.env.DATABASE_URL, {
  max: Number(process.env.DB_POOL_MAX || 10),
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' } : undefined, // RDS: DB_SSL=true
});

if (process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD) {
  ensureAdmin(pool, process.env.ADMIN_USERNAME, process.env.ADMIN_PASSWORD).then(() => console.log('admin account ready'), (e) => { console.error(e.message); process.exit(1); });
}

const app = createApp({ pool, cookieSecure: process.env.COOKIE_SECURE === 'true' });
const server = app.listen(Number(process.env.PORT || 3000), () => console.log('nipo-api listening'));

const stop = () => server.close(() => pool.end().finally(() => process.exit(0)));
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
