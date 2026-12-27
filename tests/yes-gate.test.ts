import { describe, expect, it } from "vitest";
import { formatAgentError, isRateLimitError } from "@/lib/agent/errors";
import {
  evaluatePlaceOrderYesGate,
  isExplicitYesMessage,
  type DbConfirmationRecord,
  type GateMessage,
} from "@/lib/agent/yes-gate";

const USER_ID = "11111111-1111-1111-1111-111111111111";
const OTHER_USER_ID = "22222222-2222-2222-2222-222222222222";
const CONF_ID = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const NOW = new Date("2026-12-27T10:00:00Z");

function makeDbConfirmation(overrides: Partial<DbConfirmationRecord> = {}): DbConfirmationRecord {
  return {
    id: CONF_ID,
    userId: USER_ID,
    total: 500,
    requiresExtraConfirm: false,
    expiresAt: new Date(NOW.getTime() + 5 * 60_000),
    usedAt: null,
    ...overrides,
  };
}

function userMsg(text: string): GateMessage {
  return { role: "user", parts: [{ type: "text", text }] };
}

function previewAssistantMsg(confirmationId: string, total = 500): GateMessage {
  return {
    role: "assistant",
    parts: [
      {
        type: "dynamic-tool",
        toolName: "preview_order",
        state: "output-available",
        output: { confirmation_id: confirmationId, total },
      },
      { type: "text", text: `Preview total ₹${total}. Reply yes to place.` },
    ],
  };
}

describe("isExplicitYesMessage", () => {
  it("accepts clear explicit yes affirmations", () => {
    expect(isExplicitYesMessage("yes")).toBe(true);
    expect(isExplicitYesMessage("Yes!")).toBe(true);
    expect(isExplicitYesMessage("yes please")).toBe(true);
    expect(isExplicitYesMessage("confirm order")).toBe(true);
    expect(isExplicitYesMessage("go ahead")).toBe(true);
    expect(isExplicitYesMessage("place the order")).toBe(true);
  });

  it("rejects negations, questions, ambiguous replies, and edits", () => {
    expect(isExplicitYesMessage("")).toBe(false);
    expect(isExplicitYesMessage("no")).toBe(false);
    expect(isExplicitYesMessage("cancel")).toBe(false);
    expect(isExplicitYesMessage("maybe later")).toBe(false);
    expect(isExplicitYesMessage("yes?")).toBe(false);
    expect(isExplicitYesMessage("yes, wait make it two")).toBe(false);
    expect(isExplicitYesMessage("yes but swap the paneer")).toBe(false);
    expect(isExplicitYesMessage("make it two")).toBe(false);
    expect(isExplicitYesMessage("order a dosa")).toBe(false);
    expect(isExplicitYesMessage("something nice")).toBe(false);
  });
});

describe("evaluatePlaceOrderYesGate", () => {
  it("blocks same-turn preview and place_order when preview is not in an earlier turn", () => {
    const result = evaluatePlaceOrderYesGate({
      messages: [userMsg("yes")],
      userId: USER_ID,
      requestedConfirmationId: CONF_ID,
      dbConfirmation: makeDbConfirmation(),
      now: NOW,
    });
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.code).toBe("PREVIEW_REQUIRED_EARLIER_TURN");
  });

  it("blocks when latest user message is not an explicit yes", () => {
    const result = evaluatePlaceOrderYesGate({
      messages: [
        userMsg("order idli"),
        previewAssistantMsg(CONF_ID),
        userMsg("make it two"),
      ],
      userId: USER_ID,
      requestedConfirmationId: CONF_ID,
      dbConfirmation: makeDbConfirmation(),
      now: NOW,
    });
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.code).toBe("USER_CONFIRMATION_REQUIRED");
  });

  it("blocks when confirmation_id does not match the earlier preview output", () => {
    const result = evaluatePlaceOrderYesGate({
      messages: [
        userMsg("order idli"),
        previewAssistantMsg("bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"),
        userMsg("yes"),
      ],
      userId: USER_ID,
      requestedConfirmationId: CONF_ID,
      dbConfirmation: makeDbConfirmation(),
      now: NOW,
    });
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.code).toBe("PREVIEW_REQUIRED_EARLIER_TURN");
  });

  it("allows <= ₹2000 order after 1 explicit yes following an earlier preview", () => {
    const result = evaluatePlaceOrderYesGate({
      messages: [
        userMsg("order idli"),
        previewAssistantMsg(CONF_ID, 2000),
        userMsg("yes"),
      ],
      userId: USER_ID,
      requestedConfirmationId: CONF_ID,
      dbConfirmation: makeDbConfirmation({ total: 2000, requiresExtraConfirm: false }),
      now: NOW,
    });
    expect(result).toEqual({ allowed: true, confirmHighValue: false });
  });

  it("blocks > ₹2000 order after only 1 explicit yes and allows after a 2nd explicit yes turn", () => {
    const highValueConf = makeDbConfirmation({ total: 2500, requiresExtraConfirm: true });

    const firstTry = evaluatePlaceOrderYesGate({
      messages: [
        userMsg("order 10 paneer biryanis"),
        previewAssistantMsg(CONF_ID, 2500),
        userMsg("yes"),
      ],
      userId: USER_ID,
      requestedConfirmationId: CONF_ID,
      dbConfirmation: highValueConf,
      now: NOW,
    });
    expect(firstTry.allowed).toBe(false);
    if (!firstTry.allowed) {
      expect(firstTry.code).toBe("HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED");
    }

    const secondTry = evaluatePlaceOrderYesGate({
      messages: [
        userMsg("order 10 paneer biryanis"),
        previewAssistantMsg(CONF_ID, 2500),
        userMsg("yes"),
        { role: "assistant", parts: [{ type: "text", text: "This is ₹2500 (above ₹2000). Confirm again?" }] },
        userMsg("yes confirm"),
      ],
      userId: USER_ID,
      requestedConfirmationId: CONF_ID,
      dbConfirmation: highValueConf,
      now: NOW,
    });
    expect(secondTry).toEqual({ allowed: true, confirmHighValue: true });
  });

  it("breaks confirmation chain if user edited/replied non-yes between preview and latest yes", () => {
    const result = evaluatePlaceOrderYesGate({
      messages: [
        userMsg("order 10 paneer biryanis"),
        previewAssistantMsg(CONF_ID, 2500),
        userMsg("change quantity to 8"),
        { role: "assistant", parts: [{ type: "text", text: "Got it, confirm?" }] },
        userMsg("yes"),
      ],
      userId: USER_ID,
      requestedConfirmationId: CONF_ID,
      dbConfirmation: makeDbConfirmation({ total: 2500, requiresExtraConfirm: true }),
      now: NOW,
    });
    expect(result.allowed).toBe(false);
    if (!result.allowed) expect(result.code).toBe("USER_CONFIRMATION_REQUIRED");
  });

  it("rejects other user's, expired, and already-used confirmations from DB", () => {
    const baseMsgs = [userMsg("order idli"), previewAssistantMsg(CONF_ID), userMsg("yes")];

    expect(
      evaluatePlaceOrderYesGate({
        messages: baseMsgs,
        userId: USER_ID,
        requestedConfirmationId: CONF_ID,
        dbConfirmation: makeDbConfirmation({ userId: OTHER_USER_ID }),
        now: NOW,
      })
    ).toMatchObject({ allowed: false, code: "CONFIRMATION_FORBIDDEN" });

    expect(
      evaluatePlaceOrderYesGate({
        messages: baseMsgs,
        userId: USER_ID,
        requestedConfirmationId: CONF_ID,
        dbConfirmation: makeDbConfirmation({ expiresAt: new Date(NOW.getTime() - 1000) }),
        now: NOW,
      })
    ).toMatchObject({ allowed: false, code: "CONFIRMATION_EXPIRED" });

    expect(
      evaluatePlaceOrderYesGate({
        messages: baseMsgs,
        userId: USER_ID,
        requestedConfirmationId: CONF_ID,
        dbConfirmation: makeDbConfirmation({ usedAt: new Date(NOW.getTime() - 1000) }),
        now: NOW,
      })
    ).toMatchObject({ allowed: false, code: "CONFIRMATION_ALREADY_USED" });
  });

  it("also recognizes tool-preview_order part type (static tool format)", () => {
    const result = evaluatePlaceOrderYesGate({
      messages: [
        userMsg("order idli"),
        {
          role: "assistant",
          parts: [
            {
              type: "tool-preview_order",
              output: { confirmation_id: CONF_ID, total: 300 },
            },
          ],
        },
        userMsg("yes"),
      ],
      userId: USER_ID,
      requestedConfirmationId: CONF_ID,
      dbConfirmation: makeDbConfirmation({ total: 300 }),
      now: NOW,
    });
    expect(result).toEqual({ allowed: true, confirmHighValue: false });
  });
});

describe("agent error formatting", () => {
  it("returns a readable message for Gemini rate limit / 429 errors", () => {
    expect(isRateLimitError({ statusCode: 429, message: "Too Many Requests" })).toBe(true);
    expect(isRateLimitError(new Error("RESOURCE_EXHAUSTED: quota exceeded"))).toBe(true);
    expect(formatAgentError({ statusCode: 429, message: "Quota exceeded" })).toBe(
      "Gemini free tier limit, please wait about a minute and send again"
    );
  });
});
