import express, { type Express } from 'express';
import {
  createMemoryVoucherRepository,
  createVoucherModule,
  type VoucherModule,
} from 'voucher-module';

/**
 * Second host proof: a different app shape, a fake auth function and the
 * in-memory adapter. No Postgres, no demo auth headers, no host-app imports —
 * exactly the steps described in migration-kit/INTEGRATION.md.
 */
export interface SecondHost {
  app: Express;
  voucher: VoucherModule;
}

export function createSecondHost(): SecondHost {
  const voucher = createVoucherModule({
    db: createMemoryVoucherRepository(),
    config: { enabled: true, maxBulkGenerate: 5 },
    getUser: () => ({ userId: 'second-host-shopper', isAdmin: false }),
    onEvent: (event) => {
      console.log(`[second-host] ${event.type}`);
    },
  });

  const app = express();
  app.use(express.json());
  app.use('/vouchers', voucher.router);
  return { app, voucher };
}
