import { z } from "zod";
import { ALLERGENS, CITIES, DIETS } from "./constants";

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
