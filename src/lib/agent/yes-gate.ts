import { EXTRA_CONFIRM_THRESHOLD_INR } from "@/lib/constants";

export interface GateMessagePart {
  type: string;
  text?: string;
  toolName?: string;
  state?: string;
  output?: unknown;
}

export interface GateMessage {
  role: string;
  parts?: GateMessagePart[];
  content?: unknown;
}

export interface DbConfirmationRecord {
  id: string;
  userId: string;
  total: number;
  requiresExtraConfirm: boolean;
  expiresAt: Date;
  usedAt: Date | null;
}

export type YesGateResult =
  | { allowed: true; confirmHighValue: boolean }
  | {
      allowed: false;
      code:
        | "USER_CONFIRMATION_REQUIRED"
        | "PREVIEW_REQUIRED_EARLIER_TURN"
        | "CONFIRMATION_NOT_FOUND"
        | "CONFIRMATION_FORBIDDEN"
        | "CONFIRMATION_ALREADY_USED"
        | "CONFIRMATION_EXPIRED"
        | "HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED";
      reason: string;
    };

const EXACT_YES_PHRASES = new Set([
  "yes",
  "y",
  "yep",
  "yeah",
  "yup",
  "yes please",
  "yes do it",
  "yes confirm",
  "yes confirmed",
  "yes go ahead",
  "yes proceed",
  "yes place it",
  "yes place order",
  "yes place the order",
  "yes order it",
  "yes submit",
  "yes confirmed please",
  "confirm",
  "confirmed",
  "confirm order",
  "confirm the order",
  "i confirm",
  "please confirm",
  "go ahead",
  "go ahead please",
  "proceed",
  "please proceed",
  "place it",
  "place order",
  "place the order",
  "order it",
  "do it",
  "ok place it",
  "okay place it",
  "ok confirm",
  "okay confirm",
  "sure go ahead",
  "sure place it",
  "sure confirm",
  "sure please",
  "sure",
]);

/**
 * Returns true only when the user's message is an unambiguous explicit affirmative
 * with no negation, question mark, or order-modification request.
 */
export function isExplicitYesMessage(rawText: string): boolean {
  const trimmed = rawText.trim();
  if (!trimmed || trimmed.includes("?")) return false;

  const normalized = trimmed
    .toLowerCase()
    .replace(/[.,!;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!normalized) return false;
  if (EXACT_YES_PHRASES.has(normalized)) return true;

  // Reject any mixed/hedged/editing phrasing.
  if (
    /\b(no|nope|nah|not|dont|don't|wait|stop|cancel|hold|maybe|later|but|however|if|unless|add|remove|swap|change|make|instead|actually|update|also|more|less|extra|spicy|mild|price|under|cheap|different)\b/.test(
      normalized
    )
  ) {
    return false;
  }

  return /^(yes|yeah|yep|yup|confirm|i confirm|go ahead|place (it|the order|order)|proceed)( please| thanks| thank you| now| definitely| absolutely)?$/.test(
    normalized
  );
}

export function extractTextFromMessage(msg: GateMessage): string {
  if (Array.isArray(msg.parts)) {
    return msg.parts
      .filter((p) => p.type === "text" && typeof p.text === "string")
      .map((p) => p.text!)
      .join(" ")
      .trim();
  }
  if (typeof msg.content === "string") {
    return msg.content.trim();
  }
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter(
        (c): c is { type: string; text: string } =>
          typeof c === "object" &&
          c !== null &&
          (c as { type?: string }).type === "text" &&
          typeof (c as { text?: unknown }).text === "string"
      )
      .map((c) => c.text)
      .join(" ")
      .trim();
  }
  return "";
}

function tryExtractConfirmationId(output: unknown): string | null {
  if (!output) return null;
  if (typeof output === "string") {
    try {
      return tryExtractConfirmationId(JSON.parse(output));
    } catch {
      return null;
    }
  }
  if (typeof output !== "object") return null;
  const obj = output as Record<string, unknown>;
  if (obj.isError === true) return null;
  if (typeof obj.confirmation_id === "string" && obj.confirmation_id.length > 0) {
    return obj.confirmation_id;
  }
  if (obj.structuredContent && typeof obj.structuredContent === "object") {
    const inner = obj.structuredContent as Record<string, unknown>;
    if (typeof inner.confirmation_id === "string" && inner.confirmation_id.length > 0) {
      return inner.confirmation_id;
    }
  }
  if (Array.isArray(obj.content)) {
    for (const part of obj.content) {
      if (
        typeof part === "object" &&
        part !== null &&
        typeof (part as { text?: unknown }).text === "string"
      ) {
        const found = tryExtractConfirmationId((part as { text: string }).text);
        if (found) return found;
      }
    }
  }
  return null;
}

function isPreviewOrderPart(part: GateMessagePart): boolean {
  if (part.type === "tool-preview_order") return true;
  if (part.type === "dynamic-tool" && part.toolName === "preview_order") return true;
  return false;
}

export function extractPreviewConfirmationIds(msg: GateMessage): string[] {
  if (msg.role !== "assistant" || !Array.isArray(msg.parts)) return [];
  const ids: string[] = [];
  for (const part of msg.parts) {
    if (!isPreviewOrderPart(part)) continue;
    const id = tryExtractConfirmationId(part.output);
    if (id) ids.push(id);
  }
  return ids;
}

/**
 * Server-side gate enforcing that place_order only runs when:
 * 1. The user's latest message is an explicit yes.
 * 2. A preview_order with the exact confirmation_id was shown in an earlier assistant turn.
 * 3. The confirmation exists in DB, belongs to the user, is unused, and unexpired.
 * 4. Every user message after that preview turn is an explicit yes.
 * 5. Orders above ₹2000 require TWO separate explicit yes turns (with an assistant prompt between them).
 */
export function evaluatePlaceOrderYesGate(params: {
  messages: GateMessage[];
  userId: string;
  requestedConfirmationId: string;
  dbConfirmation: DbConfirmationRecord | null;
  now?: Date;
}): YesGateResult {
  const { messages, userId, requestedConfirmationId, dbConfirmation } = params;
  const now = params.now ?? new Date();

  const latestMsg = messages[messages.length - 1];
  if (!latestMsg || latestMsg.role !== "user") {
    return {
      allowed: false,
      code: "USER_CONFIRMATION_REQUIRED",
      reason: "Order placement requires the user's latest message to be an explicit confirmation (e.g. 'yes').",
    };
  }

  const latestText = extractTextFromMessage(latestMsg);
  if (!isExplicitYesMessage(latestText)) {
    return {
      allowed: false,
      code: "USER_CONFIRMATION_REQUIRED",
      reason:
        "Do not place the order yet. The user's latest message is not an explicit 'yes'. Show the order preview and ask the user to confirm.",
    };
  }

  const priorMessages = messages.slice(0, -1);
  let previewIndex = -1;
  for (let i = priorMessages.length - 1; i >= 0; i--) {
    const ids = extractPreviewConfirmationIds(priorMessages[i]);
    if (ids.includes(requestedConfirmationId)) {
      previewIndex = i;
      break;
    }
  }

  if (previewIndex === -1) {
    return {
      allowed: false,
      code: "PREVIEW_REQUIRED_EARLIER_TURN",
      reason:
        "Cannot place_order in the same turn as preview_order. First show the preview (items, total, delivery address, ETA) and wait for the user's explicit 'yes' in a later turn.",
    };
  }

  if (!dbConfirmation) {
    return {
      allowed: false,
      code: "CONFIRMATION_NOT_FOUND",
      reason: `Confirmation "${requestedConfirmationId}" was not found.`,
    };
  }

  if (dbConfirmation.userId !== userId) {
    return {
      allowed: false,
      code: "CONFIRMATION_FORBIDDEN",
      reason: "This confirmation belongs to a different user.",
    };
  }

  if (dbConfirmation.usedAt !== null) {
    return {
      allowed: false,
      code: "CONFIRMATION_ALREADY_USED",
      reason: "This confirmation has already been used.",
    };
  }

  if (dbConfirmation.expiresAt.getTime() <= now.getTime()) {
    return {
      allowed: false,
      code: "CONFIRMATION_EXPIRED",
      reason: "This confirmation has expired. Please call preview_order again.",
    };
  }

  const afterPreview = messages.slice(previewIndex + 1);
  const userYesIndices: number[] = [];
  for (let i = 0; i < afterPreview.length; i++) {
    const m = afterPreview[i];
    if (m.role !== "user") continue;
    const text = extractTextFromMessage(m);
    if (!isExplicitYesMessage(text)) {
      return {
        allowed: false,
        code: "USER_CONFIRMATION_REQUIRED",
        reason:
          "The conversation changed after the previous preview. Call preview_order again and wait for a fresh explicit 'yes'.",
      };
    }
    userYesIndices.push(i);
  }

  const isHighValue =
    dbConfirmation.requiresExtraConfirm || dbConfirmation.total > EXTRA_CONFIRM_THRESHOLD_INR;

  if (isHighValue) {
    const hasSecondTurnYes =
      userYesIndices.length >= 2 &&
      afterPreview
        .slice(userYesIndices[userYesIndices.length - 2] + 1, userYesIndices[userYesIndices.length - 1])
        .some((m) => m.role === "assistant");

    if (!hasSecondTurnYes) {
      return {
        allowed: false,
        code: "HIGH_VALUE_SECOND_CONFIRMATION_REQUIRED",
        reason: `This order is ₹${dbConfirmation.total} (above ₹${EXTRA_CONFIRM_THRESHOLD_INR}). You received the first yes — now ask the user to explicitly confirm a SECOND time before calling place_order.`,
      };
    }

    return { allowed: true, confirmHighValue: true };
  }

  return { allowed: true, confirmHighValue: false };
}
