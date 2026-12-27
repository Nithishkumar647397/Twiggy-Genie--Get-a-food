import { NextResponse } from "next/server";
import { handleRouteError, isUuid, requireAuthenticatedUser } from "@/lib/http";
import { cancelOrder } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuthenticatedUser(req);
  if ("response" in auth) return auth.response;

  const { id } = await context.params;
  if (!isUuid(id)) {
    return NextResponse.json(
      { error: { code: "ORDER_NOT_FOUND", message: `Order "${id}" was not found.` } },
      { status: 404 }
    );
  }

  try {
    const order = await cancelOrder(auth.user, id);
    return NextResponse.json(order);
  } catch (err) {
    return handleRouteError(err);
  }
}
