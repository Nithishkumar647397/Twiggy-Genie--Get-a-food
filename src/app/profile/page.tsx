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
    <section className="card">
      <h1>Profile</h1>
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
  );
}
