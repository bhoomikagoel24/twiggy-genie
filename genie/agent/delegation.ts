/**
 * Conservative recognizer for explicit delegation of a single food choice.
 * Only understood clauses qualify. Named dishes/restaurants, exclusions not
 * covered by our parser, negations, quantities and comparisons stay with the LLM.
 */
export function delegatesFoodChoice(message: string): boolean {
  const prefix = /^(?:please\s+)?(?:order|get me|pick me|choose me)\s+(?:something|anything)\b/i;
  const head = prefix.exec(message.trim());
  if (!head) return false;
  let rest = message.trim().slice(head[0].length).trim();
  const clauses = [
    /^(?:spicy|teekha|tikha)\b/i,
    /^(?:under|below|within|up to|at most)\s*(?:₹\s*|rs\.?\s*|inr\s*)?[1-9]\d{0,5}\b(?!\s*(?:minutes?|mins?|min)\b)(?:\s*(?:rupees|rs\.?|inr)\b)?/i,
    /^(?:that\s+)?(?:arrives?\s+in|in|within|under|up to)\s+\d{1,3}\s*(?:minutes?|mins?|min)\b/i,
    /^(?:no|without|avoid|allergic to)\s+(?:peanuts?|groundnuts?|tree[ _-]?nuts?|almonds?|cashews?|walnuts?|nuts?|dairy|milk|lactose|gluten|wheat|soy|soya|eggs?|shellfish|prawns?|shrimp)\b/i,
    /^(?:(?:i am|i'm)\s+)?(?:vegetarian|veg|jain|eggetarian)\b/i,
  ];
  let count = 0;
  while (rest.length) {
    const match = clauses.map(p => p.exec(rest)).find(Boolean);
    if (!match) return false;
    count++;
    rest = rest.slice(match[0].length).replace(/^[\s,]+/, "").trim();
    if (/^[.!]+$/.test(rest)) rest = "";
    // Do not silently discard arbitrary words such as a named restaurant or dish.
  }
  return count > 0;
}
