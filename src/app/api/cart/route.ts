import { NextResponse } from "next/server";
import { handleRouteError, requireAuthenticatedUser } from "@/lib/http";
import { clearCart, viewCart } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requireAuthenticatedUser(req);
  if ("response" in auth) return auth.response;

  try {
    const cart = await viewCart(auth.user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(req: Request) {
  const auth = await requireAuthenticatedUser(req);
  if ("response" in auth) return auth.response;

  try {
    const cart = await clearCart(auth.user);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}
