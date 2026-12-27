import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { AuthenticatedUser } from "@/lib/auth";
import { VEG_TYPES } from "@/lib/constants";
import { isServiceError } from "@/lib/errors";
import {
  addToCart,
  cancelOrder,
  getMenu,
  placeOrder,
  previewOrder,
  searchRestaurants,
  trackOrder,
  viewCart,
  type ServiceDeps,
} from "@/lib/services";

export const MCP_TOOL_NAMES = [
  "search_restaurants",
  "get_menu",
  "add_to_cart",
  "view_cart",
  "preview_order",
  "place_order",
  "track_order",
  "cancel_order",
] as const;

const safeRestaurantSchema = z.object({
  id: z.string(),
  name: z.string(),
  city: z.string(),
  cuisine: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string(),
  is_open: z.boolean(),
  price_band: z.number(),
});

const restaurantSearchItemSchema = safeRestaurantSchema.extend({
  is_open_now: z.boolean(),
  closed_reason: z.string().nullable(),
  travel_minutes: z.number(),
  min_price: z.number(),
  min_eta_minutes: z.number(),
  matching_dish_count: z.number(),
});

const menuDishSchema = z.object({
  id: z.string(),
  restaurant_id: z.string(),
  name: z.string(),
  category: z.string(),
  veg_type: z.string(),
  jain_friendly: z.boolean(),
  spice_level: z.number(),
  allergens: z.array(z.string()),
  price: z.number(),
  prep_minutes: z.number(),
  eta_minutes: z.number(),
  rating: z.number(),
});

const cartPricesSchema = z.object({
  subtotal: z.number(),
  delivery_fee: z.number(),
  taxes: z.number(),
  total: z.number(),
});

const snapshotItemSchema = z.object({
  dish_id: z.string(),
  name: z.string(),
  qty: z.number(),
  unit_price: z.number(),
  line_total: z.number(),
});

const cartViewShape = {
  restaurant: safeRestaurantSchema
    .extend({
      is_open_now: z.boolean(),
      closed_reason: z.string().nullable(),
    })
    .nullable(),
  items: z.array(
    snapshotItemSchema.extend({
      veg_type: z.string(),
      jain_friendly: z.boolean(),
      allergens: z.array(z.string()),
      prep_minutes: z.number(),
    })
  ),
  prices: cartPricesSchema,
  total: z.number(),
  eta_minutes: z.number().nullable(),
  delivery_address: z.string(),
};

const orderStatusSchema = z.enum([
  "PLACED",
  "ACCEPTED",
  "PREPARING",
  "OUT_FOR_DELIVERY",
  "DELIVERED",
  "CANCELLED",
]);

const orderShape = {
  id: z.string(),
  restaurant_id: z.string(),
  confirmation_id: z.string(),
  items: z.array(snapshotItemSchema),
  total: z.number(),
  delivery_address: z.string(),
  eta_minutes: z.number(),
  status: orderStatusSchema,
  can_cancel: z.boolean(),
  created_at: z.string(),
  cancelled_at: z.string().nullable(),
};

async function runTool<T extends object>(
  fn: () => Promise<T>
): Promise<CallToolResult> {
  try {
    const result = await fn();
    return {
      content: [{ type: "text", text: JSON.stringify(result) }],
      structuredContent: result as Record<string, unknown>,
    };
  } catch (err) {
    if (isServiceError(err)) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text: JSON.stringify({
              code: err.code,
              message: err.message,
              ...(err.details ? { details: err.details } : {}),
            }),
          },
        ],
      };
    }
    console.error("MCP tool execution failed:", err);
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            code: "INTERNAL_ERROR",
            message: "Internal server error.",
          }),
        },
      ],
    };
  }
}

/** Creates a stateless MCP server scoped strictly to one authenticated user. */
export function createMcpServer(
  user: AuthenticatedUser,
  deps: ServiceDeps = {}
): McpServer {
  const server = new McpServer({
    name: "twiggy-genie",
    version: "0.1.0",
  });

  server.registerTool(
    "search_restaurants",
    {
      description:
        "Search open restaurants in the authenticated user's city that have at least one dish safe for their diet and allergen profile. Supports filtering by query, cuisine, category, veg type, max price, min rating, and max ETA.",
      inputSchema: {
        q: z.string().trim().max(100).optional(),
        cuisine: z.string().trim().max(60).optional(),
        category: z.string().trim().max(60).optional(),
        veg: z.enum(VEG_TYPES).optional(),
        max_price: z.number().int().positive().optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta: z.number().int().positive().optional(),
        include_closed: z.boolean().optional(),
        limit: z.number().int().min(1).max(50).optional(),
      },
      outputSchema: {
        city: z.string(),
        restaurants: z.array(restaurantSearchItemSchema),
        total: z.number(),
      },
    },
    async (args) => runTool(() => searchRestaurants(user, args, deps))
  );

  server.registerTool(
    "get_menu",
    {
      description:
        "Fetch a restaurant's menu filtered strictly by the authenticated user's diet and allergen profile, with optional category, veg type, max price, min rating, and max ETA filters.",
      inputSchema: {
        restaurant_id: z.string().trim().min(1).max(32),
        category: z.string().trim().max(60).optional(),
        veg: z.enum(VEG_TYPES).optional(),
        max_price: z.number().int().positive().optional(),
        min_rating: z.number().min(0).max(5).optional(),
        max_eta: z.number().int().positive().optional(),
      },
      outputSchema: {
        restaurant: safeRestaurantSchema.extend({
          is_open_now: z.boolean(),
          closed_reason: z.string().nullable(),
          travel_minutes: z.number(),
        }),
        dishes: z.array(menuDishSchema),
        filtered_out_count: z.number(),
      },
    },
    async (args) => runTool(() => getMenu(user, args, deps))
  );

  server.registerTool(
    "add_to_cart",
    {
      description:
        "Add a dish quantity to the user's cart (one restaurant per cart). Optional backward-compatible fields: mode='set' sets the exact quantity (qty=0 removes the dish); replace_dish_id atomically swaps an existing cart item with dish_id only after the new dish passes all safety and open-hours checks (if blocked, the old item stays). Any cart change invalidates a previous preview_order.",
      inputSchema: {
        dish_id: z.string().trim().min(1).max(32),
        qty: z.number().int().min(0).max(50).default(1),
        mode: z.enum(["add", "set"]).optional(),
        replace_dish_id: z.string().trim().min(1).max(32).optional(),
      },
      outputSchema: cartViewShape,
    },
    async (args) => runTool(() => addToCart(user, args, deps))
  );

  server.registerTool(
    "view_cart",
    {
      description:
        "View the authenticated user's current cart, itemized prices, ETA, and profile delivery address.",
      inputSchema: {},
      outputSchema: cartViewShape,
    },
    async () => runTool(() => viewCart(user, deps))
  );

  server.registerTool(
    "preview_order",
    {
      description:
        "Recheck all safety rules on the current cart, save an immutable snapshot, and return a single-use confirmation_id (expires in 10 minutes), total, ETA, delivery address, requires_high_value_confirmation (> ₹2000), and profile budget info (budget, exceeds_budget, budget_warning). Does not block on budget; if exceeds_budget is true, get the user's explicit approval before calling place_order.",
      inputSchema: {},
      outputSchema: {
        confirmation_id: z.string(),
        expires_at: z.string(),
        restaurant: safeRestaurantSchema,
        items: z.array(snapshotItemSchema),
        prices: cartPricesSchema,
        total: z.number(),
        eta_minutes: z.number(),
        delivery_address: z.string(),
        requires_high_value_confirmation: z.boolean(),
        budget: z.number().nullable(),
        exceeds_budget: z.boolean(),
        budget_warning: z.string().nullable(),
      },
    },
    async () => runTool(() => previewOrder(user, deps))
  );

  server.registerTool(
    "place_order",
    {
      description:
        "Place an order using a valid, unexpired, single-use confirmation_id from preview_order tied to the user's exact cart snapshot. For orders above ₹2000, confirm_high_value must be set to true ONLY after the user explicitly agrees to the total.",
      inputSchema: {
        confirmation_id: z.string().uuid(),
        confirm_high_value: z.boolean().optional().default(false),
      },
      outputSchema: orderShape,
    },
    async (args) => runTool(() => placeOrder(user, args, deps))
  );

  server.registerTool(
    "track_order",
    {
      description:
        "Track an order owned by the authenticated user and return its computed status (PLACED, ACCEPTED, PREPARING, OUT_FOR_DELIVERY, DELIVERED, or CANCELLED) and whether it can still be cancelled.",
      inputSchema: {
        order_id: z.string().uuid(),
      },
      outputSchema: orderShape,
    },
    async (args) => runTool(() => trackOrder(user, args.order_id, deps))
  );

  server.registerTool(
    "cancel_order",
    {
      description:
        "Cancel an order owned by the authenticated user. Allowed only strictly before the order reaches OUT_FOR_DELIVERY.",
      inputSchema: {
        order_id: z.string().uuid(),
      },
      outputSchema: orderShape,
    },
    async (args) => runTool(() => cancelOrder(user, args.order_id, deps))
  );

  return server;
}
