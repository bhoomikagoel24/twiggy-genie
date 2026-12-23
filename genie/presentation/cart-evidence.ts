import { dishes, restaurants, isOpen } from "../../catalog";
import { etaMin, violation } from "../../core";
import type { User } from "../../service";
import type { Cart } from "../types";
import { validateCart, requestViolation, type Constraints } from "../agent/policy";

/** Read-only explanation, never an authorization or a claim about kitchen cross-contact. */
export function cartEvidence(cart: Cart, user: User, constraints: Constraints) {
  const items = cart.items.map(item => {
    const dish = dishes.get(item.dish_id);
    const restaurant = dish && restaurants.get(dish.restaurantId);
    if (!dish || !restaurant || restaurant.city !== user.city) {
      return { ...item, facts: null, profile_issue: "Catalogue details unavailable", request_issue: "Catalogue details unavailable" };
    }
    return {
      ...item,
      facts: {
        restaurant: restaurant.name, cuisine: restaurant.cuisine, rating: dish.rating,
        diet: dish.diet, jain: dish.jain, spice: dish.spice,
        eta_min: etaMin(dish.prepMin, [restaurant.lat, restaurant.lng], [user.lat, user.lng]),
        declared_allergens: dish.allergens, open: isOpen(restaurant),
      },
      profile_issue: violation(dish, user),
      request_issue: requestViolation(item.dish_id, user, constraints),
    };
  });
  return {
    items, total: cart.total,
    profile: { city: user.city, diet: user.diet, allergens: user.allergens, budget: user.budget },
    constraints: { ...constraints, allergens: [...constraints.allergens] },
    request_issue: cart.items.length ? validateCart(cart, user, constraints) : null,
    eta_min: items.length && items.every(i => i.facts) ? Math.max(...items.map(i => i.facts!.eta_min)) : null,
  };
}
