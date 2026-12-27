import { NextResponse } from "next/server";
import { handleRouteError, requireAuthenticatedUser } from "@/lib/http";
import { addToCart } from "@/lib/services";
import { addToCartSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const auth = await requireAuthenticatedUser(req);
  if ("response" in auth) return auth.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "Invalid JSON body." } },
      { status: 400 }
    );
  }

  const parsed = addToCartSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "Validation failed.", details: parsed.error.flatten() } },
      { status: 400 }
    );
  }

  try {
    const cart = await addToCart(auth.user, parsed.data);
    return NextResponse.json(cart, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
