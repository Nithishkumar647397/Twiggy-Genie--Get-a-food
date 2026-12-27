import {
  CITY_DEFAULT_COORDS,
  EXTRA_CONFIRM_THRESHOLD_INR,
  TIMEZONE,
  type Coords,
  type Diet,
} from "./constants";

export interface PolicyDish {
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

export type OrderStatus =
  | "confirmed"
  | "preparing"
  | "out_for_delivery"
  | "delivered"
  | "cancelled";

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

/** Explicit allowlist so restaurant description (prompt injections) never leaks to tools/LLM. */
export function sanitizeRestaurant(r: PolicyRestaurant) {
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

/** Computes order status from created_at and cancelled_at with no background worker. */
export function computeOrderStatus(
  order: { createdAt: Date; cancelledAt: Date | null; etaMinutes: number },
  now: Date = new Date()
): OrderStatus {
  if (order.cancelledAt) return "cancelled";
  const elapsedMinutes = (now.getTime() - order.createdAt.getTime()) / 60_000;
  if (elapsedMinutes < 2) return "confirmed";
  if (elapsedMinutes < order.etaMinutes * 0.5) return "preparing";
  if (elapsedMinutes < order.etaMinutes) return "out_for_delivery";
  return "delivered";
}
