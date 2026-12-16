#!/bin/sh
# Entrypoint runs as root before the official image drops privileges.
set -eu
key=/run/folio-db/app
if [ ! -s "$key" ]; then
  if [ -s "$PGDATA/PG_VERSION" ]; then
    echo 'Database exists but the matching Folio secret volume is missing.' >&2
    exit 1
  fi
  (umask 077; od -An -N32 -tx1 /dev/urandom | tr -d ' \n' > "$key")
fi
test "$(wc -c < "$key")" -eq 64
chown postgres:10001 "$key"
chmod 0440 "$key"
# The maintenance role is used only via the private database socket.
if [ ! -s "$PGDATA/PG_VERSION" ]; then
  POSTGRES_PASSWORD="$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')"
  export POSTGRES_PASSWORD
fi
exec docker-entrypoint.sh postgres -c max_parallel_workers=0 -c max_parallel_workers_per_gather=0
