import { describe, expect, it, vi } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMcpServer, MCP_TOOL_NAMES } from "@/lib/mcp/server";
import type { AuthenticatedUser } from "@/lib/auth";

vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    getUserByBearerToken: vi.fn(async (token: string) => {
      if (token === "valid-eval-token") {
        return {
          id: "11111111-1111-1111-1111-111111111111",
          email: null,
          diet: "veg",
          allergens: ["peanut"],
          city: "Bengaluru",
          budget: 500,
          address: "",
          lat: null,
          lng: null,
        } satisfies AuthenticatedUser;
      }
      return null;
    }),
  };
});

describe("/mcp route auth and stateless guards", () => {
  it("returns 401 when bearer token is missing or invalid", async () => {
    const { POST, GET, DELETE } = await import("@/app/mcp/route");

    const postNoAuth = await POST(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    );
    expect(postNoAuth.status).toBe(401);

    const postBadAuth = await POST(
      new Request("http://localhost/mcp", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer wrong",
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      })
    );
    expect(postBadAuth.status).toBe(401);

    const getNoAuth = await GET(new Request("http://localhost/mcp", { method: "GET" }));
    expect(getNoAuth.status).toBe(401);

    const delNoAuth = await DELETE(new Request("http://localhost/mcp", { method: "DELETE" }));
    expect(delNoAuth.status).toBe(401);
  });

  it("returns 405 on GET and DELETE with a valid bearer token in stateless mode", async () => {
    const { GET, DELETE } = await import("@/app/mcp/route");
    const headers = { Authorization: "Bearer valid-eval-token" };
    expect((await GET(new Request("http://localhost/mcp", { method: "GET", headers }))).status).toBe(405);
    expect((await DELETE(new Request("http://localhost/mcp", { method: "DELETE", headers }))).status).toBe(405);
  });
});

describe("MCP server tool registration", () => {
  it("registers the exact 8 tools with input/output schemas and high-value guidance", async () => {
    const user: AuthenticatedUser = {
      id: "11111111-1111-1111-1111-111111111111",
      email: null,
      diet: "veg",
      allergens: ["peanut"],
      city: "Bengaluru",
      budget: 500,
      address: "",
      lat: null,
      lng: null,
    };

    const server = createMcpServer(user);
    const client = new Client({ name: "test-client", version: "1.0.0" });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual([...MCP_TOOL_NAMES].sort());

      for (const tool of tools) {
        expect(tool.description).toBeTruthy();
        expect(tool.inputSchema).toBeTruthy();
        expect(tool.outputSchema).toBeTruthy();
      }

      const placeOrderTool = tools.find((t) => t.name === "place_order")!;
      expect(placeOrderTool.description).toContain("2000");
      expect(placeOrderTool.description?.toLowerCase()).toContain("explicitly agrees");

      const previewTool = tools.find((t) => t.name === "preview_order")!;
      const previewProps = (previewTool.outputSchema as { properties?: Record<string, unknown> })
        .properties;
      expect(previewProps).toHaveProperty("budget");
      expect(previewProps).toHaveProperty("exceeds_budget");
      expect(previewProps).toHaveProperty("budget_warning");
      expect(previewTool.description?.toLowerCase()).toContain("explicit approval");
    } finally {
      await client.close();
      await server.close();
    }
  });
});
