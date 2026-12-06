import { Pool } from 'pg';
import {
  createMemoryRateLimiter,
  createPostgresVoucherRepository,
  createVoucherModule,
  migrateVoucherSchema,
} from 'voucher-module';
import { createHostApp } from './app';
import { demoGetUser } from './auth';
import { config } from './config';

async function main(): Promise<void> {
  const pool = new Pool({ connectionString: config.databaseUrl, max: 10 });
  await migrateVoucherSchema(pool);

  const voucher = createVoucherModule({
    db: createPostgresVoucherRepository(pool),
    getUser: demoGetUser,
    config: { enabled: config.voucherEnabled, maxBulkGenerate: 200 },
    // Small guard so a click-happy demo cannot hammer /validate.
    rateLimit: createMemoryRateLimiter({ windowMs: 60_000, max: 240 }),
    onEvent: (event) => {
      if (event.type === 'voucher.redeemed') {
        console.log(
          `event ${event.type}: ${event.code} on order ${event.orderId} (-${event.discountAmount})`,
        );
      } else {
        console.log(`event ${event.type}: order ${event.orderId}`);
      }
    },
    logger: {
      info: (message, meta) => console.log(message, meta ?? ''),
      error: (message, meta) => console.error(message, meta ?? ''),
    },
  });

  if (!voucher.enabled) {
    console.warn('VOUCHER_ENABLED is false: the voucher routes answer 404.');
  }

  const app = createHostApp({ voucher, pool });
  const server = app.listen(config.port, () => {
    console.log(`host-app listening on http://localhost:${config.port}`);
    console.log(`health: http://localhost:${config.port}/health`);
  });

  const shutdown = (signal: string) => {
    console.log(`${signal} received, shutting down`);
    server.close(() => {
      void pool.end().then(() => process.exit(0));
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  console.error('host-app failed to start', error);
  process.exit(1);
});
