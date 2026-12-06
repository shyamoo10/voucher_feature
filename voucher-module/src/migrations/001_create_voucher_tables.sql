-- Voucher module migration 001.
-- Only tables prefixed with voucher_ are created, altered or read by the module.

CREATE TABLE IF NOT EXISTS voucher_vouchers (
  id text PRIMARY KEY,
  code text NOT NULL,
  name text NOT NULL,
  description text,
  type text NOT NULL CHECK (type IN ('PERCENTAGE', 'FIXED_AMOUNT', 'FREE_SHIPPING')),
  value integer NOT NULL CHECK (value >= 0),
  max_discount_amount integer CHECK (max_discount_amount IS NULL OR max_discount_amount > 0),
  min_order_amount integer NOT NULL DEFAULT 0 CHECK (min_order_amount >= 0),
  starts_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz,
  status text NOT NULL DEFAULT 'DRAFT'
    CHECK (status IN ('DRAFT', 'ACTIVE', 'PAUSED', 'EXPIRED')),
  usage_limit_total integer CHECK (usage_limit_total IS NULL OR usage_limit_total > 0),
  usage_limit_per_user integer CHECK (usage_limit_per_user IS NULL OR usage_limit_per_user > 0),
  eligibility jsonb NOT NULL DEFAULT '{"productIds":[],"categoryIds":[],"excludedProductIds":[],"firstOrderOnly":false,"allowedUserIds":[]}'::jsonb,
  stackable boolean NOT NULL DEFAULT false,
  currency text NOT NULL DEFAULT 'INR',
  created_by text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

-- Codes are unique regardless of case.
CREATE UNIQUE INDEX IF NOT EXISTS voucher_vouchers_code_unique_idx
  ON voucher_vouchers (upper(code));

CREATE INDEX IF NOT EXISTS voucher_vouchers_status_idx
  ON voucher_vouchers (status);

CREATE INDEX IF NOT EXISTS voucher_vouchers_created_at_idx
  ON voucher_vouchers (created_at DESC);

CREATE TABLE IF NOT EXISTS voucher_redemptions (
  id text PRIMARY KEY,
  voucher_id text NOT NULL REFERENCES voucher_vouchers (id) ON DELETE CASCADE,
  order_id text NOT NULL,
  user_id text NOT NULL,
  discount_amount integer NOT NULL CHECK (discount_amount >= 0),
  currency text NOT NULL,
  status text NOT NULL CHECK (status IN ('RESERVED', 'REDEEMED', 'RELEASED')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  released_at timestamptz
);

-- One order can redeem at most one voucher.
CREATE UNIQUE INDEX IF NOT EXISTS voucher_redemptions_order_unique_idx
  ON voucher_redemptions (order_id);

CREATE INDEX IF NOT EXISTS voucher_redemptions_voucher_idx
  ON voucher_redemptions (voucher_id, status);

CREATE INDEX IF NOT EXISTS voucher_redemptions_user_idx
  ON voucher_redemptions (voucher_id, user_id, status);
