import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { dynamicTool, jsonSchema, type ToolSet } from "ai";
import { eq, inArray } from "drizzle-orm";
import { getDb, type AppDb } from "@/db";
import { cartItems, carts, confirmations, dishes } from "@/db/schema";
import type { AuthenticatedUser } from "@/lib/auth";
import { createMcpServer } from "@/lib/mcp/server";
import { logAgentError } from "./errors";
import {
  applyConstraintsToUser,
  applyMaxPriceFilter,
  checkBudget,
  checkDishAgainstSession,
  checkExplicitDishSelection,
  deriveSessionConstraints,
  type SessionConstraints,
} from "./session-constraints";
import {
  evaluatePlaceOrderYesGate,
  type DbConfirmationRecord,
  type GateMessage,
} from "./yes-gate";

function parseMcpToolResult(result: Record<string, unknown>): unknown {
  if (result.isError === true) {
    const content = Array.isArray(result.content) ? result.content : [];
    const textPart = content.find(
      (c): c is { type: "text"; text: string } =>
        typeof c === "object" && c !== null && (c as { type?: string }).type === "text"
    );
    if (textPart) {
      try {
        return { isError: true, error: JSON.parse(textPart.text) };
      } catch {
        return { isError: true, error: { message: textPart.text } };
      }
    }
    return { isError: true, error: { message: "Tool call failed." } };
  }

  if (result.structuredContent && typeof result.structuredContent === "object") {
    return result.structuredContent;
  }

  const content = Array.isArray(result.content) ? result.content : [];
  const textPart = content.find(
    (c): c is { type: "text"; text: string } =>
      typeof c === "object" && c !== null && (c as { type?: string }).type === "text"
  );
  if (!textPart) return { ok: true };
  try {
    return JSON.parse(textPart.text);
  } catch {
    return { text: textPart.text };
  }
}

async function fetchConfirmation(
  db: AppDb,
  confirmationId: string
): Promise<DbConfirmationRecord | null> {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(confirmationId)) {
    return null;
  }
  const [row] = await db
    .select({
      id: confirmations.id,
      userId: confirmations.userId,
      total: confirmations.total,
      requiresExtraConfirm: confirmations.requiresExtraConfirm,
      expiresAt: confirmations.expiresAt,
      usedAt: confirmations.usedAt,
    })
    .from(confirmations)
    .where(eq(confirmations.id, confirmationId))
    .limit(1);

  return row ?? null;
}

async function getCurrentCartDishes(db: AppDb, userId: string) {
  const [cart] = await db
    .select({ id: carts.id, restaurantId: carts.restaurantId })
    .from(carts)
    .where(eq(carts.userId, userId))
    .limit(1);

  if (!cart) return { restaurantId: null, items: [], total: 0 };

  const itemRows = await db
    .select({ dishId: cartItems.dishId, qty: cartItems.qty })
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));

  if (itemRows.length === 0) return { restaurantId: null, items: [], total: 0 };

  const dishRows = await db
    .select({
      id: dishes.id,
      restaurantId: dishes.restaurantId,
      name: dishes.name,
      vegType: dishes.vegType,
      jainFriendly: dishes.jainFriendly,
      allergens: dishes.allergens,
      price: dishes.price,
    })
    .from(dishes)
    .where(
      inArray(
        dishes.id,
        itemRows.map((i) => i.dishId)
      )
    );

  const byId = new Map(dishRows.map((d) => [d.id, d]));
  const items = itemRows
    .map((row) => {
      const d = byId.get(row.dishId);
      if (!d) return null;
      return { ...d, qty: row.qty, lineTotal: d.price * row.qty };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);

  const total = items.reduce((sum, i) => sum + i.lineTotal, 0);
  return { restaurantId: cart.restaurantId, items, total };
}

export interface PreToolCheckResult {
  allowed: boolean;
  /** Rewritten tool arguments (e.g. tightened max_price). */
  args: Record<string, unknown>;
  error?: { isError: true; error: { code: string; message: string; details?: Record<string, unknown> } };
  budgetWarning?: string | null;
}

/**
 * Server-side pre-flight enforcement applied to Genie's MCP tool calls BEFORE hitting
 * the MCP server. Exported so tests can verify enforcement directly without an LLM.
 */
export async function enforceSessionConstraintsBeforeTool(params: {
  toolName: string;
  args: Record<string, unknown>;
  user: AuthenticatedUser;
  constraints: SessionConstraints;
  conversationMessages: GateMessage[];
  db?: AppDb;
  now?: Date;
}): Promise<PreToolCheckResult> {
  const { toolName, args, user, constraints, conversationMessages, now } = params;
  const db = params.db ?? getDb();

  if (toolName === "search_restaurants" || toolName === "get_menu") {
    const nextMaxPrice = applyMaxPriceFilter(args.max_price, constraints);
    const nextArgs =
      nextMaxPrice !== undefined ? { ...args, max_price: nextMaxPrice } : { ...args };
    return { allowed: true, args: nextArgs };
  }

  if (toolName === "add_to_cart") {
    const dishId = typeof args.dish_id === "string" ? args.dish_id : "";
    const qty = typeof args.qty === "number" && Number.isInteger(args.qty) ? args.qty : 1;
    const mode = args.mode === "set" ? "set" : "add";
    const replaceDishId =
      typeof args.replace_dish_id === "string" && args.replace_dish_id.trim()
        ? args.replace_dish_id.trim()
        : undefined;

    if (!dishId) return { allowed: true, args };

    // Removing a dish (mode="set", qty=0) is always allowed regardless of diet/allergen/budget.
    if (mode === "set" && qty === 0) {
      return { allowed: true, args };
    }

    const [dish] = await db
      .select({
        id: dishes.id,
        restaurantId: dishes.restaurantId,
        name: dishes.name,
        vegType: dishes.vegType,
        jainFriendly: dishes.jainFriendly,
        allergens: dishes.allergens,
        price: dishes.price,
      })
      .from(dishes)
      .where(eq(dishes.id, dishId))
      .limit(1);

    if (!dish) return { allowed: true, args };

    // Always enforce safety rules FIRST on the new dish so blocked swaps leave the old item untouched.
    const safety = checkDishAgainstSession(dish, constraints);
    if (!safety.ok) {
      return {
        allowed: false,
        args,
        error: {
          isError: true,
          error: { code: safety.code, message: safety.reason },
        },
      };
    }

    const cartState = await getCurrentCartDishes(db, user.id);
    const existingLine = cartState.items.find((i) => i.id === dish.id);
    const replacedLine = replaceDishId
      ? cartState.items.find((i) => i.id === replaceDishId)
      : undefined;

    let projectedTotal: number;
    if (replaceDishId && replacedLine) {
      const base = cartState.total - replacedLine.lineTotal;
      if (replaceDishId === dish.id) {
        projectedTotal = base + dish.price * qty;
      } else if (existingLine) {
        projectedTotal =
          mode === "set"
            ? base - existingLine.lineTotal + dish.price * qty
            : base + dish.price * qty;
      } else {
        projectedTotal = base + dish.price * qty;
      }
    } else if (mode === "set") {
      const base = existingLine ? cartState.total - existingLine.lineTotal : cartState.total;
      projectedTotal =
        cartState.restaurantId === dish.restaurantId || cartState.items.length === 0
          ? base + dish.price * qty
          : dish.price * qty;
    } else {
      projectedTotal =
        cartState.restaurantId === dish.restaurantId || cartState.items.length === 0
          ? cartState.total + dish.price * qty
          : dish.price * qty;
    }

    const budgetCheck = checkBudget(
      projectedTotal,
      constraints,
      `${replaceDishId ? "Swapping to" : mode === "set" ? "Setting" : "Adding"} ${qty} × "${dish.name}" (₹${dish.price * qty})`
    );
    if (!budgetCheck.ok) {
      return {
        allowed: false,
        args,
        error: {
          isError: true,
          error: {
            code: budgetCheck.code,
            message: budgetCheck.message,
            details: {
              projected_total: budgetCheck.projected_total,
              max_budget: budgetCheck.max_budget,
            },
          },
        },
      };
    }

    const selection = checkExplicitDishSelection({
      dishName: dish.name,
      conversationMessages,
      isAlreadyInCart: Boolean(existingLine),
      isRemoving: false,
      isSwapping: Boolean(replaceDishId),
    });
    if (!selection.ok) {
      return {
        allowed: false,
        args,
        error: {
          isError: true,
          error: { code: selection.code, message: selection.message },
        },
      };
    }

    return { allowed: true, args, budgetWarning: budgetCheck.warning };
  }

  if (toolName === "preview_order") {
    const cartState = await getCurrentCartDishes(db, user.id);
    for (const item of cartState.items) {
      const safety = checkDishAgainstSession(item, constraints);
      if (!safety.ok) {
        return {
          allowed: false,
          args,
          error: {
            isError: true,
            error: { code: safety.code, message: safety.reason },
          },
        };
      }
    }

    const budgetCheck = checkBudget(cartState.total, constraints, "This order");
    if (!budgetCheck.ok) {
      return {
        allowed: false,
        args,
        error: {
          isError: true,
          error: {
            code: budgetCheck.code,
            message: budgetCheck.message,
            details: {
              projected_total: budgetCheck.projected_total,
              max_budget: budgetCheck.max_budget,
            },
          },
        },
      };
    }

    return { allowed: true, args, budgetWarning: budgetCheck.warning };
  }

  if (toolName === "place_order") {
    const confirmationId =
      typeof args.confirmation_id === "string" ? args.confirmation_id : "";
    const dbConfirmation = confirmationId
      ? await fetchConfirmation(db, confirmationId)
      : null;

    const gate = evaluatePlaceOrderYesGate({
      messages: conversationMessages,
      userId: user.id,
      requestedConfirmationId: confirmationId,
      dbConfirmation,
      now,
    });

    if (!gate.allowed) {
      return {
        allowed: false,
        args,
        error: {
          isError: true,
          error: { code: gate.code, message: gate.reason },
        },
      };
    }

    // Re-enforce stricter session diet, allergens, and chat budget right before placing.
    const cartState = await getCurrentCartDishes(db, user.id);
    for (const item of cartState.items) {
      const safety = checkDishAgainstSession(item, constraints);
      if (!safety.ok) {
        return {
          allowed: false,
          args,
          error: {
            isError: true,
            error: { code: safety.code, message: safety.reason },
          },
        };
      }
    }

    const orderTotal = Math.max(cartState.total, dbConfirmation?.total ?? 0);
    const budgetCheck = checkBudget(orderTotal, constraints, "Placing this order");
    if (!budgetCheck.ok) {
      return {
        allowed: false,
        args,
        error: {
          isError: true,
          error: {
            code: budgetCheck.code,
            message: budgetCheck.message,
            details: {
              projected_total: budgetCheck.projected_total,
              max_budget: budgetCheck.max_budget,
            },
          },
        },
      };
    }

    return {
      allowed: true,
      args: {
        confirmation_id: confirmationId,
        confirm_high_value: gate.confirmHighValue,
      },
      budgetWarning: budgetCheck.warning,
    };
  }

  return { allowed: true, args };
}

/**
 * Bridges the Vercel AI SDK directly to our existing McpServer via InMemoryTransport,
 * applying chat-derived session constraints (stricter only) on top of the user profile.
 * External /mcp tool names and behaviour remain untouched.
 */
export async function createMcpAgentTools(
  user: AuthenticatedUser,
  conversationMessages: GateMessage[]
): Promise<{ tools: ToolSet; constraints: SessionConstraints; close: () => Promise<void> }> {
  const constraints = deriveSessionConstraints(user, conversationMessages);
  const effectiveUser = applyConstraintsToUser(user, constraints);

  const mcpServer = createMcpServer(effectiveUser);
  const mcpClient = new Client({ name: "twiggy-genie-chat", version: "0.1.0" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([mcpServer.connect(serverTransport), mcpClient.connect(clientTransport)]);

  const { tools: mcpTools } = await mcpClient.listTools();
  const tools: ToolSet = {};

  for (const mcpTool of mcpTools) {
    const schemaObj = (mcpTool.inputSchema ?? { type: "object", properties: {} }) as Parameters<
      typeof jsonSchema
    >[0];

    tools[mcpTool.name] = dynamicTool({
      description: mcpTool.description ?? mcpTool.name,
      inputSchema: jsonSchema(schemaObj),
      execute: async (input) => {
        try {
          const rawArgs =
            input && typeof input === "object" ? (input as Record<string, unknown>) : {};

          const pre = await enforceSessionConstraintsBeforeTool({
            toolName: mcpTool.name,
            args: rawArgs,
            user: effectiveUser,
            constraints,
            conversationMessages,
          });

          if (!pre.allowed) {
            return pre.error;
          }

          const result = await mcpClient.callTool({
            name: mcpTool.name,
            arguments: pre.args,
          });
          const parsed = parseMcpToolResult(result as Record<string, unknown>);

          if (
            pre.budgetWarning &&
            parsed &&
            typeof parsed === "object" &&
            (parsed as { isError?: unknown }).isError !== true
          ) {
            return {
              ...(parsed as Record<string, unknown>),
              budget_warning: pre.budgetWarning,
            };
          }

          return parsed;
        } catch (err) {
          logAgentError(`mcpTool:${mcpTool.name}`, err);
          return {
            isError: true,
            error: {
              code: "INTERNAL_ERROR",
              message: "Tool execution failed.",
            },
          };
        }
      },
    });
  }

  return {
    tools,
    constraints,
    close: async () => {
      await mcpClient.close().catch(() => {});
      await mcpServer.close().catch(() => {});
    },
  };
}
