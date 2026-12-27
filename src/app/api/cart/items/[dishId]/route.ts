import { NextResponse } from "next/server";
import { handleRouteError, requireAuthenticatedUser } from "@/lib/http";
import { removeCartItem, updateCartItemQty } from "@/lib/services";
import { updateCartItemSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ dishId: string }> }
) {
  const auth = await requireAuthenticatedUser(req);
  if ("response" in auth) return auth.response;

  const { dishId } = await context.params;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "Invalid JSON body." } },
      { status: 400 }
    );
  }

  const parsed = updateCartItemSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "Validation failed.", details: parsed.error.flatten() } },
      { status: 400 }
    );
  }

  try {
    const cart = await updateCartItemQty(auth.user, dishId, parsed.data.qty);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}

export async function DELETE(
  req: Request,
  context: { params: Promise<{ dishId: string }> }
) {
  const auth = await requireAuthenticatedUser(req);
  if ("response" in auth) return auth.response;

  const { dishId } = await context.params;

  try {
    const cart = await removeCartItem(auth.user, dishId);
    return NextResponse.json(cart);
  } catch (err) {
    return handleRouteError(err);
  }
}
