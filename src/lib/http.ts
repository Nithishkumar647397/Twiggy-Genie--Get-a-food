import { NextResponse } from "next/server";
import { authenticateRequest, type AuthenticatedUser } from "./auth";
import { isServiceError } from "./errors";

export async function requireAuthenticatedUser(
  req: Request
): Promise<{ user: AuthenticatedUser } | { response: NextResponse }> {
  const user = await authenticateRequest(req);
  if (!user) {
    return {
      response: NextResponse.json(
        { error: { code: "UNAUTHORIZED", message: "Authentication required." } },
        { status: 401 }
      ),
    };
  }
  return { user };
}

export function handleRouteError(err: unknown): NextResponse {
  if (isServiceError(err)) {
    return NextResponse.json(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.details ? { details: err.details } : {}),
        },
      },
      { status: err.status }
    );
  }
  console.error("Unhandled route error:", err);
  return NextResponse.json(
    { error: { code: "INTERNAL_ERROR", message: "Internal server error." } },
    { status: 500 }
  );
}

export function parseOptionalNumber(raw: string | null): number | undefined {
  if (raw === null || raw.trim() === "") return undefined;
  const num = Number(raw);
  return Number.isFinite(num) ? num : NaN;
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}
