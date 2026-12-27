import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { profiles, users } from "@/db/schema";
import { generateBearerToken, hashToken } from "@/lib/auth";
import { defaultAddressForCity } from "@/lib/constants";
import { evalTokenSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const parsed = evalTokenSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed.", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { diet, allergens, city, budget } = parsed.data;
  const token = generateBearerToken();
  const tokenHash = hashToken(token);

  try {
    const db = getDb();
    await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ tokenHash })
        .returning({ id: users.id });

      await tx.insert(profiles).values({
        userId: user.id,
        diet,
        allergens: [...new Set(allergens)],
        city,
        budget: budget ?? null,
        address: defaultAddressForCity(city),
        lat: null,
        lng: null,
      });
    });

    return NextResponse.json({ token }, { status: 201 });
  } catch (err) {
    console.error("Failed to create eval token:", err);
    return NextResponse.json({ error: "Internal server error." }, { status: 500 });
  }
}
