export interface FallbackToolSummary {
  name: string;
  isError: boolean;
  errorMessage?: string;
}

/**
 * Deterministic server-side fallback reply used when the LLM stops (e.g. step limit)
 * without emitting any assistant text. Guarantees Genie never returns an empty reply.
 */
export function buildEmptyReplyFallback(params: {
  text: string;
  toolCalls: FallbackToolSummary[];
}): string | null {
  if (params.text.trim().length > 0) return null;

  const blocked = params.toolCalls.find((t) => t.isError && t.errorMessage);
  if (blocked?.errorMessage) {
    return `Sorry, I couldn't complete that: ${blocked.errorMessage} Would you like a safe alternative instead?`;
  }

  const searchedCatalog = params.toolCalls.some(
    (t) => t.name === "search_restaurants" || t.name === "get_menu"
  );
  if (searchedCatalog) {
    return (
      "Sorry, I couldn't find an exact safe match available right now after checking open restaurants and menus matching your diet and allergen rules. " +
      "Would you like to try a different dish, cuisine, or budget?"
    );
  }

  return "Sorry, I couldn't complete that request right now. Could you clarify what you'd like to order?";
}
