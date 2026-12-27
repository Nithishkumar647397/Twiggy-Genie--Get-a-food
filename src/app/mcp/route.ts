import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextResponse } from "next/server";
import { getUserByBearerToken, type AuthenticatedUser } from "@/lib/auth";
import { createMcpServer } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function unauthorizedResponse() {
  return NextResponse.json(
    {
      jsonrpc: "2.0",
      error: { code: -32001, message: "Unauthorized: valid Bearer token required." },
      id: null,
    },
    {
      status: 401,
      headers: { "WWW-Authenticate": "Bearer" },
    }
  );
}

function methodNotAllowedResponse() {
  return NextResponse.json(
    {
      jsonrpc: "2.0",
      error: { code: -32000, message: "Method not allowed in stateless MCP mode." },
      id: null,
    },
    {
      status: 405,
      headers: { Allow: "POST" },
    }
  );
}

async function authenticateBearer(req: Request): Promise<AuthenticatedUser | null> {
  const header = req.headers.get("authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match || !match[1]) return null;
  return getUserByBearerToken(match[1].trim());
}

export async function POST(req: Request) {
  const user = await authenticateBearer(req);
  if (!user) return unauthorizedResponse();

  const server = createMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  try {
    await server.connect(transport);
    return await transport.handleRequest(req);
  } catch (err) {
    console.error("MCP request error:", err);
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        error: { code: -32603, message: "Internal server error." },
        id: null,
      },
      { status: 500 }
    );
  } finally {
    await transport.close().catch(() => {});
    await server.close().catch(() => {});
  }
}

export async function GET(req: Request) {
  const user = await authenticateBearer(req);
  if (!user) return unauthorizedResponse();
  return methodNotAllowedResponse();
}

export async function DELETE(req: Request) {
  const user = await authenticateBearer(req);
  if (!user) return unauthorizedResponse();
  return methodNotAllowedResponse();
}
