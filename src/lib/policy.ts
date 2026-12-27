import crypto from "node:crypto";
import {
  CITY_DEFAULT_COORDS,
  defaultAddressForCity,
  EXTRA_CONFIRM_THRESHOLD_INR,
  TIMEZONE,
  type Coords,
  type Diet,
} from "./constants";
import type { CartSnapshot, CartSnapshotItem, CartSnapshotPrices } from "@/db/schema";

export interface PolicyDish {
  id?: string;
  name?: string;
  vegType: string;
  jainFriendly: boolean;
  allergens: string[];
}

export interface PolicyRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  openHours: string;
  isOpen: boolean;
  priceBand: number;
}

export interface SafeRestaurant {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

export type OrderStatus =
  | "PLACED"
  | "ACCEPTED"
  | "PREPARING"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "CANCELLED";

export type PolicyCheckResult =
  | { ok: true }
  | { ok: false; code: "DIET_BLOCKED" | "ALLERGEN_BLOCKED" | "RESTAURANT_CLOSED"; reason: string };

/**
 * Diet rules:
 * - veg = veg only
 * - jain = veg AND jain_friendly
 * - eggetarian = veg or egg
 * - nonveg = all
 */
export function isDishAllowedForDiet(dish: PolicyDish, diet: Diet | string): boolean {
  switch (diet) {
    case "veg":
      return dish.vegType === "veg";
    case "jain":
      return dish.vegType === "veg" && dish.jainFriendly === true;
    case "eggetarian":
      return dish.vegType === "veg" || dish.vegType === "egg";
    case "nonveg":
      return true;
    default:
      return false;
  }
}

export function findBlockedAllergens(
  dishAllergens: string[],
  userAllergens: string[]
): string[] {
  const blocked = new Set(userAllergens.map((a) => a.toLowerCase()));
  return dishAllergens.filter((a) => blocked.has(a.toLowerCase()));
}

/** Single-source check for dish safety against user diet and allergens. */
export function checkDishSafety(
  dish: PolicyDish,
  profile: { diet: string; allergens: string[] }
): PolicyCheckResult {
  const label = dish.name ? `"${dish.name}"` : "Dish";
  if (!isDishAllowedForDiet(dish, profile.diet)) {
    const detail =
      profile.diet === "jain"
        ? `veg_type=${dish.vegType}, jain_friendly=${dish.jainFriendly}`
        : `veg_type=${dish.vegType}`;
    return {
      ok: false,
      code: "DIET_BLOCKED",
      reason: `${label} is blocked by your ${profile.diet} diet rule (${detail}).`,
    };
  }

  const matchedAllergens = findBlockedAllergens(dish.allergens, profile.allergens);
  if (matchedAllergens.length > 0) {
    return {
      ok: false,
      code: "ALLERGEN_BLOCKED",
      reason: `${label} contains blocked allergen(s): ${matchedAllergens.join(", ")}.`,
    };
  }

  return { ok: true };
}

function getMinutesInTimezone(date: Date, timeZone: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  return hour * 60 + minute;
}

function parseClockMinutes(hhmm: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(hhmm.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 24 || minutes > 59 || (hours === 24 && minutes > 0)) return null;
  return hours * 60 + minutes;
}

/** Evaluates open_hours (including ranges crossing midnight) in Asia/Kolkata. */
export function isWithinOpenHours(openHours: string, now: Date = new Date()): boolean {
  const [startStr, endStr] = openHours.split("-");
  if (!startStr || !endStr) return false;
  const start = parseClockMinutes(startStr);
  const end = parseClockMinutes(endStr);
  if (start === null || end === null) return false;
  if (start === end) return true;

  const current = getMinutesInTimezone(now, TIMEZONE);
  if (start < end) {
    return current >= start && current < end;
  }
  return current >= start || current < end;
}

/** is_open=false always blocks regardless of open_hours. */
export function isRestaurantOpen(
  restaurant: Pick<PolicyRestaurant, "isOpen" | "openHours">,
  now: Date = new Date()
): boolean {
  if (!restaurant.isOpen) return false;
  return isWithinOpenHours(restaurant.openHours, now);
}

/** Single-source check for restaurant availability with a clear reason. */
export function checkRestaurantOpen(
  restaurant: Pick<PolicyRestaurant, "name" | "isOpen" | "openHours">,
  now: Date = new Date()
): PolicyCheckResult {
  if (!restaurant.isOpen) {
    return {
      ok: false,
      code: "RESTAURANT_CLOSED",
      reason: `"${restaurant.name}" is currently closed and not accepting orders.`,
    };
  }
  if (!isWithinOpenHours(restaurant.openHours, now)) {
    return {
      ok: false,
      code: "RESTAURANT_CLOSED",
      reason: `"${restaurant.name}" is outside open hours (${restaurant.openHours} ${TIMEZONE}).`,
    };
  }
  return { ok: true };
}

export function requiresExtraConfirmation(totalInr: number): boolean {
  return totalInr > EXTRA_CONFIRM_THRESHOLD_INR;
}

export function getEffectiveUserCoords(profile: {
  city: string;
  lat: number | null;
  lng: number | null;
}): Coords {
  if (typeof profile.lat === "number" && typeof profile.lng === "number") {
    return { lat: profile.lat, lng: profile.lng };
  }
  return CITY_DEFAULT_COORDS[profile.city] ?? CITY_DEFAULT_COORDS.Bengaluru;
}

/** Uses profile address, falling back to "City centre, <city>" when blank. */
export function getEffectiveDeliveryAddress(profile: {
  city: string;
  address?: string | null;
}): string {
  const trimmed = profile.address?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : defaultAddressForCity(profile.city);
}

/** Great-circle distance in kilometers using the Haversine formula. */
export function haversineKm(from: Coords, to: Coords): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(to.lat - from.lat);
  const dLng = toRad(to.lng - from.lng);
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);

  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

/** Travel time estimate (road factor 1.25x, 25 km/h avg city speed, min 2 min). */
export function estimateTravelMinutes(from: Coords, to: Coords): number {
  const km = haversineKm(from, to);
  return Math.max(2, Math.ceil(((km * 1.25) / 25) * 60));
}

export function estimateEtaMinutes(
  prepMinutes: number,
  restaurantCoords: Coords,
  userCoords: Coords
): number {
  return prepMinutes + estimateTravelMinutes(restaurantCoords, userCoords);
}

/** Explicit allowlist so restaurant description (prompt injections) never leaks. */
export function sanitizeRestaurant(r: PolicyRestaurant): SafeRestaurant {
  return {
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    open_hours: r.openHours,
    is_open: r.isOpen,
    price_band: r.priceBand,
  };
}

export function computeCartPrices(items: CartSnapshotItem[]): CartSnapshotPrices {
  const subtotal = items.reduce((sum, item) => sum + item.line_total, 0);
  return {
    subtotal,
    delivery_fee: 0,
    taxes: 0,
    total: subtotal,
  };
}

/** Canonical SHA-256 hash tying a confirmation strictly to cart contents, prices, and address. */
export function computeSnapshotHash(snapshot: CartSnapshot): string {
  const canonical = {
    restaurant_id: snapshot.restaurant_id,
    items: [...snapshot.items]
      .sort((a, b) => a.dish_id.localeCompare(b.dish_id))
      .map((i) => ({
        dish_id: i.dish_id,
        name: i.name,
        qty: i.qty,
        unit_price: i.unit_price,
        line_total: i.line_total,
      })),
    prices: {
      subtotal: snapshot.prices.subtotal,
      delivery_fee: snapshot.prices.delivery_fee,
      taxes: snapshot.prices.taxes,
      total: snapshot.prices.total,
    },
    total: snapshot.total,
    delivery_address: snapshot.delivery_address,
  };
  return crypto.createHash("sha256").update(JSON.stringify(canonical)).digest("hex");
}

/**
 * Computes order status from created_at and cancelled_at with no background worker.
 * Progression: PLACED -> ACCEPTED -> PREPARING -> OUT_FOR_DELIVERY -> DELIVERED.
 */
export function computeOrderStatus(
  order: { createdAt: Date; cancelledAt: Date | null; etaMinutes: number },
  now: Date = new Date()
): OrderStatus {
  if (order.cancelledAt) return "CANCELLED";
  const elapsedMinutes = (now.getTime() - order.createdAt.getTime()) / 60_000;
  const acceptedUntil = Math.max(2, order.etaMinutes * 0.15);
  const preparingUntil = Math.max(acceptedUntil + 1, order.etaMinutes * 0.55);

  if (elapsedMinutes < 1) return "PLACED";
  if (elapsedMinutes < acceptedUntil) return "ACCEPTED";
  if (elapsedMinutes < preparingUntil) return "PREPARING";
  if (elapsedMinutes < order.etaMinutes) return "OUT_FOR_DELIVERY";
  return "DELIVERED";
}

/** Cancellation is permitted only before OUT_FOR_DELIVERY. */
export function canCancelOrder(
  order: { createdAt: Date; cancelledAt: Date | null; etaMinutes: number },
  now: Date = new Date()
): boolean {
  const status = computeOrderStatus(order, now);
  return status === "PLACED" || status === "ACCEPTED" || status === "PREPARING";
}
