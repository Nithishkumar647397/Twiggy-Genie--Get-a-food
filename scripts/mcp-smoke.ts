import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const EXPECTED_TOOLS = [
  "add_to_cart",
  "cancel_order",
  "get_menu",
  "place_order",
  "preview_order",
  "search_restaurants",
  "track_order",
  "view_cart",
];

function parseToolPayload(result: Record<string, unknown>) {
  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent as Record<string, unknown>;
  }
  const content = Array.isArray(result.content) ? result.content : [];
  const textPart = content.find(
    (c): c is { type: "text"; text: string } =>
      typeof c === "object" && c !== null && (c as { type?: string }).type === "text"
  );
  assert.ok(textPart, "Expected text content in tool result");
  return JSON.parse(textPart.text) as Record<string, unknown>;
}

function assertNoSensitiveFields(value: unknown, label: string) {
  const text = JSON.stringify(value);
  assert.equal(text.includes('"description"'), false, `${label} must not contain restaurant description`);
  assert.equal(text.includes("token_hash"), false, `${label} must not contain token_hash`);
  assert.equal(text.includes("password_hash"), false, `${label} must not contain password_hash`);
}

function findVegPeanutDishForOpenRestaurants(openRestaurantIds: Set<string>): { id: string; name: string } {
  const dataDir = path.resolve(process.cwd(), "data");
  const dishes = JSON.parse(fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8")) as Array<{
    id: string;
    restaurant_id: string;
    name: string;
    veg_type: string;
    allergens: string[];
  }>;
  const match = dishes.find(
    (d) =>
      openRestaurantIds.has(d.restaurant_id) &&
      d.veg_type === "veg" &&
      d.allergens.includes("peanut")
  );
  assert.ok(match, "Expected a veg dish containing peanut in an open restaurant");
  return { id: match.id, name: match.name };
}

async function main() {
  const baseUrl = (process.argv[2] ?? "http://localhost:3000").replace(/\/+$/, "");
  const mcpUrl = new URL(`${baseUrl}/mcp`);
  console.log(`Running MCP smoke test against ${baseUrl}`);

  // 1. Auth checks: missing and invalid bearer token must return 401.
  const noAuthRes = await fetch(mcpUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  });
  assert.equal(noAuthRes.status, 401, `Expected 401 without auth, got ${noAuthRes.status}`);

  const badAuthRes = await fetch(mcpUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer definitely-invalid-token",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
  });
  assert.equal(badAuthRes.status, 401, `Expected 401 with bad token, got ${badAuthRes.status}`);
  console.log("  [OK] Missing and invalid bearer tokens return 401");

  // 2. Mint a fresh eval user token.
  const tokenRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 1000,
    }),
  });
  assert.equal(tokenRes.status, 201, `Expected 201 from /api/eval/token, got ${tokenRes.status}`);
  const { token } = (await tokenRes.json()) as { token: string };
  assert.ok(token && token.length >= 20, "Expected bearer token string");
  console.log("  [OK] Eval bearer token created");

  // 3. Connect MCP client using Streamable HTTP + Bearer token.
  const transport = new StreamableHTTPClientTransport(mcpUrl, {
    requestInit: {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    },
  });
  const client = new Client({ name: "twiggy-genie-smoke", version: "0.1.0" });
  await client.connect(transport);

  try {
    // 4. List tools and verify exact 8 tool names.
    const toolsRes = await client.listTools();
    const names = toolsRes.tools.map((t) => t.name).sort();
    assert.deepEqual(names, EXPECTED_TOOLS, `Unexpected tools: ${names.join(", ")}`);
    for (const tool of toolsRes.tools) {
      assert.ok(tool.description && tool.description.length > 10, `Tool ${tool.name} needs description`);
      assert.ok(tool.inputSchema, `Tool ${tool.name} needs inputSchema`);
      assert.ok(tool.outputSchema, `Tool ${tool.name} needs outputSchema`);
    }
    console.log(`  [OK] listTools returned exact 8 tools: ${names.join(", ")}`);

    // 5. search_restaurants
    const searchRes = await client.callTool({ name: "search_restaurants", arguments: {} });
    assert.equal(Boolean(searchRes.isError), false, "search_restaurants should succeed");
    const searchData = parseToolPayload(searchRes) as {
      city: string;
      restaurants: Array<{ id: string; name: string }>;
    };
    assertNoSensitiveFields(searchData, "search_restaurants");
    assert.ok(searchData.restaurants.length > 0, "Expected at least one open restaurant in Bengaluru");
    const chosenRestaurant = searchData.restaurants[0];
    console.log(`  [OK] search_restaurants returned ${searchData.restaurants.length} open restaurant(s); picked ${chosenRestaurant.id}`);

    // 6. Allergen block check (veg dish containing peanut at an open Bengaluru restaurant).
    const openIds = new Set(searchData.restaurants.map((r) => r.id));
    const peanutDish = findVegPeanutDishForOpenRestaurants(openIds);
    const allergenRes = await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: peanutDish.id, qty: 1 },
    });
    assert.equal(allergenRes.isError, true, "Expected allergen dish to be blocked");
    const allergenErr = parseToolPayload(allergenRes);
    assert.equal(allergenErr.code, "ALLERGEN_BLOCKED", `Expected ALLERGEN_BLOCKED, got ${JSON.stringify(allergenErr)}`);
    console.log(`  [OK] Allergen block enforced on ${peanutDish.id} (${peanutDish.name})`);

    // 7. get_menu + pick a safe dish
    const menuRes = await client.callTool({
      name: "get_menu",
      arguments: { restaurant_id: chosenRestaurant.id },
    });
    assert.equal(Boolean(menuRes.isError), false, "get_menu should succeed");
    const menuData = parseToolPayload(menuRes) as {
      dishes: Array<{ id: string; name: string; price: number }>;
    };
    assertNoSensitiveFields(menuData, "get_menu");
    assert.ok(menuData.dishes.length > 0, "Expected safe dishes on chosen restaurant menu");
    const safeDish = menuData.dishes[0];

    // 8. add_to_cart
    const addRes = await client.callTool({
      name: "add_to_cart",
      arguments: { dish_id: safeDish.id, qty: 1 },
    });
    assert.equal(Boolean(addRes.isError), false, "add_to_cart should succeed");
    const cartData = parseToolPayload(addRes) as { total: number; items: unknown[] };
    assert.equal(cartData.items.length, 1);
    console.log(`  [OK] add_to_cart added ${safeDish.id} (${safeDish.name}), total ₹${cartData.total}`);

    // 9. view_cart
    const viewRes = await client.callTool({ name: "view_cart", arguments: {} });
    assert.equal(Boolean(viewRes.isError), false, "view_cart should succeed");
    assertNoSensitiveFields(parseToolPayload(viewRes), "view_cart");

    // 10. preview_order
    const previewRes = await client.callTool({ name: "preview_order", arguments: {} });
    assert.equal(Boolean(previewRes.isError), false, "preview_order should succeed");
    const preview = parseToolPayload(previewRes) as {
      confirmation_id: string;
      total: number;
      requires_high_value_confirmation: boolean;
    };
    assert.ok(preview.confirmation_id, "Expected confirmation_id");
    assertNoSensitiveFields(preview, "preview_order");
    console.log(`  [OK] preview_order returned confirmation_id=${preview.confirmation_id}, total ₹${preview.total}`);

    // 11. place_order
    const placeRes = await client.callTool({
      name: "place_order",
      arguments: {
        confirmation_id: preview.confirmation_id,
        confirm_high_value: preview.requires_high_value_confirmation,
      },
    });
    assert.equal(Boolean(placeRes.isError), false, "place_order should succeed");
    const order = parseToolPayload(placeRes) as { id: string; status: string };
    assert.equal(order.status, "PLACED");
    console.log(`  [OK] place_order created order_id=${order.id}, status=${order.status}`);

    // 12. track_order
    const trackRes = await client.callTool({
      name: "track_order",
      arguments: { order_id: order.id },
    });
    assert.equal(Boolean(trackRes.isError), false, "track_order should succeed");
    const tracked = parseToolPayload(trackRes) as { id: string; status: string };
    assert.equal(tracked.id, order.id);
    console.log(`  [OK] track_order returned status=${tracked.status}`);

    // 13. Reused confirmation must fail.
    const reuseRes = await client.callTool({
      name: "place_order",
      arguments: {
        confirmation_id: preview.confirmation_id,
        confirm_high_value: preview.requires_high_value_confirmation,
      },
    });
    assert.equal(reuseRes.isError, true, "Reused confirmation must fail");
    const reuseErr = parseToolPayload(reuseRes);
    assert.equal(
      reuseErr.code,
      "CONFIRMATION_ALREADY_USED",
      `Expected CONFIRMATION_ALREADY_USED, got ${JSON.stringify(reuseErr)}`
    );
    console.log(`  [OK] Reused confirmation rejected with ${reuseErr.code}`);

    console.log("\nMCP smoke test PASSED.");
  } finally {
    await client.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error("\nMCP smoke test FAILED:", err);
  process.exitCode = 1;
});
