#!/usr/bin/env bash
# Cloud dev environment setup. Run from the folder that holds the repo checkout.
set -euo pipefail

# Postgres 16 is preinstalled in the image: start it and create the dev DB.
service postgresql start
for i in $(seq 1 20); do pg_isready -q && break; sleep 1; done
su postgres -c "psql -tAc \"SELECT 1 FROM pg_roles WHERE rolname='game'\"" | grep -q 1 \
  || su postgres -c "psql -c \"CREATE ROLE game LOGIN PASSWORD 'game' CREATEDB\""
for db in game_dev game_test; do
  su postgres -c "psql -tAc \"SELECT 1 FROM pg_database WHERE datname='$db'\"" | grep -q 1 \
    || su postgres -c "createdb -O game $db"
done

# Install JS dependencies with the pnpm version pinned in package.json.
if [ -f aa1942-not-aa1942/package.json ]; then
  cd aa1942-not-aa1942
  corepack enable
  pnpm install --frozen-lockfile
  [ -f .env ] || cp .env.example .env
fi
