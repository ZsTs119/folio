# Self-host Folio

[Home](../../README.md) · [简体中文](self-host.zh-CN.md) · [Using Folio](usage.md)

```mermaid
flowchart LR
    U[Browser] -->|/folio/| A[Go API + React]
    A --> P[(PostgreSQL)]
    A --> V[(Private files)]
    P --> W[Media worker]
    W --> V
    W --> P
```

## First boot

Use Docker Engine 28 or newer and the Compose v2 plugin on a machine with room for originals, thumbnails, video proxies, temporary parts and backups. The first build downloads base images and packages. Linux amd64 is the reference target. From the project directory, on a fresh instance, run the following.

```bash
docker compose --parallel 1 up -d --build
docker compose --parallel 1 ps -a
docker compose --parallel 1 exec api setup-admin
```

The database becomes healthy, the one-shot `migrate` service exits with code 0, and `api` serves the site. Once the API is healthy the media worker starts. The last command asks twice for a temporary password without echoing it. Use at least 10 characters and at most 72 bytes. Sign in at [the local site](http://127.0.0.1:18674/folio/) as `admin` and change the password. Subsequent starts do not require setup.

Keep the same project name on every start. If you rename the checkout, set `COMPOSE_PROJECT_NAME` to the previous project name first. Changing it can create a different set of volumes. Run `docker compose --parallel 1 ps -a` to check the current project.

## Storage and access

| Resource | Purpose |
| --- | --- |
| `postgres` | PostgreSQL 17 data. Folio uses the dedicated `folio_selfhost` schema and a non-superuser role. |
| `db-auth` | Generated database login material. Keep this volume private and paired with the database. |
| `library` | Originals, previews, avatars and upload parts. Both application services run as UID/GID 10001. |

The default host binding is `127.0.0.1:18674`. [Docker documents an older localhost publishing limitation](https://docs.docker.com/engine/network/port-publishing/). The database port is internal. No cloud credentials or extra service accounts are needed.

To customize, copy [the example](../../.env.example) to `.env` before creating the library. Use an absolute private directory for `FOLIO_STORAGE` if you need a bind mount. The mount must already be present and writable by UID 10001. Verify free space, ownership, rename behavior, backup and restore on the target filesystem. Changing a mount never copies previous files. Keep originals outside the web root. No NAS appliance is certified here.

For remote users, keep the host binding private and use a trusted HTTPS reverse proxy on the host. Forward the complete `/folio/` path, including `/folio/api/v1`, preserve the external host, and support long uploads and byte ranges. Set `FOLIO_ORIGIN` to the exact external origin including the scheme and nonstandard port, with no path or trailing slash. HTTPS enables secure cookies. Recreate services after changes. For a different local port change both `FOLIO_PORT` and `FOLIO_ORIGIN`. The Compose profile is for one API instance with local files. Existing TOS deployments use separate configuration.

Set `FOLIO_SOURCE_URL` to the HTTPS URL of the actual corresponding source tree or source archive for your running version. Include required build scripts. Folio displays the link in Settings → Profile. Do not put credentials or temporary signatures in this URL. See [license section 13](../../LICENSE).

## Back up and restore

The examples use Bash. Schedule downtime, finish active transfers and wait for the preview queue to settle. Keep the backup outside the checkout on private storage. Treat it as sensitive. Record the image ID, code revision, Compose project name, storage path and configuration separately. An exit on error can leave the application stopped. Inspect the failure before resuming.

```bash
set -eu
umask 077
backup="$HOME/folio-backup-$(date +%Y%m%d-%H%M%S)"
mkdir "$backup"
mkdir "$backup/library"
docker compose --parallel 1 stop worker
docker compose --parallel 1 stop api
docker compose --parallel 1 exec -T db pg_dump -U postgres -d folio -Fc --no-owner --no-acl -n folio_selfhost > "$backup/folio.dump"
docker compose --parallel 1 cp api:/var/lib/folio/. "$backup/library"
docker compose --parallel 1 exec -T db pg_restore -l < "$backup/folio.dump" > "$backup/catalog.txt"
docker compose --parallel 1 up -d --no-build
```

For a recovery drill use a fresh terminal, set `backup` to the absolute directory above, and use the same source revision and PostgreSQL major version. Confirm the project and recovery folder do not exist. Run as the owner of the restored files, with the recovered directory writable by UID 10001. On Linux, arrange that ownership before starting the API. Windows Docker Desktop bind mounts can handle ownership differently.

```bash
set -eu
export COMPOSE_PROJECT_NAME="folio-recovery-$(date +%Y%m%d-%H%M%S)"
export FOLIO_PORT=18675
export FOLIO_ORIGIN=http://127.0.0.1:18675
export FOLIO_STORAGE="$HOME/$COMPOSE_PROJECT_NAME"
mkdir -m 700 "$FOLIO_STORAGE"
cp -a "$backup/library/." "$FOLIO_STORAGE/"
docker compose --parallel 1 up -d --wait db
docker compose --parallel 1 exec -T db pg_restore -U postgres -d folio --no-owner --no-acl --role=folio_app --exit-on-error < "$backup/folio.dump"
docker compose --parallel 1 up -d --build
```

Inspect [the recovery instance](http://127.0.0.1:18675/folio/). Use existing accounts. Verify original file hashes, folder relationships, collections, restricted copies, preview playback and resumed uploads. Stop the recovery project once checked. Never point the drill at a live data directory.

## Upgrades and troubleshooting

1. Back up first and test recovery. Read the [changelog](../../CHANGELOG.md) before switching revisions. Keep the project name, volumes and PostgreSQL major version stable.
2. Run `docker compose --parallel 1 up -d --build`. Check `docker compose --parallel 1 ps -a` and `curl -fsS http://127.0.0.1:18674/folio/api/v1/health`. Sign in, upload a small clip, wait for the preview and compare the downloaded original.
3. If migration fails, stop application writes and inspect the migration state. Keep the database and file volumes together. Return to the previous compatible application build or restore an isolated backup. Never clear the dirty flag, downgrade shared data or initialize an existing library as a shortcut.
4. For pending previews, inspect worker status, disk space, shared volume access and FFmpeg availability. For sign-in errors, check the exact origin and HTTPS configuration. Use `docker compose --parallel 1 stop` to stop the stack while preserving volumes.
