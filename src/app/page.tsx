import Link from "next/link";

export default function HomePage() {
  return (
    <>
      <section className="hero">
        <div className="hero-eyebrow">Safe food-ordering assistant</div>
        <h1>Order what you love without risking your rules.</h1>
        <p className="hero-lead">
          Genie searches open restaurants in your city, enforces your diet and allergen limits,
          builds your cart, and waits for your explicit yes before placing any order.
        </p>
        <div className="hero-actions">
          <Link href="/chat" className="btn btn-lg">
            Start ordering
          </Link>
          <Link href="/signup" className="btn btn-secondary btn-lg">
            Sign up
          </Link>
        </div>
      </section>

      <section className="features-grid" aria-label="Key features">
        <article className="feature-card">
          <div className="feature-icon" aria-hidden="true">
            ✓
          </div>
          <h2>Allergy-safe by default</h2>
          <p>
            Profile diet rules, blocked allergens, and closed-restaurant checks are enforced on
            every search, menu lookup, cart edit, and order.
          </p>
        </article>

        <article className="feature-card">
          <div className="feature-icon" aria-hidden="true">
            ₹
          </div>
          <h2>Confirms before ordering</h2>
          <p>
            Every order starts with a preview showing items, total, address, and ETA. Orders above
            ₹2,000 ask for a second explicit confirmation.
          </p>
        </article>

        <article className="feature-card">
          <div className="feature-icon" aria-hidden="true">
            ⇄
          </div>
          <h2>Works over MCP</h2>
          <p>
            Connect remote clients to the stateless Streamable HTTP MCP endpoint at{" "}
            <code>/mcp</code> with per-user bearer tokens using the same ordering tools.
          </p>
        </article>
      </section>
    </>
  );
}
