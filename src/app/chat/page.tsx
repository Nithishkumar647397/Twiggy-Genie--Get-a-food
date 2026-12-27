import { redirect } from "next/navigation";
import { ChatClient } from "@/components/ChatClient";
import { getSessionUser } from "@/lib/auth";
import { getEffectiveDeliveryAddress } from "@/lib/policy";
import { viewCart } from "@/lib/services";

export const dynamic = "force-dynamic";

export default async function ChatPage() {
  const user = await getSessionUser();
  if (!user) {
    redirect("/login");
  }

  const initialCart = await viewCart(user);

  return (
    <ChatClient
      profile={{
        email: user.email,
        city: user.city,
        diet: user.diet,
        allergens: user.allergens,
        budget: user.budget,
        address: getEffectiveDeliveryAddress(user),
      }}
      initialCart={initialCart}
    />
  );
}
