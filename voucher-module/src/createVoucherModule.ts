import { Router } from 'express';
import { createVoucherRouter, type GetUser, type RateLimitHook } from './adapters/http/express';
import type { VoucherModuleConfig, VoucherRepository, VoucherService } from './core/ports';
import { createVoucherService } from './core/service';
import type { LoggerLike, VoucherEvent } from './core/types';

export interface CreateVoucherModuleOptions {
  /** The database adapter (Postgres, in-memory, or one you wrote). */
  db: VoucherRepository;
  /** Host auth adapter, e.g. `(req) => ({ userId, isAdmin })`. */
  getUser: GetUser;
  logger?: LoggerLike;
  /** `enabled` defaults to the VOUCHER_ENABLED environment variable (false). */
  config?: Partial<VoucherModuleConfig>;
  onEvent?: (event: VoucherEvent) => void | Promise<void>;
  /** Optional hook run before POST /validate (rate limiting). */
  rateLimit?: RateLimitHook;
  clock?: () => Date;
  generateId?: () => string;
}

export interface VoucherModule {
  /** False when the feature flag is off. */
  enabled: boolean;
  /** Mount this. Answers 404 with VOUCHER_DISABLED while disabled. */
  router: Router;
  /** Call directly from checkout code; every method throws VOUCHER_DISABLED while disabled. */
  service: VoucherService;
}

/** VOUCHER_ENABLED is off unless it is explicitly set to a truthy value. */
export function isVoucherEnabled(value: string | undefined = process.env.VOUCHER_ENABLED): boolean {
  if (typeof value !== 'string') return false;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function createDisabledRouter(): Router {
  const router = Router();
  router.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'VOUCHER_DISABLED',
        message: 'The voucher feature is disabled.',
      },
    });
  });
  return router;
}

/**
 * Builds the service and router. Nothing is mounted for you: mount
 * `voucher.router` yourself, and gate checkout calls on `voucher.enabled`.
 */
export function createVoucherModule(options: CreateVoucherModuleOptions): VoucherModule {
  const enabled = options.config?.enabled ?? isVoucherEnabled();
  const config: VoucherModuleConfig = {
    enabled,
    maxBulkGenerate: options.config?.maxBulkGenerate ?? 500,
  };

  const service = createVoucherService({
    repository: options.db,
    config,
    clock: options.clock,
    generateId: options.generateId,
    logger: options.logger,
    onEvent: options.onEvent,
  });

  const router = enabled
    ? createVoucherRouter({
        service,
        getUser: options.getUser,
        rateLimit: options.rateLimit,
        logger: options.logger,
      })
    : createDisabledRouter();

  return { enabled, router, service };
}
