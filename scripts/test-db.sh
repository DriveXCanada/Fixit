#!/usr/bin/env bash
# Recreate a THROWAWAY Postgres database (15+, with the pgtap extension
# installed), apply the migrations with scripts/migrate.mjs, load the seed and
# run the pgTAP tests.
#
#   DATABASE_URL=postgres://postgres:postgres@localhost:5432/squeezein_test npm run test:db
#
# The database is dropped and recreated. Never point this at Railway.
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL to a throwaway database}"
case "$DATABASE_URL" in
  *railway*|*rlwy*) echo "refusing to run against what looks like a Railway database" >&2; exit 1 ;;
esac
root="$(cd "$(dirname "$0")/.." && pwd)"
db_name="${DATABASE_URL##*/}"; db_name="${db_name%%\?*}"
admin_url="${DATABASE_URL%/*}/postgres"

psql "$admin_url" -v ON_ERROR_STOP=1 -q -c "drop database if exists \"$db_name\"" -c "create database \"$db_name\""

node "$root/scripts/migrate.mjs"
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -X -f "$root/db/seed.sql"

status=0
for t in "$root"/db/tests/*.test.sql; do
  echo "# $(basename "$t")"
  out="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -At -f "$t" 2>&1)" || status=1
  echo "$out" | grep -E '^(ok|not ok|#|[0-9]+\.\.[0-9]+)|ERROR' || true
  if echo "$out" | grep -Eq '^not ok|Looks like you failed|Looks like you planned|ERROR'; then status=1; fi
done
exit $status
