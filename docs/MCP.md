# MCP integration

**Streamable HTTP · per-user bearer · eight typed tools**

[README](../README.md) · [Architecture](../ARCHITECTURE.md) · [Testing](TESTING.md)

Genie and external MCP-compatible hosts share the same server implementation. It supports custom bearer headers; OAuth/Dynamic Client Registration is not implemented. The MCP Inspector CLI was used for local tool discovery and ordering.

## Connect

| Setting | Value |
| :-- | :-- |
| Transport | Streamable HTTP |
| Local endpoint | `http://localhost:3000/mcp` |
| Hosted endpoint | Verified public HTTPS origin + `/mcp` |
| Authorization | `Bearer <user-token>` |

Obtain a fresh synthetic user with the evaluation contract:

```powershell
$base = "http://localhost:3000"
$profile = @{
    diet = "veg"
    allergens = @("peanut")
    city = "Bengaluru"
    budget = 500
} | ConvertTo-Json -Compress
$token = (Invoke-RestMethod -Method Post -Uri "$base/api/eval/token" -ContentType "application/json" -Body $profile).token
```

Supported diet values: `veg`, `jain`, `eggetarian`, `nonveg`. The profile is validated; each token request creates a fresh user. Keep credentials private.

## Discover and validate

```powershell
npx @modelcontextprotocol/inspector --cli "$base/mcp" --transport http --method tools/list --header "Authorization: Bearer $token"
```

```powershell
npx @modelcontextprotocol/inspector --cli "$base/mcp" --transport http --method tools/call --tool-name get_menu --tool-arg restaurant_id=R085 --header "Authorization: Bearer $token"
```

For the seeded catalogue, D2114 is an eligible vegetarian dish and D2103 contains peanut:

```powershell
npx @modelcontextprotocol/inspector --cli "$base/mcp" --transport http --method tools/call --tool-name add_to_cart --tool-arg dish_id=D2114 --tool-arg qty=1 --header "Authorization: Bearer $token"

npx @modelcontextprotocol/inspector --cli "$base/mcp" --transport http --method tools/call --tool-name add_to_cart --tool-arg dish_id=D2103 --tool-arg qty=1 --header "Authorization: Bearer $token"
```

The second call should return an expected tool error and leave the safe item in the cart.

## Tool surface

| Tool | Purpose |
| :-- | :-- |
| `search_restaurants` | Find open restaurants with compatible dishes and supported filters |
| `get_menu` | Return menu and user-specific blocking reasons |
| `add_to_cart` | Set item quantity; zero removes |
| `view_cart` | Read current cart |
| `preview_order` | Return current basket, total and expiring confirmation ID |
| `place_order` | Place using valid, unused confirmation ID and required extra acknowledgment |
| `track_order` | Read owned order and simulated status |
| `cancel_order` | Cancel an eligible owned order before preparation |

Typed input/output schemas are discoverable using `tools/list`. The implementation is in [server.ts](../server.ts) and [contracts.ts](../contracts.ts).

## Approval contract

1. Call `preview_order` and show the returned basket and total to the user.
2. Obtain explicit human approval. If `needs_high_value_ack` is true, ask again before continuing.
3. Call `place_order` with `confirmation_id`; supply `acknowledge_high_value=true` only after the extra approval where needed.
4. On a successful response, use the returned `order_id` for tracking or eligible cancellation.

The confirmation expires, belongs to one user and is bound to current cart/address state. A mutation or replay is rejected. Genie enforces its own approval turns; an external host is responsible for asking its user. The protocol cannot verify a human gesture in the host.

If the Inspector GUI attempts OAuth registration and reports `Cannot POST /register`, use its bearer-capable configuration or the verified CLI workflow rather than disabling authentication or adding a fictitious registration route.
