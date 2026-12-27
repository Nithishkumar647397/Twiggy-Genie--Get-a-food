import { and, eq, inArray } from "drizzle-orm";
import { getDb, type AppDb } from "@/db";
import {
  cartItems,
  carts,
  dishes,
  restaurants,
  type CartSnapshot,
  type CartSnapshotItem,
  type CartSnapshotPrices,
} from "@/db/schema";
import type { AuthenticatedUser } from "@/lib/auth";
import { ServiceError } from "@/lib/errors";
import {
  checkDishSafety,
  checkRestaurantOpen,
  computeCartPrices,
  estimateEtaMinutes,
  getEffectiveDeliveryAddress,
  getEffectiveUserCoords,
  sanitizeRestaurant,
  type SafeRestaurant,
} from "@/lib/policy";
import type { ServiceDeps } from "./catalog";

// Accepts either the full DB client or an active transaction client.
export type DbOrTx = Pick<AppDb, "select" | "insert" | "update" | "delete">;

const restaurantPublicColumns = {
  id: restaurants.id,
  name: restaurants.name,
  city: restaurants.city,
  cuisine: restaurants.cuisine,
  lat: restaurants.lat,
  lng: restaurants.lng,
  rating: restaurants.rating,
  openHours: restaurants.openHours,
  isOpen: restaurants.isOpen,
  priceBand: restaurants.priceBand,
};

const dishPublicColumns = {
  id: dishes.id,
  restaurantId: dishes.restaurantId,
  name: dishes.name,
  category: dishes.category,
  vegType: dishes.vegType,
  jainFriendly: dishes.jainFriendly,
  spiceLevel: dishes.spiceLevel,
  allergens: dishes.allergens,
  price: dishes.price,
  prepMinutes: dishes.prepMinutes,
  rating: dishes.rating,
};

export interface CartView {
  restaurant: (SafeRestaurant & { is_open_now: boolean; closed_reason: string | null }) | null;
  items: Array<
    CartSnapshotItem & {
      veg_type: string;
      jain_friendly: boolean;
      allergens: string[];
      prep_minutes: number;
    }
  >;
  prices: CartSnapshotPrices;
  total: number;
  eta_minutes: number | null;
  delivery_address: string;
}

export interface HydratedCartState {
  cartId: string | null;
  view: CartView;
  snapshot: CartSnapshot | null;
  rawDishes: Array<{
    id: string;
    name: string;
    vegType: string;
    jainFriendly: boolean;
    allergens: string[];
    price: number;
    prepMinutes: number;
    qty: number;
  }>;
  rawRestaurant: {
    id: string;
    name: string;
    isOpen: boolean;
    openHours: string;
    lat: number;
    lng: number;
  } | null;
}

export async function loadHydratedCart(
  executor: DbOrTx,
  user: AuthenticatedUser,
  now: Date
): Promise<HydratedCartState> {
  const deliveryAddress = getEffectiveDeliveryAddress(user);
  const emptyPrices = computeCartPrices([]);

  const [cart] = await executor
    .select({
      id: carts.id,
      restaurantId: carts.restaurantId,
    })
    .from(carts)
    .where(eq(carts.userId, user.id))
    .limit(1);

  if (!cart) {
    return {
      cartId: null,
      view: {
        restaurant: null,
        items: [],
        prices: emptyPrices,
        total: 0,
        eta_minutes: null,
        delivery_address: deliveryAddress,
      },
      snapshot: null,
      rawDishes: [],
      rawRestaurant: null,
    };
  }

  const itemRows = await executor
    .select({
      dishId: cartItems.dishId,
      qty: cartItems.qty,
    })
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id));

  if (itemRows.length === 0 || !cart.restaurantId) {
    return {
      cartId: cart.id,
      view: {
        restaurant: null,
        items: [],
        prices: emptyPrices,
        total: 0,
        eta_minutes: null,
        delivery_address: deliveryAddress,
      },
      snapshot: null,
      rawDishes: [],
      rawRestaurant: null,
    };
  }

  const [restaurant] = await executor
    .select(restaurantPublicColumns)
    .from(restaurants)
    .where(eq(restaurants.id, cart.restaurantId))
    .limit(1);

  if (!restaurant) {
    throw new ServiceError(
      "RESTAURANT_NOT_FOUND",
      `Restaurant "${cart.restaurantId}" was not found.`,
      404
    );
  }

  const dishIds = itemRows.map((i) => i.dishId);
  const dishRows = await executor
    .select(dishPublicColumns)
    .from(dishes)
    .where(inArray(dishes.id, dishIds));

  const dishById = new Map(dishRows.map((d) => [d.id, d]));

  const snapshotItems: CartSnapshotItem[] = [];
  const viewItems: CartView["items"] = [];
  const rawDishes: HydratedCartState["rawDishes"] = [];
  let maxPrepMinutes = 0;

  const sortedItemRows = [...itemRows].sort((a, b) => a.dishId.localeCompare(b.dishId));

  for (const row of sortedItemRows) {
    const dish = dishById.get(row.dishId);
    if (!dish) {
      throw new ServiceError("DISH_NOT_FOUND", `Dish "${row.dishId}" was not found.`, 404);
    }
    const lineTotal = dish.price * row.qty;
    maxPrepMinutes = Math.max(maxPrepMinutes, dish.prepMinutes);

    snapshotItems.push({
      dish_id: dish.id,
      name: dish.name,
      qty: row.qty,
      unit_price: dish.price,
      line_total: lineTotal,
    });
    viewItems.push({
      dish_id: dish.id,
      name: dish.name,
      qty: row.qty,
      unit_price: dish.price,
      line_total: lineTotal,
      veg_type: dish.vegType,
      jain_friendly: dish.jainFriendly,
      allergens: dish.allergens,
      prep_minutes: dish.prepMinutes,
    });
    rawDishes.push({
      id: dish.id,
      name: dish.name,
      vegType: dish.vegType,
      jainFriendly: dish.jainFriendly,
      allergens: dish.allergens,
      price: dish.price,
      prepMinutes: dish.prepMinutes,
      qty: row.qty,
    });
  }

  const prices = computeCartPrices(snapshotItems);
  const userCoords = getEffectiveUserCoords(user);
  const etaMinutes = estimateEtaMinutes(
    maxPrepMinutes,
    { lat: restaurant.lat, lng: restaurant.lng },
    userCoords
  );
  const openCheck = checkRestaurantOpen(restaurant, now);

  const snapshot: CartSnapshot = {
    restaurant_id: restaurant.id,
    items: snapshotItems,
    prices,
    total: prices.total,
    delivery_address: deliveryAddress,
  };

  return {
    cartId: cart.id,
    view: {
      restaurant: {
        ...sanitizeRestaurant(restaurant),
        is_open_now: openCheck.ok,
        closed_reason: openCheck.ok ? null : openCheck.reason,
      },
      items: viewItems,
      prices,
      total: prices.total,
      eta_minutes: etaMinutes,
      delivery_address: deliveryAddress,
    },
    snapshot,
    rawDishes,
    rawRestaurant: {
      id: restaurant.id,
      name: restaurant.name,
      isOpen: restaurant.isOpen,
      openHours: restaurant.openHours,
      lat: restaurant.lat,
      lng: restaurant.lng,
    },
  };
}

function throwForPolicyFailure(check: { ok: boolean; code?: string; reason?: string }) {
  if (check.ok) return;
  const code = check.code;
  if (code === "ALLERGEN_BLOCKED" || code === "DIET_BLOCKED") {
    throw new ServiceError(code, check.reason ?? "Dish blocked by safety policy.", 422);
  }
  throw new ServiceError(
    "RESTAURANT_CLOSED",
    check.reason ?? "Restaurant is closed.",
    422
  );
}

export async function viewCart(
  user: AuthenticatedUser,
  deps: ServiceDeps = {}
): Promise<CartView> {
  const db = deps.db ?? getDb();
  const now = deps.now ? deps.now() : new Date();
  const state = await loadHydratedCart(db, user, now);
  return state.view;
}

export async function addToCart(
  user: AuthenticatedUser,
  input: {
    dish_id: string;
    qty: number;
    mode?: "add" | "set";
    replace_dish_id?: string;
  },
  deps: ServiceDeps = {}
): Promise<CartView> {
  const db = deps.db ?? getDb();
  const now = deps.now ? deps.now() : new Date();
  const mode = input.mode ?? "add";
  const replaceDishId = input.replace_dish_id?.trim() || undefined;

  if (!Number.isInteger(input.qty) || input.qty < 0) {
    throw new ServiceError("BAD_REQUEST", "Quantity must be a non-negative integer.", 400);
  }
  if (mode === "add" && input.qty < 1) {
    throw new ServiceError(
      "BAD_REQUEST",
      "Quantity must be at least 1 when mode is 'add'. Use mode='set' with qty=0 to remove.",
      400
    );
  }
  if (replaceDishId && input.qty < 1) {
    throw new ServiceError(
      "BAD_REQUEST",
      "Quantity must be at least 1 when swapping with replace_dish_id.",
      400
    );
  }

  // mode="set" with qty=0 removes the item from the cart cleanly.
  if (mode === "set" && input.qty === 0) {
    return removeCartItem(user, input.dish_id, deps);
  }

  return db.transaction(async (tx) => {
    const [dish] = await tx
      .select(dishPublicColumns)
      .from(dishes)
      .where(eq(dishes.id, input.dish_id))
      .limit(1);

    if (!dish) {
      throw new ServiceError(
        "DISH_NOT_FOUND",
        `Dish "${input.dish_id}" was not found.`,
        404
      );
    }

    const [restaurant] = await tx
      .select(restaurantPublicColumns)
      .from(restaurants)
      .where(eq(restaurants.id, dish.restaurantId))
      .limit(1);

    if (!restaurant) {
      throw new ServiceError(
        "RESTAURANT_NOT_FOUND",
        `Restaurant "${dish.restaurantId}" was not found.`,
        404
      );
    }

    // Check new dish safety & restaurant hours BEFORE modifying/removing any old item.
    throwForPolicyFailure(checkRestaurantOpen(restaurant, now));
    throwForPolicyFailure(checkDishSafety(dish, user));

    let [cart] = await tx
      .select({ id: carts.id, restaurantId: carts.restaurantId })
      .from(carts)
      .where(eq(carts.userId, user.id))
      .limit(1);

    if (!cart) {
      if (replaceDishId) {
        throw new ServiceError(
          "DISH_NOT_FOUND",
          `Cannot swap: dish "${replaceDishId}" is not in your cart.`,
          404
        );
      }
      [cart] = await tx
        .insert(carts)
        .values({ userId: user.id, restaurantId: restaurant.id, updatedAt: now })
        .returning({ id: carts.id, restaurantId: carts.restaurantId });
    } else if (replaceDishId) {
      const existingItems = await tx
        .select({ id: cartItems.id, dishId: cartItems.dishId, qty: cartItems.qty })
        .from(cartItems)
        .where(eq(cartItems.cartId, cart.id));

      const oldItem = existingItems.find((i) => i.dishId === replaceDishId);
      if (!oldItem) {
        throw new ServiceError(
          "DISH_NOT_FOUND",
          `Cannot swap: dish "${replaceDishId}" is not in your cart.`,
          404
        );
      }

      const otherItems = existingItems.filter((i) => i.dishId !== replaceDishId);
      if (otherItems.length > 0 && cart.restaurantId && cart.restaurantId !== restaurant.id) {
        throw new ServiceError(
          "DIFFERENT_RESTAURANT",
          `Your cart has other items from restaurant "${cart.restaurantId}". Remove them before swapping to "${restaurant.id}".`,
          409,
          { current_restaurant_id: cart.restaurantId, requested_restaurant_id: restaurant.id }
        );
      }

      if (replaceDishId !== dish.id) {
        await tx.delete(cartItems).where(eq(cartItems.id, oldItem.id));
      }
      await tx
        .update(carts)
        .set({ restaurantId: restaurant.id, updatedAt: now })
        .where(eq(carts.id, cart.id));
    } else if (cart.restaurantId && cart.restaurantId !== restaurant.id) {
      const existingItems = await tx
        .select({ dishId: cartItems.dishId })
        .from(cartItems)
        .where(eq(cartItems.cartId, cart.id));

      if (existingItems.length > 0) {
        throw new ServiceError(
          "DIFFERENT_RESTAURANT",
          `Your cart already contains items from restaurant "${cart.restaurantId}". Remove those items before adding from "${restaurant.id}".`,
          409,
          { current_restaurant_id: cart.restaurantId, requested_restaurant_id: restaurant.id }
        );
      }

      await tx
        .update(carts)
        .set({ restaurantId: restaurant.id, updatedAt: now })
        .where(eq(carts.id, cart.id));
    } else if (!cart.restaurantId) {
      await tx
        .update(carts)
        .set({ restaurantId: restaurant.id, updatedAt: now })
        .where(eq(carts.id, cart.id));
    }

    const [existingItem] = await tx
      .select({ id: cartItems.id, qty: cartItems.qty })
      .from(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dish.id)))
      .limit(1);

    if (existingItem) {
      const nextQty = mode === "set" || replaceDishId === dish.id ? input.qty : existingItem.qty + input.qty;
      await tx
        .update(cartItems)
        .set({ qty: nextQty })
        .where(eq(cartItems.id, existingItem.id));
    } else {
      await tx.insert(cartItems).values({
        cartId: cart.id,
        dishId: dish.id,
        qty: input.qty,
      });
    }

    await tx.update(carts).set({ updatedAt: now }).where(eq(carts.id, cart.id));

    const state = await loadHydratedCart(tx, user, now);
    return state.view;
  });
}

export async function updateCartItemQty(
  user: AuthenticatedUser,
  dishId: string,
  qty: number,
  deps: ServiceDeps = {}
): Promise<CartView> {
  const db = deps.db ?? getDb();
  const now = deps.now ? deps.now() : new Date();

  if (!Number.isInteger(qty) || qty < 1) {
    throw new ServiceError("BAD_REQUEST", "Quantity must be a positive integer.", 400);
  }

  return db.transaction(async (tx) => {
    const [cart] = await tx
      .select({ id: carts.id, restaurantId: carts.restaurantId })
      .from(carts)
      .where(eq(carts.userId, user.id))
      .limit(1);

    if (!cart) {
      throw new ServiceError("DISH_NOT_FOUND", `Dish "${dishId}" is not in your cart.`, 404);
    }

    const [existingItem] = await tx
      .select({ id: cartItems.id })
      .from(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)))
      .limit(1);

    if (!existingItem) {
      throw new ServiceError("DISH_NOT_FOUND", `Dish "${dishId}" is not in your cart.`, 404);
    }

    const [dish] = await tx
      .select(dishPublicColumns)
      .from(dishes)
      .where(eq(dishes.id, dishId))
      .limit(1);

    if (!dish) {
      throw new ServiceError("DISH_NOT_FOUND", `Dish "${dishId}" was not found.`, 404);
    }

    const [restaurant] = await tx
      .select(restaurantPublicColumns)
      .from(restaurants)
      .where(eq(restaurants.id, dish.restaurantId))
      .limit(1);

    if (!restaurant) {
      throw new ServiceError(
        "RESTAURANT_NOT_FOUND",
        `Restaurant "${dish.restaurantId}" was not found.`,
        404
      );
    }

    throwForPolicyFailure(checkRestaurantOpen(restaurant, now));
    throwForPolicyFailure(checkDishSafety(dish, user));

    await tx.update(cartItems).set({ qty }).where(eq(cartItems.id, existingItem.id));
    await tx.update(carts).set({ updatedAt: now }).where(eq(carts.id, cart.id));

    const state = await loadHydratedCart(tx, user, now);
    return state.view;
  });
}

export async function removeCartItem(
  user: AuthenticatedUser,
  dishId: string,
  deps: ServiceDeps = {}
): Promise<CartView> {
  const db = deps.db ?? getDb();
  const now = deps.now ? deps.now() : new Date();

  return db.transaction(async (tx) => {
    const [cart] = await tx
      .select({ id: carts.id })
      .from(carts)
      .where(eq(carts.userId, user.id))
      .limit(1);

    if (!cart) {
      throw new ServiceError("DISH_NOT_FOUND", `Dish "${dishId}" is not in your cart.`, 404);
    }

    const deleted = await tx
      .delete(cartItems)
      .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)))
      .returning({ id: cartItems.id });

    if (deleted.length === 0) {
      throw new ServiceError("DISH_NOT_FOUND", `Dish "${dishId}" is not in your cart.`, 404);
    }

    const remaining = await tx
      .select({ id: cartItems.id })
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id))
      .limit(1);

    await tx
      .update(carts)
      .set({
        ...(remaining.length === 0 ? { restaurantId: null } : {}),
        updatedAt: now,
      })
      .where(eq(carts.id, cart.id));

    const state = await loadHydratedCart(tx, user, now);
    return state.view;
  });
}

export async function clearCart(
  user: AuthenticatedUser,
  deps: ServiceDeps = {}
): Promise<CartView> {
  const db = deps.db ?? getDb();
  const now = deps.now ? deps.now() : new Date();

  return db.transaction(async (tx) => {
    const [cart] = await tx
      .select({ id: carts.id })
      .from(carts)
      .where(eq(carts.userId, user.id))
      .limit(1);

    if (cart) {
      await tx.delete(cartItems).where(eq(cartItems.cartId, cart.id));
      await tx
        .update(carts)
        .set({ restaurantId: null, updatedAt: now })
        .where(eq(carts.id, cart.id));
    }

    const state = await loadHydratedCart(tx, user, now);
    return state.view;
  });
}
