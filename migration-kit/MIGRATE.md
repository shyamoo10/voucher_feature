# Moving the voucher feature into your real backend

This is the slow, safe path. Do every step in order. Nothing here touches your
production `main` branch.

The only folder you copy is `voucher-module/src`. The demo server, the demo
frontend and this instructions folder stay behind.

---

## 1. Get access to the real repository

You need write access. Ask the repository owner to do this:

1. Open the repo on GitHub → **Settings** → **Collaborators** → **Add people**.
2. Enter your GitHub username and choose **Write**.
3. Accept the email invitation (or open `https://github.com/<owner>/<repo>/invitations`).

Check that it works:

```bash
git ls-remote https://github.com/<owner>/<repo>.git
```

You should see a list of branches. If you are asked for a password, use a
personal access token, not your GitHub password.

## 2. Check git is installed and knows who you are

```bash
git --version
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
```

## 3. Clone the real repo

```bash
git clone https://github.com/<owner>/<repo>.git
cd <repo>
```

## 4. Create your branch (never work on main)

```bash
git switch main
git pull origin main
git switch -c feature/voucher
git branch --show-current
```

The last command must print `feature/voucher`. If it prints `main`, stop: you
are about to edit production code.

## 5. Run the existing tests BEFORE you change anything

Use whatever the repo uses (`package.json` → `scripts`). Common ones:

```bash
npm test
```

Write down the result (for example "42 passed, 0 failed"). If something already
fails, tell the owner before you start, so nobody blames the voucher feature.

## 6. Copy the module

From **this** demo repo (adjust both paths to your machine):

```bash
mkdir -p /path/to/real-repo/src/voucher
cp -R /path/to/voucher_feature/voucher-module/src/. /path/to/real-repo/src/voucher/
ls /path/to/real-repo/src/voucher
```

You should see `adapters/`, `core/`, `migrations/`, `testing/`, `index.ts` and
`createVoucherModule.ts`.

Optionally copy the tests as well (the integration agent will fix their import
paths):

```bash
mkdir -p /path/to/real-repo/tests/voucher
cp -R /path/to/voucher_feature/voucher-module/tests/. /path/to/real-repo/tests/voucher/
```

## 7. Add the dependencies the module needs

The module's only runtime dependency is `zod`. `pg` and `express` are already
in most backends; install only what is missing.

```bash
cd /path/to/real-repo
grep '"zod"' package.json || npm install zod
grep '"pg"' package.json || npm install pg
grep '"express"' package.json || npm install express
```

Do not install `voucher-module` from this demo repo and do not copy its
`package.json` over yours.

## 8. Put the SQL migration where the repo keeps migrations

The file is `src/voucher/migrations/001_create_voucher_tables.sql`. It creates
only `voucher_vouchers`, `voucher_redemptions` and `voucher_schema_migrations`.

Either add it to the repo's migration folder (Prisma, TypeORM, knex, Flyway —
whichever it uses) or run it once with Node (from the repo root, `pg` must be
installed):

```bash
node -e "
const { Pool } = require('pg');
const { readFileSync } = require('node:fs');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
pool.query(readFileSync('src/voucher/migrations/001_create_voucher_tables.sql', 'utf8'))
  .then(() => pool.end())
  .catch((error) => { console.error(error); process.exit(1); });
"
```

Check the tables:

```bash
node -e "
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
pool.query(\"select table_name from information_schema.tables where table_schema='public' and table_name like 'voucher_%' order by table_name\")
  .then((r) => { console.log(r.rows); return pool.end(); })
  .catch((error) => { console.error(error); process.exit(1); });
"
```

## 9. Run the integration prompt

Open Claude Code **inside the real repo** and paste everything from
[`INTEGRATE_PROMPT.md`](./INTEGRATE_PROMPT.md). It first inspects and reports,
then changes code. Review its report before accepting anything.

## 10. Review the diff

```bash
git status
git diff
```

Check three things:

1. Only `src/voucher/` plus small, clearly related edits appear.
2. The mount is behind `VOUCHER_ENABLED`.
3. Checkout code wraps voucher calls in `try/catch` and continues without a
   discount when anything fails.

## 11. Run the tests AFTER the change

```bash
npm test
npm run build
```

The test result must match step 5. "It was already broken" is a valid state, but
the counts must be the same.

## 12. Commit and push your branch

```bash
git add src/voucher package.json package-lock.json
git add <any other files the integration agent changed>
git status
git commit -m "feat(voucher): add voucher module behind VOUCHER_ENABLED"
git push -u origin feature/voucher
```

The push prints a link. Open it and choose **Create pull request** into `main`.
Ask the owner to review. Do not merge it yourself.

## 13. Deploy to staging first

1. Deploy the `feature/voucher` branch to staging **with**
   `VOUCHER_ENABLED=false`.
2. Check the existing checkout still works exactly as before.
3. Run the migration on the staging database (the same Node command as step 8,
   with staging's `DATABASE_URL`, or your platform's migration step).
4. Set `VOUCHER_ENABLED=true` and restart staging.
5. Test: available offers, validate, redeem an order, cancel the order and check
   that the voucher becomes usable again.

## 14. Turn it on in production

Merge the pull request after review, then:

1. Deploy with `VOUCHER_ENABLED=false` still set.
2. Run the SQL migration in production.
3. Set `VOUCHER_ENABLED=true` and restart.
4. Place one small real order with a voucher, then refund it.

## 15. Roll back if anything looks wrong

Fastest and safest first: set `VOUCHER_ENABLED=false` and redeploy. The routes
answer 404 and checkout places orders without vouchers. The `voucher_` tables
stay in place and harm nothing.

If you also need the code gone:

```bash
git switch main
git revert <merge-commit-sha>
git push origin main
```

Only if you must remove the tables (this deletes redemption history):

```bash
node -e "
const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
pool.query('DROP TABLE IF EXISTS voucher_redemptions, voucher_vouchers, voucher_schema_migrations')
  .then(() => pool.end())
  .catch((error) => { console.error(error); process.exit(1); });
"
```

## 16. If something fails

Do not fix it on `main`. Stay on `feature/voucher`, fix, commit, push again. The
pull request updates automatically.
