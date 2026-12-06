# voucher_feature

A voucher (discount code) system built as a **self-contained TypeScript module**
that can be dropped into an existing backend, plus a small demo (API server and
React frontend) to see it working.

Only `voucher-module/` is meant to be merged into the real backend. Everything
else exists to run and test it here.

| Folder | What it is | Merged? |
| --- | --- | --- |
| `voucher-module/` | The feature: pure core, adapters, migrations, tests | **Yes** |
| `host-app/` | Tiny Express + Postgres server used to run the module locally | No |
| `frontend/` | React + Tailwind demo storefront and admin UI | No |
| `migration-kit/` | Step-by-step instructions for moving the module into the real repo | No |

## Architecture

```text
┌──────────────────────────┐        HTTP        ┌──────────────────────────────┐
│ frontend (React + Vite)  │ ─────────────────► │ host-app (Express)           │
│ customer + admin demo    │   /api/v1/vouchers │  demo auth (headers)         │
└──────────────────────────┘                    │   └── voucher-module         │
                                                │        core (pure)           │
                                                │        express adapter       │
                                                │        postgres adapter      │
                                                └──────────────┬───────────────┘
                                                               │ pg
                                                       ┌───────▼────────┐
                                                       │ PostgreSQL      │
                                                       │ voucher_* only  │
                                                       └────────────────┘
```

The module itself has no framework or database code in `src/core/`. It talks to
a `VoucherRepository` interface and exposes `createVoucherRouter(...)` for
Express. Checkout code can call `service.validate/redeem/release` directly.

## Quick start with Docker

```bash
cp .env.example .env
docker compose up --build
```

- Shop: <http://localhost:8080>
- Admin: <http://localhost:8080/admin> (switch **Demo mode → Admin**)
- API health: <http://localhost:4000/health>

The host app runs migrations and seeds demo vouchers on start, so no manual step
is needed. Compose project name is `voucher_feature`; services are `db`,
`host-app` and `frontend`.

> **Note:** Docker is not available in the sandbox this repository was built in,
> so the compose path is documented but was not executed there. Everything else
> in this README was run — see [Verification](#verification).

## Run locally without Docker

Requires Node 18+ and a PostgreSQL 14+ database.

```bash
# 1. Module: install, build, unit/contract tests
cd voucher-module
npm install
npm run build
npm test
cd ..

# 2. Host app
cp host-app/.env.example host-app/.env      # edit DATABASE_URL if needed
cd host-app
npm install
npm run seed
npm run dev                                 # http://localhost:4000
cd ..

# 3. Frontend (new terminal)
cd frontend
npm install
npm run dev                                 # http://localhost:3000
```

The Vite dev server proxies `/api` to `http://127.0.0.1:4000`. Override with
`VITE_PROXY_TARGET=http://127.0.0.1:<port>`.

## Demo offers

Seeded by `host-app/src/seed.ts`:

| Code | Rule | Why it exists |
| --- | --- | --- |
| `WELCOME10` | 10% off, no minimum | always valid |
| `EXPIRED20` | 20% off, expired 2026-01-01 | `EXPIRED` message |
| `SAVE200` | ₹200 off over ₹1,500 | `MIN_ORDER_NOT_MET` + gap |
| `ONCEPERUSER` | 15% off, 1 per user | `USER_LIMIT_REACHED` |
| `FIRST50` | ₹50 off, first order only | `NOT_ELIGIBLE` for returning users |
| `FREESHIP` | free shipping over ₹500 | free-shipping discount |
| `ELECTRONICS5` | 5% off electronics, cap ₹500 | category restriction |

Demo users are **New customer** (first order) and **Returning customer**.
Free shipping kicks in from ₹999, otherwise shipping is ₹49.

> **Demo auth warning:** the browser sends `x-demo-user` / `x-demo-admin`
> headers. That is only for the demo. A real backend must replace
> `host-app/src/auth.ts` with its verified login/session (see
> `voucher-module/src/adapters/auth/examples.ts`).

## API

Mount point in the demo: `/api/v1/vouchers`.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/admin` | create voucher |
| GET | `/admin?search=&status=&type=&page=&pageSize=` | search/filter/paginate |
| GET | `/admin/:id` | voucher + usage stats |
| PATCH | `/admin/:id` | partial update |
| POST | `/admin/:id/pause` · `/activate` | pause / activate |
| DELETE | `/admin/:id` | soft delete |
| POST | `/admin/bulk-generate` | many unique codes |
| GET | `/admin/:id/redemptions?page=&pageSize=` | redemption list |
| GET | `/available?cart=<JSON>&isFirstOrder=` | offers valid for a cart |
| POST | `/validate` | check a code; changes nothing |
| POST | `/redeem` | atomically claim for an order |
| POST | `/release` | free quota for a cancelled order |

Consistent error shape:

```json
{ "error": { "code": "MIN_ORDER_NOT_MET", "message": "…", "details": { "minOrderGap": 50000 } } }
```

`validate` returns `200` with `valid: false` and a `reason` for business
failures: `EXPIRED`, `NOT_STARTED`, `MIN_ORDER_NOT_MET`, `USAGE_LIMIT_REACHED`,
`USER_LIMIT_REACHED`, `NOT_ELIGIBLE`, `NOT_FOUND`, `PAUSED`, `NOT_STACKABLE`.

### Request shapes

```jsonc
// POST /validate
{ "code": "SAVE200", "isFirstOrder": false,
  "cart": { "items": [{ "productId": "p1", "categoryId": "electronics", "quantity": 1, "unitPrice": 100000 }],
            "subtotal": 100000, "shippingFee": 0, "currency": "INR" } }

// POST /redeem  (same, plus orderId)
{ "code": "SAVE200", "orderId": "order-123", "isFirstOrder": false, "cart": { ... } }

// POST /release
{ "orderId": "order-123" }
```

## Voucher model and rules

- Types: `PERCENTAGE` (value 1–100), `FIXED_AMOUNT` (minor units),
  `FREE_SHIPPING`.
- Status: `DRAFT`, `ACTIVE`, `PAUSED`, `EXPIRED`; expiry is also checked by
  `expiresAt`.
- Limits: total and per user, enforced atomically on redeem.
- Eligibility: product IDs, category IDs, excluded product IDs,
  `firstOrderOnly`, allowed user IDs.
- One voucher per order; redeem is idempotent for the same order.
- All money is an integer in the smallest unit (paise). Percentage discounts
  round **down**, then the cap applies. Fixed discounts never exceed the
  eligible subtotal. Totals never go below zero.
- `voucher.redeemed` / `voucher.released` are emitted through the optional
  `onEvent` callback.

## Verification

Run everything from the repo root:

```bash
# module: build, lint, tests (Postgres contract cases run when DATABASE_URL is set)
cd voucher-module
npm run build
npm run lint
npm test
npm run check:isolation
DATABASE_URL=postgres://voucher:voucher@127.0.0.1:5432/voucher_feature npm test
cd ..

# host app: build, lint, tests (includes the second-host proof)
cd host-app
npm run build
npm run lint
npm test
npm run seed        # needs DATABASE_URL
npm run smoke       # needs the server running
cd ..

# frontend: typecheck+build, lint, component tests
cd frontend
npm run build
npm run lint
npm test
cd ..
```

`voucher-module` test files:

| Suite | Covers |
| --- | --- |
| `tests/unit/discount.test.ts` | rounding, caps, eligibility filters, free shipping, zero floor |
| `tests/unit/eligibility.test.ts` | every rejection reason and precedence |
| `tests/contract/*.contract.test.ts` | shared repository contract on memory **and** real Postgres |
| `tests/integration/service.test.ts` | validate/redeem/release, events, limits, admin CRUD, bulk |
| `tests/integration/concurrency.test.ts` | races never exceed limits |
| `tests/http/router.test.ts` | Express routes, auth, error shape, rate-limit hook |
| `tests/disabled.test.ts` | `VOUCHER_ENABLED` off |
| `tests/migrations.test.ts` | SQL file and TS migration stay identical |
| `host-app/src/second-host/app.test.ts` | module mounted in a second, different app with memory DB |

## Merging into the real backend

Read [`migration-kit/MIGRATE.md`](migration-kit/MIGRATE.md). It includes
[`COPY_CHECKLIST.md`](migration-kit/COPY_CHECKLIST.md), the ready-to-paste
[`INTEGRATE_PROMPT.md`](migration-kit/INTEGRATE_PROMPT.md) for Claude Code, and a
technical [`INTEGRATION.md`](migration-kit/INTEGRATION.md) (adapters, auth,
rollback).

## Project structure

```text
voucher_feature/
├── voucher-module/
│   ├── src/
│   │   ├── core/            # pure domain: discount, eligibility, service, zod schemas
│   │   ├── adapters/db/     # postgres + in-memory repositories
│   │   ├── adapters/http/   # express router + rate-limit hook
│   │   ├── adapters/auth/   # jwt / session / api-key examples
│   │   ├── migrations/      # 001 SQL + TS export
│   │   ├── testing/         # shared adapter contract
│   │   ├── createVoucherModule.ts
│   │   └── index.ts
│   ├── tests/
│   └── scripts/check-isolation.mjs
├── host-app/
│   ├── src/{app,server,seed,smokeTest,auth,config}.ts
│   └── src/second-host/     # proof the module is not tied to host-app
├── frontend/
│   └── src/{lib,components,features}
├── migration-kit/
├── docker-compose.yml
├── .env.example
└── README.md
```

## Assumptions and limits

- Currency defaults to INR and amounts are integers in paise.
- The module enforces one voucher per order; `stackable` only affects the
  `NOT_STACKABLE` reason.
- `GET /available` evaluates up to 100 active vouchers per request.
- Vouchers are never hard-deleted; `DELETE` sets `deleted_at`.
- The demo auth trusts request headers and must not be used in production.
- Docker Compose was not executed in the build sandbox (Docker unavailable).
