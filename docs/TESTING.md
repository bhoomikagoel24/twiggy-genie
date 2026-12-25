# Testing & verification

[README](../README.md) · [Architecture](../ARCHITECTURE.md) · [Evaluation](EVALUATION.md)

The test suite separates deterministic rules, real authenticated integration, browser-client behavior and model-dependent benchmark outcomes. Run from repository root.

## 1. Clean install and offline checks

```powershell
npm ci
npm run typecheck
npm test

npm --prefix frontend ci
npm --prefix frontend run build
npm --prefix frontend test
```

The backend suite covers catalogue filtering, allergy and diet policies, authentication, checkout expiry and replay protection, intent routing, memory, tracking, provider retries, database failure handling and evaluator criteria. The frontend suite checks SSE parsing, evidence validity, history navigation, checkout display and voice behavior.

Both root and frontend installs use `npm ci` against committed lockfiles.

## 2. Authenticated integration

Use a configured test database, not a database containing irreplaceable user orders. Start the backend in a dedicated terminal:

```powershell
npm run dev
```

In another terminal:

```powershell
curl.exe -i http://localhost:3000/health
npm run test:integration
```

A healthy server responds with HTTP 200. The suite covers REST signup/login/logout, profile changes, eight MCP tools, bearer authentication, user isolation, concurrent checkout, high-value acknowledgment, real SSE checkout, memory and tracking. Further tests in the source cover history and voice capability.

See [MCP verification](MCP.md) for a real external client.

## 3. Dependency security

```powershell
npm audit
npm --prefix frontend audit
```

Both audits reported zero known vulnerabilities in a local run on 24 December. A clean dependency audit is not equivalent to full security assurance.

## 4. Release smoke checks

| Scenario | Expected behavior |
| :-- | :-- |
| Missing/invalid bearer | Request denied, no cross-user data |
| Peanut dish for allergic profile | Tool error; cart unchanged |
| Nonvegetarian dish for vegetarian profile | Tool error; cart unchanged |
| Invalid or expired confirmation | No order created |
| Edit and restore cart after preview | Prior confirmation rejected |
| Duplicate concurrent placement | At most one successful order |
| Order above ₹2,000 | Additional acknowledgment required |
| Resume archived chat | Transcript restored; no stale authorization |
| Voice microphone unavailable | Recoverable UI; typed input remains usable |
| Recorded dictation | Review transcript before sending |
| Database disconnected | Readiness 503, no blind write replay |
| Deployed live link | Sign in, order with approval, stream status and discover MCP tools |

Local integration and typechecking have passed. The deployed service is verified separately with the checks above.

[Full benchmark procedure](EVALUATION.md)
