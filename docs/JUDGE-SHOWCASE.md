# Judge-facing product showcase

This patch adds a read-only explanation layer and an external-client connection guide. It deliberately preserves the eight MCP tools and their schemas, order confirmation semantics, existing database schema, and provider integration.

## What's new

- Authenticated GET /api/genie/cart-evidence derives restaurant name, cuisine, dish rating, spice, diet, estimated ETA and declared allergens from the curated catalogue, not from model prose.
- The panel independently applies the same profile and recognized chat-constraint checks used by the agent. A default budget and a hard request budget are separate. Estimated ETA is the slowest dish's prep plus modeled travel. The current data cannot certify kitchen cross-contact.
- The frontend accepts evidence only when the cart and profile snapshot match, hides it during active mutations, refetches after the action, and therefore never paints an earlier basket as verified. External changes cannot be observed until refresh; the server revalidates at preview and checkout.
- The execution trace distinguishes actual MCP tool calls from local preference memory. The new policy SSE event reports a real application-level rejected action (e.g. a quantity increase over the requested budget), not a fabricated MCP execution.
- The checkout footer shows a confirm action only for a matching, unexpired preview. A high-value preview still requires two separate approval turns and is enforced in existing server code. Evidence is informational and creates no authorization.
- Connect via MCP describes the deployment endpoint and eight tool contracts. It supports explicit reveal and copy of the signed-in account's existing session token, and recommends isolated eval tokens for external testing. Logout revokes the copied session token; eval tokens are separate users.
- Copyable PowerShell commands reproduce MCP discovery and a real allergen rejection. No API key or bearer token is hardcoded into the site or ZIP.

## Local install (PowerShell)

Stop the running Twiggy process first. Extract the ZIP **into the existing repository root**, preserving .git, .env.local, data and dependencies. No database migration or new dependency is needed.

```powershell
npm run typecheck
npm test
npm --prefix frontend run build
npm --prefix frontend test
npm run dev
```

In a separate terminal:

```powershell
curl.exe -i http://localhost:3000/health
npm run test:integration
```

Open http://localhost:3000/ in Chrome or Edge. Use a new test account, Bengaluru, vegetarian, peanut exclusion and default budget ₹500. Avoid real personal address details in this simulated dataset app.

## Reviewer demonstration (fresh empty bag)

1. Type: "Order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian." Inspect real search, cart and preview events. The selected dish may vary depending on ranking, catalogue availability or model; do not claim a fixed result. Scroll the bag panel to see the facts and recognized constraints.
2. Expand Execution trace. Confirm named tools, statuses and timings. The memory read is an application operation, not an MCP call.
3. If doubling the selected dish would exceed ₹300, type "make it two". Expect the policy note, unchanged cart, and no usable old approval. Otherwise try a quantity that exceeds the hard budget. Ask "checkout" again before approving.
4. Confirm the preview. The order appears in the bag panel and transitions through the simulator. A replay of "yes" must not purchase another order.
5. Start a new chat after the order is confirmed. Ask "What's my usual?" Preference memory is read-only until a repeat request and subsequent confirmation.
6. Open Connect via MCP. Copy the isolated eval-token and tools/list commands. Verify all eight tools in the official Inspector CLI, then use the allergen trap command. It should return isError:true, not add the dish. Verify with view_cart.
7. At desktop and a narrow mobile viewport, inspect login, welcome, populated bag, preview, live updates and the connection dialog. On mobile, the code icon in the header opens MCP connection; the basket button opens the drawer.
8. Test microphone permission, voice input and read-aloud in a supported browser. No voice recognition result is auto-submitted.

## Verification

The patch includes pure catalogue evidence tests, an authenticated live isolation/read-only test, policy event assertions, frontend snapshot comparison and server-rendered UI state tests. On a correctly configured backend the test targets are 78 unit, 22 live integration, and 10 frontend tests. Integration targets are not a substitute for actually running them with Neon and a configured provider.

This is a simulated food-ordering service. Do not claim safety beyond the declared catalogue data, actual payment, live kitchen data, exact arrival times or completed compatibility testing with external assistants that have not been tested. An external MCP client is responsible for obtaining real user consent; Twiggy enforces confirmation ID, expiry, one-time use, cart consistency and high-value acknowledgement.
