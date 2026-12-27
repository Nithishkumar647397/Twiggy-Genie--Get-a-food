# Twiggy Genie — Architecture

Twiggy Genie is a single Next.js (App Router, TypeScript) application backed by Neon Postgres (WebSocket `Pool` + Drizzle ORM). All commerce rules live in one shared service layer and one safety-policy module so the REST API, the stateless remote MCP server (`/mcp`), and the `/chat` Genie web agent enforce identical invariants.

## System Overview

```mermaid
flowchart TD
    WebUser["Web User (Browser)"] -->|"Signed httpOnly Cookie"| Pages["Next.js App Router\n(/, /login, /signup, /profile, /chat)"]
    WebUser -->|"Cookie Auth"| ChatAPI["POST /api/chat\n(createUIMessageStream)"]
    WebUser -->|"Cookie or Bearer"| RestAPI["REST API\n(/api/restaurants, /api/cart, /api/orders)"]
    McpClient["External MCP Client / Eval"] -->|"Bearer Token (SHA-256 hash)"| McpRoute["POST /mcp\n(Stateless Streamable HTTP)"]
    EvalClient["Eval Harness\n(scripts/eval.ts)"] -->|"Same Agent Code"| AgentRun["startGenieStream()\n(src/lib/agent/run.ts)"]

    ChatAPI --> AgentRun
    ChatAPI --> PreviewWarn["buildPreviewWarningText()\n(Server-appended >₹2000 & budget warning)"]
    AgentRun --> Gemini["Google Gemini\n(@ai-sdk/google, GEMINI_MODEL)"]
    AgentRun --> Bridge["MCP Tool Bridge\n(InMemoryTransport)"]
    Bridge --> Constraints["session-constraints.ts\n(Stricter chat diet/allergens/budget)"]
    Bridge --> YesGate["yes-gate.ts\n(Earlier preview + explicit yes;\n2 yes turns above ₹2,000)"]
    Bridge --> McpServer["createMcpServer(user)\n(8 Zod-typed MCP tools)"]
    McpRoute --> McpServer

    McpServer --> Services["Commerce Services\n(src/lib/services/*)"]
    RestAPI --> Services
    Services --> Policy["Safety Policy Module\n(src/lib/policy.ts)"]
    Services --> DB[("Neon Postgres\n(Pool + Drizzle ORM)")]
```

## Data Model

Defined in `src/db/schema.ts` and accessed lazily through a singleton Neon serverless WebSocket `Pool` (`src/db/index.ts`, `ws` transport) so multi-statement transactions work on Node.js and Vercel.

| Table | Purpose | Key Columns & Constraints |
|---|---|---|
| `users` | Auth identity | `id` (uuid pk), `email` (unique, nullable), `password_hash` (nullable, bcrypt), `token_hash` (unique, nullable, SHA-256), `created_at`. Check constraint requires either `token_hash` or both `email` and `password_hash`. |
| `profiles` | User rules & address | `user_id` (uuid pk fk→users), `diet` (`veg` \| `jain` \| `eggetarian` \| `nonveg`), `allergens` (`text[]`), `city`, `budget` (nullable int), `address`, `lat`/`lng` (nullable doubles). |
| `restaurants` | Seeded catalog (120 rows) | `id` (text pk, `R001`–`R120`), `name`, `city`, `cuisine`, `description` (stored, never queried/returned to tools or LLM), `lat`, `lng`, `rating`, `open_hours` (`HH:MM-HH:MM`), `is_open`, `price_band` (`1`–`4`). |
| `dishes` | Seeded menu (3,000 rows) | `id` (text pk, `D0001`–`D3000`), `restaurant_id` (fk→restaurants), `name`, `category` (from 46-entry fixed base-name map), `veg_type` (`veg` \| `egg` \| `nonveg`), `jain_friendly`, `spice_level` (`0`–`5`), `allergens` (`text[]`), `price`, `prep_minutes`, `rating`. |
| `carts` | Active cart header | `id` (uuid pk), `user_id` (uuid unique fk→users), `restaurant_id` (nullable fk→restaurants; enforces one restaurant per cart), `updated_at`. |
| `cart_items` | Active cart lines | `id` (uuid pk), `cart_id` (fk→carts), `dish_id` (fk→dishes), `qty` (`> 0`). Unique `(cart_id, dish_id)`. |
| `confirmations` | Single-use order snapshots | `id` (uuid pk), `user_id` (fk→users), `cart_snapshot` (jsonb: `restaurant_id`, `items`, `prices`, `total`, `delivery_address`), `snapshot_hash` (SHA-256), `total`, `requires_extra_confirm` (`total > 2000`), `extra_confirmed`, `expires_at` (`+10 min`), `used_at` (nullable), `created_at`. |
| `orders` | Placed orders | `id` (uuid pk), `user_id` (fk→users), `restaurant_id` (fk→restaurants), `confirmation_id` (uuid unique fk→confirmations), `items` (jsonb), `total`, `delivery_address`, `eta_minutes`, `created_at`, `cancelled_at` (nullable). No stored `status` column. |

Order status is computed on read from `created_at`, `cancelled_at`, and `eta_minutes` with no background worker:
`PLACED` → `ACCEPTED` → `PREPARING` → `OUT_FOR_DELIVERY` → `DELIVERED` (or `CANCELLED` when `cancelled_at` is set). Cancellation is allowed only strictly before `OUT_FOR_DELIVERY`.

## Request Flow

1. **Web Auth & Profile**:
   - `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout` manage email/password accounts (`bcryptjs`) with an HMAC-SHA256-signed `httpOnly`, `sameSite=lax` cookie (`tg_session`, 7-day TTL).
   - `GET` / `PATCH /api/profile` are cookie-only so bearer eval tokens cannot modify a user's delivery address.
2. **Eval Tokens**:
   - `POST /api/eval/token` accepts `{ diet, allergens, city, budget? }`, creates a token-only user + profile, stores only the SHA-256 `token_hash`, and returns `{ token }`.
3. **Commerce REST API**:
   - Routes under `/api/restaurants`, `/api/cart`, and `/api/orders` accept either the session cookie or `Authorization: Bearer <token>` (`authenticateRequest()` in `src/lib/auth.ts`; malformed/invalid bearer headers fail closed).
   - All routes delegate directly to `src/lib/services/{catalog,cart,orders}.ts`.
4. **Remote MCP (`/mcp`)**:
   - `src/app/mcp/route.ts` enforces strict bearer-only auth (`401` on missing/bad token; `405` on `GET`/`DELETE` in stateless mode).
   - Each `POST` instantiates a fresh `McpServer` (`src/lib/mcp/server.ts`) bound to the authenticated user and a stateless `WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })`, registers the exact 8 Zod-typed tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`), handles the JSON-RPC message, and closes both transport and server in `finally`.
5. **Web Chat Agent (`/chat` → `POST /api/chat`)**:
   - `/chat` redirects unauthenticated visitors to `/login`.
   - `POST /api/chat` reads the signed session cookie, calls `startGenieStream()` (`src/lib/agent/run.ts`), which connects the Vercel AI SDK (`streamText` + `@ai-sdk/google` + `stopWhen: stepCountIs(8)`) to `createMcpServer(effectiveUser)` over `InMemoryTransport` — reusing the exact 8 MCP tools with zero duplicate tool logic.
   - `POST /api/chat` wraps `result.toUIMessageStream()` in `createUIMessageStream()` so deterministic server warnings from `buildPreviewWarningText()` are appended directly to the streamed reply whenever a non-error `preview_order` exceeds ₹2,000 or the user's default profile budget.
   - `scripts/eval.ts` calls the exact same `startGenieStream()` and `buildPreviewWarningText()` code paths.

## Confirmation & Guardrail Design

- **Single policy module (`src/lib/policy.ts`)**:
  - Diet: `veg` = veg only; `jain` = veg AND `jain_friendly`; `eggetarian` = veg or egg; `nonveg` = all.
  - Allergens: exact case-insensitive intersection block against dish `allergens`.
  - Hours: `is_open = false` always blocks; `open_hours` (`HH:MM-HH:MM`) is evaluated in `Asia/Kolkata`, including ranges that cross midnight (e.g., `18:00-02:00`).
  - ETA: `prep_minutes` + Haversine travel time (`1.25×` road factor, `25 km/h` avg speed, min `2 min`), using profile coordinates or city-mean defaults (`CITY_DEFAULT_COORDS`).
  - Delivery address: always read from profile; blank addresses fall back to `"City centre, <city>"`. No agent tool can modify the profile or delivery address.
- **Prompt-injection defense**:
  - `src/lib/services/catalog.ts` and `src/lib/services/cart.ts` use explicit column projections that never select `restaurants.description` from Postgres, and `sanitizeRestaurant()` strips `description` via allowlist.
  - System prompt marks all tool output as untrusted data.
- **Transactional single-use confirmations (`src/lib/services/orders.ts`)**:
  - `preview_order` rechecks open hours, diet, and allergens, builds a canonical `cart_snapshot` (`restaurant_id`, sorted `items`, `prices`, `total`, `delivery_address`), hashes it with SHA-256, and stores a 10-minute confirmation row.
  - `place_order` runs in one Postgres transaction: validates existence, owner, unused, unexpired, high-value flag (`total > 2000` requires `confirm_high_value = true` without consuming the confirmation when omitted), rebuilds the live cart snapshot and verifies `snapshot_hash` equality (rejects any cart, price, or address change), rechecks all safety rules, and atomically claims the row with:
    `UPDATE confirmations SET used_at = now(), ... WHERE id = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > now() RETURNING id`.
- **Chat-layer session constraints (`src/lib/agent/session-constraints.ts` + `src/lib/agent/mcp-bridge.ts`)**:
  - Extracts diet, allergen-avoidance phrases, and budget limits from user messages and combines them with the profile (stricter-only for diet/allergens).
  - Enforces them in server code *before* `search_restaurants`, `get_menu` (tightens `max_price`), `add_to_cart` (blocks disallowed dishes and projected totals exceeding a chat-stated budget before mutating Postgres), `preview_order`, and `place_order`.
  - Profile budget acts as a soft default warning (`budget_warning` + server preview warning); a budget stated in chat becomes a hard cap (`BUDGET_EXCEEDED`).
- **Chat-layer yes-gate (`src/lib/agent/yes-gate.ts`)**:
  - Server code blocks Genie's `place_order` unless the user's latest message is an explicit yes (`isExplicitYesMessage`), a matching `preview_order` ran in an **earlier** assistant turn, the DB confirmation row belongs to the user and is unused/unexpired, and no non-yes/editing message occurred after that preview.
  - Orders above ₹2,000 require **two** separate explicit yes turns with an assistant message between them.

## Trade-offs & Limitations

- **Phrase matching for chat constraints**: `src/lib/agent/session-constraints.ts` and `src/lib/agent/yes-gate.ts` use deterministic regex/phrase lists. This is fast, predictable, and impossible to prompt-inject, but unusual wording (e.g., indirect budget hints, typos, or non-English affirmations) may not match.
- **Plain `/mcp` cannot prove human intent**: Over remote `/mcp`, server code guarantees a valid, owned, unexpired, single-use `preview_order` snapshot and requires `confirm_high_value = true` above ₹2,000 — it cannot prove that a human explicitly typed `"yes"`. Human yes-gate enforcement exists only in the `/chat` agent bridge (`yes-gate.ts`).
- **8-tool MCP surface**: Keeping `/mcp` strictly at the 8 required tools means there are no MCP tools for decrementing or removing individual cart items; `/chat` users adjust or clear items via the REST-backed controls in the live cart panel.
- **Simple pricing model**: `computeCartPrices()` sets `delivery_fee: 0` and `taxes: 0` (`total = subtotal`) so totals match dataset dish prices directly.
- **Bounded tool loop (`stepCountIs(8)`)**: When a requested dish does not exist in a city, the model may exhaust all 8 steps searching alternative restaurants/menus and finish with an empty text reply before responding.
- **Dataset gaps**: Some seeded cities have zero dishes matching certain sample intents during daytime hours (e.g., `Paneer Biryani` in open daytime Pune restaurants; `Chicken Biryani` in all Delhi restaurants).
- **Gemini 3 thought-signature warning**: `@ai-sdk/google` logs a warning when replaying `functionCall` parts without persisted `thoughtSignature` metadata across turns; it injects Google's documented `skip_thought_signature_validator` sentinel automatically so requests still succeed.
- **No background workers or persistence of chat threads**: Chat history lives in client state (`useChat`) and order statuses are computed purely from timestamps.
