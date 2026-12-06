# Integration reference

Technical companion to `MIGRATE.md` and `INTEGRATE_PROMPT.md`.

## Contents

1. [How the module is built](#1-how-the-module-is-built)
2. [Pre-flight checklist](#2-pre-flight-checklist)
3. [Mounting the module](#3-mounting-the-module)
4. [Auth adapters](#4-auth-adapters)
5. [Writing a database adapter](#5-writing-a-database-adapter)
6. [Shared adapter contract](#6-shared-adapter-contract)
7. [Migrations and tables](#7-migrations-and-tables)
8. [HTTP API](#8-http-api)
9. [Safe checkout glue](#9-safe-checkout-glue)
10. [Security: keep voucher calls on the server](#10-security-keep-voucher-calls-on-the-server)
11. [Feature flag](#11-feature-flag)
12. [Rollback](#12-rollback)
13. [Known limits](#13-known-limits)

## 1. How the module is built

```text
HTTP request
  → adapters/http/express.ts        (auth, zod, status codes, error shape)
    → core/service.ts               (use cases, events, feature flag)
      → core/eligibility.ts         (pure: can this voucher apply?)
      → core/discount.ts            (pure: how much is it worth?)
      → core/ports.ts               (VoucherRepository interface)
        → adapters/db/postgres.ts   (SQL + transactions)
        → adapters/db/memory.ts     (tests)
```

`core/` imports no framework and no database driver. The only runtime
dependency is `zod`. `express` and `pg` are optional peer dependencies used
only by their adapters.

## 2. Pre-flight checklist

- [ ] Node 18+ in the backend
- [ ] Branch `feature/voucher`, never `main`
- [ ] Existing tests run and their results recorded
- [ ] `src/voucher/` copied
- [ ] `zod` installed (and `pg` if using Postgres)
- [ ] Migration run on a **staging** database first
- [ ] `VOUCHER_ENABLED=false` in the first deploy
- [ ] Checkout, order success and cancel/refund locations identified
- [ ] Rollback plan agreed (flag off, then code revert)

## 3. Mounting the module

```ts
import {
  createVoucherModule,
  createPostgresVoucherRepository,
  migrateVoucherSchema,
} from './voucher';
import { Pool } from 'pg';

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
await migrateVoucherSchema(pool); // or run the SQL file yourself

const voucher = createVoucherModule({
  db: createPostgresVoucherRepository(pool),
  getUser: (req) => ({ userId: req.user.id, isAdmin: req.user.role === 'admin' }),
  logger,
  config: { maxBulkGenerate: 200 },
  onEvent: (event) => logger.info(event.type, event),
  rateLimit: myValidateRateLimit, // optional
});

if (voucher.enabled) {
  app.use('/api/v1/vouchers', voucher.router);
}
```

In-process use (no HTTP):

```ts
const result = await voucher.service.validate({
  code: 'SAVE10',
  context: { userId, isFirstOrder, cart },
});
if (result.valid) {
  // apply result.discountAmount / result.freeShipping to the order total
}

await voucher.service.redeem({ code, orderId: order.id, context });
await voucher.service.release({ orderId: order.id });
```

Every admin method requires `{ userId, isAdmin: true }` as its second argument.
Customer methods take the user from the context you pass.

## 4. Auth adapters

The module asks for one function:

```ts
type GetUser = (req: Request) => { userId: string; isAdmin: boolean } | null
  | Promise<{ userId: string; isAdmin: boolean } | null>;
```

Return `null` when the request is not logged in (routes answer 401). Return
`isAdmin: false` for normal shoppers (admin routes answer 403).

Ready examples live in `src/voucher/adapters/auth/examples.ts`:

```ts
import { createJwtAuth, createSessionAuth, createApiKeyAuth } from './voucher';

// JWT (HS256) — replace the verifier with your existing one
createJwtAuth({ secret: process.env.JWT_SECRET!, adminClaim: 'isAdmin' });

// Session — plug your session library in
createSessionAuth({
  getSession: async (req) => {
    const session = await getSessionFromCookie(req);
    return session ? { userId: session.userId, isAdmin: session.role === 'admin' } : null;
  },
});

// API key for server-to-server callers
createApiKeyAuth({
  keys: [{ key: process.env.VOUCHER_ADMIN_KEY!, userId: 'service-voucher', isAdmin: true }],
});
```

Most repos already verify the token in middleware. Then the adapter is simply:

```ts
const getUser: GetUser = (req) => {
  if (!req.auth) return null;
  return { userId: req.auth.sub, isAdmin: req.auth.roles.includes('admin') };
};
```

## 5. Writing a database adapter

Implement `VoucherRepository` from `src/voucher/core/ports.ts`:

| Method | What it must do |
| --- | --- |
| `create(voucher)` | insert; throw `VoucherError('CODE_TAKEN', 409)` on a duplicate code (case-insensitive) |
| `update(id, patch, now)` | update mutable fields; `null` when missing or soft-deleted |
| `findById(id)` | include soft-deleted rows (the service decides) |
| `findByCode(code)` | case-insensitive, excludes soft-deleted |
| `list(filter)` | search code/name, filter status/type, paginate by page/pageSize |
| `softDelete(id, now)` | set `deleted_at`; `false` if already gone |
| `usageCounts(voucherId, userId)` | count `RESERVED` + `REDEEMED` for the voucher and for the user |
| `claim(input)` | **atomic**; returns `CLAIMED`, `ALREADY_CLAIMED` (same order), `TOTAL_LIMIT_REACHED` or `USER_LIMIT_REACHED` |
| `findRedemptionByOrderId(orderId)` | one row or `null` |
| `release(orderId, now)` | set `RELEASED`; `NOT_FOUND` / `ALREADY_RELEASED` / `RELEASED` |
| `listRedemptions(voucherId, page, pageSize)` | newest first |
| `stats(voucherId)` | counts by status + total discount of active rows |

`claim` is the one hard method. Rules:

- An `order_id` may appear only once. A second claim for the same order and the
  same voucher returns `ALREADY_CLAIMED` without counting again.
- A second claim for the same order with a different voucher is rejected
  (`VoucherError('NOT_ELIGIBLE')`).
- Check limits and insert inside one transaction. In Postgres, lock the voucher
  row with `SELECT ... FOR UPDATE`, then count, then insert/update.
- If a row for that order is `RELEASED`, re-activate it instead of inserting.

### Prisma sketch

```ts
async claim(input) {
  return this.prisma.$transaction(async (tx) => {
    const voucher = await tx.voucher.findUnique({ where: { id: input.voucherId } });
    if (!voucher) throw new VoucherError('NOT_FOUND', 'Voucher not found.', 404);

    // Serialise claims for the same voucher.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${input.voucherId}))`;

    const existing = await tx.voucherRedemption.findUnique({ where: { orderId: input.orderId } });
    if (existing && existing.status !== 'RELEASED') {
      if (existing.voucherId !== input.voucherId) throw new VoucherError('NOT_ELIGIBLE', '...', 409);
      return { outcome: 'ALREADY_CLAIMED', redemption: toRedemption(existing) };
    }

    const usage = await tx.voucherRedemption.count({
      where: { voucherId: input.voucherId, status: { in: ['RESERVED', 'REDEEMED'] } },
    });
    if (voucher.usageLimitTotal !== null && usage >= voucher.usageLimitTotal) {
      return { outcome: 'TOTAL_LIMIT_REACHED' };
    }
    // ...per-user count, then create/update with status input.status...
  });
}
```

### Mongoose sketch

Collections must still be named `voucher_vouchers` and `voucher_redemptions`.
MongoDB does not have cross-document transactions on older replica sets, so
serialise claims with `findOneAndUpdate` on the voucher using
`{ $expr: { $lt: ['$timesRedeemed', '$usageLimitTotal'] } }` and `$inc`, then
create the redemption with a unique index on `order_id`; if the insert loses the
race, roll the counter back.

## 6. Shared adapter contract

The module ships its contract test as data, independent of any test runner:

```ts
import { repositoryContractCases } from './voucher/testing';
import { createMyRepository } from './my-adapter';

for (const contractCase of repositoryContractCases) {
  it(contractCase.name, () => contractCase.run(() => createMyRepository()));
}
```

It covers creation, case-insensitive codes, duplicate codes, listing,
pagination, soft delete, idempotent claims, total and per-user limits,
25 concurrent claims against a limit of 5, release and re-claim, stats and
redemption listings. If your adapter passes these, the service will behave the
same as it does on Postgres.

## 7. Migrations and tables

`src/voucher/migrations/001_create_voucher_tables.sql` creates:

- `voucher_vouchers` — one row per voucher. `eligibility` is `jsonb`; `code`
  unique on `upper(code)`; money columns are integers in minor units.
- `voucher_redemptions` — one row per order+voucher, unique on `order_id`;
  `status` is `RESERVED`, `REDEEMED` or `RELEASED`.
- `voucher_schema_migrations` — only used by the built-in migration helper.

Programmatic alternative:

```ts
import { migrateVoucherSchema } from './voucher';
await migrateVoucherSchema(pool);
```

It runs under a Postgres advisory lock and is safe to call on every boot.

## 8. HTTP API

Relative to the mount point (`/api/v1/vouchers` in the examples).

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| POST | `/admin` | admin | create a voucher |
| GET | `/admin?search=&status=&type=&page=&pageSize=` | admin | list/search/paginate |
| GET | `/admin/:id` | admin | voucher + usage stats |
| PATCH | `/admin/:id` | admin | partial update |
| POST | `/admin/:id/pause` | admin | pause |
| POST | `/admin/:id/activate` | admin | activate |
| DELETE | `/admin/:id` | admin | soft delete |
| POST | `/admin/bulk-generate` | admin | create many unique codes |
| GET | `/admin/:id/redemptions?page=&pageSize=` | admin | redemption list |
| GET | `/available?cart=<JSON>&isFirstOrder=` | customer | offers valid for this cart |
| POST | `/validate` | customer | check code, changes nothing |
| POST | `/redeem` | customer | atomically claim for an order |
| POST | `/release` | customer | free quota by order id |

Errors always look like:

```json
{ "error": { "code": "MIN_ORDER_NOT_MET", "message": "...", "details": { "minOrderGap": 50000 } } }
```

`validate` returns `200` with `{ valid: false, reason, ... }` for business
failures (so the UI can explain them) and `404` only when the code does not
exist (`reason: "NOT_FOUND"` is also returned in the body).

## 9. Safe checkout glue

Voucher calls must never throw into order placement:

```ts
try {
  if (voucher.enabled) {
    await voucher.service.redeem({ code, orderId, context });
  }
} catch (error) {
  logger.error('voucher redeem failed; order continues', { orderId, error });
}
```

Use `validate` before payment to show the price, `redeem` after the order row
exists, and `release` wherever the order becomes cancelled/refunded. If
`redeem` fails after the order was created, the order is still valid — just
without the discount.

## 10. Security: keep voucher calls on the server

`validate`, `redeem` and `release` are trust boundaries, not storefront
helpers. Treat the cart and the user as server facts.

- **Call them in-process from your server-side checkout.** Use
  `voucher.service.validate/redeem/release` inside the handler that prices and
  creates the order. Do not build checkout by having the browser POST to these
  endpoints.
- **Build the cart on the server** from your own product and price rows. Never
  accept a client-supplied `cart` (or `subtotal`, `discountAmount`, `finalTotal`)
  and pass it through. The module re-sums the items it is given, but it trusts
  the unit prices and quantities, so a client-supplied cart is a
  client-supplied discount.
- **Take `userId` from the authenticated session**, never from the body or a
  query parameter. `context.userId` decides per-user limits and eligibility.
- **Do not expose `POST /redeem` or `POST /release` to browsers.** Both accept
  a caller-supplied `orderId`, and `redeem` accepts a cart, so an exposed route
  lets anyone burn a limited voucher's quota, spend another customer's
  per-user allowance, or release an order that is not theirs. If a client flow
  genuinely needs it, add a server route that authenticates the user, checks
  the order belongs to them, and then calls the service in-process.
- **`POST /validate` and `GET /available` are read-only** and safe to expose,
  but still build their input server-side, or re-validate in-process before
  charging, so the price shown is the price charged.
- **Check order ownership yourself.** The module never verifies that an
  `orderId` belongs to `context.userId`; your checkout must.

## 11. Feature flag

`VOUCHER_ENABLED` defaults to **false**. `createVoucherModule` reads it unless
you pass `config.enabled`. When disabled:

- the router answers `404 { error: { code: "VOUCHER_DISABLED" } }`
- every service method throws `VoucherError('VOUCHER_DISABLED')`
- checkout glue catches it and places the order without a voucher

## 12. Rollback

1. Set `VOUCHER_ENABLED=false`, redeploy. Instant, no data loss.
2. Revert the merge commit on `main` and open another PR.
3. Leave `voucher_` tables alone; they do not affect existing features.
4. Drop them only if required — this deletes redemption history.

## 13. Known limits

- One voucher per order (enforced by a unique `order_id`); the `stackable` flag
  only changes the `NOT_STACKABLE` validation reason.
- `GET /available` returns at most 100 active offers and evaluates them one by
  one (N+1 usage lookups). Fine for thousands of vouchers; cache or add a
  repository method if you have more.
- `listRedemptions` and `stats` are per-voucher only.
- Currency is stored on the voucher and checked against the cart when both are
  present; the module never converts currencies.
- The in-memory adapter is for tests only; its data disappears on restart.
