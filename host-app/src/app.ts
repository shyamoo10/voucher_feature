import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import type { Pool } from 'pg';
import type { VoucherModule } from 'voucher-module';

export interface HostAppOptions {
  voucher: VoucherModule;
  pool: Pool;
}

export function createHostApp(options: HostAppOptions): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', async (_req, res) => {
    try {
      await options.pool.query('SELECT 1');
      res.json({
        status: 'ok',
        database: 'up',
        voucherEnabled: options.voucher.enabled,
      });
    } catch (error) {
      res.status(503).json({
        status: 'error',
        database: 'down',
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });

  app.use('/api/v1/vouchers', options.voucher.router);

  app.use((_req, res) => {
    res.status(404).json({
      error: { code: 'NOT_FOUND', message: 'Route not found.' },
    });
  });

  app.use(
    (
      error: unknown,
      _req: Request,
      res: Response,
      _next: NextFunction,
    ) => {
      if (error instanceof SyntaxError) {
        res.status(400).json({
          error: { code: 'INVALID_JSON', message: 'The request body is not valid JSON.' },
        });
        return;
      }
      console.error('unhandled host-app error', error);
      res.status(500).json({
        error: { code: 'INTERNAL_ERROR', message: 'Something went wrong.' },
      });
    },
  );

  return app;
}
