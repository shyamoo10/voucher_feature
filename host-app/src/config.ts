import 'dotenv/config';

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `${name} is required. Copy .env.example to .env, or start the app with docker compose.`,
    );
  }
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 4000),
  databaseUrl: required('DATABASE_URL'),
  voucherEnabled: ['1', 'true', 'yes', 'on'].includes(
    (process.env.VOUCHER_ENABLED ?? 'false').toLowerCase(),
  ),
};
