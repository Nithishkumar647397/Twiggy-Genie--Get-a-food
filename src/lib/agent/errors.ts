/** Safely logs error metadata without leaking API keys, tokens, or auth headers. */
export function logAgentError(context: string, err: unknown): void {
  const obj = err as {
    name?: string;
    message?: string;
    statusCode?: number;
    status?: number;
    code?: string;
    data?: unknown;
    responseBody?: unknown;
    cause?: { name?: string; message?: string; statusCode?: number; code?: string };
  };
  const redact = (text: string) =>
    text
      .replace(/AIza[0-9A-Za-z_-]{20,}/g, "[REDACTED_KEY]")
      .replace(/Bearer\s+\S+/gi, "Bearer [REDACTED]");

  console.error(`[agent:${context}]`, {
    name: obj?.name,
    message: typeof obj?.message === "string" ? redact(obj.message) : redact(String(err)),
    statusCode: obj?.statusCode ?? obj?.status,
    code: obj?.code,
    responseBody:
      typeof obj?.responseBody === "string" ? redact(obj.responseBody.slice(0, 1000)) : undefined,
    data: obj?.data !== undefined ? redact(JSON.stringify(obj.data).slice(0, 1000)) : undefined,
    cause: obj?.cause
      ? {
          name: obj.cause.name,
          message: obj.cause.message ? redact(obj.cause.message) : undefined,
          statusCode: obj.cause.statusCode,
          code: obj.cause.code,
        }
      : undefined,
  });
}

export function isRateLimitError(err: unknown): boolean {
  if (!err) return false;
  const obj = err as { statusCode?: number; status?: number; message?: string; cause?: unknown };
  if (obj.statusCode === 429 || obj.status === 429) return true;
  const msg = String(obj.message ?? err).toLowerCase();
  if (
    msg.includes("429") ||
    msg.includes("rate limit") ||
    msg.includes("resource_exhausted") ||
    msg.includes("too many requests") ||
    msg.includes("quota exceeded") ||
    msg.includes("quota")
  ) {
    return true;
  }
  if (obj.cause && obj.cause !== err) {
    return isRateLimitError(obj.cause);
  }
  return false;
}

export function formatAgentError(err: unknown): string {
  if (isRateLimitError(err)) {
    return "Genie is temporarily rate-limited by Gemini. Please wait a few seconds and try again.";
  }
  const obj = err as { statusCode?: number; status?: number; message?: string };
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (msg.toLowerCase().includes("api key") || msg.toLowerCase().includes("unauthenticated")) {
    return "Gemini API key is missing or invalid. Please check GOOGLE_GENERATIVE_AI_API_KEY.";
  }
  if (
    obj?.statusCode === 404 ||
    obj?.status === 404 ||
    msg.toLowerCase().includes("no longer available") ||
    msg.toLowerCase().includes("is not found")
  ) {
    return "The configured Gemini model is unavailable for this API key. Check GEMINI_MODEL.";
  }
  return "Something went wrong while generating a response. Please try again.";
}
