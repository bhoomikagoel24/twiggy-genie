# Production deployment

[README](../README.md) · [Testing](TESTING.md) · [MCP integration](MCP.md)

Twiggy uses one public HTTPS origin for the built frontend, REST API, SSE streams and remote MCP endpoint. Deploy the Node application as a service with persistent process capability and access to PostgreSQL.

## 1. Build and start

From the repository root, configure the hosting service to use Node.js 22.12+ (Node 24 used in development).

**Build command**

```sh
npm ci --include=dev && npm --prefix frontend ci --include=dev && npm run typecheck && npm --prefix frontend run build
```

**Start command**

```sh
npm start
```

The server serves `frontend/dist/` in production; missing assets are treated as a startup configuration error. Use the provider-assigned port. A single instance is the recommended current setup because active Genie session state and some rate limits are process-local.

## 2. Environment

Use hosting-provider secret management, never a committed `.env.local`.

| Variable | Production value |
| :-- | :-- |
| `NODE_ENV` | `production` |
| `PUBLIC_ORIGIN` | Exact deployed HTTPS origin, without an extra path |
| `PORT` | Assigned by the host |
| `DATABASE_URL` | Valid PostgreSQL connection string; retain certificate verification |
| `GENIE_PROVIDER` | `groq` or `gemini` |
| `GENIE_MODEL` | Actual configured provider model |
| `GROQ_API_KEY` / `GEMINI_API_KEY` | Appropriate private provider credential; recorded transcription requires Groq |
| `TRUST_PROXY_HOPS` | Set only after verifying the hosting network topology |

Database pool and timeout controls, optional provider price estimates, allowed MCP origins and clock-hours enforcement are documented in [`.env.example`](../.env.example).

Initialize a fresh database once with the existing seed process (configure `.env.local` privately if running the seed command locally). Do not reset or reseed an existing release database on every application startup.

## 3. Verify readiness and the public service

After deploying, open the assigned public HTTPS URL. Verify:

- `/live` returns 200 when the application is running.
- `/health` returns 200 when the database is reachable; a 503 is a real dependency readiness failure.
- Signup, login, profile, chat and cart operate on the public origin.
- The user can preview, explicitly approve and track an order.
- MCP discovery and allergen rejection work using the public origin and a fresh token.
- Microphone permission, recorded dictation and SSE delivery function over HTTPS.

If PostgreSQL reports `ENOTFOUND`, verify that the host can resolve the database DNS name; do not pin changing cloud database IP addresses or weaken TLS to mask a connectivity problem. A failed/uncertain write is not a reason to blindly replay that transaction.

Follow [TESTING.md](TESTING.md) for release commands.
