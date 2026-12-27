export const DIETS = ["veg", "jain", "eggetarian", "nonveg"] as const;
export type Diet = (typeof DIETS)[number];

export const VEG_TYPES = ["veg", "egg", "nonveg"] as const;
export type VegType = (typeof VEG_TYPES)[number];

export const ALLERGENS = [
  "dairy",
  "egg",
  "gluten",
  "peanut",
  "shellfish",
  "soy",
  "tree_nut",
] as const;
export type Allergen = (typeof ALLERGENS)[number];

export const CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;
export type City = (typeof CITIES)[number];

export interface Coords {
  lat: number;
  lng: number;
}

/** Mean restaurant coordinates per city from /data/restaurants.json. */
export const CITY_DEFAULT_COORDS: Record<string, Coords> = {
  Bengaluru: { lat: 12.968, lng: 77.5871 },
  Mumbai: { lat: 19.059, lng: 72.8782 },
  Delhi: { lat: 28.6225, lng: 77.2146 },
  Hyderabad: { lat: 17.3892, lng: 78.4804 },
  Pune: { lat: 18.5116, lng: 73.8745 },
  Chennai: { lat: 13.0689, lng: 80.2747 },
};

export const EXTRA_CONFIRM_THRESHOLD_INR = 2000;
export const CONFIRMATION_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const TIMEZONE = "Asia/Kolkata";

/** Fixed category map for all 46 verified base dish names in /data/dishes.json. */
export const DISH_CATEGORY_MAP: Record<string, string> = {
  "Aloo Paratha": "Bread",
  "Bhel Puri": "Street Food",
  "Butter Chicken": "Main Course",
  "Chettinad Chicken": "Main Course",
  "Chicken Kathi Roll": "Roll",
  "Chilli Paneer": "Starter",
  "Chocolate Brownie": "Dessert",
  "Chole Bhature": "Main Course",
  "Crab Masala": "Seafood",
  "Dabeli": "Street Food",
  "Dal Makhani": "Main Course",
  "Egg Biryani": "Biryani",
  "Egg Fried Rice": "Rice",
  "Fish Fry": "Seafood",
  "Fruit Custard": "Dessert",
  "Grilled Chicken Bowl": "Healthy",
  "Gulab Jamun": "Dessert",
  "Hyderabadi Chicken Biryani": "Biryani",
  "Idli Sambar": "Breakfast",
  "Jeera Rice": "Rice",
  "Kadai Paneer": "Main Course",
  "Kung Pao Chicken": "Chinese",
  "Lemon Rice": "Rice",
  "Masala Dosa": "South Indian",
  "Medu Vada": "Breakfast",
  "Millet Khichdi": "Healthy",
  "Mutton Biryani": "Biryani",
  "Mysore Masala Dosa": "South Indian",
  "Paneer Biryani": "Biryani",
  "Paneer Butter Masala": "Main Course",
  "Paneer Tikka Salad": "Healthy",
  "Pani Puri": "Street Food",
  "Pav Bhaji": "Street Food",
  "Peanut Chikki": "Dessert",
  "Prawn Curry": "Seafood",
  "Quinoa Salad": "Healthy",
  "Rasmalai": "Dessert",
  "Rava Upma": "Breakfast",
  "Rogan Josh": "Main Course",
  "Schezwan Fried Rice": "Chinese",
  "Sprouts Chaat": "Healthy",
  "Vada Pav": "Street Food",
  "Veg Dum Biryani": "Biryani",
  "Veg Hakka Noodles": "Chinese",
  "Veg Manchurian": "Chinese",
  "Veg Thali": "Thali",
};

/** Strips all trailing parenthetical modifiers like "(Coastal) (Special)". */
export function getDishBaseName(name: string): string {
  return name.replace(/(\s*\([^)]*\))+$/, "").trim();
}

export function lookupDishCategory(name: string): string | undefined {
  return DISH_CATEGORY_MAP[getDishBaseName(name)];
}

export function defaultAddressForCity(city: string): string {
  return `City centre, ${city}`;
}
