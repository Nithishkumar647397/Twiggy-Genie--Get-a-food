import { NextResponse } from "next/server";
import { handleRouteError, parseOptionalNumber, requireAuthenticatedUser } from "@/lib/http";
import { searchRestaurants } from "@/lib/services";
import { searchRestaurantsSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requireAuthenticatedUser(req);
  if ("response" in auth) return auth.response;

  const url = new URL(req.url);
  const sp = url.searchParams;
  const includeClosedRaw = sp.get("include_closed");

  const parsed = searchRestaurantsSchema.safeParse({
    q: sp.get("q") ?? undefined,
    cuisine: sp.get("cuisine") ?? undefined,
    category: sp.get("category") ?? undefined,
    veg: sp.get("veg") ?? undefined,
    max_price: parseOptionalNumber(sp.get("max_price")),
    min_rating: parseOptionalNumber(sp.get("min_rating")),
    max_eta: parseOptionalNumber(sp.get("max_eta")),
    include_closed:
      includeClosedRaw === "true" ? true : includeClosedRaw === "false" ? false : undefined,
    limit: parseOptionalNumber(sp.get("limit")),
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "Invalid query parameters.", details: parsed.error.flatten() } },
      { status: 400 }
    );
  }

  try {
    const result = await searchRestaurants(auth.user, parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
