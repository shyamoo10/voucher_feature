/**
 * voucher-module public entry point.
 *
 * Importing this file loads the Express and Postgres adapters, so `express`
 * and `pg` must be installed when you import the root. Hosts that use another
 * framework or another database can import only what they need:
 *
 *   import { createVoucherService } from 'voucher-module/core';
 *   import { createVoucherRouter } from 'voucher-module/express';
 *   import { createPostgresVoucherRepository, migrateVoucherSchema } from 'voucher-module/postgres';
 *   import { createMemoryVoucherRepository } from 'voucher-module/memory';
 *   import { repositoryContractCases } from 'voucher-module/testing';
 */
export * from './core';
export * from './adapters/db/memory';
export * from './adapters/db/postgres';
export * from './adapters/http/express';
export * from './adapters/http/rateLimit';
export * from './adapters/auth/examples';
export * from './migrations';
export { createVoucherModule, isVoucherEnabled } from './createVoucherModule';
export type { CreateVoucherModuleOptions, VoucherModule } from './createVoucherModule';
export * from './testing';
