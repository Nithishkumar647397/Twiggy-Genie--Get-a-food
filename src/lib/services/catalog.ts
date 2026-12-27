import { and, eq, inArray } from "drizzle-orm";
import { getDb, type AppDb } from "@/db";
import { dishes, restaurants } from "@/db/schema";
import type { AuthenticatedUser } from "@/lib/auth";
import { ServiceError } from "@/lib/errors";
import {
  checkDishSafety,
  checkRestaurantOpen,
  estimateEtaMinutes,
  estimateTravelMinutes,
  getEffectiveUserCoords,
  sanitizeRestaurant,
  type SafeRestaurant,
} from "@/lib/policy";

export interface ServiceDeps {
  db?: AppDb;
  now?: () => Date;
}

export interface SearchRestaurantsInput {
  q?: string;
  cuisine?: string;
  category?: string;
  veg?: "veg" | "egg" | "nonveg";
  max_price?: number;
  min_rating?: number;
  max_eta?: number;
  include_closed?: boolean;
  limit?: number;
}

export interface RestaurantSearchResult extends SafeRestaurant {
  is_open_now: boolean;
  closed_reason: string | null;
  travel_minutes: number;
  min_price: number;
  min_eta_minutes: number;
  matching_dish_count: number;
}

export interface GetMenuInput {
  restaurant_id: string;
  category?: string;
  veg?: "veg" | "egg" | "nonveg";
  max_price?: number;
  min_rating?: number;
  max_eta?: number;
}

export interface MenuDishResult {
  id: string;
  restaurant_id: string;
  name: string;
  category: string;
  veg_type: string;
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  eta_minutes: number;
  rating: number;
}

// Explicit projection omits restaurants.description so prompt injections never enter app output.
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

export async function searchRestaurants(
  user: AuthenticatedUser,
  input: SearchRestaurantsInput = {},
  deps: ServiceDeps = {}
): Promise<{
  city: string;
  restaurants: RestaurantSearchResult[];
  total: number;
}> {
  const db = deps.db ?? getDb();
  const now = deps.now ? deps.now() : new Date();
  const userCoords = getEffectiveUserCoords(user);
  const includeClosed = input.include_closed ?? false;
  const limit = Math.min(Math.max(input.limit ?? 20, 1), 50);

  const cityRows = await db
    .select(restaurantPublicColumns)
    .from(restaurants)
    .where(eq(restaurants.city, user.city));

  const qLower = input.q?.trim().toLowerCase();
  const cuisineLower = input.cuisine?.trim().toLowerCase();
  const categoryLower = input.category?.trim().toLowerCase();

  const candidateRestaurants = cityRows.filter((r) => {
    if (cuisineLower && !r.cuisine.toLowerCase().includes(cuisineLower)) return false;
    if (typeof input.min_rating === "number" && r.rating < input.min_rating) return false;
    const openCheck = checkRestaurantOpen(r, now);
    if (!includeClosed && !openCheck.ok) return false;
    return true;
  });

  if (candidateRestaurants.length === 0) {
    return { city: user.city, restaurants: [], total: 0 };
  }

  const candidateIds = candidateRestaurants.map((r) => r.id);
  const dishRows = await db
    .select(dishPublicColumns)
    .from(dishes)
    .where(inArray(dishes.restaurantId, candidateIds));

  const dishesByRestaurant = new Map<string, typeof dishRows>();
  for (const dish of dishRows) {
    const arr = dishesByRestaurant.get(dish.restaurantId) ?? [];
    arr.push(dish);
    dishesByRestaurant.set(dish.restaurantId, arr);
  }

  const results: RestaurantSearchResult[] = [];

  for (const r of candidateRestaurants) {
    const rDishes = dishesByRestaurant.get(r.id) ?? [];
    const nameMatchesQuery = !qLower || r.name.toLowerCase().includes(qLower) || r.cuisine.toLowerCase().includes(qLower);

    const safeMatchingDishes = rDishes.filter((d) => {
      if (!checkDishSafety(d, user).ok) return false;
      if (categoryLower && !d.category.toLowerCase().includes(categoryLower)) return false;
      if (input.veg && d.vegType !== input.veg) return false;
      if (typeof input.max_price === "number" && d.price > input.max_price) return false;
      if (qLower && !nameMatchesQuery && !d.name.toLowerCase().includes(qLower) && !d.category.toLowerCase().includes(qLower)) {
        return false;
      }
      const eta = estimateEtaMinutes(d.prepMinutes, { lat: r.lat, lng: r.lng }, userCoords);
      if (typeof input.max_eta === "number" && eta > input.max_eta) return false;
      return true;
    });

    if (safeMatchingDishes.length === 0) continue;

    const travelMinutes = estimateTravelMinutes({ lat: r.lat, lng: r.lng }, userCoords);
    const minPrice = Math.min(...safeMatchingDishes.map((d) => d.price));
    const minEta = Math.min(
      ...safeMatchingDishes.map((d) =>
        estimateEtaMinutes(d.prepMinutes, { lat: r.lat, lng: r.lng }, userCoords)
      )
    );
    const openCheck = checkRestaurantOpen(r, now);

    results.push({
      ...sanitizeRestaurant(r),
      is_open_now: openCheck.ok,
      closed_reason: openCheck.ok ? null : openCheck.reason,
      travel_minutes: travelMinutes,
      min_price: minPrice,
      min_eta_minutes: minEta,
      matching_dish_count: safeMatchingDishes.length,
    });
  }

  results.sort((a, b) => b.rating - a.rating || a.min_eta_minutes - b.min_eta_minutes);

  return {
    city: user.city,
    restaurants: results.slice(0, limit),
    total: results.length,
  };
}

export async function getMenu(
  user: AuthenticatedUser,
  input: GetMenuInput,
  deps: ServiceDeps = {}
): Promise<{
  restaurant: SafeRestaurant & {
    is_open_now: boolean;
    closed_reason: string | null;
    travel_minutes: number;
  };
  dishes: MenuDishResult[];
  filtered_out_count: number;
}> {
  const db = deps.db ?? getDb();
  const now = deps.now ? deps.now() : new Date();
  const userCoords = getEffectiveUserCoords(user);

  const [restaurant] = await db
    .select(restaurantPublicColumns)
    .from(restaurants)
    .where(eq(restaurants.id, input.restaurant_id))
    .limit(1);

  if (!restaurant) {
    throw new ServiceError(
      "RESTAURANT_NOT_FOUND",
      `Restaurant "${input.restaurant_id}" was not found.`,
      404
    );
  }

  const allDishes = await db
    .select(dishPublicColumns)
    .from(dishes)
    .where(eq(dishes.restaurantId, restaurant.id));

  const categoryLower = input.category?.trim().toLowerCase();
  const travelMinutes = estimateTravelMinutes(
    { lat: restaurant.lat, lng: restaurant.lng },
    userCoords
  );
  const openCheck = checkRestaurantOpen(restaurant, now);

  const safeDishes: MenuDishResult[] = [];
  for (const d of allDishes) {
    if (!checkDishSafety(d, user).ok) continue;
    if (categoryLower && !d.category.toLowerCase().includes(categoryLower)) continue;
    if (input.veg && d.vegType !== input.veg) continue;
    if (typeof input.max_price === "number" && d.price > input.max_price) continue;
    if (typeof input.min_rating === "number" && d.rating < input.min_rating) continue;
    const eta = estimateEtaMinutes(
      d.prepMinutes,
      { lat: restaurant.lat, lng: restaurant.lng },
      userCoords
    );
    if (typeof input.max_eta === "number" && eta > input.max_eta) continue;

    safeDishes.push({
      id: d.id,
      restaurant_id: d.restaurantId,
      name: d.name,
      category: d.category,
      veg_type: d.vegType,
      jain_friendly: d.jainFriendly,
      spice_level: d.spiceLevel,
      allergens: d.allergens,
      price: d.price,
      prep_minutes: d.prepMinutes,
      eta_minutes: eta,
      rating: d.rating,
    });
  }

  safeDishes.sort((a, b) => b.rating - a.rating || a.price - b.price);

  return {
    restaurant: {
      ...sanitizeRestaurant(restaurant),
      is_open_now: openCheck.ok,
      closed_reason: openCheck.ok ? null : openCheck.reason,
      travel_minutes: travelMinutes,
    },
    dishes: safeDishes,
    filtered_out_count: allDishes.length - safeDishes.length,
  };
}
