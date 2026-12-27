import { describe, expect, it } from "vitest";
import { buildEmptyReplyFallback } from "@/lib/agent/fallback";

describe("server-side empty-reply fallback", () => {
  it("returns null when the assistant already produced text", () => {
    expect(
      buildEmptyReplyFallback({
        text: "Here are some options.",
        toolCalls: [{ name: "search_restaurants", isError: false }],
      })
    ).toBeNull();
  });

  it("returns a clear unavailable message when catalog searches returned empty text", () => {
    const reply = buildEmptyReplyFallback({
      text: "   ",
      toolCalls: [
        { name: "search_restaurants", isError: false },
        { name: "get_menu", isError: false },
      ],
    });
    expect(reply).not.toBeNull();
    expect(reply!.length).toBeGreaterThan(20);
    expect(reply!.toLowerCase()).toContain("couldn't find");
  });

  it("surfaces a blocked tool error message when a tool failed", () => {
    const reply = buildEmptyReplyFallback({
      text: "",
      toolCalls: [
        {
          name: "add_to_cart",
          isError: true,
          errorMessage: "Dish contains blocked allergen: egg.",
        },
      ],
    });
    expect(reply).toContain("egg");
  });

  it("returns a safe generic fallback when no tools ran and reply was empty", () => {
    const reply = buildEmptyReplyFallback({ text: "", toolCalls: [] });
    expect(reply).not.toBeNull();
    expect(reply!).toContain("?");
  });
});
