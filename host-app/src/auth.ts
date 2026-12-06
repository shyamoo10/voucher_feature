import type { Request } from 'express';
import type { AuthActor } from 'voucher-module';

/**
 * DEMO AUTH ONLY.
 *
 * The frontend sends `x-demo-user` and `x-demo-admin` so the demo can switch
 * between a customer and an admin. A real backend must replace this with its
 * own verified session/JWT; see voucher-module auth examples.
 */
export function demoGetUser(req: Request): AuthActor | null {
  const userId = req.header('x-demo-user');
  if (!userId) return null;
  return {
    userId,
    isAdmin: req.header('x-demo-admin') === 'true',
  };
}
