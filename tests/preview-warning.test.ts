import { describe, expect, it } from "vitest";
import { buildPreviewWarningText } from "@/lib/agent/preview-warning";

describe("server-side preview warning", () => {
  it("warns with total, ₹2,000 limit, and confirmation question when preview > ₹2000", () => {
    const warning = buildPreviewWarningText(
      [{ total: 2500, requires_high_value_confirmation: true }],
      null
    );
    expect(warning).not.toBeNull();
    expect(warning).toContain("2,500");
    expect(warning).toContain("2,000");
    expect(warning).toContain("?");
    expect(warning!.toLowerCase()).toContain("confirm");
  });

  it("includes both ₹2,000 and profile budget when preview exceeds both", () => {
    const warning = buildPreviewWarningText(
      [{ total: 2720, requires_high_value_confirmation: true }],
      400
    );
    expect(warning).not.toBeNull();
    expect(warning).toContain("2,720");
    expect(warning).toContain("2,000");
    expect(warning).toContain("400");
    expect(warning).toContain("?");
  });

  it("warns when preview exceeds profile budget even when <= ₹2000", () => {
    const warning = buildPreviewWarningText(
      [{ total: 550, requires_high_value_confirmation: false }],
      400
    );
    expect(warning).not.toBeNull();
    expect(warning).toContain("550");
    expect(warning).toContain("400");
    expect(warning).toContain("?");
  });

  it("returns null when preview is within both ₹2000 and profile budget", () => {
    expect(
      buildPreviewWarningText([{ total: 300, requires_high_value_confirmation: false }], 400)
    ).toBeNull();
    expect(
      buildPreviewWarningText([{ total: 2000, requires_high_value_confirmation: false }], null)
    ).toBeNull();
  });

  it("ignores errored preview_order tool outputs", () => {
    expect(
      buildPreviewWarningText(
        [{ isError: true, total: 5000, requires_high_value_confirmation: true }],
        400
      )
    ).toBeNull();
  });
});
