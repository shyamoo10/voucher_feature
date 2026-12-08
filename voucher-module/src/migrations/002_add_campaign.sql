-- Voucher module migration 002.
-- Adds an optional partner campaign label (for example BLUE_LIGHT_CARD) so
-- codes that belong to one offer can be reported and exported together.
-- Safe to run more than once.

ALTER TABLE voucher_vouchers
  ADD COLUMN IF NOT EXISTS campaign text;

CREATE INDEX IF NOT EXISTS voucher_vouchers_campaign_idx
  ON voucher_vouchers (campaign)
  WHERE campaign IS NOT NULL;
