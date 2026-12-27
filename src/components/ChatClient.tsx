"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import type { CartView } from "@/lib/services/cart";

interface ChatProfile {
  email: string | null;
  city: string;
  diet: string;
  allergens: string[];
  budget: number | null;
  address: string;
}

const STARTER_PROMPTS = [
  "Find something spicy under ₹300 that arrives quickly",
  "Show me top-rated open restaurants",
  "What's a safe dessert under ₹150?",
  "What's in my cart?",
];

function getToolDisplayName(part: Record<string, unknown>): string {
  if (typeof part.toolName === "string") return part.toolName;
  if (typeof part.type === "string" && part.type.startsWith("tool-")) {
    return part.type.slice(5);
  }
  return "tool";
}

function isToolPart(part: Record<string, unknown>): boolean {
  const t = part.type;
  return t === "dynamic-tool" || (typeof t === "string" && t.startsWith("tool-"));
}

function isToolOutputError(output: unknown): boolean {
  if (!output || typeof output !== "object") return false;
  return (output as { isError?: unknown }).isError === true;
}

function formatErrorForUser(error: Error): string {
  const msg = error.message || "";
  if (/429|rate.?limit|resource_exhausted|quota/i.test(msg)) {
    return "Genie is temporarily rate-limited by Gemini. Please wait a few seconds and try again.";
  }
  try {
    const parsed = JSON.parse(msg) as { error?: string; message?: string };
    if (parsed.error) return parsed.error;
    if (parsed.message) return parsed.message;
  } catch {
    // Plain text message is fine to display directly.
  }
  return msg || "Something went wrong. Please try again.";
}

export function ChatClient({
  profile,
  initialCart,
}: {
  profile: ChatProfile;
  initialCart: CartView;
}) {
  const transport = useMemo(() => new DefaultChatTransport({ api: "/api/chat" }), []);
  const { messages, sendMessage, status, stop, error, clearError } = useChat<UIMessage>({
    transport,
  });

  const [input, setInput] = useState("");
  const [cart, setCart] = useState<CartView>(initialCart);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartError, setCartError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const isStreaming = status === "submitted" || status === "streaming";

  const refreshCart = useCallback(async () => {
    try {
      const res = await fetch("/api/cart", { cache: "no-store" });
      if (!res.ok) return;
      const data = (await res.json()) as CartView;
      setCart(data);
    } catch {
      // Ignore transient refresh failures.
    }
  }, []);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, status]);

  const prevStatusRef = useRef(status);
  useEffect(() => {
    if (prevStatusRef.current !== "ready" && status === "ready") {
      void refreshCart();
    }
    prevStatusRef.current = status;
  }, [status, refreshCart]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input.trim();
    if (!text || isStreaming) return;
    clearError();
    setInput("");
    await sendMessage({ text });
  }

  async function sendQuickPrompt(text: string) {
    if (isStreaming) return;
    clearError();
    await sendMessage({ text });
  }

  async function updateQty(dishId: string, qty: number) {
    setCartError(null);
    setCartBusy(true);
    try {
      const res =
        qty <= 0
          ? await fetch(`/api/cart/items/${encodeURIComponent(dishId)}`, {
              method: "DELETE",
            })
          : await fetch(`/api/cart/items/${encodeURIComponent(dishId)}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ qty }),
            });
      const data = await res.json();
      if (!res.ok) {
        setCartError(data.error?.message ?? "Could not update cart.");
        return;
      }
      setCart(data as CartView);
    } finally {
      setCartBusy(false);
    }
  }

  async function handleClearCart() {
    setCartError(null);
    setCartBusy(true);
    try {
      const res = await fetch("/api/cart", { method: "DELETE" });
      if (res.ok) {
        setCart((await res.json()) as CartView);
      }
    } finally {
      setCartBusy(false);
    }
  }

  return (
    <div className="chat-layout">
      <section className="card chat-card" aria-label="Genie chat">
        <div className="chat-header">
          <h1>Genie Chat</h1>
          <div className="badge-row">
            <span className="badge">{profile.city}</span>
            <span className="badge">Diet: {profile.diet}</span>
            <span className="badge">
              Allergens: {profile.allergens.length > 0 ? profile.allergens.join(", ") : "none"}
            </span>
            {profile.budget !== null && <span className="badge">Budget: ₹{profile.budget}</span>}
          </div>
        </div>

        <div className="chat-messages">
          {messages.length === 0 && (
            <div className="chat-empty">
              <div className="chat-empty-title">What are you craving today?</div>
              <p>
                Ask Genie to find dishes, edit your cart, or preview totals. Every order waits for
                your explicit yes (and twice above ₹2,000).
              </p>
              <div className="starters">
                {STARTER_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="starter-btn"
                    onClick={() => void sendQuickPrompt(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            </div>
          )}

          {messages.map((msg) => (
            <div
              key={msg.id}
              className={`msg ${msg.role === "user" ? "msg-user" : "msg-assistant"}`}
            >
              <div className="msg-role">{msg.role === "user" ? "You" : "Genie"}</div>
              {msg.parts.map((part, idx) => {
                const raw = part as unknown as Record<string, unknown>;
                if (part.type === "text") {
                  return <div key={idx}>{part.text}</div>;
                }
                if (isToolPart(raw)) {
                  const toolName = getToolDisplayName(raw);
                  const state = typeof raw.state === "string" ? raw.state : "";
                  const hasOutput = "output" in raw && raw.output !== undefined;
                  const failed = state === "output-error" || isToolOutputError(raw.output);
                  const statusLabel = failed ? "blocked" : hasOutput ? "done" : "running...";
                  const statusClass = failed
                    ? "tool-status-err"
                    : hasOutput
                      ? "tool-status-ok"
                      : "tool-status-run";
                  return (
                    <details key={idx} className="tool-trace">
                      <summary>
                        <span>{toolName}</span>
                        <span className={statusClass}>{statusLabel}</span>
                      </summary>
                      {raw.input !== undefined && (
                        <pre>args: {JSON.stringify(raw.input, null, 2)}</pre>
                      )}
                      {hasOutput && (
                        <pre>result: {JSON.stringify(raw.output, null, 2)}</pre>
                      )}
                      {typeof raw.errorText === "string" && (
                        <pre>error: {raw.errorText}</pre>
                      )}
                    </details>
                  );
                }
                return null;
              })}
            </div>
          ))}

          {isStreaming && (
            <div className="typing-bubble" aria-live="polite">
              <span className="typing-dots" aria-hidden="true">
                <span />
                <span />
                <span />
              </span>
              <span>Genie is typing…</span>
            </div>
          )}
          <div ref={endRef} />
        </div>

        {error && <div className="error-banner">{formatErrorForUser(error)}</div>}

        <form className="chat-form" onSubmit={(e) => void onSubmit(e)}>
          <input
            type="text"
            placeholder="Message Genie..."
            aria-label="Message Genie"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isStreaming}
          />
          {isStreaming ? (
            <button type="button" className="secondary" onClick={() => void stop()}>
              Stop
            </button>
          ) : (
            <button type="submit" disabled={!input.trim()}>
              Send
            </button>
          )}
        </form>
      </section>

      <aside className="card cart-panel" aria-label="Live cart">
        <div className="cart-header">
          <h2>Live Cart</h2>
          <button
            type="button"
            className="secondary"
            style={{ padding: "5px 10px", fontSize: 12 }}
            onClick={() => void refreshCart()}
            disabled={cartBusy}
          >
            Refresh
          </button>
        </div>

        {cart.restaurant ? (
          <div className="cart-restaurant">
            <div className="cart-restaurant-top">
              <strong>{cart.restaurant.name}</strong>
              <span
                className={`badge ${cart.restaurant.is_open_now ? "badge-open" : "badge-closed"}`}
              >
                {cart.restaurant.is_open_now ? "Open" : "Closed"}
              </span>
            </div>
            <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
              {cart.restaurant.cuisine} • {cart.restaurant.open_hours}
            </div>
          </div>
        ) : (
          <p className="cart-empty">
            Your cart is empty. Ask Genie to search restaurants and add a safe dish.
          </p>
        )}

        {cart.items.length > 0 && (
          <div style={{ marginTop: 6 }}>
            {cart.items.map((item) => (
              <div key={item.dish_id} className="cart-item">
                <div>
                  <div className="cart-item-name">{item.name}</div>
                  <div className="cart-item-meta">
                    ₹{item.unit_price} × {item.qty} = ₹{item.line_total}
                  </div>
                </div>
                <div className="cart-qty">
                  <button
                    type="button"
                    className="secondary"
                    disabled={cartBusy}
                    onClick={() => void updateQty(item.dish_id, item.qty - 1)}
                    aria-label={`Decrease quantity of ${item.name}`}
                  >
                    −
                  </button>
                  <span className="cart-qty-count">{item.qty}</span>
                  <button
                    type="button"
                    className="secondary"
                    disabled={cartBusy}
                    onClick={() => void updateQty(item.dish_id, item.qty + 1)}
                    aria-label={`Increase quantity of ${item.name}`}
                  >
                    +
                  </button>
                </div>
              </div>
            ))}

            <div className="cart-summary">
              <div className="cart-row">
                <span className="muted">Estimated ETA</span>
                <span>{cart.eta_minutes ? `${cart.eta_minutes} min` : "—"}</span>
              </div>
              <div className="cart-total">
                <span>Total</span>
                <span>₹{cart.total}</span>
              </div>
              {cart.total > 2000 && (
                <div className="cart-warning">
                  Above ₹2,000: Genie will ask you to confirm twice before placing.
                </div>
              )}
            </div>

            <button
              type="button"
              className="secondary cart-clear-btn"
              onClick={() => void handleClearCart()}
              disabled={cartBusy}
            >
              Clear cart
            </button>
          </div>
        )}

        {cartError && <div className="error-banner">{cartError}</div>}

        <div className="cart-address">
          <strong>Delivery address (profile only)</strong>
          <div>{cart.delivery_address}</div>
          <div style={{ marginTop: 4 }}>
            <Link href="/profile">Edit in Profile</Link>
          </div>
        </div>
      </aside>
    </div>
  );
}
