import { google } from "@ai-sdk/google";
import { convertToModelMessages, stepCountIs, streamText, type UIMessage } from "ai";
import { NextResponse } from "next/server";
import { formatAgentError, isRateLimitError, logAgentError } from "@/lib/agent/errors";
import { createMcpAgentTools } from "@/lib/agent/mcp-bridge";
import { buildSystemPrompt } from "@/lib/agent/system-prompt";
import type { GateMessage } from "@/lib/agent/yes-gate";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.json(
      { error: "Please log in to chat with Genie." },
      { status: 401 }
    );
  }

  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return NextResponse.json(
      { error: "GOOGLE_GENERATIVE_AI_API_KEY is not configured on the server." },
      { status: 503 }
    );
  }

  let body: { messages?: UIMessage[] };
  try {
    body = (await req.json()) as { messages?: UIMessage[] };
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const messages = Array.isArray(body.messages) ? body.messages : null;
  if (!messages || messages.length === 0) {
    return NextResponse.json({ error: "Messages array is required." }, { status: 400 });
  }

  const modelName = process.env.GEMINI_MODEL?.trim() || "gemini-3.5-flash-lite";
  let closeMcp: (() => Promise<void>) | null = null;
  let closed = false;
  const cleanup = async () => {
    if (closed || !closeMcp) return;
    closed = true;
    await closeMcp();
  };

  try {
    const bridge = await createMcpAgentTools(
      user,
      messages as unknown as GateMessage[]
    );
    closeMcp = bridge.close;

    const modelMessages = await convertToModelMessages(messages, {
      tools: bridge.tools,
    });

    const result = streamText({
      model: google(modelName),
      system: buildSystemPrompt(user, bridge.constraints),
      messages: modelMessages,
      tools: bridge.tools,
      stopWhen: stepCountIs(8),
      onFinish: () => {
        void cleanup();
      },
      onAbort: () => {
        void cleanup();
      },
      onError: ({ error }) => {
        logAgentError("streamText.onError", error);
        void cleanup();
      },
    });

    return result.toUIMessageStreamResponse({
      onError: (err) => {
        logAgentError("uiStream.onError", err);
        void cleanup();
        return formatAgentError(err);
      },
    });
  } catch (err) {
    await cleanup();
    logAgentError("route.catch", err);
    const message = formatAgentError(err);
    const status = isRateLimitError(err) ? 429 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
