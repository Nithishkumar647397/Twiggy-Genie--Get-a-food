import { NextResponse } from "next/server";
import { handleRouteError, parseOptionalNumber, requireAuthenticatedUser } from "@/lib/http";
import { getMenu } from "@/lib/services";
import { getMenuSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthenticatedUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  const sp = new URL(req.url).searchParams;

  const parsed = getMenuSchema.safeParse({
    restaurant_id: id,
    category: sp.get("category") ?? undefined,
    veg: sp.get("veg") ?? undefined,
    max_price: parseOptionalNumber(sp.get("max_price")),
    min_rating: parseOptionalNumber(sp.get("min_rating")),
    max_eta: parseOptionalNumber(sp.get("max_eta")),
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "Invalid query parameters.", details: parsed.error.flatten() } },
      { status: 400 }
    );
  }

  try {
    const result = await getMenu(auth.user, parsed.data);
    return NextResponse.json(result);
  } catch (err) {
    return handleRouteError(err);
  }
}
