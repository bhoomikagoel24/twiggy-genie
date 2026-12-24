# Production hardening — Twiggy Genie

This patch is based on the verified product release plus the targeted Zod 4.6.7
migration. It adds no dependencies, changes no database schema, and leaves
all eight MCP tool names and their existing inputs/outputs intact.

## Apply

1. Stop the local backend. Extract the patch into the existing repository.
   Keep `.env.local`, `.git`, dataset, database and existing frontend build.
2. Do **not** copy `.env.example` over your working environment. It is a
   sanitized template, intended to be committed. Keep your real secrets private.
3. In your existing `.env.local`, change the PostgreSQL URL's existing
   `sslmode=require` (or `prefer` / `verify-ca`) to `sslmode=verify-full`.
   Preserve the rest of the URL, including any channel binding setting. The
   connection factory also normalizes old SSL mode values in memory.
4. Keep local `NODE_ENV=development` (or omit it). If using `NODE_ENV=production`,
   `PUBLIC_ORIGIN` must be the exact deployed HTTPS origin and the frontend
   must have been built. Avoid `NODE_TLS_REJECT_UNAUTHORIZED=0`.
5. Run:

```powershell
npm run typecheck
npm test
npm --prefix frontend run build
npm --prefix frontend test
npm audit --omit=dev
```

Start the backend:

```powershell
npm run dev
```

In another terminal:

```powershell
curl.exe -i http://localhost:3000/health
npm run test:integration
```

Open http://localhost:3000/ for the built frontend. For hot reload, run
`npm --prefix frontend run dev` and open http://localhost:5173/ while the
backend is still running.

## Security controls

- **Configuration:** validate database URL, provider key presence, provider/model
  configuration, port, numeric token pricing, production HTTPS origin and
  limits. Error messages identify setting names without revealing values.
  Offline tests can import modules without production credentials.
- **Database TLS:** remote and production connections require certificate and
  hostname verification. Loopback development may use a local non-TLS database.
  Explicit insecure overrides are rejected. Pool connection acquisition and
  size are bounded; idle-client error handling and failed-rollback cleanup
  prevent silent pool corruption.
- **MCP request boundary:** validate exact Host and present Origin before
  authentication or parsing the MCP body. Local ports 3000 (or configured
  PORT), 5173 and 6274 are allowed for development origins. In production,
  `PUBLIC_ORIGIN` and explicitly trusted HTTPS `MCP_ALLOWED_ORIGINS` are
  allowed. Native clients without Origin still work and must authenticate.
  Host is matched against the configured public origin or internal loopback
  service port. Do not enable wildcard origins or wildcard hosts.
- **MCP load:** bounded simultaneous POST handlers. Capacity exhaustion returns
  HTTP 429 with Retry-After. Existing per-IP auth/eval-token limits and
  per-user Genie limits remain in force. The public eval-token contract is
  deliberately retained for the challenge.
- **HTTP:** request IDs, existing CSP and frame protection, permissions policy
  allowing same-origin microphone, HSTS in production, header/request
  timeouts, no-store health requests, read-only bounded health check.
  Incoming request timeouts are not response/SSE timeouts.
- **Logging:** optional structured request completion logs (default on for
  production unless LOG_HTTP=0 is set). Fields: generated ID, request area,
  method, status, duration, aborted. Do not log bearer tokens, database URLs,
  prompt content, raw paths, raw body, email, or provider secrets.
- **Shutdown:** SIGINT/SIGTERM stop new HTTP connections and close the pool
  after draining; a 15-second hard deadline terminates lingering connections.
  In-flight checkout can complete before shutdown; confirmation and database
  constraints still prevent replay. Never blindly retry uncertain orders.
- **SSE:** abort slow consumers instead of allowing queued response writes to
  grow indefinitely. A disconnected client must refresh authoritative cart
  and order state before retrying mutations.

## Deployment contract (provider setup in the next phase)

Single Node process, PostgreSQL managed service, same-origin React frontend.
Build both dependencies and frontend during hosting build. Run `npm start`
with environment variables injected by your provider. Set:

- `NODE_ENV=production`
- `PUBLIC_ORIGIN=https://<actual-app-domain>` (not a placeholder)
- `DATABASE_URL` with `sslmode=verify-full`
- chosen Genie provider/key/model
- `LOG_HTTP=1` if using the template
- host-provided `PORT`, not a hardcoded external port

The hosting proxy must preserve the public Host header. Use `TRUST_PROXY_HOPS`
only when you have verified the proxy chain and cannot reach the app through
a shorter untrusted path. Leave it at 0 until the deployment topology is known.
If rate limits appear shared by users behind a proxy, configure trusted hops
correctly instead of disabling rate limiting.

The session cache and rate limits are in memory. Deploy **one instance** for
this challenge. Horizontal scaling needs shared state and a distributed rate
limiter; it is intentionally outside this release. No new external infrastructure.

## Verification

Unit tests cover startup configuration, TLS normalization and rejection,
trusted and untrusted MCP origins/hosts, connection pool bounds, capacity,
and credential-free logging. Integration tests add a rejected untrusted
Origin and non-cacheable health response with a request ID.

Run the full integration suite again with the real database and provider.
Do not claim production readiness from unit tests alone.

## Commit grouping

```powershell
git add .gitignore .env.example infrastructure/config.ts infrastructure/http.ts infrastructure.test.ts db.ts seed.ts server.ts genie/mcp.ts genie/routes.ts mcp.integration.ts docs/PRODUCTION-HARDENING.md
git commit -m "chore(security): harden runtime configuration and MCP transport"
```

If not already committed, stage the previously verified dependency migration
separately (package.json, package-lock.json and the server.ts Zod typing change).
The hardening patch does not overwrite package.json or package-lock.json.
