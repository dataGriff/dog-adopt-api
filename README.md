# dog-adopt-api

The Dogs API: a Cloudflare Worker that serves dogs available for adoption at UK rescues and ingests the snapshots the finder captures from rescue websites. It is built against the contracts in [dog-adopt-spec](https://github.com/dataGriff/dog-adopt-spec); the OpenAPI, AsyncAPI, feature files and data contracts there are the record, and this code is wrong wherever it disagrees with them.

## How it is built

| Concern | Choice |
| --- | --- |
| Runtime | Cloudflare Workers, [Hono](https://hono.dev) |
| Storage | D1 (SQLite). Schema in `migrations/`, columns named as the data contracts name them |
| Validation | The zod schemas generated into `@dogadopt/contracts` from the OpenAPI. No schema is hand-written here |
| Events | `dogs.listed/updated/withdrawn.v1` CloudEvents to an optional Queue producer binding `DOG_EVENTS`. Without the binding nothing is emitted |
| Errors | RFC 9457 `application/problem+json` with the contract's `errorCode` values |
| Tests | Vitest running inside workerd (`@cloudflare/vitest-plugin`) against the migrated, seeded D1. One test per scenario in the feature files |

```
src/
  index.ts        worker entry
  app.ts          Hono app: CORS, routes, problem+json error handling, /openapi.json
  routes/         one file per tag: dogs, rescues, breeds, reports, ingest
  reconcile.ts    pure snapshot reconciliation (no I/O), the heart of ingest
  repo.ts         every D1 query
  mappers.ts      rows -> contract JSON
  validate.ts     parseOr400 / parseOr404 with the generated schemas
migrations/
  0001_schema.sql
  0002_seed_reference_data.sql   placeholder; the seed moved to seed/ (see below)
  0003_snapshot_status.sql       snapshots claim their Idempotency-Key before any write
  0004_drop_rescue_type.sql      rescues no longer have a type
seed/reference-data.sql          idempotent rescues, breeds and synonyms, generated from the contracts' seed data
scripts/build-seed.mjs
test/             contract, reconcile, browse-dogs (feature), ingest-snapshot (feature), ingest-ordering, reports-range
```

## Local development

```sh
pnpm install
cp .dev.vars.example .dev.vars        # sets FINDER_TOKEN and ALLOW_FIXTURE_SNAPSHOTS for local ingest calls
pnpm db:setup:local                   # creates the local D1, applies migrations, then the reference-data seed
pnpm dev                              # http://localhost:8787
```

Try it:

```sh
curl 'http://localhost:8787/v1/rescues?q=cardiff'
curl 'http://localhost:8787/v1/dogs?size=Small&goodWithCats=true'
curl http://localhost:8787/openapi.json | head
```

Post a snapshot for a rescue (take the rescue id from the call above; the key must be unique per snapshot):

```sh
curl -X POST "http://localhost:8787/v1/ingest/rescues/$RESCUE_ID/snapshots" \
  -H 'Authorization: Bearer local-dev-finder-token-change-me' \
  -H "Idempotency-Key: $(uuidgen)" \
  -H 'Content-Type: application/json' \
  -d '{
    "capturedAt": "2026-10-19T08:00:00Z",
    "source": { "adapter": "cardiff-dogs-home", "url": "https://www.cardiffdogshome.co.uk/give-a-dog-a-home/dogs-available-for-rehoming/", "mode": "fixture" },
    "complete": true,
    "dogs": [
      { "externalId": "bella-2", "name": "Bella", "age": "Adult", "size": "Medium", "gender": "Female", "breeds": ["Staffie"], "goodWithKids": true, "profileUrl": "https://www.cardiffdogshome.co.uk/dog/bella-2/" }
    ]
  }'
```

Posting the same body with the same key again returns the same result; a different body with the same key is a 409. A complete snapshot that omits a dog the finder listed earlier marks that dog `withdrawn`.

## Checks

```sh
pnpm lint
pnpm typecheck
pnpm test
```

`pnpm test` applies the migrations and the seed to an in-memory D1 and runs:

- `test/contract.test.ts`: every operationId in the OpenAPI has a route, and nothing undeclared is routed.
- `test/browse-dogs.test.ts` and `test/ingest-snapshot.test.ts`: one test per scenario in the feature files, with every 200 response body validated against the generated response schema.
- `test/reconcile.test.ts`: the pure reconciliation plan.
- `test/ingest-ordering.test.ts`: UTC-offset timestamps are normalised, out-of-order snapshots never regress a dog, and the Idempotency-Key is claimed before any write (a failed attempt is re-processed, an in-flight one answers 503, an abandoned one is taken over).
- `test/reports-range.test.ts`: the daily availability report covers at most 366 days.

## Reference data

Rescues, breeds and synonyms come from `@dogadopt/contracts` and are written to `seed/reference-data.sql` by `pnpm seed:build`. The file is idempotent (rescues upsert on their fixed id, breeds and synonyms insert if missing), so it is applied after every migration run rather than being a migration itself: a migration runs once per database and would never carry a later seed change to a database that had already applied it. CI fails if the committed file is stale.

```sh
pnpm db:seed:local     # wrangler d1 execute --local --file=seed/reference-data.sql
pnpm db:seed:remote
```

## Configuration

`wrangler.jsonc`:

- `DB`: the D1 binding. Run `wrangler d1 create dogadopt` once and paste the id.
- `API_VERSION`, `CORS_ORIGINS` (comma separated; `*` for any).
- `DOG_EVENTS` queue producer: commented out. Create `dogadopt-dog-events` and uncomment to emit events.

- `ALLOW_FIXTURE_SNAPSHOTS`: deliberately absent. The finder's fixtures describe invented dogs, so a snapshot with `source.mode` `fixture` is refused with a 400 unless this is `true`. Set it only in `.dev.vars`, never in production.

Secrets (`wrangler secret put`):

- `FINDER_TOKEN`: the bearer token the finder sends on `/v1/ingest/*`. Compared in constant time with the package's `bearerMatches`.

## Ingest guarantees

- `capturedAt` may carry any UTC offset; it is normalised to a `Z` ISO string before anything is hashed, stored or compared.
- The `Idempotency-Key` is claimed in the `snapshots` table before any dog is written. A replay with the same body returns the stored result; a different body is a 409; a key still in flight is a 503 asking to retry; a key whose attempt failed is re-processed. Every write renews the claim, so a claim with no write for two minutes belongs to an attempt that died, and the next retry takes it over. An attempt that lost its claim cannot write anything more.
- An attempt that dies part way sends no dog events for what it had stored, and the retry sees those dogs as unchanged. D1 is right; the event stream misses them.
- A snapshot older than a dog's `lastSeenAt` (an out-of-order delivery) changes nothing for that dog and emits no event.
- Distance ordering, radius filtering and paging for `lat`/`lng` queries run in SQL, so a page costs a page.

## The contracts package

`package.json` pins `@dogadopt/contracts` to a commit of dog-adopt-spec, so an install without the lockfile resolves to exactly what was tested:

```json
"@dogadopt/contracts": "github:dataGriff/dog-adopt-spec#<commit sha>"
```

The lockfile resolves it to the GitHub tarball of that commit (`codeload.github.com/.../tar.gz/<sha>`), so installing needs neither git nor a token while dog-adopt-spec stays public. Move the pin with `pnpm add github:dataGriff/dog-adopt-spec#<new sha>` rather than editing `package.json` or `pnpm-lock.yaml` by hand, so the lockfile is regenerated with it.

To pick up a contract change: move the pin as above (a tag once released), `pnpm seed:build` if seed data changed, then run the checks. The package ships its built `dist/`, so no build step runs on install.

## Deploying

`.github/workflows/deploy.yml` applies migrations, applies the reference-data seed, and deploys on pushes to `main` once the repository variable `CLOUDFLARE_DEPLOY_ENABLED` is `true` and the secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` exist. Nothing is deployed from this repository until then.
