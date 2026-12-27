"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ALLERGENS, CITIES, DIETS } from "@/lib/constants";

function formatAllergenLabel(item: string): string {
  return item.replace(/_/g, " ");
}

export default function SignupPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [diet, setDiet] = useState<string>("veg");
  const [city, setCity] = useState<string>("Bengaluru");
  const [budget, setBudget] = useState("");
  const [address, setAddress] = useState("");
  const [allergens, setAllergens] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/signup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          password,
          diet,
          city,
          allergens,
          budget: budget.trim() ? Number(budget) : null,
          address,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Signup failed.");
        return;
      }
      router.push("/profile");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="auth-wrap">
      <section className="card auth-card auth-card-wide">
        <div className="auth-card-header">
          <h1>Create account</h1>
          <p>Set your diet, allergen blocks, city, and delivery address.</p>
        </div>
        <form onSubmit={onSubmit}>
          <div className="row">
            <div className="field">
              <label htmlFor="email">Email</label>
              <input
                id="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="password">Password (min 8 chars)</label>
              <input
                id="password"
                type="password"
                autoComplete="new-password"
                minLength={8}
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </div>

          <div className="row">
            <div className="field">
              <label htmlFor="diet">Diet</label>
              <select id="diet" value={diet} onChange={(e) => setDiet(e.target.value)}>
                {DIETS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
            <div className="field">
              <label htmlFor="city">City</label>
              <select id="city" value={city} onChange={(e) => setCity(e.target.value)}>
                {CITIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="field">
            <label htmlFor="budget">Default budget per order in ₹ (optional)</label>
            <input
              id="budget"
              type="number"
              min={1}
              placeholder="e.g. 400"
              value={budget}
              onChange={(e) => setBudget(e.target.value)}
            />
          </div>

          <div className="field">
            <label htmlFor="address">Delivery address</label>
            <textarea
              id="address"
              rows={2}
              placeholder="Street, area, landmark"
              required
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>

          <div className="field">
            <label>Blocked allergens</label>
            <div className="checkbox-grid">
              {ALLERGENS.map((item) => (
                <label key={item} className="checkbox-item">
                  <input
                    type="checkbox"
                    checked={allergens.includes(item)}
                    onChange={() => toggleAllergen(item)}
                  />
                  <span>{formatAllergenLabel(item)}</span>
                </label>
              ))}
            </div>
          </div>

          {error && <p className="error">{error}</p>}
          <div className="form-footer">
            <button type="submit" disabled={submitting} style={{ width: "100%" }}>
              {submitting ? "Creating account..." : "Create account"}
            </button>
            <p className="form-switch">
              Already have an account? <Link href="/login">Log in</Link>
            </p>
          </div>
        </form>
      </section>
    </div>
  );
}
