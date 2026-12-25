# Twiggy Genie — M1/M2 backend milestone

Incremental source patch based on your uploaded commit 772eb346 and the subsequently supplied auth.ts/auth.test.ts changes.

## Apply in order

1. Stop the running server. Commit your current changes first (explicit files only) or take a local backup.
2. Extract this ZIP into a temporary folder.
3. Copy NEW contracts.ts, api.ts and api.integration.ts into the project root.
4. Replace service.ts and server.ts with the versions in this ZIP.
5. Keep your existing auth.ts, auth.test.ts, mcp.integration.ts, tests, dataset, schema.sql, .env.local and package files. No dependency or schema changes are required.
6. Run npx tsc --noEmit then npm test. Expect 15 unit tests if the auth.test.ts from our previous step is present.
7. Start npm run dev. In a second terminal run npx tsx --test mcp.integration.ts and npx tsx --test api.integration.ts. Targets: 7 existing MCP tests and 5 REST integration tests.
8. Commit only after all checks pass. Never commit .env.local or test bearer tokens.

## API contract (JSON; authorization header for protected routes)

| Method | Path | Body / response |
|---|---|---|
| GET | /health | Database readiness; status ok or unavailable |
| POST | /api/auth/signup | email, password, address, city, diet, allergens, budget; returns user and token |
| POST | /api/auth/login | email, password; returns user and token |
| POST | /api/auth/logout | bearer token; 204, revokes that token |
| GET | /api/profile | bearer token; returns user |
| PUT | /api/profile | full address, city, diet, allergens, budget; returns user, removed_items and cart |
| POST | /api/eval/token | existing evaluator profile contract; returns token |
| POST | /api/restaurants/search | search filters exactly as MCP |
| GET | /api/restaurants/:restaurantId/menu | menu |
| GET | /api/cart | current cart |
| PUT | /api/cart/items/:dishId | qty (0 removes; default 1) |
| DELETE | /api/cart/items/:dishId | removes one item |
| POST | /api/orders/preview | empty object; snapshot and confirmation |
| POST | /api/orders | confirmation_id, acknowledge_high_value |
| GET | /api/orders/:orderId | order status |
| POST | /api/orders/:orderId/cancel | empty object |
| POST | /mcp | unchanged eight tools via Streamable HTTP |

## Design decisions and outstanding work

- Per-user SQL row locks serialize mutations. Under that lock the service reloads the current profile, protecting mutations from a stale snapshot. Profile changes remove incompatible cart items and return those removals; all successful cart mutation requests invalidate previous previews.
- Signup/login use the auth.ts module previously supplied. Evaluation users still get fresh tokens and cannot use normal password login.
- Login/signup/eval endpoints have bounded process-local IP rate limits. These are suitable for a single development instance, not distributed or shared-proxy abuse prevention. A trusted proxy configuration and distributed/account-level controls are future hardening work.
- REST and MCP share schemas and service logic but external clients must still explicitly obtain user approval before ordering. Genie will enforce later-turn approval and high-value second approval server-side. An opaque confirmation ID or MCP acknowledgement flag is not proof of an actual human confirmation.
- Budget is currently advisory (over_budget), while the high-value acknowledgement gate is mandatory. Preserve this distinction for large intentional orders; Genie must respect explicit request budgets and clarify overspending.
- City-centre geolocation is still an approximation. Restaurant is_open is enforced; opening hours follow the existing ENFORCE_HOURS toggle. Clarify the live policy before deployment.
- New integration tests create synthetic accounts, carts and simulated orders in the development database. They do not clean them up. Use a development database, not production.
- This ZIP is an incremental milestone, not the finished project: frontend, agent, voice, evaluation benchmark, deployment and final walkthrough remain.
- Verification: source assembled and inspected; dependency installation in the assistant workspace could not be completed, so type-check and execution against your Neon environment are still required.
