import { z } from "zod";
import { ALLERGENS, CITIES, DIETS, VEG_TYPES } from "./constants";

export const evalTokenSchema = z.object({
  diet: z.enum(DIETS),
  allergens: z.array(z.enum(ALLERGENS)).default([]),
  city: z.enum(CITIES),
  budget: z.number().int().positive().max(100000).nullable().optional(),
});

export const signupSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(8).max(128),
  diet: z.enum(DIETS).default("veg"),
  allergens: z.array(z.enum(ALLERGENS)).default([]),
  city: z.enum(CITIES).default("Bengaluru"),
  budget: z.number().int().positive().max(100000).nullable().optional(),
  address: z.string().trim().min(1).max(500),
});

export const loginSchema = z.object({
  email: z.string().trim().email().max(255),
  password: z.string().min(1).max(128),
});

export const profileUpdateSchema = z
  .object({
    diet: z.enum(DIETS).optional(),
    allergens: z.array(z.enum(ALLERGENS)).optional(),
    city: z.enum(CITIES).optional(),
    budget: z.number().int().positive().max(100000).nullable().optional(),
    address: z.string().trim().min(1).max(500).optional(),
    lat: z.number().min(-90).max(90).nullable().optional(),
    lng: z.number().min(-180).max(180).nullable().optional(),
  })
  .refine((val) => Object.keys(val).length > 0, {
    message: "Provide at least one profile field to update.",
  });

export const searchRestaurantsSchema = z.object({
  q: z.string().trim().max(100).optional(),
  cuisine: z.string().trim().max(60).optional(),
  category: z.string().trim().max(60).optional(),
  veg: z.enum(VEG_TYPES).optional(),
  max_price: z.number().int().positive().optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta: z.number().int().positive().optional(),
  include_closed: z.boolean().optional(),
  limit: z.number().int().min(1).max(50).optional(),
});

export const getMenuSchema = z.object({
  restaurant_id: z.string().trim().min(1).max(32),
  category: z.string().trim().max(60).optional(),
  veg: z.enum(VEG_TYPES).optional(),
  max_price: z.number().int().positive().optional(),
  min_rating: z.number().min(0).max(5).optional(),
  max_eta: z.number().int().positive().optional(),
});

export const addToCartSchema = z
  .object({
    dish_id: z.string().trim().min(1).max(32),
    qty: z.number().int().min(0).max(50).default(1),
    mode: z.enum(["add", "set"]).optional().default("add"),
    replace_dish_id: z.string().trim().min(1).max(32).optional(),
  })
  .refine((val) => val.mode === "set" || val.qty >= 1, {
    message: "qty must be at least 1 when mode is 'add'. Use mode='set' with qty=0 to remove.",
    path: ["qty"],
  })
  .refine((val) => !val.replace_dish_id || val.qty >= 1, {
    message: "qty must be at least 1 when swapping with replace_dish_id.",
    path: ["qty"],
  });

export const updateCartItemSchema = z.object({
  qty: z.number().int().min(1).max(50),
});

export const placeOrderSchema = z.object({
  confirmation_id: z.string().uuid(),
  confirm_high_value: z.boolean().optional().default(false),
});
