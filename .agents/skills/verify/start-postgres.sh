#!/usr/bin/env bash
# Starts a throwaway Postgres 17 + pgvector without Docker, provisions it the
# way compose and e2e/support/db-server.ts do, and migrates it. Prints the
# POSTGRES_URL to export. Needs initdb/pg_ctl/psql on PATH and pgvector
# installed for that server. Stop it with: pg_ctl -D "$VERIFY_PG_DIR" stop
set -euo pipefail

port="${VERIFY_PG_PORT:-55433}"
dir="${VERIFY_PG_DIR:-${TMPDIR:-/tmp}/stead-verify-pg}"
root="$(git rev-parse --show-toplevel)"

# initdb refuses to run as root; cloud sessions usually are root.
as_owner=()
if [ "$(id -u)" = 0 ]; then
  as_owner=(runuser -u postgres --)
fi

pg_ctl -D "$dir" stop -m fast >/dev/null 2>&1 || true
rm -rf "$dir"
mkdir -p "$dir"
[ "${#as_owner[@]}" -eq 0 ] || chown postgres "$dir"

"${as_owner[@]}" initdb -D "$dir" -U postgres -A trust >/dev/null
"${as_owner[@]}" pg_ctl -D "$dir" -l "$dir/server.log" -w \
  -o "-p $port -c listen_addresses=localhost -k $dir" start >/dev/null

psql_su=(psql -h localhost -p "$port" -U postgres -q -v ON_ERROR_STOP=1)
"${psql_su[@]}" -d postgres -c "CREATE DATABASE stead"
for file in "$root"/docker/postgres/initdb/*.sql; do
  "${psql_su[@]}" -d stead -f "$file"
done

url="postgres://app:app@localhost:$port/stead"
POSTGRES_URL="$url" pnpm --filter api db:migrate >/dev/null
"${psql_su[@]}" -d stead -f "$root/docker/postgres/rls-function-owner.sql"

echo "POSTGRES_URL=$url"
