import type { Cart, Profile } from "./types";

export type CartEvidence = {
  items: (Cart["items"][number] & {
    facts: {
      restaurant: string; cuisine: string; rating: number; diet: "veg"|"egg"|"nonveg";
      jain: boolean; spice: number; eta_min: number; declared_allergens: string[]|null; open: boolean;
    } | null;
    profile_issue: string|null; request_issue: string|null;
  })[];
  total: number;
  profile: Pick<Profile,"city"|"diet"|"allergens"|"budget">;
  constraints: { maxTotal?: number; maxEta?: number; minSpice?: number; maxSpice?: number; diet?: Profile["diet"]; allergens: string[] };
  request_issue: string|null;
  eta_min: number|null;
};
export function cartSignature(cart: Cart) {
  return JSON.stringify([cart.total, cart.items.map(i=>[i.dish_id,i.name,i.qty,i.price]).sort()]);
}
export function profileSignature(profile: Pick<Profile,"city"|"diet"|"allergens"|"budget">) {
  return JSON.stringify([profile.city,profile.diet,[...profile.allergens].sort(),profile.budget]);
}
export function matchesEvidence(evidence: CartEvidence, cart: Cart, profile: Profile) {
  return cartSignature(evidence)===cartSignature(cart)&&profileSignature(evidence.profile)===profileSignature(profile);
}
