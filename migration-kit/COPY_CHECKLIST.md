# Copy checklist

## Copy into the real repo

- [ ] `voucher-module/src/.` → `src/voucher/` (create the folder first)
  - `core/` — pure business logic (no framework, no database)
  - `adapters/db/postgres.ts`, `adapters/db/memory.ts`
  - `adapters/http/express.ts`, `adapters/http/rateLimit.ts`
  - `adapters/auth/examples.ts`
  - `migrations/001_create_voucher_tables.sql`, `migrations/002_add_campaign.sql`
    and `migrations/index.ts` (apply both migrations, in order)
  - `testing/contract.ts` (shared adapter contract)
  - `index.ts`, `createVoucherModule.ts`
- [ ] `voucher-module/tests/` → optional, recommended: `tests/voucher/`
  (the integration agent must fix the relative imports; see INTEGRATE_PROMPT.md)

## Do NOT copy

- [ ] `host-app/` — demo server only
- [ ] `frontend/` — demo UI only
- [ ] `migration-kit/` — instructions for you, not code
- [ ] `docker-compose.yml`, `.env.example` — demo environment
- [ ] `voucher-module/package.json`, `tsconfig.json`, `eslint.config.mjs` —
  the real repo already has its own; only add the missing dependencies there
- [ ] any `node_modules/`, `dist/` or `.env` files

## After copying, the file tree in the real repo should look like

```text
src/
  voucher/
    adapters/
      auth/examples.ts
      db/memory.ts
      db/postgres.ts
      http/express.ts
      http/rateLimit.ts
    core/
      discount.ts  eligibility.ts  errors.ts  index.ts
      ports.ts  service.ts  types.ts  validation.ts
    migrations/
      001_create_voucher_tables.sql  002_add_campaign.sql  index.ts
    testing/
      contract.ts  index.ts
    createVoucherModule.ts
    index.ts
```

Nothing from this repo is ever imported by `src/voucher/` — the isolation check
(`npm run check:isolation` inside `voucher-module`) proves it.
