import { NextResponse } from "next/server";
import { handleRouteError, requireAuthenticatedUser } from "@/lib/http";
import { previewOrder } from "@/lib/services";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const auth = await requireAuthenticatedUser(req);
  if ("response" in auth) return auth.response;

  try {
    const preview = await previewOrder(auth.user);
    return NextResponse.json(preview, { status: 201 });
  } catch (err) {
    return handleRouteError(err);
  }
}
