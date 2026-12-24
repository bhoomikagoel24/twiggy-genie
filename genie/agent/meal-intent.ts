import { dishes, restaurants } from "../../catalog";

export type MealIntent = { cuisine?: string; meal: boolean; light: boolean };
const cuisines = [...new Set([...restaurants.values()].map(r => r.cuisine))]
  .sort((a,b) => b.length - a.length);
const ingredient = "(?:peanuts?|ground[ _-]?nuts?|tree[ _-]?nuts?|almonds?|cashews?|walnuts?|pistachios?|hazelnuts?|nuts?|dairy|milk|lactose|gluten|wheat|soy|soya|soybeans?|eggs?|shellfish|prawns?|shrimps?|crabs?|lobsters?)";
const ingredientList = new RegExp("^(?:no|without|avoid|allergic to|i am allergic to|i'm allergic to|free of)\\s+" + ingredient + "\\b(?:\\s*(?:,\\s*(?:and\\s+)?|and\\s+|&\\s*)" + ingredient + "\\b)*", "i");
const free = new RegExp("^" + ingredient + "\\s*-?\\s*free\\b", "i");

/**
 * Recognize a bounded grammar of category/meal orders. Consume ALL tokens;
 * queries, named foods, quantities, negations and unknown constraints must
 * stay with the general agent. Dietary and budget enforcement remains in policy.
 */
export function mealIntent(message: string): MealIntent | null {
  let rest = message.toLowerCase().trim().replace(/[.!]+$/, "").trim();
  rest = rest.replace(/^(?:please\s+)?(?:order|get me|i want|i'd like|i would like|choose me|pick me)\s+/, "")
    .replace(/\s+please$/, "").replace(/^(?:a|an)\s+/, "");
  let cuisine: string | undefined;
  let meal = false, light = false, constrained = false, food = false;
  while (rest) {
    const label = cuisines.find(c => rest === c.toLowerCase() || rest.startsWith(c.toLowerCase()+" ") || rest.startsWith(c.toLowerCase()+","));
    const category = label ?? (/^dessert\b/.test(rest) ? "Desserts" : undefined);
    let match: RegExpMatchArray | null;
    let length: number;
    if (category) {
      if (cuisine) return null;
      cuisine=category; length=label?.length ?? "dessert".length;
    } else if ((match=rest.match(/^(?:lunch|dinner|breakfast|meal)\b/))) {
      if (meal) return null;
      meal=true; length=match[0].length;
    } else if ((match=rest.match(/^food\b/))) {
      if (food) return null;
      food=true; length=match[0].length;
    } else if ((match=rest.match(/^light\b/))) {
      if (light) return null;
      light=true; length=match[0].length;
    } else if ((match=rest.match(/^(?:vegetarian|veg|jain|eggetarian|eggitarian|spicy|mild)\b/))
      || (match=rest.match(/^(?:under|below|within|up to|at most)\s*(?:₹\s*|rs\.?\s*|inr\s*)?[1-9]\d{0,5}\b(?!\s*(?:minutes?|mins?|min)\b)(?:\s*(?:rupees|rs\.?|inr)\b)?/))
      || (match=rest.match(/^(?:within|in|under|up to)\s+\d{1,3}\s*(?:minutes?|mins?|min)\b/))
      || (match=rest.match(ingredientList)) || (match=rest.match(free))) {
      constrained=true; length=match[0].length;
    } else return null;
    rest=rest.slice(length).replace(/^[\s,]+/, "").trim();
  }
  if (!cuisine && !((meal || food) && (constrained || light))) return null;
  if (light && cuisine && cuisine !== "Healthy") return null;
  return { cuisine: light ? "Healthy" : cuisine, meal, light };
}

export function matchesMeal(dishId: string, intent: MealIntent): boolean {
  const dish=dishes.get(dishId);
  const r=dish && restaurants.get(dish.restaurantId);
  if (!r) return false;
  if (intent.cuisine && r.cuisine !== intent.cuisine) return false;
  // A main meal should not silently turn into a dessert.
  return !intent.meal || r.cuisine !== "Desserts";
}
