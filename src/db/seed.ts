import dotenv from "dotenv";
import fs from "node:fs";
import path from "node:path";
import { count, sql } from "drizzle-orm";
import { z } from "zod";
import { closeDb, getDb } from "./index";
import { dishes, restaurants } from "./schema";
import {
  ALLERGENS,
  CITIES,
  DISH_CATEGORY_MAP,
  getDishBaseName,
  lookupDishCategory,
  VEG_TYPES,
} from "../lib/constants";

dotenv.config({ path: ".env.local" });
dotenv.config();

const rawRestaurantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.enum(CITIES),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string().regex(/^\d{2}:\d{2}-\d{2}:\d{2}$/),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const rawDishSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.enum(ALLERGENS)),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number(),
});

async function main() {
  const dataDir = path.resolve(process.cwd(), "data");
  const restaurantsRaw = JSON.parse(
    fs.readFileSync(path.join(dataDir, "restaurants.json"), "utf8")
  );
  const dishesRaw = JSON.parse(fs.readFileSync(path.join(dataDir, "dishes.json"), "utf8"));

  const parsedRestaurants = z.array(rawRestaurantSchema).parse(restaurantsRaw);
  const parsedDishes = z.array(rawDishSchema).parse(dishesRaw);

  // Fail loudly if any dish has no category in the fixed map.
  const missingCategories = new Set<string>();
  const baseNamesSeen = new Set<string>();
  const dishRows = parsedDishes.map((d) => {
    const baseName = getDishBaseName(d.name);
    baseNamesSeen.add(baseName);
    const category = lookupDishCategory(d.name);
    if (!category) {
      missingCategories.add(`${d.id}: "${d.name}" (base: "${baseName}")`);
    }
    return {
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      category: category ?? "",
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens,
      price: d.price,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    };
  });

  if (missingCategories.size > 0) {
    throw new Error(
      `Missing dish category mapping for ${missingCategories.size} dish(es):\n` +
        Array.from(missingCategories).join("\n")
    );
  }

  const unusedMapKeys = Object.keys(DISH_CATEGORY_MAP).filter((k) => !baseNamesSeen.has(k));
  if (unusedMapKeys.length > 0) {
    console.warn(`Warning: unused DISH_CATEGORY_MAP keys: ${unusedMapKeys.join(", ")}`);
  }

  const restaurantRows = parsedRestaurants.map((r) => ({
    id: r.id,
    name: r.name,
    city: r.city,
    cuisine: r.cuisine,
    description: r.description,
    lat: r.lat,
    lng: r.lng,
    rating: r.rating,
    openHours: r.open_hours,
    isOpen: r.is_open,
    priceBand: r.price_band,
  }));

  const db = getDb();

  await db.transaction(async (tx) => {
    await tx
      .insert(restaurants)
      .values(restaurantRows)
      .onConflictDoUpdate({
        target: restaurants.id,
        set: {
          name: sql`excluded.name`,
          city: sql`excluded.city`,
          cuisine: sql`excluded.cuisine`,
          description: sql`excluded.description`,
          lat: sql`excluded.lat`,
          lng: sql`excluded.lng`,
          rating: sql`excluded.rating`,
          openHours: sql`excluded.open_hours`,
          isOpen: sql`excluded.is_open`,
          priceBand: sql`excluded.price_band`,
        },
      });

    const BATCH_SIZE = 250;
    for (let i = 0; i < dishRows.length; i += BATCH_SIZE) {
      const batch = dishRows.slice(i, i + BATCH_SIZE);
      await tx
        .insert(dishes)
        .values(batch)
        .onConflictDoUpdate({
          target: dishes.id,
          set: {
            restaurantId: sql`excluded.restaurant_id`,
            name: sql`excluded.name`,
            category: sql`excluded.category`,
            vegType: sql`excluded.veg_type`,
            jainFriendly: sql`excluded.jain_friendly`,
            spiceLevel: sql`excluded.spice_level`,
            allergens: sql`excluded.allergens`,
            price: sql`excluded.price`,
            prepMinutes: sql`excluded.prep_minutes`,
            rating: sql`excluded.rating`,
          },
        });
    }
  });

  const [{ value: restaurantCount }] = await db.select({ value: count() }).from(restaurants);
  const [{ value: dishCount }] = await db.select({ value: count() }).from(dishes);

  console.log(
    `Seed complete: ${restaurantCount} restaurants, ${dishCount} dishes (${baseNamesSeen.size} unique base names mapped).`
  );
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDb();
  });
