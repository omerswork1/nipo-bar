# Nipo

Three services, one repo.

| Folder | Service | Notes |
|---|---|---|
| `frontend/` | nginx + static site | bilingual site, login, reservations UI; proxies `/api` to the API |
| `api/` | Node/Express | auth, accounts, reservations; the only thing that talks to the DB |
| `db/` | MySQL 5.7 | schema in `db/migrations`; use RDS (MySQL 5.7 is end-of-life, so RDS charges for Extended Support) in production, set `DB_SSL=true` |

Setup once: `cp .env.example .env` and fill in the passwords (`.env` is git-ignored; compose refuses to start without them).

Run everything: `docker compose up --build` then open http://localhost:8080

API tests (need MySQL): `docker compose up -d db`, apply `db/migrations/*.sql` if the volume is fresh, then
`cd api && DATABASE_URL=mysql://nipo:<MYSQL_PASSWORD>@localhost:3306/nipo npm test`
(the db port is not published by default; add `ports: ["5432:5432"]` to the db service locally).
Without `DATABASE_URL` the integration tests are skipped and only unit tests run. Tests TRUNCATE the tables: never point them at real data.

Rules: 30-minute slots 22:00 to 01:30 (Asia/Jerusalem), Mon to Fri, max 3 reservations per slot, one active reservation per person per night, bookable up to 30 days ahead.

CI (`.github/workflows/ci.yml`): only the folders that changed are built; API tests run first when `api/` or `db/` changes; images are pushed only from `main` to `ghcr.io/<owner>/nipo-frontend`, `nipo-api` and `nipo-db`, and also to Docker Hub as `<user>/nipo-<service>` when the repo secrets `DOCKERHUB_USERNAME` and `DOCKERHUB_TOKEN` (a Docker Hub access token) are set.

Admin: open `/admin.html`. The API creates the admin account at start from `ADMIN_USERNAME` / `ADMIN_PASSWORD` (set `ADMIN_USERNAME` / `ADMIN_PASSWORD` in `.env`, and in the k8s secret). The admin sees, moves (capacity rules still apply) and deletes any reservation. Migrations only auto-run on an empty data volume.

Versions: each service has a `VERSION` file holding `MAJOR.MINOR` (`1.0`). CI adds the patch number itself: the count of commits touching that service since `VERSION` last changed, so the image is `1.0.0`, `1.0.1`, `1.0.2`... on each push to that service. Tags per image: the full version, `MAJOR.MINOR`, `latest` and `sha-<commit>`. Edit `VERSION` (for example to `1.1`) to start a new line, which restarts the patch at 0. Pin to the full version or `sha-` tag in production.

Shows and tickets: `/shows.html` lists shows (seeded by `db/migrations/002_shows.sql`, dated relative to the day the database is created). Logged-in users get a fake wallet (top-ups are one click, balance capped at 1000 NIS), buy up to 4 tickets per show (several at once), and see them grouped by show on `/account.html` (the user name in the header goes there; the gear button opens account settings), where tickets can be sold back, one or several at once, for a full refund until the show starts.

Admins also get a Tickets tab on `/admin.html`: tickets grouped by buyer and show, a status filter, search by user and by show, and "Refund..." for all or some of a group (returns the price to the buyer's wallet, works even after the show started).

The database is MySQL 5.7 (it used to be Postgres, then 8.4). `db/migrations/001_schema.sql` is the whole schema and `002_shows.sql` the starting shows. Data does not carry over from the old Postgres database; the compose volume is `mysqldata` (a 5.7 server cannot open an 8.4 data directory, so recreate it).
