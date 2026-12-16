# A local database for development

Not sure where you stand? `bun run doctor` checks the environment, the
database, its migrations, the generated Prisma client, the dev server and the
MCP endpoint, and says what to do about anything it finds.

Verk needs PostgreSQL with three extensions: `pg_trgm`, `pgcrypto` and `vector`
(pgvector). Anything that provides them works. Development expects you to
provide one; the container stack in [docker.md](docker.md) runs the whole
product instead.

With a remote database every query leaves the machine, so pages, tests and the
MCP acceptance run are many times slower than they need to be. A local one is a
one-time setup, and switching back is one line.

## 1. Start PostgreSQL with pgvector

Use a local install, or a container you run yourself, for example the official
`pgvector/pgvector` image:

```sh
docker run --name verk-pg -e POSTGRES_PASSWORD=verk -e POSTGRES_DB=verk \
  -p 5432:5432 -d pgvector/pgvector:pg17
```

## 2. Point the app at it

In `.env`, keep the old value and set the new one:

```sh
DATABASE_URL_REMOTE=<the value DATABASE_URL had>
DATABASE_URL=postgresql://postgres:verk@localhost:5432/verk?schema=public
```

## 3. Migrate

```sh
bunx prisma migrate deploy
```

The database is never seeded: it stays empty until an account registers.

## 4. Restart the dev server

```sh
bun run dev
```

A running server keeps the settings it started with.

## Switching back

Put the value of `DATABASE_URL_REMOTE` back into `DATABASE_URL` and restart the
dev server. The two databases are migrated separately: `prisma migrate deploy`
acts on whichever one `DATABASE_URL` names at the time.
