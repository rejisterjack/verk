# Environments, controls and revisions

The work runs in four environments. Each is the same application with its own secrets,
database, object storage, queues, OAuth callbacks and provider endpoints. Nothing is shared
between two of them except the code.

## The four environments

| Environment | `VERK_ENV` | What it is for | Who writes to it |
| --- | --- | --- | --- |
| Development | `development` (the default when `NODE_ENV` is not `production`) | A laptop. The local origin is `http://localhost:23817`. | Whoever is working |
| Integration | `integration` | Automated gates against a disposable copy of a sanitized shape. Nothing here is kept. | Tests and scripts |
| Staging | `staging` | Rehearsals: a shadow import, a delta, a rollback. Providers point at sandboxes. | Operators |
| Production | `production` (also when `VERK_ENV` is unset in a production build) | The one real workspace. | Its members, alone |

`VERK_ENV` names the environment. Set it in every deployment: a production build without it is
assumed to be production and the server logs `environment.not_isolated`, as it does when an
origin or a database address built for a laptop is served anywhere but development. The log line
names the setting, never its value.

## What keeps them apart

| Concern | How it is separated |
| --- | --- |
| Secrets | `AUTH_SECRET`, provider client secrets and `CREDENTIAL_ENCRYPTION_KEY` are different in each environment. A credential vault encrypted in one cannot be read in another. |
| Database | A different `DATABASE_URL`. Migrations are additive, so a newer binary can be tried on a copy and the previous release put back without deleting anything. |
| Object storage | A different bucket or prefix for each environment. Every byte goes through `lib/object-storage`; a database from one environment never resolves a URL from another. |
| Queues | Background jobs live in the database, so each environment has its own queue. |
| OAuth callbacks | Derived from `AUTH_URL`: the GitHub callback is `{AUTH_URL}/api/auth/callback/github`. |
| Provider endpoints | Each integration holds its own credential per environment (`IntegrationCredential`), so staging talks to a sandbox and production to the real provider. |

The local origin is `http://localhost:23817` in development and nowhere else.

## Controls an operator has

Controls are data, not migrations: changing one never needs a deployment and putting it back is
the same operation the other way. Held work waits. Nothing is dropped.

### Per workspace

Workspace admins set these on the team's **Settings → System health** page under
**Controls**, and the same values are served by `GET /api/teams/{id}/diagnostics` and the
operations tools.

| Control | Effect |
| --- | --- |
| Pause a class of work | The classes are `integrations` (webhooks, chat, mail gateways, provider writes), `notifications`, `automations`, `search`, `import`, `export` and `maintenance`. A paused class has its event handlers held and its queued jobs returned to the queue, with the attempt refunded, until it is released. |
| Outbound effects | Off holds everything that leaves the workspace: the `integrations` and `notifications` classes, in handlers and in jobs. Use it for a shadow import, a rehearsal or a rollback. |
| Release flags | A flag set for one workspace wins over the environment's flag for that workspace alone. |

Every change bumps a revision and writes an audit entry (`workspace.controls_changed`) that says
who changed what, and why when a reason was given.

### For the whole deployment

| Variable | Effect |
| --- | --- |
| `VERK_OUTBOUND_EFFECTS=0` | Stops outbound effects in every workspace at once, whatever their own controls say. |
| `VERK_<FLAG>=0` | The existing kill switch for a staged surface (see `lib/feature-flags.ts`). |

A replay or an import that must change records without announcing anything wraps its work in
`runWithoutEffects` instead of a variable: every dispatch inside it holds its handlers and counts
them, however deep the call.

A held handler is recorded against its event as a run that did not fail, marked
`suppressed:` with the reason, so **System health** can say why a queue is not moving.

## What revision is serving

Each server records the revision it serves once per instance: the environment, the release,
the commit, the newest migration applied and a digest of which capabilities are configured.
Names and booleans only; no secret value is ever written. The newest row is shown on
**System health** ("Serving staging · 1.4.0 · abc123 · migration 20261220130000…") and the last
ten by the diagnostics route, so a request's behaviour can be read next to the schema and the
configuration that served it.

- `VERK_RELEASE` names the release when the package version is not the one to show.
- `VERK_COMMIT` names the commit; `VERCEL_GIT_COMMIT_SHA` is read when it is unset.

## Returning to a compatible release

1. Stop outbound effects, so nothing leaves while the two releases disagree.
2. Put the previous release back. Its binary reads and writes the columns it knows and ignores
   the rest: every migration is additive, with explicit defaults for older clients.
3. Do not delete a column or a record to make a release fit. A control, a state or a label the
   older release does not show is still there when the newer release returns.
4. Resume outbound effects once the previous release is confirmed serving.

## Baseline counters

Each instance keeps in memory how long its jobs, event handlers and dispatches took and how
often they failed (`lib/services/metrics.ts`). The snapshot is served by the diagnostics route
under `metrics`, with the mean, the 50th and 95th percentiles and the maximum per name.

The counters answer one question: is this deployment slower than the one before it, during an
upgrade or a rollback. They are not the quality budgets. Those are measured in the final phase,
on purpose, with a load that is applied to a known dataset.
