import { NextResponse } from "next/server";
import { handleRouteError, requireAuthenticatedUser } from "@/lib/http";
import { listOrders, placeOrder } from "@/lib/services";
import { placeOrderSchema } from "@/lib/validators";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const auth = await requireAuthenticatedUser(req);
  if ("response" in auth) return auth.response;

  try {
    const orders = await listOrders(auth.user);
    return NextResponse.json({ orders });
  } catch (err) {
    return handleRouteError(err);
  }
}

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

  const parsed = placeOrderSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: { code: "BAD_REQUEST", message: "Validation failed.", details: parsed.error.flatten() } },
      { status: 400 }
    );
  }

  try {
    const order = await placeOrder(auth.user, parsed.data);
    return NextResponse.json(order, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
