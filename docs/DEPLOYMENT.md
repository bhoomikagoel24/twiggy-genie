# Deployment runbook

## Release gates

1. Complete the current benchmark without changing its source, server configuration or commit. Retain the real JSON and Markdown reports.
2. Confirm the current integration suite passes, frontend builds and the judge walkthrough works.
3. Publish the reviewed README with actual results and push the public repository (created after challenge unlock). Confirm GitHub Actions passes.
4. Deploy one web service and a managed PostgreSQL database. Verify public routes and external MCP from outside the service.

## Prepare Neon

Use a dedicated demo database or branch if possible, not a database with private customer data. Configure `.env.local` locally with its connection URL (verified TLS) and the same provider/model as the benchmark. Run:

```powershell
npm run seed
```

Use the same database URL in the deployed environment. Do not drop/reset the database or commit credentials. The seed creates missing schema and catalogue rows, including the conversation history table; it does not update existing catalogue rows.

## Render: one service

The optional root `render.yaml` configures a free Node web service in Singapore. Alternatively, create a **Web Service** manually from your public repository; choose the branch containing the verified release. Set the root directory to the project directory containing both package.json and frontend/. For a nested project, prefer manual setup or update Blueprint rootDir accordingly.

| Setting | Value |
|---|---|
| Runtime | Node |
| Build command | `npm ci --include=dev && npm --prefix frontend ci --include=dev && npm run typecheck && npm --prefix frontend run build` |
| Start command | `PUBLIC_ORIGIN="${PUBLIC_ORIGIN:-$RENDER_EXTERNAL_URL}" npm start` |
| Health check path | `/health` |
| Instances | One |
| Auto-deploy | Off until release verified |

Use the free tier if cost is a constraint. It can sleep when idle and cold-start on review; a paid always-on service may be preferable for reliability if you choose to pay. No paid resource is required by this configuration.

Set the following environment values in the hosting dashboard, not the repository:

| Name | Value |
|---|---|
| NODE_ENV | production |
| DATABASE_URL | actual Neon connection URL with sslmode=verify-full |
| GENIE_PROVIDER | groq |
| GENIE_MODEL | openai/gpt-oss-20b |
| GROQ_API_KEY | private provider API key |
| ENFORCE_HOURS | 0 (dataset open flags still enforced) |
| LOG_HTTP | 1 |
| TRUST_PROXY_HOPS | 0 (change only after verifying trusted proxy topology) |
| PUBLIC_ORIGIN | optional exact HTTPS origin; defaults to Render's external URL |
| GENIE_INPUT_USD_PER_MILLION / GENIE_OUTPUT_USD_PER_MILLION | both actual model prices, or leave both unset |

Render injects the service port; do not override it unnecessarily. The start command is a hosting Linux shell command, not a Windows PowerShell command. The app validates the configured MCP Host and any supplied Origin. If adding an external browser origin, explicitly configure `MCP_ALLOWED_ORIGINS`; never use wildcard trust. With no trusted proxy configured, some rate limits may share the proxy's address—verify live access before adjusting.

## Public smoke tests (PowerShell)

```powershell
$base = "https://YOUR-LIVE-HOST"
curl.exe -i "$base/health"
curl.exe -i "$base/"
curl.exe -i -X POST "$base/mcp" -H "Content-Type: application/json" -H "Accept: application/json, text/event-stream" --data "{}"
```

Expected: health 200, frontend 200, unauthenticated MCP 401. Use the README token and Inspector commands against the public HTTPS base. Verify the eight tools, safe cart and blocked peanut dish. Then sign up in the public browser and run the walkthrough in README. Use a different account in a private browser to check isolation. Verify mobile layout, chat archive/back navigation, preview, placement, preference memory, tracking and SSE after a refresh.

A successful health response does not prove the provider key works or catalogue data exists. Test one real chat turn and real menu lookup. If the free service sleeps, test cold-start behavior as well as warm requests.

## Submission gate

- Public GitHub repository and externally reachable live HTTPS app.
- `https://YOUR-LIVE-HOST/mcp` accepts the required bearer token and exposes exactly the eight tools.
- README contains actual benchmark results, report links and real live URL; ARCHITECTURE.md present.
- All local and deployed smoke checks recorded; no secrets in Git history.
- Review hosted logs for sanitized errors and verify no accidental consumption of a confirmation on failure.
- Submit the live app and repository URLs through the challenge portal.

## Troubleshooting

| Symptom | Check |
|---|---|
| 503 /health | DATABASE_URL, allowed network access, TLS, database credentials |
| Startup rejects PUBLIC_ORIGIN | Exact HTTPS origin without path or query |
| MCP 403 | Host and explicit Origin allowlist |
| MCP 401 | Current user's valid bearer, not the Inspector proxy token |
| Inspector requests /register | Use bearer-configured CLI, not OAuth registration |
| Chat provider 401/429 | Correct provider key/model; quota and retry window |
| Frontend 404 | Build command and project root; frontend/dist/index.html |
| History missing or seed-related errors | Run idempotent seed on intended hosted database |
| Stream fails after deploy | Verify proxy streaming, service instance availability, and server logs |

Official hosting references:
- https://render.com/docs/web-services
- https://render.com/docs/blueprint-spec
- https://render.com/docs/environment-variables
- https://render.com/docs/node-version
- https://render.com/docs/free
