#!/bin/sh
set -e

echo "applying voucher migrations and seeding demo data"
if ! node dist/seed.js; then
  echo "WARNING: seeding failed; starting the API anyway"
fi

exec node dist/server.js
