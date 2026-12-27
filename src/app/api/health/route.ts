import { count } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { dishes, restaurants } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const db = getDb();
    const [[restaurantRow], [dishRow]] = await Promise.all([
      db.select({ count: count() }).from(restaurants),
      db.select({ count: count() }).from(dishes),
    ]);

    return NextResponse.json({
      status: "ok",
      restaurants: restaurantRow?.count ?? 0,
      dishes: dishRow?.count ?? 0,
    });
  } catch (err) {
    console.error("Health check failed:", err);
    return NextResponse.json({ status: "error" }, { status: 500 });
  }
}
