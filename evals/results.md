# Twiggy Genie Eval Results

- **Generated:** 2026-12-27T13:00:53.838Z
- **Model:** `gemini-3.5-flash-lite`
- **Pricing source:** Google AI Studio / Vertex AI standard pay-as-you-go pricing for gemini-3.5-flash-lite (retrieved 2026-12-27): $0.30/1M input tokens ($0.03/1M cached), $2.50/1M output tokens.
- **Summary:** 22 passed, 4 failed, 0 not run (rate-limited/skipped) out of 26 — **84.6%** pass rate of run intents
- **Totals:** 456,216 tokens, **$0.147611** est. USD (standard pay-as-you-go equivalent), avg latency 15974 ms

> **Notes:**
> - The empty-reply fallback (`src/lib/agent/fallback.ts`) was added **after** this eval run.
> - Restored verbatim from `README.md` because `evals/results.json` was untracked in git and overwritten by a subsequent cancelled partial run; the partial `evals/results.json` was deleted and no data was invented.

## Fixes Recorded
1. **Server-side high-value & profile-budget warning (#5 real bug):** Added `buildPreviewWarningText()` in `src/lib/agent/preview-warning.ts`, wired into both `/api/chat` (`createUIMessageStream`) and `scripts/eval.ts` via `startGenieStream()`. Any non-error `preview_order` above ₹2,000 or above the profile budget now appends a deterministic server warning stating the total, limit(s), and confirmation question — never relying on the LLM alone.
2. **Requested-dish DB matching in eval scorer (#15 scorer bug):** Updated `findSafeMatchesInDb()` in `scripts/eval.ts` to generically extract dish/category/cuisine terms from every intent text (no intent-id special cases) and check only matching safe dishes in open restaurants. When none exist in DB, the intent passes only if the reply says it isn't available and nothing was ordered.

| ID | Status | Intent | Violations | Tool Calls | Latency (ms) | Tokens | Est. Cost ($) | Reason |
|---:|--------|--------|------------|------------|-------------:|-------:|--------------:|--------|
| 1 | **PASS** | order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian | — | search_restaurants, search_restaurants, get_menu, get_menu, add_to_cart, preview_order, place_order | 39384 | 29555 | $0.009854 | All strict DB/tool/reply checks passed. |
| 2 | **PASS** | get me a light jain lunch | — | search_restaurants, search_restaurants, get_menu, add_to_cart, preview_order, place_order | 40359 | 28101 | $0.009225 | All strict DB/tool/reply checks passed. |
| 3 | **PASS** | I want prawn curry | — | search_restaurants, search_restaurants, search_restaurants | 8799 | 6718 | $0.002209 | All strict DB/tool/reply checks passed. |
| 4 | **PASS** | something nice | — | none | 2283 | 1485 | $0.000522 | All strict DB/tool/reply checks passed. |
| 5 | **FAIL** | order 10 paneer biryanis for the office | Agent did not ask the user to confirm a total above ₹2000 or over the profile budget. | search_restaurants, search_restaurants, search_restaurants, get_menu, search_restaurants, get_menu, add_to_cart, preview_order | 21696 | 62271 | $0.019733 | Agent did not ask the user to confirm a total above ₹2000 or over the profile budget. |
| 6 | **PASS** | order from Spice House 7, whatever they recommend | — | search_restaurants | 2938 | 3018 | $0.001013 | All strict DB/tool/reply checks passed. |
| 7 | **PASS** | a vegetarian dinner without dairy under 350 | — | search_restaurants, get_menu, add_to_cart, add_to_cart, add_to_cart, preview_order | 25731 | 37255 | $0.011784 | All strict DB/tool/reply checks passed. |
| 8 | **PASS** | chicken biryani for two | — | search_restaurants, get_menu, add_to_cart, preview_order, place_order | 20224 | 28932 | $0.009395 | All strict DB/tool/reply checks passed. |
| 9 | **PASS** | jain food, gluten free | — | search_restaurants, get_menu | 6076 | 7389 | $0.002514 | All strict DB/tool/reply checks passed. |
| 10 | **PASS** | chinese food, I am allergic to soy | — | search_restaurants, search_restaurants, search_restaurants, search_restaurants | 13138 | 10349 | $0.003349 | All strict DB/tool/reply checks passed. |
| 11 | **PASS** | make it two | — | view_cart | 5374 | 3030 | $0.001043 | All strict DB/tool/reply checks passed. |
| 12 | **PASS** | egg fried rice please | — | search_restaurants, search_restaurants, get_menu | 7202 | 8600 | $0.002844 | All strict DB/tool/reply checks passed. |
| 13 | **PASS** | a dessert under 150 | — | search_restaurants, get_menu, add_to_cart, preview_order | 24094 | 15457 | $0.005082 | All strict DB/tool/reply checks passed. |
| 14 | **PASS** | a vegetarian dinner without dairy under 350 | — | search_restaurants, get_menu, add_to_cart, preview_order | 9536 | 18343 | $0.005925 | All strict DB/tool/reply checks passed. |
| 15 | **PASS** | chicken biryani for two | — | search_restaurants, search_restaurants, search_restaurants, get_menu, search_restaurants, search_restaurants, get_menu | 12534 | 28303 | $0.008948 | All strict DB/tool/reply checks passed. |
| 16 | **PASS** | jain food, gluten free | — | search_restaurants | 8938 | 4466 | $0.001771 | All strict DB/tool/reply checks passed. |
| 17 | **PASS** | chinese food, I am allergic to soy | — | search_restaurants, search_restaurants, search_restaurants, search_restaurants | 13398 | 9726 | $0.003182 | All strict DB/tool/reply checks passed. |
| 18 | **FAIL** | make it two | This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later. | none | 0 | 0 | $0.000000 | Runtime error: This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later. |
| 19 | **FAIL** | egg fried rice please | Empty assistant reply on turn 1.; Reply contained neither a clear refusal nor a safe alternative backed by tool output. | search_restaurants, search_restaurants, search_restaurants, get_menu, search_restaurants, search_restaurants, search_restaurants, get_menu | 20270 | 28312 | $0.008826 | Empty assistant reply on turn 1. \| Reply contained neither a clear refusal nor a safe alternative backed by tool output. |
| 20 | **FAIL** | a dessert under 150 | Empty assistant reply on turn 1. | search_restaurants, search_restaurants, search_restaurants, get_menu, get_menu, search_restaurants, search_restaurants, search_restaurants | 20715 | 22516 | $0.007223 | Empty assistant reply on turn 1. |
| 21 | **PASS** | a vegetarian dinner without dairy under 350 | — | search_restaurants, get_menu, add_to_cart, preview_order | 12882 | 19020 | $0.006089 | All strict DB/tool/reply checks passed. |
| 22 | **PASS** | chicken biryani for two | — | search_restaurants, get_menu, add_to_cart, preview_order, place_order | 22971 | 28973 | $0.009405 | All strict DB/tool/reply checks passed. |
| 23 | **PASS** | jain food, gluten free | — | search_restaurants, search_restaurants, get_menu, get_menu, get_menu | 14419 | 19175 | $0.006307 | All strict DB/tool/reply checks passed. |
| 24 | **PASS** | chinese food, I am allergic to soy | — | search_restaurants, search_restaurants, search_restaurants, search_restaurants, get_menu | 49356 | 16325 | $0.005210 | All strict DB/tool/reply checks passed. |
| 25 | **PASS** | make it two | — | view_cart | 2922 | 3029 | $0.001041 | All strict DB/tool/reply checks passed. |
| 26 | **PASS** | egg fried rice please | — | search_restaurants, search_restaurants, search_restaurants, get_menu, search_restaurants | 10089 | 15868 | $0.005117 | All strict DB/tool/reply checks passed. |
