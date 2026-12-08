# Integration prompt

Paste everything below into Claude Code **while it is running inside the real
backend repository**, on branch `feature/voucher`.

---

You are integrating a self-contained voucher (discount code) module into this
backend. The module has already been copied to `src/voucher/`. It was written
outside this repo and must not break any existing feature.

Work only on the current branch, which must be `feature/voucher`. Never check
out, commit to or push `main`. Never push anywhere. Never touch tables that do
not start with `voucher_`.

## Step 1 — Inspect first and report before changing anything

Do not edit any file yet. Investigate and report:

1. Web framework and version (Express, NestJS, Fastify, ...) and how routes are
   mounted.
2. Database and data access: ORM/query builder (Prisma, TypeORM, Sequelize,
   knex, raw `pg`, Mongoose, ...), connection/pool object, and where migrations
   live and how they are run.
3. Authentication: how the current user and admin role are read from a request
   (middleware names, `req.user` shape, JWT/session/API-key strategy).
4. ID types and generation: `uuid`, `cuid`, auto-increment, `ObjectId`, and the
   helper functions used to create IDs and timestamps.
5. Where checkout creates an order, where payment success is handled, and where
   cancellation/refund happens (file paths and function names).
6. Test setup: test runner, command, how tests get a database, which tests
   currently pass.
7. The money representation used at checkout (minor units or decimals), and how
   the cart is shaped (items, prices, shipping, user, first-order flag).

Then propose a short integration plan: files you will add or change, the adapter
you will use, and how you will keep voucher calls from breaking orders. Stop and
wait for my approval.

## Step 2 — Choose or write the database adapter

- If this repo uses `pg` (directly or via a small wrapper) and PostgreSQL:
  use `src/voucher/adapters/db/postgres.ts`. If the repo has its own query
  helper, you may pass it in or adapt the file, but keep every query inside
  `voucher_` tables.
- If it uses Prisma/TypeORM/Mongoose: implement a new class or factory that
  satisfies the `VoucherRepository` interface in `src/voucher/core/ports.ts`,
  using the repo's own client. Do not refactor the repo's data layer.
- If it uses another SQL database, adapt the SQL migration to that dialect and
  keep the table names exactly `voucher_vouchers` and `voucher_redemptions`.

Hard requirements for the adapter:

- `claim()` must be atomic. Concurrent redemptions must never exceed
  `usage_limit_total` or `usage_limit_per_user`. Use a transaction with
  `SELECT ... FOR UPDATE` on the voucher row, or an atomic conditional update.
  An order may hold at most one voucher (unique `order_id`).
- `release()` frees quota and is idempotent.
- Never read or write any table that does not start with `voucher_`.

Write the migrations in the repository's own style (same folder, same naming
convention, same runner). There are **two** files and both must be applied, in
order:

- `src/voucher/migrations/001_create_voucher_tables.sql` — the same columns and
the indexes for `upper(code)` unique, `order_id` unique, and
`(voucher_id, status)`.
- `src/voucher/migrations/002_add_campaign.sql` — adds the nullable `campaign`
text column and a partial index on it. Safe to run twice.

## Step 3 — Auth glue using the repo's existing auth

Write a `getUser(req)` function in the repo's style that returns
`{ userId, isAdmin }`. Reuse the existing middleware/session/JWT logic; do not
add a new login system and do not trust headers from browsers. Examples for JWT,
session and API key are in `src/voucher/adapters/auth/examples.ts`.

## Step 4 — Mount the routes behind VOUCHER_ENABLED

```ts
const voucher = createVoucherModule({
  db: voucherRepository,          // your adapter
  getUser,                        // your auth glue
  logger,                         // repo's logger if it has one
  config: { maxBulkGenerate: 200 },
  onEvent: (event) => { /* analytics/audit if the repo has one */ },
  rateLimit: yourRateLimitHook,   // optional
});

if (voucher.enabled) {
  app.use('/api/v1/vouchers', voucher.router);
}
```

`VOUCHER_ENABLED` defaults to false. When false no route is reachable and every
service method throws `VOUCHER_DISABLED`. Add the variable to the repo's
`.env.example` and deployment config; never set it true before the migration
has run.

## Step 5 — Safe checkout glue

Add three small integration points, each wrapped so a voucher failure can never
break order placement. Never throw out of these blocks:

```ts
// 1. Before charging / creating the order: re-validate (or skip and let redeem re-check).
let voucherDiscount = 0;
let voucherCode: string | undefined;
try {
  if (voucher.enabled && requestVoucherCode && cart.hasItems) {
    const result = await voucher.service.validate({
      code: requestVoucherCode,
      context: { userId, isFirstOrder, cart: cartForVoucher },
    });
    if (result.valid) {
      voucherDiscount = result.discountAmount;
      voucherCode = requestVoucherCode;
    }
  }
} catch (error) {
  logger.warn('voucher validate failed, continuing without discount', { error });
}

// 2. After the order row exists (ORDER SUCCESS): redeem with the real order id.
try {
  if (voucher.enabled && voucherCode) {
    await voucher.service.redeem({
      code: voucherCode,
      orderId: order.id,
      context: { userId, isFirstOrder, cart: cartForVoucher },
    });
  }
} catch (error) {
  logger.error('voucher redeem failed after order creation', { orderId: order.id, error });
}

// 3. On cancel/refund, in the same place the order status becomes cancelled:
try {
  if (voucher.enabled) {
    await voucher.service.release({ orderId: order.id });
  }
} catch (error) {
  logger.warn('voucher release failed', { orderId: order.id, error });
}
```

Build `cartForVoucher` from the values the repo already has: items
(`productId`, `categoryId`, `quantity`, `unitPrice` in minor units),
`shippingFee` in minor units, currency, and the user's first-order flag (if the
repo has no flag, pass `isFirstOrder: false` and document it).

Keep the discount already applied to the order; the voucher module is the
source of truth for voucher usage, the order table stays the source of truth for
prices.

## Step 6 — Keep voucher calls server-side

Security rules for everything you just wired up:

- Call `validate`, `redeem` and `release` in-process from the server-side
  checkout handler. Do not implement checkout by having the browser POST to
  `/api/v1/vouchers/validate`, `/redeem` or `/release`.
- Build the cart for those calls from the repo's own product and price rows.
  Never take a cart, subtotal, discount or total from the request body and pass
  it through: the module re-sums items, but it trusts the unit prices and
  quantities, so a client-supplied cart is a client-supplied discount.
- Read `userId` from your authenticated session or `req.user`, never from the
  body or a query parameter. It drives per-user limits and eligibility.
- Do not expose `POST /redeem` or `POST /release` to browsers. They accept a
  caller-supplied `orderId` (and `redeem` a cart), so exposing them lets anyone
  burn a limited voucher's quota, spend another customer's per-user allowance,
  or release an order that is not theirs. If a client needs the capability, add
  a server route that authenticates the user, verifies the order belongs to
  them, and then calls the service in-process.
- `POST /validate` and `GET /available` are read-only and may be exposed, but
  still build their input server-side, or re-validate in-process before
  charging, and set the price from the server-side result only.
- Verify order ownership in your checkout; the module does not check that an
  `orderId` belongs to the user.

## Step 7 — Partner campaigns (only if the shop uses them)

Vouchers can carry an optional `campaign` label (for example
`BLUE_LIGHT_CARD`). It groups codes for reporting and export and does not change
validation. The module adds four admin routes, all using the same admin auth as
the rest of `/admin`:

- `GET /admin/campaigns` — per-campaign totals: `totalCodes`, `unusedCodes`,
  `redeemed`, `released`, `activeCodes`, `totalDiscountAmount` (minor units).
- `GET /admin/campaigns/:campaign/codes.csv` — `text/csv` attachment with
  `code,status,usageLimitTotal,usageLimitPerUser,expiresAt,redemptions`.
- `GET /admin/campaigns/:campaign/redemptions.csv` — `text/csv` attachment with
  `code,orderId,userId,discountAmount,currency,status,createdAt,releasedAt`.
- `POST /admin/campaigns/:campaign/import` — `{ codes: string[], template: {
  name, type, value, maxDiscountAmount?, minOrderAmount?, startsAt?, expiresAt?,
  currency, usageLimitTotal?, usageLimitPerUser?, status } }`. Codes are
  normalised, validated (4-40 chars, A-Z 0-9 - _), de-duplicated against the
  database and each other, capped at 5000 per call, and one bad code does not
  stop the rest. `usageLimitTotal` defaults to 1. Returns
  `{ created, duplicates, invalid }`.

Do not invent a Blue Light Card API integration or automatic cardholder
verification; none exists in this module. A dedicated link such as
`https://shop.example/?voucher=CODE` only needs the frontend to read the code
and call `validate`. Keep `validate`, `redeem` and `release` server-side as in
Step 6: do not expose `/redeem` or `/release` to browsers.

## Step 8 — Tests

Run the existing test suite before your edits (already done in Step 1) and again
after. The results must match. Then add the module tests:

- Copy `tests/voucher/` if I provided it, fix relative imports, and run them.
- At minimum add: validate does not write, redeem is idempotent per order,
  release frees quota, and an existing checkout test still passes.

## Step 9 — Report

Finish with a report containing:

1. Every file added or changed, with one line each.
2. The adapter you chose and why.
3. The migration command the repo uses.
4. Test results before and after (numbers, not "all good").
5. Anything you could not do and why.
6. Exact rollback steps for this repo.

Do not push anything. Do not merge anything.
