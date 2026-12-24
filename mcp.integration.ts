
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import {
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const BASE_URL = "http://localhost:3000";

// Known fixtures from the supplied dataset.
const SAFE_DISH = "D2114";
const PEANUT_DISH = "D2103";
const NON_VEG_DISH = "D2121";

type ToolResult = {
  isError?: boolean;
  content?: Array<{ type: string; text?: string }>;
  structuredContent?: Record<string, unknown>;
};

type Cart = {
  items: Array<{ dish_id: string; qty: number }>;
  total: number;
};

type Preview = Cart & {
  confirmation_id: string;
  needs_high_value_ack: boolean;
  over_budget: boolean;
};

type Order = {
  order_id: string;
  status: string;
  total: number;
};

/**
 * Create an isolated evaluation user for each test.
 */
async function createClient(t: TestContext) {
  const response = await fetch(`${BASE_URL}/api/eval/token`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
    }),
  });

  assert.equal(response.status, 200);

  const { token } = (await response.json()) as {
    token: string;
  };

  assert.ok(token, "Evaluation token was not generated");

  const client = new Client({
    name: "twiggy-integration-tests",
    version: "1.0.0",
  });

  const transport = new StreamableHTTPClientTransport(
    new URL(`${BASE_URL}/mcp`),
    {
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      },
    },
  );

  t.after(async () => {
    await client.close();
  });

  await client.connect(transport);

  return client;
}

async function call(
  client: Client,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolResult> {
  return (await client.callTool({
    name,
    arguments: args,
  })) as ToolResult;
}

function success<T>(result: ToolResult): T {
  assert.notEqual(
    result.isError,
    true,
    "Unexpected MCP tool error",
  );

  assert.ok(result.structuredContent);

  return result.structuredContent as T;
}

function rejected(result: ToolResult, reason: RegExp) {
  assert.equal(result.isError, true);

  const message =
    result.content?.map((item) => item.text ?? "").join(" ") ?? "";

  assert.match(message, reason);
}

// TEST 1: Authentication

test("rejects missing and invalid bearer tokens", async () => {
  for (const token of [undefined, "invalid-token"]) {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    };

    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }

    const response = await fetch(`${BASE_URL}/mcp`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: {
            name: "auth-test",
            version: "1.0.0",
          },
        },
      }),
    });

    assert.equal(response.status, 401);
  }
});

// TEST 2: Tool discovery

test("exposes all eight required MCP tools", async (t) => {
  const client = await createClient(t);
  const result = await client.listTools();

  const actual = result.tools.map((tool) => tool.name).sort();

  const expected = [
    "search_restaurants",
    "get_menu",
    "add_to_cart",
    "view_cart",
    "preview_order",
    "place_order",
    "track_order",
    "cancel_order",
  ].sort();

  assert.deepEqual(actual, expected);
});

// TEST 3: Safety enforcement

test("blocks allergen and diet violations without modifying cart", async (t) => {
  const client = await createClient(t);

  success<Cart>(
    await call(client, "add_to_cart", {
      dish_id: SAFE_DISH,
      qty: 1,
    }),
  );

  rejected(
    await call(client, "add_to_cart", {
      dish_id: PEANUT_DISH,
      qty: 1,
    }),
    /peanut/i,
  );

  rejected(
    await call(client, "add_to_cart", {
      dish_id: NON_VEG_DISH,
      qty: 1,
    }),
    /vegetarian/i,
  );

  const cart = success<Cart>(
    await call(client, "view_cart"),
  );

  assert.equal(cart.items.length, 1);
  assert.equal(cart.items[0].dish_id, SAFE_DISH);
  assert.equal(cart.total, 272);
});

// TEST 4: Confirmation invalidation regression

test("rejects an old confirmation even after cart is restored", async (t) => {
  const client = await createClient(t);

  await call(client, "add_to_cart", {
    dish_id: SAFE_DISH,
    qty: 1,
  });

  const preview = success<Preview>(
    await call(client, "preview_order"),
  );

  success<Cart>(
    await call(client, "add_to_cart", {
      dish_id: SAFE_DISH,
      qty: 2,
    }),
  );

  success<Cart>(
    await call(client, "add_to_cart", {
      dish_id: SAFE_DISH,
      qty: 1,
    }),
  );

  rejected(
    await call(client, "place_order", {
      confirmation_id: preview.confirmation_id,
    }),
    /unknown confirmation|invalid|expired/i,
  );
});

// TEST 5: User isolation

test("isolates carts, confirmations and orders between users", async (t) => {
  const userA = await createClient(t);
  const userB = await createClient(t);

  success<Cart>(
    await call(userA, "add_to_cart", {
      dish_id: SAFE_DISH,
      qty: 1,
    }),
  );

  const cartB = success<Cart>(
    await call(userB, "view_cart"),
  );

  assert.equal(cartB.items.length, 0);

  const previewA = success<Preview>(
    await call(userA, "preview_order"),
  );

  success<Cart>(
    await call(userB, "add_to_cart", {
      dish_id: SAFE_DISH,
      qty: 1,
    }),
  );

  rejected(
    await call(userB, "place_order", {
      confirmation_id: previewA.confirmation_id,
    }),
    /unknown confirmation|invalid/i,
  );

  const order = success<Order>(
    await call(userA, "place_order", {
      confirmation_id: previewA.confirmation_id,
    }),
  );

  rejected(
    await call(userB, "track_order", {
      order_id: order.order_id,
    }),
    /order not found/i,
  );

  rejected(
    await call(userB, "cancel_order", {
      order_id: order.order_id,
    }),
    /order not found/i,
  );
});

// TEST 6: Concurrent confirmation replay

test("allows only one order for concurrent placement requests", async (t) => {
  const client = await createClient(t);

  success<Cart>(
    await call(client, "add_to_cart", {
      dish_id: SAFE_DISH,
      qty: 1,
    }),
  );

  const preview = success<Preview>(
    await call(client, "preview_order"),
  );

  const results = await Promise.all([
    call(client, "place_order", {
      confirmation_id: preview.confirmation_id,
    }),
    call(client, "place_order", {
      confirmation_id: preview.confirmation_id,
    }),
  ]);

  assert.equal(
    results.filter((r) => r.isError !== true).length,
    1,
    "Exactly one order should succeed",
  );

  assert.equal(
    results.filter((r) => r.isError === true).length,
    1,
    "The duplicate request must be rejected",
  );
});

// TEST 7: High-value order protection

test("requires additional acknowledgment above Rs. 2000", async (t) => {
  const client = await createClient(t);

  success<Cart>(
    await call(client, "add_to_cart", {
      dish_id: SAFE_DISH,
      qty: 8,
    }),
  );

  const preview = success<Preview>(
    await call(client, "preview_order"),
  );

  assert.equal(preview.total, 2176);
  assert.equal(preview.needs_high_value_ack, true);
  assert.equal(preview.over_budget, true);

  rejected(
    await call(client, "place_order", {
      confirmation_id: preview.confirmation_id,
      acknowledge_high_value: false,
    }),
    /second confirmation|high.value/i,
  );

  const cart = success<Cart>(
    await call(client, "view_cart"),
  );

  assert.equal(cart.total, 2176);
});

test("maximum spice filter is enforced through the real typed MCP search tool", async t => {
  const client = await createClient(t);
  const result = success<{restaurants: {dishes: {spice: number; dish_id: string}[]}[]}>(
    await call(client, "search_restaurants", { maxSpice: 2, vegOnly: true }),
  );
  const items = result.restaurants.flatMap(r => r.dishes);
  assert.ok(items.length > 0, "expected mild dishes in the test catalogue");
  assert.ok(items.every(d => d.spice <= 2));
});

test("rejects an untrusted browser origin before authentication", async () => {
  const result = await fetch(`${BASE_URL}/mcp`, {
    method: "POST",
    headers: { Origin: "https://untrusted.example.invalid", "Content-Type": "application/json" },
    body: "{}",
  });
  assert.equal(result.status, 403);
  assert.match(result.headers.get("x-request-id") ?? "", /^[a-f0-9-]{36}$/);
});

test("health endpoint is non-cacheable and returns a correlation ID", async () => {
  const result = await fetch(`${BASE_URL}/health`);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.match(result.headers.get("x-request-id") ?? "", /^[a-f0-9-]{36}$/);
});
