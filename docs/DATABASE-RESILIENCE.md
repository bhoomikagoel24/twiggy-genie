# Database reliability and release check

This patch is a source overlay for the existing Twiggy Genie project after its previous release/voice updates. It replaces only database infrastructure and its HTTP boundaries. Keep the latest `genie/`, frontend files, data, dependency files, schema and `.env.local`. Compare any locally customized versions of these files before replacement. No migration or new npm dependency is required.

## Apply and verify (PowerShell)

Run from the repository root after extracting the ZIP into that root. Back up or commit current files first.

```powershell
npm run typecheck
npm test
```

The unit suite includes a local process/socket fault test and does not need a Neon connection or Groq credentials. A targeted test is also available:

```powershell
npx tsx --test database.test.ts database.failure.test.ts
```

Stop any old server before restarting. In terminal 1:

```powershell
npm run dev
```

In terminal 2:

```powershell
curl.exe -i http://localhost:3000/live
curl.exe -i http://localhost:3000/health
```

- `/live`: process can respond; no database dependency.
- `/health`: readiness; runs an actual read-only DB probe or joins one already in flight. 200 means the probe succeeded; 503 means unavailable or draining. A failed check has a brief cooldown (1.5 seconds); there is no fake success. The HTTP check returns in about 3 seconds even if a bounded underlying checkout remains outstanding.

After Neon readiness is 200, run:
```powershell
npm run test:integration
```

Do not reseed an already seeded database just to fix DNS. The seed CLI now closes the pool even on failure; its existing inserts remain idempotent.

## What is fixed

| Layer | Behavior |
| --- | --- |
| Pool | 10 connections by default, 30-second idle eviction, five-minute physical connection rotation, TCP keepalive, bounded acquisition/query read timeouts. |
| Connection errors | Idle pool and physical client error events are handled; pg owns client removal/release; no process crash from an unhandled checked-out client error. |
| Retry | At most one extra checkout on recognized DNS/network/connection errors, with 200–400ms jitter. No SQL has run yet. No automatic replay of individual SQL statements, transactions or mutations. |
| Transaction | All statements use a single checked-out client; SQL statement and lock timeouts are set transaction-locally, compatible with transaction pooling; broken or timed-out connections are discarded. |
| Commit uncertainty | A missing commit acknowledgment/unknown completion reports an indeterminate outcome. It does not automatically replay or claim success. Check the current bag/latest order before retrying. Existing confirmation rules remain intact. |
| HTTP | Known temporary DB failures return sanitized 503 rather than misleading auth/business results. Health is truthful. |
| Logs | Structured, rate-limited failure categories; no raw host, connection URL, SQL, credentials or user data in these new diagnostic logs. |
| Shutdown | Existing server drain closes the pool via a one-time close promise. Seed closes the pool on both success and failure. |

The client-side query timeout is a response deadline, not a guarantee PostgreSQL canceled a query. Transactions also use server-side local deadlines; timed-out clients are destroyed rather than reused. The retry layer is deliberately not applied to generic `pool.query` because those calls can include mutations.

## Configuration

Existing `.env.local` does not need changes. Defaults:

```dotenv
DB_POOL_MAX=10
DB_CONNECT_TIMEOUT_MS=10000
DB_QUERY_TIMEOUT_MS=15000
DB_STATEMENT_TIMEOUT_MS=10000
DB_LOCK_TIMEOUT_MS=4000
```

Set timeouts as application environment variables, not URL overrides. The lock timeout must not exceed statement timeout; statement timeout must be shorter than client query timeout. Transaction idle timeout is 20 seconds. A checkout can take up to two connection-deadline windows plus jitter, not counting later SQL. Avoid unnecessarily large limits. Preserve Neon URL and verified TLS; do not hardcode resolved IPs or disable certificate checks. Connection limits are per process.

## If the laptop still shows ENOTFOUND

An application cannot fix persistent Windows/ISP DNS resolution failures. Compare the configured resolver and a public DNS server using the hostname (never paste the database URL containing credentials). Check which interface is active after switching Wi-Fi, hotspot or VPN.

```powershell
node --env-file=.env.local --input-type=module -e "import {lookup} from 'node:dns/promises'; const host=new URL(process.env.DATABASE_URL).hostname; try { console.log('DNS resolved:',(await lookup(host)).address) } catch(e) { console.log({code:e.code}) }"
Get-DnsClientServerAddress -AddressFamily IPv4
```

If your operating-system resolver still fails while a public resolver works, correct the active adapter DNS or switch to a stable network. Do not weaken TLS, bypass the hostname with an IP, or implement custom DNS inside checkout.

## Deployment handoff

Use a cloud Node host for the one-origin Express/MCP/web server and leave Neon as the managed PostgreSQL database. The live application must not depend on your laptop. Configure production secrets and PUBLIC_ORIGIN in the hosting platform. Verify readiness on the public HTTPS origin; use `/health` as the readiness endpoint and `/live` for process liveness if your host supports separate checks. Keep a single app instance for the existing process-local Genie/session state unless that state is externalized.

## Verification and remaining checks

The local automated test covers configuration, logged error redaction, retry bounds, transaction cleanup, an ambiguous commit, readiness coalescing/recovery and a real Express process whose loopback database socket is deliberately disconnected. The simulated socket is not a working PostgreSQL server. The full Neon-backed integration suite, actual local DNS recovery and deployed HTTPS verification must still be performed against the user's instance. This is resilience hardening, not a promise that Neon or a network never fails.

Reference: node-postgres [Pool API](https://node-postgres.com/apis/pool), [Transactions](https://node-postgres.com/features/transactions), [Client API](https://node-postgres.com/apis/client).

Latest source-snapshot verification: TypeScript check passed; backend automated suite 112 passed, 0 failed (including 15 database-specific tests). The frontend is unchanged and was not rebuilt for this patch.
