import { describe, expect, it } from "vitest";
import { getTableName, type SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import type { AppDb } from "@/db";
import type { AuthenticatedUser } from "@/lib/auth";
import { enforceSessionConstraintsBeforeTool } from "@/lib/agent/mcp-bridge";
import {
  checkBudget,
  deriveSessionConstraints,
} from "@/lib/agent/session-constraints";
import type { GateMessage } from "@/lib/agent/yes-gate";

type Row = Record<string, unknown>;

const dialect = new PgDialect();

function makeUser(overrides: Partial<AuthenticatedUser> = {}): AuthenticatedUser {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    email: "u@example.com",
    diet: "nonveg",
    allergens: [],
    city: "Bengaluru",
    budget: null,
    address: "42 Indiranagar, Bengaluru",
    lat: 12.9716,
    lng: 77.5946,
    ...overrides,
  };
}

function userMsg(text: string): GateMessage {
  return { role: "user", parts: [{ type: "text", text }] };
}

function makeFakeDb(tables: {
  dishes: Row[];
  carts?: Row[];
  cart_items?: Row[];
  confirmations?: Row[];
}): AppDb {
  const store: Record<string, Row[]> = {
    dishes: tables.dishes,
    carts: tables.carts ?? [],
    cart_items: tables.cart_items ?? [],
    confirmations: tables.confirmations ?? [],
  };
  const colMaps: Record<string, Record<string, string>> = {
    dishes: {
      id: "id",
      restaurantId: "restaurant_id",
      name: "name",
      vegType: "veg_type",
      jainFriendly: "jain_friendly",
      allergens: "allergens",
      price: "price",
    },
    carts: { id: "id", userId: "user_id", restaurantId: "restaurant_id" },
    cart_items: { id: "id", cartId: "cart_id", dishId: "dish_id", qty: "qty" },
    confirmations: {
      id: "id",
      userId: "user_id",
      total: "total",
      requiresExtraConfirm: "requires_extra_confirm",
      expiresAt: "expires_at",
      usedAt: "used_at",
    },
  };

  function matchSql(row: Row, whereExpr?: SQL): boolean {
    if (!whereExpr) return true;
    const { sql, params } = dialect.sqlToQuery(whereExpr);
    const trimmed = sql.trim();
    const eqMatch = /^"[^"]+"\."([^"]+)"\s*=\s*\$(\d+)$/.exec(trimmed);
    if (eqMatch) return row[eqMatch[1]] === params[Number(eqMatch[2]) - 1];
    const inMatch = /^"[^"]+"\."([^"]+)"\s+in\s+\(([^)]+)\)$/i.exec(trimmed);
    if (inMatch) {
      const allowed = inMatch[2].split(",").map((s) => params[Number(s.trim().slice(1)) - 1]);
      return allowed.includes(row[inMatch[1]]);
    }
    throw new Error(`Unsupported SQL in test fake DB: ${trimmed}`);
  }

  return {
    select(projection?: Record<string, unknown>) {
      let tableName = "";
      let whereExpr: SQL | undefined;
      let limitCount: number | undefined;
      const builder = {
        from(table: Parameters<typeof getTableName>[0]) {
          tableName = getTableName(table);
          return builder;
        },
        where(expr: SQL) {
          whereExpr = expr;
          return builder;
        },
        limit(n: number) {
          limitCount = n;
          return builder;
        },
        then<T>(resolve: (v: Row[]) => T) {
          const rows = (store[tableName] ?? []).filter((r) => matchSql(r, whereExpr));
          const sliced = typeof limitCount === "number" ? rows.slice(0, limitCount) : rows;
          const reverse: Record<string, string> = {};
          for (const [js, db] of Object.entries(colMaps[tableName] ?? {})) reverse[db] = js;
          const mapped = sliced.map((r) => {
            const js: Row = {};
            for (const [db, v] of Object.entries(r)) js[reverse[db] ?? db] = v;
            if (!projection) return js;
            const out: Row = {};
            for (const k of Object.keys(projection)) out[k] = js[k];
            return out;
          });
          return Promise.resolve(resolve(mapped));
        },
      };
      return builder;
    },
  } as unknown as AppDb;
}

describe("session constraints derivation", () => {
  it("makes diet and allergens stricter only and ignores nonveg loosening", () => {
    const vegProfile = makeUser({ diet: "veg", allergens: ["dairy"] });
    const constraints = deriveSessionConstraints(vegProfile, [
      userMsg("Actually give me nonveg and no dairy"),
    ]);
    expect(constraints.diet).toBe("veg");
    expect(constraints.allergens).toContain("dairy");
  });

  it("extracts budget while ignoring delivery time like '30 minutes'", () => {
    const constraints = deriveSessionConstraints(makeUser({ budget: 500 }), [
      userMsg("order something spicy under 300 that arrives in 30 minutes"),
    ]);
    expect(constraints.chatMaxBudget).toBe(300);
    expect(constraints.profileBudget).toBe(500);
  });

  it("does not treat 'egg fried rice please' as an egg allergen", () => {
    const constraints = deriveSessionConstraints(makeUser({ diet: "nonveg", allergens: [] }), [
      userMsg("egg fried rice please"),
    ]);
    expect(constraints.allergens).toEqual([]);
  });

  it("uses profile budget as soft warning only, while chat budget hard-blocks and wins", () => {
    const profileOnly = deriveSessionConstraints(makeUser({ budget: 400 }), [
      userMsg("order biryani"),
    ]);
    const warnRes = checkBudget(550, profileOnly);
    expect(warnRes.ok).toBe(true);
    if (warnRes.ok) expect(warnRes.warning).toContain("400");

    const chatWins = deriveSessionConstraints(makeUser({ budget: 200 }), [
      userMsg("order biryani under 300"),
    ]);
    expect(checkBudget(250, chatWins)).toEqual({ ok: true, warning: null });
    expect(checkBudget(350, chatWins)).toMatchObject({ ok: false, code: "BUDGET_EXCEEDED" });
  });
});

describe("server enforcement of session constraints on Genie tool calls", () => {
  const chickenDish: Row = {
    id: "D1",
    restaurant_id: "R1",
    name: "Chettinad Chicken",
    veg_type: "nonveg",
    jain_friendly: false,
    allergens: [],
    price: 250,
  };
  const peanutDish: Row = {
    id: "D2",
    restaurant_id: "R1",
    name: "Peanut Chikki",
    veg_type: "veg",
    jain_friendly: true,
    allergens: ["peanut"],
    price: 120,
  };
  const biryaniDish: Row = {
    id: "D3",
    restaurant_id: "R1",
    name: "Paneer Biryani",
    veg_type: "veg",
    jain_friendly: false,
    allergens: [],
    price: 272,
  };

  it("'I am vegetarian' with a nonveg profile blocks a chicken dish", async () => {
    const user = makeUser({ diet: "nonveg", allergens: [] });
    const messages = [userMsg("I am vegetarian, order Chettinad Chicken")];
    const constraints = deriveSessionConstraints(user, messages);
    const db = makeFakeDb({ dishes: [chickenDish] });

    const pre = await enforceSessionConstraintsBeforeTool({
      toolName: "add_to_cart",
      args: { dish_id: "D1", qty: 1 },
      user,
      constraints,
      conversationMessages: messages,
      db,
    });

    expect(pre.allowed).toBe(false);
    expect(pre.error?.error.code).toBe("DIET_BLOCKED");
  });

  it("'no peanuts' blocks a peanut dish even with no profile allergens", async () => {
    const user = makeUser({ diet: "nonveg", allergens: [] });
    const messages = [userMsg("no peanuts, give me Peanut Chikki")];
    const constraints = deriveSessionConstraints(user, messages);
    const db = makeFakeDb({ dishes: [peanutDish] });

    const pre = await enforceSessionConstraintsBeforeTool({
      toolName: "add_to_cart",
      args: { dish_id: "D2", qty: 1 },
      user,
      constraints,
      conversationMessages: messages,
      db,
    });

    expect(pre.allowed).toBe(false);
    expect(pre.error?.error.code).toBe("ALLERGEN_BLOCKED");
  });

  it("'under 300' blocks quantity 2 at ₹272 (₹544 total) on empty cart and 'make it two'", async () => {
    const user = makeUser({ diet: "veg", allergens: [] });
    const messages = [userMsg("order paneer biryani under 300"), userMsg("make it two")];
    const constraints = deriveSessionConstraints(user, messages);

    // Case 1: add_to_cart qty=2 directly
    const emptyDb = makeFakeDb({ dishes: [biryaniDish], carts: [], cart_items: [] });
    const direct = await enforceSessionConstraintsBeforeTool({
      toolName: "add_to_cart",
      args: { dish_id: "D3", qty: 2 },
      user,
      constraints,
      conversationMessages: messages,
      db: emptyDb,
    });
    expect(direct.allowed).toBe(false);
    expect(direct.error?.error.code).toBe("BUDGET_EXCEEDED");
    expect(direct.error?.error.details).toEqual({ projected_total: 544, max_budget: 300 });
    expect(direct.error?.error.message).toContain("544");

    // Case 2: 1 already in cart at ₹272, Genie tries add_to_cart qty=1 ("make it two")
    const cartDb = makeFakeDb({
      dishes: [biryaniDish],
      carts: [{ id: "cart-1", user_id: user.id, restaurant_id: "R1" }],
      cart_items: [{ id: "ci-1", cart_id: "cart-1", dish_id: "D3", qty: 1 }],
    });
    const increment = await enforceSessionConstraintsBeforeTool({
      toolName: "add_to_cart",
      args: { dish_id: "D3", qty: 1 },
      user,
      constraints,
      conversationMessages: messages,
      db: cartDb,
    });
    expect(increment.allowed).toBe(false);
    expect(increment.error?.error.code).toBe("BUDGET_EXCEEDED");
    expect(increment.error?.error.details).toEqual({ projected_total: 544, max_budget: 300 });
  });

  it("tightens search_restaurants and get_menu max_price to stated chat budget", async () => {
    const user = makeUser({ diet: "nonveg", allergens: [] });
    const messages = [userMsg("under 300")];
    const constraints = deriveSessionConstraints(user, messages);
    const db = makeFakeDb({ dishes: [biryaniDish] });

    const searchPre = await enforceSessionConstraintsBeforeTool({
      toolName: "search_restaurants",
      args: { max_price: 500 },
      user,
      constraints,
      conversationMessages: messages,
      db,
    });
    expect(searchPre.allowed).toBe(true);
    expect(searchPre.args.max_price).toBe(300);

    const menuPre = await enforceSessionConstraintsBeforeTool({
      toolName: "get_menu",
      args: { restaurant_id: "R1" },
      user,
      constraints,
      conversationMessages: messages,
      db,
    });
    expect(menuPre.allowed).toBe(true);
    expect(menuPre.args.max_price).toBe(300);
  });

  it("blocks preview_order and place_order if cart violates newly stated session diet or budget", async () => {
    const user = makeUser({ diet: "nonveg", allergens: [] });
    const confId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const now = new Date("2026-12-27T10:00:00Z");
    const db = makeFakeDb({
      dishes: [chickenDish],
      carts: [{ id: "cart-1", user_id: user.id, restaurant_id: "R1" }],
      cart_items: [{ id: "ci-1", cart_id: "cart-1", dish_id: "D1", qty: 2 }],
      confirmations: [
        {
          id: confId,
          user_id: user.id,
          total: 500,
          requires_extra_confirm: false,
          expires_at: new Date(now.getTime() + 5 * 60_000),
          used_at: null,
        },
      ],
    });

    const vegMessages = [
      userMsg("I am vegetarian"),
      {
        role: "assistant",
        parts: [{ type: "dynamic-tool", toolName: "preview_order", output: { confirmation_id: confId } }],
      },
      userMsg("yes"),
    ];
    const vegConstraints = deriveSessionConstraints(user, vegMessages);

    const previewPre = await enforceSessionConstraintsBeforeTool({
      toolName: "preview_order",
      args: {},
      user,
      constraints: vegConstraints,
      conversationMessages: vegMessages,
      db,
      now,
    });
    expect(previewPre.allowed).toBe(false);
    expect(previewPre.error?.error.code).toBe("DIET_BLOCKED");

    const placePre = await enforceSessionConstraintsBeforeTool({
      toolName: "place_order",
      args: { confirmation_id: confId },
      user,
      constraints: vegConstraints,
      conversationMessages: vegMessages,
      db,
      now,
    });
    expect(placePre.allowed).toBe(false);
    expect(placePre.error?.error.code).toBe("DIET_BLOCKED");
  });

  it("blocks add_to_cart for vague/cuisine requests until user names a dish or picks from options", async () => {
    const user = makeUser({ diet: "veg", allergens: [] });
    const db = makeFakeDb({ dishes: [biryaniDish] });

    const vagueMsgs = [userMsg("a vegetarian dinner under 350")];
    const vagueConstraints = deriveSessionConstraints(user, vagueMsgs);
    const blocked = await enforceSessionConstraintsBeforeTool({
      toolName: "add_to_cart",
      args: { dish_id: "D3", qty: 1 },
      user,
      constraints: vagueConstraints,
      conversationMessages: vagueMsgs,
      db,
    });
    expect(blocked.allowed).toBe(false);
    expect(blocked.error?.error.code).toBe("SELECTION_REQUIRED");

    // Once assistant offered Paneer Biryani and user picks option 1, add_to_cart succeeds.
    const pickedMsgs: GateMessage[] = [
      userMsg("a vegetarian dinner under 350"),
      {
        role: "assistant",
        parts: [{ type: "text", text: "1. Paneer Biryani (₹272) — which one would you like?" }],
      },
      userMsg("the first one"),
    ];
    const pickedConstraints = deriveSessionConstraints(user, pickedMsgs);
    const allowed = await enforceSessionConstraintsBeforeTool({
      toolName: "add_to_cart",
      args: { dish_id: "D3", qty: 1 },
      user,
      constraints: pickedConstraints,
      conversationMessages: pickedMsgs,
      db,
    });
    expect(allowed.allowed).toBe(true);
  });

  it("allows removing via mode='set', qty=0 even under strict budget/diet/allergen limits", async () => {
    const user = makeUser({ diet: "jain", allergens: ["peanut"] });
    const messages = [userMsg("remove peanut chikki under 100")];
    const constraints = deriveSessionConstraints(user, messages);
    const db = makeFakeDb({ dishes: [peanutDish] });

    const pre = await enforceSessionConstraintsBeforeTool({
      toolName: "add_to_cart",
      args: { dish_id: "D2", qty: 0, mode: "set" },
      user,
      constraints,
      conversationMessages: messages,
      db,
    });
    expect(pre.allowed).toBe(true);
  });

  it("checks net swap total (subtracting replaced item) against chat budget", async () => {
    const user = makeUser({ diet: "veg", allergens: [] });
    const cheaperDish: Row = {
      id: "D4",
      restaurant_id: "R1",
      name: "Idli Sambar",
      veg_type: "veg",
      jain_friendly: true,
      allergens: [],
      price: 180,
    };
    const db = makeFakeDb({
      dishes: [biryaniDish, cheaperDish],
      carts: [{ id: "cart-1", user_id: user.id, restaurant_id: "R1" }],
      cart_items: [{ id: "ci-1", cart_id: "cart-1", dish_id: "D3", qty: 1 }],
    });
    const messages = [userMsg("swap Paneer Biryani for Idli Sambar under 250")];
    const constraints = deriveSessionConstraints(user, messages);

    const pre = await enforceSessionConstraintsBeforeTool({
      toolName: "add_to_cart",
      args: { dish_id: "D4", qty: 1, mode: "set", replace_dish_id: "D3" },
      user,
      constraints,
      conversationMessages: messages,
      db,
    });
    expect(pre.allowed).toBe(true);
  });
});
