import { createUIMessageStream, createUIMessageStreamResponse, type UIMessage } from "ai";
import { NextResponse } from "next/server";
import { formatAgentError, isRateLimitError, logAgentError } from "@/lib/agent/errors";
import { buildEmptyReplyFallback, type FallbackToolSummary } from "@/lib/agent/fallback";
import type { PreviewWarningInput } from "@/lib/agent/preview-warning";
import { startGenieStream } from "@/lib/agent/run";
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

  try {
    const { result, getWarning, cleanup } = await startGenieStream({ user, messages });

    // Server-wrap the UI stream so high-value (> ₹2000) and profile-budget preview
    // warnings are ALWAYS appended directly by server code, never left to the LLM.
    const stream = createUIMessageStream({
      onError: (err) => {
        logAgentError("uiStream.onError", err);
        void cleanup();
        return formatAgentError(err);
      },
      execute: async ({ writer }) => {
        const previews: PreviewWarningInput[] = [];
        const toolCalls: FallbackToolSummary[] = [];
        const toolNameByCallId = new Map<string, string>();
        let textBuffer = "";
        let hadError = false;

        try {
          const uiStream = result.toUIMessageStream({
            onError: (err) => {
              hadError = true;
              logAgentError("uiStream.innerOnError", err);
              return formatAgentError(err);
            },
          });

          for await (const chunk of uiStream as AsyncIterable<Record<string, unknown>>) {
            const type = chunk.type;
            if (type === "text-delta" && typeof chunk.delta === "string") {
              textBuffer += chunk.delta;
            } else if (type === "tool-input-start" && typeof chunk.toolCallId === "string" && typeof chunk.toolName === "string") {
              toolNameByCallId.set(chunk.toolCallId, chunk.toolName);
            } else if (type === "tool-output-available" && typeof chunk.toolCallId === "string") {
              const name = toolNameByCallId.get(chunk.toolCallId) ?? "tool";
              const out =
                chunk.output && typeof chunk.output === "object"
                  ? (chunk.output as Record<string, unknown>)
                  : null;
              const isError = out?.isError === true;
              const errorMessage =
                isError && out?.error && typeof out.error === "object"
                  ? String((out.error as { message?: unknown }).message ?? "")
                  : undefined;
              toolCalls.push({ name, isError, ...(errorMessage ? { errorMessage } : {}) });
              if (name === "preview_order" && out && !isError) {
                previews.push(out as PreviewWarningInput);
              }
            } else if (type === "error") {
              hadError = true;
            }
            writer.write(chunk as Parameters<typeof writer.write>[0]);
          }

          if (!hadError) {
            const fallback = buildEmptyReplyFallback({ text: textBuffer, toolCalls });
            if (fallback) {
              const textId = `server-fallback-${Date.now()}`;
              writer.write({ type: "text-start", id: textId });
              writer.write({ type: "text-delta", id: textId, delta: fallback });
              writer.write({ type: "text-end", id: textId });
              textBuffer += fallback;
            }

            const warning = getWarning(previews);
            if (warning) {
              const textId = `server-warning-${Date.now()}`;
              writer.write({ type: "text-start", id: textId });
              writer.write({ type: "text-delta", id: textId, delta: `\n\n${warning}` });
              writer.write({ type: "text-end", id: textId });
            }
          }
        } finally {
          await cleanup();
        }
      },
    });

    return createUIMessageStreamResponse({ stream });
  } catch (err) {
    logAgentError("route.catch", err);
    const message = formatAgentError(err);
    const status = isRateLimitError(err) ? 429 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
