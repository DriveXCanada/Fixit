#!/usr/bin/env bash
# Run the migrations, seed and pgTAP tests against a THROWAWAY plain Postgres
# (15+, with the pgtap extension installed), without Docker or the Supabase CLI.
#
#   DATABASE_URL=postgres://postgres@localhost:5432/fixit_test scripts/test-db.sh
#
# The database is dropped and recreated. Never point this at a real project.
# With the Supabase CLI and Docker, use `supabase db reset && supabase test db`.
set -euo pipefail

: "${DATABASE_URL:?set DATABASE_URL to a throwaway database}"
root="$(cd "$(dirname "$0")/.." && pwd)"
db_name="${DATABASE_URL##*/}"; db_name="${db_name%%\?*}"
admin_url="${DATABASE_URL%/*}/postgres"

psql "$admin_url" -v ON_ERROR_STOP=1 -q -c "drop database if exists \"$db_name\"" -c "create database \"$db_name\""

run() { psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -q -X -f "$1"; }

run "$root/scripts/supabase_stub.sql"
for f in "$root"/supabase/migrations/*.sql; do run "$f"; done
run "$root/supabase/seed.sql"

status=0
for t in "$root"/supabase/tests/database/*.test.sql; do
  echo "# $(basename "$t")"
  out="$(psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -X -At -f "$t" 2>&1)" || status=1
  echo "$out" | grep -E '^(ok|not ok|#|[0-9]+\.\.[0-9]+)|ERROR' || true
  if echo "$out" | grep -Eq '^not ok|Looks like you failed|Looks like you planned|ERROR'; then status=1; fi
done
exit $status
