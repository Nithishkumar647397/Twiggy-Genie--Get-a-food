import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  real,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

export interface CartSnapshotItem {
  dish_id: string;
  name: string;
  qty: number;
  unit_price: number;
  line_total: number;
}

export interface CartSnapshotPrices {
  subtotal: number;
  delivery_fee: number;
  taxes: number;
  total: number;
}

export interface CartSnapshot {
  restaurant_id: string;
  items: CartSnapshotItem[];
  prices: CartSnapshotPrices;
  total: number;
  delivery_address: string;
}

export const users = pgTable(
  "users",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    email: text("email").unique(),
    passwordHash: text("password_hash"),
    tokenHash: text("token_hash").unique(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    check(
      "users_auth_method_check",
      sql`(${table.tokenHash} IS NOT NULL) OR (${table.email} IS NOT NULL AND ${table.passwordHash} IS NOT NULL)`
    ),
  ]
);

export const profiles = pgTable("profiles", {
  userId: uuid("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  diet: text("diet").notNull(),
  allergens: text("allergens")
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  city: text("city").notNull(),
  budget: integer("budget"),
  address: text("address").notNull().default(""),
  lat: doublePrecision("lat"),
  lng: doublePrecision("lng"),
});

export const restaurants = pgTable(
  "restaurants",
  {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    city: text("city").notNull(),
    cuisine: text("cuisine").notNull(),
    description: text("description").notNull(),
    lat: doublePrecision("lat").notNull(),
    lng: doublePrecision("lng").notNull(),
    rating: real("rating").notNull(),
    openHours: text("open_hours").notNull(),
    isOpen: boolean("is_open").notNull(),
    priceBand: integer("price_band").notNull(),
  },
  (table) => [
    check(
      "restaurants_price_band_check",
      sql`${table.priceBand} >= 1 AND ${table.priceBand} <= 4`
    ),
  ]
);

export const dishes = pgTable(
  "dishes",
  {
    id: text("id").primaryKey(),
    restaurantId: text("restaurant_id")
      .notNull()
      .references(() => restaurants.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    category: text("category").notNull(),
    vegType: text("veg_type").notNull(),
    jainFriendly: boolean("jain_friendly").notNull(),
    spiceLevel: integer("spice_level").notNull(),
    allergens: text("allergens")
      .array()
      .notNull()
      .default(sql`'{}'::text[]`),
    price: integer("price").notNull(),
    prepMinutes: integer("prep_minutes").notNull(),
    rating: real("rating").notNull(),
  },
  (table) => [
    check("dishes_spice_level_check", sql`${table.spiceLevel} >= 0 AND ${table.spiceLevel} <= 5`),
  ]
);

export const carts = pgTable("carts", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id").references(() => restaurants.id, {
    onDelete: "set null",
  }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const cartItems = pgTable(
  "cart_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    dishId: text("dish_id")
      .notNull()
      .references(() => dishes.id, { onDelete: "cascade" }),
    qty: integer("qty").notNull(),
  },
  (table) => [
    unique("cart_items_cart_dish_unique").on(table.cartId, table.dishId),
    check("cart_items_qty_check", sql`${table.qty} > 0`),
  ]
);

export const confirmations = pgTable("confirmations", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  cartSnapshot: jsonb("cart_snapshot").$type<CartSnapshot>().notNull(),
  snapshotHash: text("snapshot_hash").notNull(),
  total: integer("total").notNull(),
  requiresExtraConfirm: boolean("requires_extra_confirm").notNull().default(false),
  extraConfirmed: boolean("extra_confirmed").notNull().default(false),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const orders = pgTable("orders", {
  id: uuid("id").defaultRandom().primaryKey(),
  userId: uuid("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  restaurantId: text("restaurant_id")
    .notNull()
    .references(() => restaurants.id),
  confirmationId: uuid("confirmation_id")
    .notNull()
    .unique()
    .references(() => confirmations.id),
  items: jsonb("items").$type<CartSnapshotItem[]>().notNull(),
  total: integer("total").notNull(),
  deliveryAddress: text("delivery_address").notNull(),
  etaMinutes: integer("eta_minutes").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
});
