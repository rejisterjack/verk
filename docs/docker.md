# Running Verk in Docker

Verk is still one Next.js app against Postgres: the Vercel + Neon deploy in
[deployment.md](deployment.md) is unchanged and stays the install story. This
page is the other way to run it — as a container stack, on a laptop or a single
VM, with nothing to install but Docker
([ADR 0014](decisions/0014-optional-container-packaging.md)).

## What `docker compose up` starts

| Service | Image | Role |
| --- | --- | --- |
| `db` | `pgvector/pgvector:pg17` | Postgres with `pg_trgm`, `pgcrypto` and `pgvector`; the data lives in the `verk-db` volume. Not published to the host. |
| `storage` | `rustfs/rustfs:1.0.7` | [RustFS](https://rustfs.com), an S3-compatible object store, for issue attachments, document images and knowledge exports. Private: the app streams a file only after authorizing the request. Publishes no port — the console is opt-in (see [Object storage](#object-storage)). |
| `init` | `verk-tools` | A one-shot that runs on every start: wait for the database → `prisma migrate deploy` → seed the demo on an empty database → create the storage bucket. `app` starts only after it succeeds. |
| `app` | `verk` | The Next.js standalone server on port 23817. |
| `cron` | `verk` | The scheduler that replaces Vercel Cron: `/api/cron/jobs` every 5 minutes, `/api/cron/cycles` daily at 06:00 UTC ([deployment.md](deployment.md#cron-topology)). |
| `tools` | `verk-tools`, profile `tools` | An operator shell for the runbook commands (`docker compose run --rm tools …`). |
| `collab` | `verk-tools`, profile `collab`, off by default | The optional realtime-collaboration server (ADR 0006) on port 4234. |

Every service has a fixed container name — `verk-postgres`, `verk-storage`,
`verk-init`, `verk-app`, `verk-cron` and `verk-collab` — rather than Compose's
generated `verk-db-1` style, so `docker logs verk-app` or
`docker exec verk-postgres psql -U verk verk` read the same as the service they
belong to. Only `tools` keeps a generated name: several of its shells can be
open at once.

## Quick start

Docker with Compose v2 (Docker Desktop has it) is the only requirement.

```sh
docker compose up -d
docker compose logs -f init      # migrations, the seed, the storage bucket, then "initialised"
```

The first build takes a few minutes: it runs the same `bun install` and
`next build --webpack` as CI, plus one production-only install for the tools
image. The database then starts empty: open <http://localhost:23817> and
register your own account. For the demo team instead (`demo@verk.dev` /
`demo1234`), set `SEED_DEMO` on the `init` service to `"true"` in
`compose.yaml` before the first start.

`GET http://localhost:23817/api/health` answers `{"ok":true,…}` once the app and
the database are up; Compose uses it as the container's health check.

## Configuration

`compose.yaml` is written for local use and is self-contained: every value
sits directly in the file — no `.env` file, no shell variables, no build
arguments. To change something, edit the file and run `docker compose up -d`
(with `--build` when the change is in `docker/Dockerfile`).

| Setting | Value | Purpose |
| --- | --- | --- |
| `POSTGRES_PASSWORD` on `db`, and inside the `DATABASE_URL` / `DIRECT_URL` of `init`, `app` and `tools` | `verk` | The database password. Change it in all four places before the first start; once the `verk-db` volume exists it keeps the old password — reset instead. |
| `RUSTFS_ACCESS_KEY` / `RUSTFS_SECRET_KEY` on `storage`, and `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` on `init`, `app` and `tools` | `verk` / `verk-local-storage-secret-change-me` | RustFS's credentials — the same pair on both sides. Set once, with the `verk-storage` volume; reset to change them. |
| `AUTH_SECRET` on `app`, `tools` and `collab` | `verk-local-development-secret-change-me` | Session and token signing. Generate with `openssl rand -base64 32`; changing it ends every session ([runbooks/secret-rotation.md](runbooks/secret-rotation.md)). |
| `CRON_SECRET` on `app`, `cron` and `tools` | `verk-local-cron-secret-change-me` | The bearer the cron sidecar sends. The cron routes answer 404 without it. |
| `AUTH_URL` on `app` and `tools` | `http://localhost:23817` | Where the app is reachable: invite links, OAuth callbacks, passkeys (bound to this host). |
| `ports` on `app` | `23817:23817` | The host port for the container's 23817 — Verk's port everywhere: `dev`, `start`, Playwright and this image all use it. A different host port needs the matching `AUTH_URL`. |
| `SEED_DEMO` on `init` | `"false"` | `"true"` seeds the demo team (`demo@verk.dev` / `demo1234`) — only while the database has no users. With `"false"` an empty database stays empty; register your own account at `/register`. |
| `LOG_LEVEL` on `app` | `info` | `debug`, `info`, `warn` or `error` — same as [`.env.example`](../.env.example). |

Every other variable in [`.env.example`](../.env.example) — GitHub sign-in,
Resend, AI, Slack, the `VERK_*` kill switches — is read at runtime: add it to
the `app` service's `environment`. `AUTH_URL` and the `NEXT_PUBLIC_*` variables
are the exception. Next.js inlines them into the bundle at build time, so they
are set in the `build` stage of `docker/Dockerfile` and need
`docker compose up -d --build`.

## Object storage

Verk keeps three kinds of bytes outside Postgres — issue attachments, the
images and files pasted into knowledge pages, and large knowledge exports —
and always through one module, `lib/object-storage`, with two drivers behind
it ([ADR 0015](decisions/0015-object-storage-is-a-driver.md)):

- **S3-compatible** (`S3_ENDPOINT`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`;
  optional `S3_REGION`, `S3_BUCKET`). The container stack uses it with RustFS.
  Files are **private**: the database keeps the app's own URL,
  `/api/files/<key>`, and the app authorizes every download — team membership
  and the issue's visibility for attachments, the page policy for document
  assets, the requesting user for exports — then streams the bytes. Nothing in
  the bucket is world-readable, and the bucket never needs a public policy.
- **Vercel Blob** (`BLOB_READ_WRITE_TOKEN`), with public URLs, as before.

Any `S3_*` variable selects the S3 driver, so a half-configured one fails
loudly instead of falling back. To run the stack without attachments, delete
the five `S3_*` lines from the `app`, `init` and `tools` services; to use
another S3-compatible store, point them at it (path-style addressing).

`init` creates the bucket when it is missing — no console visit needed — and
reports `storage.bucket.ready`.

The stack publishes nothing for storage: the app, `init` and `tools` reach it
over the internal network, and the S3 port (9000) never leaves that network.
To browse what is stored, add this to the `storage` service in `compose.yaml`,
run `docker compose up -d`, and open <http://localhost:9001> with the
`RUSTFS_*` credentials — it listens on `127.0.0.1` only. Remove it again when
you are done:

```yaml
    ports:
      - "127.0.0.1:9001:9001"
```

## What `init` does on every start

[`docker/init.mjs`](../docker/init.mjs) is the tools image's entrypoint;
Compose runs it once per `docker compose up` and starts `app` only when it
succeeds:

1. Waits up to two minutes for Postgres to accept a TCP connection.
2. Runs `prisma migrate deploy`: pending migrations only, and they are additive
   ([migrations.md](migrations.md)). A failing migration stops `init`, so the
   app never serves on a schema it was not built for.
3. Runs `prisma/seed.ts` **only** when `SEED_DEMO` is not `false` and the
   database has no users. The seed resets the demo team, so it never runs
   against a database anyone has used.
4. Runs `scripts/storage-init.mts`: creates the S3 bucket when it is missing
   and proves the credentials work — retried while RustFS is still starting.

Every step is safe to repeat: `docker compose restart app`, a second
`docker compose up -d` and host reboots change nothing. An upgrade is
`git pull` followed by `docker compose up -d --build`: the new images replace
the containers, `init` applies what is pending, and the three volumes —
database, files, Next.js cache — carry over.

The app container carries no migration tooling and needs none: it only serves.
The operator commands live in the `tools` service.

## Without Compose

The same two images run on their own against any Postgres with the three
extensions and any S3-compatible store:

```sh
docker build -f docker/Dockerfile -t verk .
docker build -f docker/Dockerfile -t verk-tools --target tools .
docker network create verk
# Database and object storage: any Postgres with pgvector, any S3 store.
docker run -d --name verk-postgres --network verk \
  -e POSTGRES_USER=verk -e POSTGRES_PASSWORD=verk -e POSTGRES_DB=verk \
  -v verk-db:/var/lib/postgresql/data pgvector/pgvector:pg17
docker run -d --name verk-storage --network verk -v verk-storage:/data \
  -e RUSTFS_ACCESS_KEY=verk -e RUSTFS_SECRET_KEY=verk-local-storage-secret \
  rustfs/rustfs:1.0.7 /data
# Once per start: migrate, seed an empty database, create the bucket.
docker run --rm --network verk \
  -e DATABASE_URL=postgresql://verk:verk@verk-postgres:5432/verk \
  -e DIRECT_URL=postgresql://verk:verk@verk-postgres:5432/verk \
  -e S3_ENDPOINT=http://verk-storage:9000 \
  -e S3_ACCESS_KEY_ID=verk -e S3_SECRET_ACCESS_KEY=verk-local-storage-secret \
  verk-tools
# Then the server.
docker run -d --name verk-app --network verk -p 23817:23817 \
  -e DATABASE_URL=postgresql://verk:verk@verk-postgres:5432/verk \
  -e DIRECT_URL=postgresql://verk:verk@verk-postgres:5432/verk \
  -e AUTH_SECRET="$(openssl rand -base64 32)" \
  -e AUTH_URL=http://localhost:23817 \
  -e S3_ENDPOINT=http://verk-storage:9000 \
  -e S3_ACCESS_KEY_ID=verk -e S3_SECRET_ACCESS_KEY=verk-local-storage-secret \
  verk
```

Without the sidecar the queue still drains after every write
([deployment.md](deployment.md#cron-topology)); to drain it on a schedule as
well, start one more container from the small image:

```sh
docker run -d --name verk-cron --network verk \
  -e VERK_BASE_URL=http://verk-app:23817 -e CRON_SECRET=<the app's CRON_SECRET> \
  --entrypoint node verk docker/cron-runner.mjs
```

## Realtime collaboration (optional)

Off by default; editors fall back to autosave. To turn it on:

1. The browser must reach the server over `wss://`: the Content-Security-Policy
   allows `wss:` connections, not `ws://`, so a TLS reverse proxy that also
   fronts port 4234 is part of the setup.
2. Set `NEXT_PUBLIC_VERK_COLLABORATION_URL` to `wss://<public collab host>` in
   the `build` stage of `docker/Dockerfile`, rebuild, and add
   `VERK_COLLABORATION_URL: http://collab:4234` to the `app` service's
   `environment` in `compose.yaml`.
3. `docker compose --profile collab up -d`.

## Operating

- **Logs**: `docker compose logs -f app` — the same JSON lines as the Vercel
  host, so `LOG_LEVEL=debug` traces handlers here too. `docker compose logs init`
  shows what the latest start applied.
- **Run a command**: the app image is only the server; the operator commands
  run in the `tools` service —
  `docker compose run --rm tools bun run doctor`, `… bunx prisma migrate status`,
  `… bun run db:seed` (resets the demo team),
  `… bun scripts/storage-init.mts`.
- **Backup and restore**: `bun run db:backup` shells out to `pg_dump`, which no
  image carries; use the database container, whose `pg_dump` matches the server
  version:
  `docker compose exec -T db pg_dump -U verk -Fc --no-owner --no-acl verk > verk.dump`.
  Restore with `pg_restore` the same way, then follow the verification steps in
  [runbooks/backup-restore.md](runbooks/backup-restore.md). Files live in the
  `verk-storage` volume: any S3 client can copy the bucket, or snapshot the
  volume with
  `docker run --rm -v verk-storage:/data -v "$PWD":/out alpine tar czf /out/verk-storage.tgz -C /data .`
- **Reset everything**: `docker compose down -v` deletes the three volumes —
  database, files and Next.js cache. The next `docker compose up -d` builds
  nothing (the images remain), migrates and seeds a fresh database and creates
  a fresh bucket.

## Exposing it beyond localhost

Put a TLS reverse proxy (Caddy, nginx, Traefik) in front of the `app` service
and:

- set `AUTH_URL` to the public `https://` origin — on `app` and `tools` in
  `compose.yaml`, and in the `build` stage of `docker/Dockerfile` — then
  rebuild; `robots.txt` and `sitemap.xml` are generated at build time;
- replace `AUTH_SECRET` and `CRON_SECRET` in `compose.yaml` with real values:
  the ones in the file are public in the repository;
- leave `DEMO_MODE` unset — it is for the public demo host only;
- leave RustFS where it is: it stays on the internal network, because the app
  streams every file itself; its S3 port is never published, and if you add
  the console port keep it bound to `127.0.0.1`;
- know that production builds send HSTS
  ([`lib/security-headers.mjs`](../lib/security-headers.mjs)); browsers ignore
  it over plain HTTP and honour it once you serve HTTPS.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| `app` cannot bind port 23817 on the host (a `next dev` server owns it) | the host port in `compose.yaml` | Change the `app` service's `ports` line to `23818:23817` and its `AUTH_URL` to `http://localhost:23818`, run `docker compose up -d`, then open `http://localhost:23818`. |
| `init` exits with a database or migration error | the database is not reachable, or a migration failed; `app` stays down on purpose | `docker compose logs init` and `docker compose logs db`. Fix forward — never edit a migration that was applied anywhere ([migrations.md](migrations.md)). |
| `init` reports `object storage was not ready` | RustFS failed its health check, or the `RUSTFS_*` credentials were changed after the volume was created | `docker compose logs storage`; credentials are set once, with the volume — reset (`down -v`) to change them. |
| Uploads answer "need object storage" | no driver is configured for the app | put the `S3_*` lines back on the `app` service, or add a `BLOB_READ_WRITE_TOKEN`. |
| An attachment link answers 404 | the caller cannot see the issue, or the key is unknown — the two look the same on purpose | Sign in as a member of the team; `docker compose logs app` has the request. |
| The demo data is gone after a restart | by design: the seed is destructive and runs only on an empty database | Re-seed deliberately: `docker compose run --rm tools bun run db:seed` resets the demo team. |
| An `AUTH_URL` or `NEXT_PUBLIC_*` change had no effect | inlined at build time | Set it in the `build` stage of `docker/Dockerfile`, not only in `compose.yaml`, then `docker compose up -d --build`. |
| The UI looks stale after an upgrade | the service worker | [troubleshooting.md](troubleshooting.md). |

## How the images are built

[`docker/Dockerfile`](../docker/Dockerfile) has one Debian base
(`node:22-bookworm-slim` — glibc, the faster runtime for Node), bun taken from
`oven/bun`, and these stages:

1. **deps → build**: `bun install --frozen-lockfile` and `next build --webpack`,
   CI's commands. The build takes no build arguments: its build-time values —
   `VERK_OUTPUT=standalone`, which turns on Next.js's
   `output: "standalone"` ([`next.config.mjs`](../next.config.mjs)), plus
   `AUTH_URL` and the `NEXT_PUBLIC_*` variables — are its `ENV` block. Builds
   outside the container are unchanged. No database is in reach: `lib/db.ts`
   is lazy and migrations belong to `init`.
2. **runtime** — image `verk`, the default target: `.next/standalone`
   (`server.js` plus only the modules the server traces), with `.next/static`
   and `public` (the service worker) copied in, as the unprivileged `nextjs`
   user. It contains no package manager, no Prisma CLI and no source: about
   460 MB, two thirds of it the Node base image.
3. **tools-deps → tools** — image `verk-tools`: a production-only
   `bun install --production`, the sources and the operator scripts — what runs
   `prisma migrate deploy`, the seed, the doctor and the collaboration server:
   about 1.4 GB — the framework, the Sentry SDKs and the compiler are removed
   from it after the install, because nothing in it serves the UI.

Both installs and the webpack cache live in build cache mounts, so a rebuild
after a source change skips the installs and compiles in about a minute.
`docker/Dockerfile.dockerignore` keeps secrets (`.env`), `node_modules`, the
generated client, the test assets and the documentation out of the build
context — editing a document invalidates nothing.
