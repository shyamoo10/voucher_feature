import { Router } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { isVoucherError, VoucherError } from '../../core/errors';
import type { VoucherService } from '../../core/ports';
import type { AuthActor, VoucherContext } from '../../core/types';
import {
  availableQuerySchema,
  bulkGenerateSchema,
  campaignImportBodySchema,
  cartSchema,
  listQuerySchema,
  paginationQuerySchema,
  parseOrThrow,
  redeemBodySchema,
  releaseBodySchema,
  validateBodySchema,
  voucherDefinitionSchema,
  voucherUpdateSchema,
} from '../../core/validation';

/** Supplied by the host: turn a request into the current user, or null. */
export type GetUser = (req: Request) => AuthActor | null | Promise<AuthActor | null>;

/** Supplied by the host: throw to reject, or return to allow. */
export type RateLimitHook = (req: Request) => void | Promise<void>;

export interface VoucherRouterOptions {
  service: VoucherService;
  getUser: GetUser;
  /** Called before POST /validate. No-op when omitted. */
  rateLimit?: RateLimitHook;
  logger?: {
    error?: (message: string, meta?: Record<string, unknown>) => void;
  };
}

type AsyncRoute = (req: Request, res: Response, next: NextFunction) => Promise<void>;

function wrap(handler: AsyncRoute): RequestHandler {
  return (req, res, next) => {
    handler(req, res, next).catch(next);
  };
}

function toContext(
  body: {
    cart: VoucherContext['cart'];
    isFirstOrder: boolean;
    appliedVoucherCodes: string[];
    userId?: string;
  },
  actor: AuthActor,
): VoucherContext {
  return {
    userId: actor.userId,
    isFirstOrder: body.isFirstOrder,
    cart: body.cart,
    appliedVoucherCodes: body.appliedVoucherCodes,
  };
}

function parseCartJson(raw: string): VoucherContext['cart'] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new VoucherError('VALIDATION_ERROR', 'Request validation failed.', 422, [
      { path: 'cart', message: 'cart must be valid JSON' },
    ]);
  }
  return parseOrThrow(cartSchema, parsed);
}

/**
 * One CSV cell. A leading =, +, - or @ is prefixed with a single quote so a
 * spreadsheet treats partner-supplied text as text, not as a formula.
 */
function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  const safe = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

function csvDocument(header: string[], rows: unknown[][]): string {
  return `${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

function safeFileNamePart(value: string): string {
  return value.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '_');
}

function sendCsv(res: Response, filename: string, body: string): void {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(body);
}

export function createVoucherRouter(options: VoucherRouterOptions): Router {
  const router = Router();
  const { service } = options;

  async function requireUser(req: Request): Promise<AuthActor> {
    const actor = await options.getUser(req);
    if (!actor || typeof actor.userId !== 'string' || actor.userId.length === 0) {
      throw new VoucherError('UNAUTHORIZED', 'Authentication is required.', 401);
    }
    return actor;
  }

  async function requireAdmin(req: Request): Promise<AuthActor> {
    const actor = await requireUser(req);
    if (!actor.isAdmin) {
      throw new VoucherError('FORBIDDEN', 'Administrator access is required.', 403);
    }
    return actor;
  }

  // ---------------------------------------------------------------- admin ---

  router.post(
    '/admin',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      const body = parseOrThrow(voucherDefinitionSchema, req.body);
      const voucher = await service.create(body, actor);
      res.status(201).json({ voucher });
    }),
  );

  router.get(
    '/admin',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      const query = parseOrThrow(listQuerySchema, req.query);
      const page = await service.list(
        {
          search: query.search,
          status: query.status,
          type: query.type,
          campaign: query.campaign,
          page: query.page,
          pageSize: query.pageSize,
          includeDeleted: query.includeDeleted,
        },
        actor,
      );
      res.json(page);
    }),
  );

  // Campaign routes are registered before `/admin/:id`, otherwise Express
  // would match `/admin/campaigns` as a voucher id.

  router.get(
    '/admin/campaigns',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      res.json({ campaigns: await service.listCampaigns(actor) });
    }),
  );

  router.post(
    '/admin/campaigns/:campaign/import',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      const body = parseOrThrow(campaignImportBodySchema, req.body);
      res.status(201).json(await service.importCodes(req.params.campaign, body, actor));
    }),
  );

  router.get(
    '/admin/campaigns/:campaign/codes.csv',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      const rows = await service.campaignCodeRows(req.params.campaign, actor);
      sendCsv(
        res,
        `campaign-${safeFileNamePart(req.params.campaign)}-codes.csv`,
        csvDocument(
          ['code', 'status', 'usageLimitTotal', 'usageLimitPerUser', 'expiresAt', 'redemptions'],
          rows.map((row) => [
            row.code,
            row.status,
            row.usageLimitTotal,
            row.usageLimitPerUser,
            row.expiresAt,
            row.redemptions,
          ]),
        ),
      );
    }),
  );

  router.get(
    '/admin/campaigns/:campaign/redemptions.csv',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      const rows = await service.campaignRedemptionRows(req.params.campaign, actor);
      sendCsv(
        res,
        `campaign-${safeFileNamePart(req.params.campaign)}-redemptions.csv`,
        csvDocument(
          [
            'code',
            'orderId',
            'userId',
            'discountAmount',
            'currency',
            'status',
            'createdAt',
            'releasedAt',
          ],
          rows.map((row) => [
            row.code,
            row.orderId,
            row.userId,
            row.discountAmount,
            row.currency,
            row.status,
            row.createdAt,
            row.releasedAt,
          ]),
        ),
      );
    }),
  );

  router.get(
    '/admin/:id',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      const detail = await service.get(req.params.id, actor);
      res.json(detail);
    }),
  );

  router.patch(
    '/admin/:id',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      const patch = parseOrThrow(voucherUpdateSchema, req.body);
      const voucher = await service.update(req.params.id, patch, actor);
      res.json({ voucher });
    }),
  );

  router.post(
    '/admin/bulk-generate',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      const body = parseOrThrow(bulkGenerateSchema, req.body);
      const vouchers = await service.bulkGenerate(body, actor);
      res.status(201).json({ vouchers });
    }),
  );

  router.post(
    '/admin/:id/pause',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      res.json({ voucher: await service.pause(req.params.id, actor) });
    }),
  );

  router.post(
    '/admin/:id/activate',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      res.json({ voucher: await service.activate(req.params.id, actor) });
    }),
  );

  router.delete(
    '/admin/:id',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      await service.remove(req.params.id, actor);
      res.status(204).send();
    }),
  );

  router.get(
    '/admin/:id/redemptions',
    wrap(async (req, res) => {
      const actor = await requireAdmin(req);
      const query = parseOrThrow(paginationQuerySchema, req.query);
      res.json(
        await service.listRedemptions(req.params.id, query.page, query.pageSize, actor),
      );
    }),
  );

  // ------------------------------------------------------------- customers ---

  router.get(
    '/available',
    wrap(async (req, res) => {
      const actor = await requireUser(req);
      const query = parseOrThrow(availableQuerySchema, req.query);
      const cart = parseCartJson(query.cart);
      const context: VoucherContext = {
        userId: actor.userId,
        isFirstOrder: query.isFirstOrder ?? false,
        cart,
        appliedVoucherCodes: [],
      };
      res.json({ vouchers: await service.listAvailable(context) });
    }),
  );

  router.post(
    '/validate',
    wrap(async (req, res) => {
      const actor = await requireUser(req);
      if (options.rateLimit) await options.rateLimit(req);
      const body = parseOrThrow(validateBodySchema, req.body);
      const result = await service.validate({
        code: body.code,
        context: toContext(body, actor),
      });
      res.json(result);
    }),
  );

  router.post(
    '/redeem',
    wrap(async (req, res) => {
      const actor = await requireUser(req);
      const body = parseOrThrow(redeemBodySchema, req.body);
      const result = await service.redeem({
        code: body.code,
        orderId: body.orderId,
        context: toContext(body, actor),
      });
      res.status(201).json(result);
    }),
  );

  router.post(
    '/release',
    wrap(async (req, res) => {
      await requireUser(req);
      const body = parseOrThrow(releaseBodySchema, req.body);
      res.json(await service.release({ orderId: body.orderId }));
    }),
  );

  // One consistent error payload for everything under this router.
  router.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (isVoucherError(error)) {
      res.status(error.status).json({
        error: {
          code: error.code,
          message: error.message,
          ...(error.details === undefined ? {} : { details: error.details }),
        },
      });
      return;
    }

    options.logger?.error?.('unhandled voucher route error', {
      error: error instanceof Error ? error.message : String(error),
    });
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Something went wrong.' },
    });
  });

  return router;
}
