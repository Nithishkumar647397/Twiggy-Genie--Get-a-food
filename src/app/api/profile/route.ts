import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { profiles } from "@/db/schema";
import { getSessionUser } from "@/lib/auth";
import { getEffectiveUserCoords } from "@/lib/policy";
import { profileUpdateSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function GET() {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  return NextResponse.json({
    id: user.id,
    email: user.email,
    diet: user.diet,
    allergens: user.allergens,
    city: user.city,
    budget: user.budget,
    address: user.address,
    lat: user.lat,
    lng: user.lng,
    effective_coords: getEffectiveUserCoords(user),
  });
}

export async function PATCH(req: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized." }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = profileUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const updates: Partial<typeof profiles.$inferInsert> = {};
  if (parsed.data.diet !== undefined) updates.diet = parsed.data.diet;
  if (parsed.data.allergens !== undefined) {
    updates.allergens = [...new Set(parsed.data.allergens)];
  }
  if (parsed.data.city !== undefined) updates.city = parsed.data.city;
  if (parsed.data.budget !== undefined) updates.budget = parsed.data.budget;
  if (parsed.data.address !== undefined) updates.address = parsed.data.address;
  if (parsed.data.lat !== undefined) updates.lat = parsed.data.lat;
  if (parsed.data.lng !== undefined) updates.lng = parsed.data.lng;

  try {
    const db = getDb();
    const [updated] = await db
      .update(profiles)
      .set(updates)
      .where(eq(profiles.userId, user.id))
      .returning();

    return NextResponse.json({
      id: user.id,
      email: user.email,
      diet: updated.diet,
      allergens: updated.allergens,
      city: updated.city,
      budget: updated.budget,
      address: updated.address,
      lat: updated.lat,
      lng: updated.lng,
      effective_coords: getEffectiveUserCoords(updated),
    });
  } catch (err) {
    console.error("Profile update failed:", err);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
