# MIS

The business system for a printing and design agency: orders, production,
accounts, customers, WhatsApp, design files, stock and staff.

| Folder | What it is | Runs on |
|---|---|---|
| `MISBackend/` | Node + Express API, MongoDB (Mongoose), Socket.IO | Render |
| `MISFrontend/` | React + Vite + MUI | Vercel |
| `tools/` | Windows local-file opener, Android wrapper | staff devices |
| `docs/` | Runbooks and plans; `docs/archive/` holds past audits | |

## Run it locally

Node 22 and a MongoDB are needed.

```bash
cd MISBackend
cp .env.example .env      # set MONGO_URI and ACCESS_TOKEN_SECRET
npm ci && npm run dev     # http://localhost:5000

cd ../MISFrontend         # in a second terminal
npm ci && npm run dev
```

Never point a local `MONGO_URI` at the production database: a development server
syncs indexes when it starts.

## Check a change

```bash
cd MISBackend  && npm run lint:syntax && npm test
cd MISFrontend && npm run lint && npm test && npm run build
```

CI runs the same checks. Backend tests download a temporary MongoDB the first time.

## Where things are

- `MISBackend/src/routes` — HTTP endpoints, mounted in `src/index.js`
- `MISBackend/src/services` — business rules
- `MISBackend/src/repositories` — Mongoose models
- `MISBackend/src/validation` — request checks for orders, transactions, customers
- `MISFrontend/src/Pages`, `src/Reports`, `src/Components` — screens and widgets

**Accounting rule:** post through `accountingPostingService.js`. Writes that must
succeed or fail together go inside `atomically()` (`src/utils/atomically.js`).

## Operations

- `GET /` — the process is up. `GET /ready` — the database answers too (200 or 503).
- `JWT_EXPIRY` sets how long a login lasts (default `30d`).
- Backups: [docs/DATABASE_BACKUP_RESTORE.md](docs/DATABASE_BACKUP_RESTORE.md)
- Open security actions: [docs/AUDIT_REMEDIATION_2026-09-15.md](docs/AUDIT_REMEDIATION_2026-09-15.md)
