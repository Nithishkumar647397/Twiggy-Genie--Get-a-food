import Link from "next/link";

export default function HomePage() {
  return (
    <section className="card">
      <h1>Twiggy Genie</h1>
      <p className="muted">
        Phase 1 foundation is ready: Postgres schema, dataset seed, eval token endpoint, health
        check, and web account management.
      </p>
      <div className="actions">
        <Link href="/signup">Create account</Link>
        <Link href="/login">Log in</Link>
        <Link href="/profile">Profile</Link>
        <Link href="/api/health">Health JSON</Link>
      </div>
    </section>
  );
}
