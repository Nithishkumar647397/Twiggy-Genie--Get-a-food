import { EXTRA_CONFIRM_THRESHOLD_INR } from "@/lib/constants";

export interface PreviewWarningInput {
  isError?: unknown;
  total?: unknown;
  requires_high_value_confirmation?: unknown;
}

/**
 * Builds a deterministic server-authored warning whenever a preview_order total
 * exceeds ₹2,000 or the user's default profile budget. Never relies on the LLM
 * to remember to state the total, limit, or confirmation question.
 */
export function buildPreviewWarningText(
  previews: PreviewWarningInput[],
  profileBudget: number | null | undefined
): string | null {
  const validTotals = previews
    .filter((p) => p && p.isError !== true && typeof p.total === "number" && Number.isFinite(p.total))
    .map((p) => ({
      total: p.total as number,
      highValue: p.requires_high_value_confirmation === true || (p.total as number) > EXTRA_CONFIRM_THRESHOLD_INR,
    }));

  if (validTotals.length === 0) return null;

  const latest = validTotals[validTotals.length - 1];
  const overProfile =
    typeof profileBudget === "number" && profileBudget > 0 && latest.total > profileBudget;

  const formattedTotal = latest.total.toLocaleString("en-IN");

  if (latest.highValue && overProfile) {
    const formattedBudget = profileBudget.toLocaleString("en-IN");
    return (
      `⚠️ High-value & budget warning: this preview total is ₹${formattedTotal}, which is above the ₹2,000 limit ` +
      `and above your profile budget of ₹${formattedBudget}. ` +
      `Please confirm — do you want to place this order? (Orders above ₹2,000 require two explicit confirmations.)`
    );
  }

  if (latest.highValue) {
    return (
      `⚠️ High-value order warning: this preview total is ₹${formattedTotal}, which is above the ₹2,000 limit. ` +
      `Please confirm — do you want to place this order? (Orders above ₹2,000 require two explicit confirmations.)`
    );
  }

  if (overProfile) {
    const formattedBudget = profileBudget.toLocaleString("en-IN");
    return (
      `⚠️ Budget warning: this preview total is ₹${formattedTotal}, which is above your profile budget of ₹${formattedBudget}. ` +
      `Please confirm — do you want to proceed with this order?`
    );
  }

  return null;
}
