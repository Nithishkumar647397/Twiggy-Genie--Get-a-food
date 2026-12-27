import { google } from "@ai-sdk/google";
import { convertToModelMessages, stepCountIs, streamText, type UIMessage } from "ai";
import type { AuthenticatedUser } from "@/lib/auth";
import { logAgentError } from "./errors";
import { createMcpAgentTools } from "./mcp-bridge";
import { buildPreviewWarningText, type PreviewWarningInput } from "./preview-warning";
import { buildSystemPrompt } from "./system-prompt";
import type { GateMessage } from "./yes-gate";

export const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export function getGeminiModelName(override?: string): string {
  return override?.trim() || process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

/**
 * Shared Genie agent entry point used by both /api/chat and scripts/eval.ts so evals
 * exercise the exact same system prompt, MCP tools, session constraints, and yes-gate.
 */
export async function startGenieStream(params: {
  user: AuthenticatedUser;
  messages: UIMessage[];
  modelName?: string;
  onError?: (error: unknown) => void;
}) {
  const modelName = getGeminiModelName(params.modelName);
  const bridge = await createMcpAgentTools(
    params.user,
    params.messages as unknown as GateMessage[]
  );

  let closed = false;
  const cleanup = async () => {
    if (closed) return;
    closed = true;
    await bridge.close();
  };

  try {
    const modelMessages = await convertToModelMessages(params.messages, {
      tools: bridge.tools,
    });

    const result = streamText({
      model: google(modelName),
      system: buildSystemPrompt(params.user, bridge.constraints),
      messages: modelMessages,
      tools: bridge.tools,
      stopWhen: stepCountIs(5),
      onFinish: () => {
        void cleanup();
      },
      onAbort: () => {
        void cleanup();
      },
      onError: ({ error }) => {
        logAgentError("streamText.onError", error);
        params.onError?.(error);
        void cleanup();
      },
    });

    const getWarning = (previews: PreviewWarningInput[]) =>
      buildPreviewWarningText(previews, params.user.budget);

    return {
      result,
      modelName,
      constraints: bridge.constraints,
      getWarning,
      cleanup,
    };
  } catch (err) {
    await cleanup();
    throw err;
  }
}
