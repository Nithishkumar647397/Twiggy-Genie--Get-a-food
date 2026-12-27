import Link from "next/link";

export default function HomePage() {
  return (
    <section className="card">
      <h1>Twiggy Genie</h1>
      <p className="muted">
        Order food safely with Genie — diet rules, allergen checks, live cart previews, and
        explicit confirmation built in.
      </p>
      <div className="actions">
        <Link href="/chat">Chat with Genie</Link>
        <Link href="/signup">Create account</Link>
        <Link href="/login">Log in</Link>
        <Link href="/profile">Profile</Link>
        <Link href="/api/health">Health JSON</Link>
      </div>
    </section>
  );
}
