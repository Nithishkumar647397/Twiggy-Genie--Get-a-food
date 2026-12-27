import { redirect } from "next/navigation";
import { ProfileForm } from "@/components/ProfileForm";
import { getSessionUser } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function ProfilePage() {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login");
  }

  return (
    <div className="auth-wrap">
      <section className="card auth-card auth-card-wide">
        <div className="auth-card-header">
          <h1>Profile</h1>
          <p>These rules and your delivery address apply to every Genie order.</p>
        </div>
        <ProfileForm
          initial={{
            email: user.email,
            diet: user.diet,
            allergens: user.allergens,
            city: user.city,
            budget: user.budget,
            address: user.address,
            lat: user.lat,
            lng: user.lng,
          }}
        />
      </section>
    </div>
  );
}
