"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { ALLERGENS, CITIES, DIETS } from "@/lib/constants";

export interface ProfileFormData {
  email: string | null;
  diet: string;
  allergens: string[];
  city: string;
  budget: number | null;
  address: string;
  lat: number | null;
  lng: number | null;
}

function formatAllergenLabel(item: string): string {
  return item.replace(/_/g, " ");
}

export function ProfileForm({ initial }: { initial: ProfileFormData }) {
  const router = useRouter();
  const [diet, setDiet] = useState(initial.diet);
  const [city, setCity] = useState(initial.city);
  const [budget, setBudget] = useState(initial.budget ? String(initial.budget) : "");
  const [address, setAddress] = useState(initial.address);
  const [lat, setLat] = useState(initial.lat !== null ? String(initial.lat) : "");
  const [lng, setLng] = useState(initial.lng !== null ? String(initial.lng) : "");
  const [allergens, setAllergens] = useState<string[]>(initial.allergens);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function toggleAllergen(item: string) {
    setAllergens((prev) =>
      prev.includes(item) ? prev.filter((a) => a !== item) : [...prev, item]
    );
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setSaving(true);
    try {
      const res = await fetch("/api/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          diet,
          city,
          allergens,
          budget: budget.trim() ? Number(budget) : null,
          address,
          lat: lat.trim() ? Number(lat) : null,
          lng: lng.trim() ? Number(lng) : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to update profile.");
        return;
      }
      setMessage("Profile saved.");
      router.refresh();
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSaving(false);
    }
  }

  async function onLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    router.push("/login");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit}>
      {initial.email && (
        <div className="signed-in-bar">
          <span>
            Signed in as <strong>{initial.email}</strong>
          </span>
          <Link href="/chat">Open chat →</Link>
        </div>
      )}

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
        <label htmlFor="address">Delivery address (profile only; agents cannot change this)</label>
        <textarea
          id="address"
          rows={2}
          required
          value={address}
          onChange={(e) => setAddress(e.target.value)}
        />
      </div>

      <div className="row">
        <div className="field">
          <label htmlFor="lat">Latitude (optional)</label>
          <input
            id="lat"
            type="number"
            step="any"
            placeholder="Uses city centre if blank"
            value={lat}
            onChange={(e) => setLat(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="lng">Longitude (optional)</label>
          <input
            id="lng"
            type="number"
            step="any"
            placeholder="Uses city centre if blank"
            value={lng}
            onChange={(e) => setLng(e.target.value)}
          />
        </div>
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
      {message && <p className="success">{message}</p>}

      <div className="form-footer form-footer-row">
        <button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save profile"}
        </button>
        <button type="button" className="secondary" onClick={onLogout}>
          Log out
        </button>
      </div>
    </form>
  );
}
