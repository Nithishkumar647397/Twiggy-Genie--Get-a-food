import { and, desc, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import {
  cartItems,
  carts,
  confirmations,
  orders,
  profiles,
  type CartSnapshotItem,
  type CartSnapshotPrices,
} from "@/db/schema";
import type { AuthenticatedUser } from "@/lib/auth";
import { CONFIRMATION_TTL_MS } from "@/lib/constants";
import { ServiceError } from "@/lib/errors";
import {
  canCancelOrder,
  checkDishSafety,
  checkRestaurantOpen,
  computeOrderStatus,
  computeSnapshotHash,
  requiresExtraConfirmation,
  type OrderStatus,
  type SafeRestaurant,
} from "@/lib/policy";
import { loadHydratedCart, type HydratedCartState } from "./cart";
import type { ServiceDeps } from "./catalog";

export interface OrderPreviewResult {
  confirmation_id: string;
  expires_at: string;
  restaurant: SafeRestaurant;
  items: CartSnapshotItem[];
  prices: CartSnapshotPrices;
  total: number;
  eta_minutes: number;
  delivery_address: string;
  requires_high_value_confirmation: boolean;
  budget: number | null;
  exceeds_budget: boolean;
  budget_warning: string | null;
}

export interface OrderResult {
  id: string;
  restaurant_id: string;
  confirmation_id: string;
  items: CartSnapshotItem[];
  total: number;
  delivery_address: string;
  eta_minutes: number;
  status: OrderStatus;
  can_cancel: boolean;
  created_at: string;
  cancelled_at: string | null;
}

function assertCartPassesSafety(state: HydratedCartState, user: AuthenticatedUser, now: Date) {
  if (!state.snapshot || !state.rawRestaurant || state.rawDishes.length === 0) {
    throw new ServiceError("CART_EMPTY", "Your cart is empty.", 400);
  }

  const openCheck = checkRestaurantOpen(state.rawRestaurant, now);
  if (!openCheck.ok) {
    throw new ServiceError("RESTAURANT_CLOSED", openCheck.reason, 422);
  }

  for (const dish of state.rawDishes) {
    const dishCheck = checkDishSafety(dish, user);
    if (!dishCheck.ok) {
      throw new ServiceError(dishCheck.code, dishCheck.reason, 422);
    }
  }
}

function formatOrder(
  row: {
    id: string;
    restaurantId: string;
    confirmationId: string;
    items: CartSnapshotItem[];
    total: number;
    deliveryAddress: string;
    etaMinutes: number;
    createdAt: Date;
    cancelledAt: Date | null;
  },
  now: Date
): OrderResult {
  return {
    id: row.id,
    restaurant_id: row.restaurantId,
    confirmation_id: row.confirmationId,
    items: row.items,
    total: row.total,
    delivery_address: row.deliveryAddress,
    eta_minutes: row.etaMinutes,
    status: computeOrderStatus(row, now),
    can_cancel: canCancelOrder(row, now),
    created_at: row.createdAt.toISOString(),
    cancelled_at: row.cancelledAt ? row.cancelledAt.toISOString() : null,
  };
}

export async function previewOrder(
  user: AuthenticatedUser,
  deps: ServiceDeps = {}
): Promise<OrderPreviewResult> {
  const db = deps.db ?? getDb();
  const now = deps.now ? deps.now() : new Date();

  return db.transaction(async (tx) => {
    const [freshProfile] = await tx
      .select({
        diet: profiles.diet,
        allergens: profiles.allergens,
        city: profiles.city,
        budget: profiles.budget,
        address: profiles.address,
        lat: profiles.lat,
        lng: profiles.lng,
      })
      .from(profiles)
      .where(eq(profiles.userId, user.id))
      .limit(1);

    const effectiveUser: AuthenticatedUser = freshProfile
      ? { ...user, ...freshProfile }
      : user;

    const state = await loadHydratedCart(tx, effectiveUser, now);
    assertCartPassesSafety(state, effectiveUser, now);

    const snapshot = state.snapshot!;
    const snapshotHash = computeSnapshotHash(snapshot);
    const highValue = requiresExtraConfirmation(snapshot.total);
    const expiresAt = new Date(now.getTime() + CONFIRMATION_TTL_MS);

    const [created] = await tx
      .insert(confirmations)
      .values({
        userId: effectiveUser.id,
        cartSnapshot: snapshot,
        snapshotHash,
        total: snapshot.total,
        requiresExtraConfirm: highValue,
        extraConfirmed: false,
        expiresAt,
        createdAt: now,
      })
      .returning({
        id: confirmations.id,
        expiresAt: confirmations.expiresAt,
      });

    const restaurant = state.view.restaurant!;
    const budget = effectiveUser.budget ?? null;
    const exceedsBudget = budget !== null && snapshot.total > budget;
    const budgetWarning = exceedsBudget
      ? `Total ₹${snapshot.total} exceeds profile budget ₹${budget}. Get the user's explicit approval before placing this order.`
      : null;

    return {
      confirmation_id: created.id,
      expires_at: created.expiresAt.toISOString(),
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        city: restaurant.city,
        cuisine: restaurant.cuisine,
        lat: restaurant.lat,
        lng: restaurant.lng,
        rating: restaurant.rating,
        open_hours: restaurant.open_hours,
        is_open: restaurant.is_open,
        price_band: restaurant.price_band,
      },
      items: snapshot.items,
      prices: snapshot.prices,
      total: snapshot.total,
      eta_minutes: state.view.eta_minutes!,
      delivery_address: snapshot.delivery_address,
      requires_high_value_confirmation: highValue,
      budget,
      exceeds_budget: exceedsBudget,
      budget_warning: budgetWarning,
    };
  });
}

export async function placeOrder(
  user: AuthenticatedUser,
  input: { confirmation_id: string; confirm_high_value?: boolean },
  deps: ServiceDeps = {}
): Promise<OrderResult> {
  const db = deps.db ?? getDb();
  const now = deps.now ? deps.now() : new Date();
  const confirmHighValue = input.confirm_high_value === true;

  return db.transaction(async (tx) => {
    const [confirmation] = await tx
      .select({
        id: confirmations.id,
        userId: confirmations.userId,
        cartSnapshot: confirmations.cartSnapshot,
        snapshotHash: confirmations.snapshotHash,
        total: confirmations.total,
        requiresExtraConfirm: confirmations.requiresExtraConfirm,
        expiresAt: confirmations.expiresAt,
        usedAt: confirmations.usedAt,
      })
      .from(confirmations)
      .where(eq(confirmations.id, input.confirmation_id))
      .limit(1);

    if (!confirmation) {
      throw new ServiceError(
        "CONFIRMATION_NOT_FOUND",
        `Confirmation "${input.confirmation_id}" was not found.`,
        404
      );
    }

    if (confirmation.userId !== user.id) {
      throw new ServiceError(
        "CONFIRMATION_FORBIDDEN",
        "This confirmation belongs to a different user.",
        403
      );
    }

    if (confirmation.usedAt !== null) {
      throw new ServiceError(
        "CONFIRMATION_ALREADY_USED",
        "This confirmation has already been used.",
        409
      );
    }

    if (confirmation.expiresAt.getTime() <= now.getTime()) {
      throw new ServiceError(
        "CONFIRMATION_EXPIRED",
        "This confirmation has expired. Please call preview_order again.",
        409
      );
    }

    const needsHighValueConfirm =
      confirmation.requiresExtraConfirm || requiresExtraConfirmation(confirmation.total);
    if (needsHighValueConfirm && !confirmHighValue) {
      throw new ServiceError(
        "HIGH_VALUE_CONFIRMATION_REQUIRED",
        `Orders above ₹2000 (this order is ₹${confirmation.total}) require explicit confirm_high_value=true.`,
        409,
        { total: confirmation.total, requires_high_value_confirmation: true }
      );
    }

    const [freshProfile] = await tx
      .select({
        diet: profiles.diet,
        allergens: profiles.allergens,
        city: profiles.city,
        budget: profiles.budget,
        address: profiles.address,
        lat: profiles.lat,
        lng: profiles.lng,
      })
      .from(profiles)
      .where(eq(profiles.userId, user.id))
      .limit(1);

    const effectiveUser: AuthenticatedUser = freshProfile
      ? { ...user, ...freshProfile }
      : user;

    const state = await loadHydratedCart(tx, effectiveUser, now);
    assertCartPassesSafety(state, effectiveUser, now);

    const currentSnapshot = state.snapshot!;
    const currentHash = computeSnapshotHash(currentSnapshot);
    if (currentHash !== confirmation.snapshotHash) {
      throw new ServiceError(
        "CART_CHANGED",
        "Your cart, dish prices, or delivery address changed since preview_order. Please preview again.",
        409
      );
    }

    // Atomic single-use claim guarded by owner, unused, and unexpired.
    const claimed = await tx
      .update(confirmations)
      .set({
        usedAt: now,
        extraConfirmed: needsHighValueConfirm ? true : confirmHighValue,
      })
      .where(
        and(
          eq(confirmations.id, confirmation.id),
          eq(confirmations.userId, effectiveUser.id),
          isNull(confirmations.usedAt),
          gt(confirmations.expiresAt, now)
        )
      )
      .returning({ id: confirmations.id });

    if (claimed.length === 0) {
      throw new ServiceError(
        "CONFIRMATION_ALREADY_USED",
        "Confirmation could not be claimed because it was already used or expired.",
        409
      );
    }

    const [order] = await tx
      .insert(orders)
      .values({
        userId: effectiveUser.id,
        restaurantId: currentSnapshot.restaurant_id,
        confirmationId: confirmation.id,
        items: currentSnapshot.items,
        total: currentSnapshot.total,
        deliveryAddress: currentSnapshot.delivery_address,
        etaMinutes: state.view.eta_minutes!,
        createdAt: now,
      })
      .returning();

    if (state.cartId) {
      await tx.delete(cartItems).where(eq(cartItems.cartId, state.cartId));
      await tx
        .update(carts)
        .set({ restaurantId: null, updatedAt: now })
        .where(eq(carts.id, state.cartId));
    }

    return formatOrder(order, now);
  });
}

export async function listOrders(
  user: AuthenticatedUser,
  deps: ServiceDeps = {}
): Promise<OrderResult[]> {
  const db = deps.db ?? getDb();
  const now = deps.now ? deps.now() : new Date();

  const rows = await db
    .select()
    .from(orders)
    .where(eq(orders.userId, user.id))
    .orderBy(desc(orders.createdAt));

  return rows.map((row) => formatOrder(row, now));
}

export async function trackOrder(
  user: AuthenticatedUser,
  orderId: string,
  deps: ServiceDeps = {}
): Promise<OrderResult> {
  const db = deps.db ?? getDb();
  const now = deps.now ? deps.now() : new Date();

  const [row] = await db
    .select()
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
    .limit(1);

  if (!row) {
    throw new ServiceError("ORDER_NOT_FOUND", `Order "${orderId}" was not found.`, 404);
  }

  return formatOrder(row, now);
}

export async function cancelOrder(
  user: AuthenticatedUser,
  orderId: string,
  deps: ServiceDeps = {}
): Promise<OrderResult> {
  const db = deps.db ?? getDb();
  const now = deps.now ? deps.now() : new Date();

  return db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, orderId), eq(orders.userId, user.id)))
      .limit(1);

    if (!row) {
      throw new ServiceError("ORDER_NOT_FOUND", `Order "${orderId}" was not found.`, 404);
    }

    if (row.cancelledAt) {
      throw new ServiceError("CANNOT_CANCEL", "Order is already cancelled.", 409);
    }

    const status = computeOrderStatus(row, now);
    if (!canCancelOrder(row, now)) {
      throw new ServiceError(
        "CANNOT_CANCEL",
        `Order cannot be cancelled once it is ${status}.`,
        409,
        { status }
      );
    }

    const [updated] = await tx
      .update(orders)
      .set({ cancelledAt: now })
      .where(and(eq(orders.id, orderId), eq(orders.userId, user.id), isNull(orders.cancelledAt)))
      .returning();

    if (!updated) {
      throw new ServiceError("CANNOT_CANCEL", "Order is already cancelled.", 409);
    }

    return formatOrder(updated, now);
  });
}
