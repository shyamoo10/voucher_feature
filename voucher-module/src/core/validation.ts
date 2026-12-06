import { z } from 'zod';
import { validationError } from './errors';

const idSchema = z.string().min(1).max(200);
const isoDateSchema = z
  .string()
  .trim()
  .min(1)
  .refine((value) => !Number.isNaN(Date.parse(value)), 'Must be a valid ISO-8601 date');

export const cartItemSchema = z.object({
  productId: idSchema,
  categoryId: idSchema.nullish(),
  name: z.string().max(200).optional(),
  quantity: z.number().int().min(1).max(100_000),
  unitPrice: z.number().int().min(0).max(1_000_000_000),
});

export const cartSchema = z.object({
  items: z.array(cartItemSchema).min(1).max(200),
  /** Accepted for compatibility; never trusted. The module always sums items. */
  subtotal: z.number().int().min(0).max(1_000_000_000).optional(),
  shippingFee: z.number().int().min(0).max(1_000_000_000).default(0),
  currency: z
    .string()
    .trim()
    .length(3)
    .transform((value) => value.toUpperCase())
    .optional(),
});

export const voucherContextSchema = z.object({
  cart: cartSchema,
  userId: idSchema.optional(),
  isFirstOrder: z.boolean().default(false),
  appliedVoucherCodes: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
});

export const validateBodySchema = voucherContextSchema.extend({
  code: z.string().trim().min(1).max(40),
});

export const redeemBodySchema = validateBodySchema.extend({
  orderId: idSchema,
});

export const releaseBodySchema = z.object({
  orderId: idSchema,
});

export const eligibilitySchema = z.object({
  productIds: z.array(idSchema).max(2000).default([]),
  categoryIds: z.array(idSchema).max(2000).default([]),
  excludedProductIds: z.array(idSchema).max(2000).default([]),
  firstOrderOnly: z.boolean().default(false),
  allowedUserIds: z.array(idSchema).max(5000).default([]),
});

const codeSchema = z
  .string()
  .trim()
  .min(3)
  .max(40)
  .regex(/^[A-Za-z0-9_-]+$/, 'Code may only contain letters, numbers, dash and underscore');

export const voucherDefinitionBaseSchema = z
  .object({
    code: codeSchema.optional(),
    name: z.string().trim().min(1).max(120),
    description: z.string().trim().max(500).nullish(),
    type: z.enum(['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING']),
    value: z.number().int().min(0).max(100_000_000).default(0),
    maxDiscountAmount: z.number().int().positive().max(100_000_000).nullish(),
    minOrderAmount: z.number().int().min(0).max(100_000_000).default(0),
    startsAt: isoDateSchema.optional(),
    expiresAt: isoDateSchema.nullish(),
    status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'EXPIRED']).default('DRAFT'),
    usageLimitTotal: z.number().int().positive().max(10_000_000).nullish(),
    usageLimitPerUser: z.number().int().positive().max(10_000).nullish(),
    eligibility: eligibilitySchema.default({
      productIds: [],
      categoryIds: [],
      excludedProductIds: [],
      firstOrderOnly: false,
      allowedUserIds: [],
    }),
    stackable: z.boolean().default(false),
    currency: z
      .string()
      .trim()
      .length(3)
      .transform((value) => value.toUpperCase())
      .default('INR'),
    createdBy: z.string().max(200).nullish(),
  });

export const voucherDefinitionSchema = voucherDefinitionBaseSchema.superRefine((voucher, ctx) => {
    if (voucher.type === 'PERCENTAGE' && (voucher.value < 1 || voucher.value > 100)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'PERCENTAGE value must be an integer between 1 and 100',
      });
    }
    if (voucher.type === 'FIXED_AMOUNT' && voucher.value < 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['value'],
        message: 'FIXED_AMOUNT value must be at least 1 minor unit',
      });
    }
    if (voucher.startsAt && voucher.expiresAt) {
      if (Date.parse(voucher.expiresAt) <= Date.parse(voucher.startsAt)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['expiresAt'],
          message: 'expiresAt must be after startsAt',
        });
      }
    }
});

/** PUT/PATCH accepts any subset; the service merges it with the stored voucher. */
export const voucherUpdateSchema = z.object({
  code: codeSchema.optional(),
  name: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().max(500).nullish(),
  type: z.enum(['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING']).optional(),
  value: z.number().int().min(0).max(100_000_000).optional(),
  maxDiscountAmount: z.number().int().positive().max(100_000_000).nullish(),
  minOrderAmount: z.number().int().min(0).max(100_000_000).optional(),
  startsAt: isoDateSchema.optional(),
  expiresAt: isoDateSchema.nullish(),
  status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'EXPIRED']).optional(),
  usageLimitTotal: z.number().int().positive().max(10_000_000).nullish(),
  usageLimitPerUser: z.number().int().positive().max(10_000).nullish(),
  eligibility: eligibilitySchema.optional(),
  stackable: z.boolean().optional(),
  currency: z
    .string()
    .trim()
    .length(3)
    .transform((value) => value.toUpperCase())
    .optional(),
});

export const bulkGenerateSchema = voucherDefinitionBaseSchema
  .omit({ code: true })
  .extend({
    count: z.number().int().min(1).max(10_000),
    prefix: z.string().trim().max(12).regex(/^[A-Za-z0-9_-]*$/).optional(),
    codeLength: z.number().int().min(5).max(24).default(8),
  });

export const listQuerySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z.enum(['DRAFT', 'ACTIVE', 'PAUSED', 'EXPIRED']).optional(),
  type: z.enum(['PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING']).optional(),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
  includeDeleted: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((value) => value === true || value === 'true')
    .optional(),
});

export const availableQuerySchema = z.object({
  /** URL-encoded JSON cart, e.g. encodeURIComponent(JSON.stringify(cart)). */
  cart: z.string().min(2).max(50_000),
  isFirstOrder: z
    .union([z.boolean(), z.enum(['true', 'false'])])
    .transform((value) => value === true || value === 'true')
    .optional(),
});

export const paginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(10),
});

/** Parse with a consistent 422 error payload. */
export function parseOrThrow<T extends z.ZodTypeAny>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw validationError(
      result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    );
  }
  return result.data;
}
