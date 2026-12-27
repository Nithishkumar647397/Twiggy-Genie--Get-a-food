import type { AuthenticatedUser } from "@/lib/auth";
import type { Allergen, Diet } from "@/lib/constants";
import { checkDishSafety } from "@/lib/policy";
import { extractTextFromMessage, type GateMessage } from "./yes-gate";

export interface SessionConstraints {
  /** Strictest combination of profile diet and any diet stated in chat. */
  diet: Diet;
  /** Union of profile allergens and any allergens stated in chat. */
  allergens: Allergen[];
  /** Hard budget cap stated in chat (overrides profile default). Null if none stated in chat. */
  chatMaxBudget: number | null;
  /** Profile budget used only as a default warning threshold when no chat budget is stated. */
  profileBudget: number | null;
  /** True when user stated constraints in chat stricter than or overriding profile. */
  hasChatDiet: boolean;
  hasChatAllergens: boolean;
  hasChatBudget: boolean;
}

const DIET_STRICTNESS: Record<Diet, number> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

function stricterDiet(a: Diet, b: Diet): Diet {
  return DIET_STRICTNESS[b] > DIET_STRICTNESS[a] ? b : a;
}

function normalizeDiet(value: string): Diet {
  if (value === "jain" || value === "veg" || value === "eggetarian" || value === "nonveg") {
    return value;
  }
  return "veg";
}

const ALLERGEN_PATTERNS: Array<{ allergen: Allergen; term: string }> = [
  { allergen: "peanut", term: "peanuts?|groundnuts?" },
  {
    allergen: "tree_nut",
    term: "tree[\\s_-]?nuts?|almonds?|cashews?|walnuts?|pistachios?|hazelnuts?|pecans?",
  },
  { allergen: "dairy", term: "dairy|milk|lactose" },
  { allergen: "gluten", term: "gluten|wheat" },
  { allergen: "soy", term: "soy|soya" },
  { allergen: "shellfish", term: "shellfish|prawns?|shrimp|crab|lobster" },
  { allergen: "egg", term: "eggs?" },
];

function extractChatDiets(text: string): Diet[] {
  // Remove "non-veg" / "nonveg" phrases so they don't falsely match "veg".
  const cleaned = text.toLowerCase().replace(/\bnon[\s-]?veg(?:etarian)?\b/g, " ");
  const found: Diet[] = [];

  if (/\bjain\b/.test(cleaned)) {
    found.push("jain");
  }
  if (/\b(?:vegetarian|pure\s+veg|strictly\s+veg|veg\s+only|only\s+veg|i\s+am\s+veg|i'?m\s+veg)\b/.test(cleaned)) {
    found.push("veg");
  }
  if (/\b(?:eggetarian|egg[\s-]?only)\b/.test(cleaned)) {
    found.push("eggetarian");
  }
  return found;
}

function extractChatAllergens(text: string): Allergen[] {
  const lower = text.toLowerCase();
  const found = new Set<Allergen>();

  for (const { allergen, term } of ALLERGEN_PATTERNS) {
    const avoidanceRegex = new RegExp(
      `\\b(?:no|without|free\\s+of|avoid(?:ing)?|allergic\\s+to|allergy\\s+to|intolerant\\s+to|don'?t\\s+eat|do\\s+not\\s+eat|can'?t\\s+(?:eat|have)|cannot\\s+(?:eat|have)|exclude|skip|hold\\s+the)\\s+(?:any\\s+|all\\s+)?(?:${term})\\b`,
      "i"
    );
    const freeSuffixRegex = new RegExp(`\\b(?:${term})[\\s-]+free\\b`, "i");
    if (avoidanceRegex.test(lower) || freeSuffixRegex.test(lower)) {
      found.add(allergen);
    }
  }

  return Array.from(found);
}

function extractChatBudgets(text: string): number[] {
  const budgets: number[] = [];
  const patterns = [
    /\b(?:under|below|less\s+than|within|max(?:imum)?|budget(?:\s+of|\s+is|\s*:)?|at\s+most|up\s+to|not\s+more\s+than|no\s+more\s+than)\s*(?:rs\.?|inr|₹)?\s*(\d{2,6})(?!\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours|km|g|kg|ml|l|%)\b)/gi,
    /(?:rs\.?|inr|₹)\s*(\d{2,6})\s*(?:or\s+less|max|limit|budget)\b/gi,
  ];

  for (const regex of patterns) {
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const value = Number(match[1]);
      if (Number.isInteger(value) && value > 0 && value <= 100000) {
        budgets.push(value);
      }
    }
  }
  return budgets;
}

/**
 * Extracts session constraints from all user messages in the conversation and combines
 * them with the user's profile. Chat constraints can only make diet/allergens stricter.
 * A budget stated in chat becomes the hard cap (winning over profile budget, which is
 * otherwise a soft warning default).
 */
export function deriveSessionConstraints(
  profile: Pick<AuthenticatedUser, "diet" | "allergens" | "budget">,
  messages: GateMessage[]
): SessionConstraints {
  let effectiveDiet: Diet = normalizeDiet(profile.diet);
  const allergenSet = new Set<Allergen>(
    profile.allergens.map((a) => a.toLowerCase() as Allergen)
  );

  let hasChatDiet = false;
  let hasChatAllergens = false;
  const chatBudgets: number[] = [];

  for (const msg of messages) {
    if (msg.role !== "user") continue;
    const text = extractTextFromMessage(msg);
    if (!text) continue;

    for (const d of extractChatDiets(text)) {
      hasChatDiet = true;
      effectiveDiet = stricterDiet(effectiveDiet, d);
    }

    for (const a of extractChatAllergens(text)) {
      hasChatAllergens = true;
      allergenSet.add(a);
    }

    for (const b of extractChatBudgets(text)) {
      chatBudgets.push(b);
    }
  }

  const chatMaxBudget = chatBudgets.length > 0 ? Math.min(...chatBudgets) : null;

  return {
    diet: effectiveDiet,
    allergens: Array.from(allergenSet),
    chatMaxBudget,
    profileBudget: profile.budget ?? null,
    hasChatDiet,
    hasChatAllergens,
    hasChatBudget: chatMaxBudget !== null,
  };
}

/** Applies stricter session diet and allergen union onto an AuthenticatedUser object. */
export function applyConstraintsToUser(
  user: AuthenticatedUser,
  constraints: SessionConstraints
): AuthenticatedUser {
  return {
    ...user,
    diet: constraints.diet,
    allergens: constraints.allergens,
  };
}

/** Checks a single dish against combined profile + session constraints. */
export function checkDishAgainstSession(
  dish: { id?: string; name?: string; vegType: string; jainFriendly: boolean; allergens: string[] },
  constraints: SessionConstraints
) {
  return checkDishSafety(dish, {
    diet: constraints.diet,
    allergens: constraints.allergens,
  });
}

export type BudgetCheckResult =
  | { ok: true; warning: string | null }
  | { ok: false; code: "BUDGET_EXCEEDED"; message: string; projected_total: number; max_budget: number };

/**
 * Checks a projected total against session budget rules:
 * - Chat-stated budget (chatMaxBudget): HARD BLOCK if projectedTotal > chatMaxBudget.
 * - Profile budget (profileBudget, when no chat budget): SOFT WARNING only.
 */
export function checkBudget(
  projectedTotal: number,
  constraints: SessionConstraints,
  actionLabel = "This order"
): BudgetCheckResult {
  if (constraints.chatMaxBudget !== null && projectedTotal > constraints.chatMaxBudget) {
    return {
      ok: false,
      code: "BUDGET_EXCEEDED",
      projected_total: projectedTotal,
      max_budget: constraints.chatMaxBudget,
      message: `${actionLabel} would bring the total to ₹${projectedTotal}, which exceeds your stated budget of ₹${constraints.chatMaxBudget}. I did not add/place it — would you like to keep the order under ₹${constraints.chatMaxBudget} or raise your budget?`,
    };
  }

  if (
    constraints.chatMaxBudget === null &&
    constraints.profileBudget !== null &&
    projectedTotal > constraints.profileBudget
  ) {
    return {
      ok: true,
      warning: `Heads up: the total is ₹${projectedTotal}, which exceeds your default profile budget of ₹${constraints.profileBudget}.`,
    };
  }

  return { ok: true, warning: null };
}

/** Merges an explicit caller max_price with the session chatMaxBudget (takes stricter). */
export function applyMaxPriceFilter(
  requestedMaxPrice: unknown,
  constraints: SessionConstraints
): number | undefined {
  const req =
    typeof requestedMaxPrice === "number" && Number.isFinite(requestedMaxPrice)
      ? requestedMaxPrice
      : undefined;
  if (constraints.chatMaxBudget === null) return req;
  if (req === undefined) return constraints.chatMaxBudget;
  return Math.min(req, constraints.chatMaxBudget);
}
