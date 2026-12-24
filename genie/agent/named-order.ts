import { dishes } from "../../catalog";

const counts: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10,
};
const countPattern = "(?:[1-9][0-9]?|one|two|three|four|five|six|seven|eight|nine|ten)";
const baseName = (name: string) => name.toLowerCase().trim()
  .replace(/\s*\((?:regular|special|large|combo)\)$/, "").replace(/\s+/g, " ");
const names = [...new Set([...dishes.values()].map(d => baseName(d.name)))];
const count = (text: string) => counts[text] ?? Number(text);

export type NamedOrder = { text: string; qty: number; matchingNames: string[] };

/**
 * A narrow, catalogue-grounded parser, not a list of evaluation prompts.
 * It accepts explicit named food requests without additional modifiers.
 * Named restaurants, comparisons, constraints and compound requests use the LLM.
 */
export function namedOrder(message: string): NamedOrder | null {
  let text = message.toLowerCase().trim().replace(/[.!]+$/, "").trim();
  if (text.includes("?")) return null;
  const prefix = /^(?:please\s+)?(?:order|get me|i want|i'd like|i would like)\s+/.exec(text);
  const please = /\s+please$/.test(text);
  if (prefix) text = text.slice(prefix[0].length);
  text = text.replace(/\s+please$/, "").trim();
  const leading = new RegExp("^(" + countPattern + ")\\s+").exec(text);
  let qty = leading ? count(leading[1]!) : 1;
  if (leading) {
    text = text.slice(leading[0].length);
    // A stated quantity and a simple occasion do not change the dish requested.
    text = text.replace(/\s+for\s+(?:the|my|our)\s+(?:office|team|family|party)$/, "");
  }
  const trailing = new RegExp("\\s+for\\s+(" + countPattern + ")$").exec(text);
  if (leading && trailing) return null;
  if (trailing) {
    qty = count(trailing[1]!);
    text = text.slice(0, -trailing[0].length);
  }
  // Do not infer an order from a bare mention of a dish.
  if (!prefix && !please && !leading && !trailing) return null;
  if (!text || !Number.isInteger(qty) || qty < 1 || qty > 20) return null;
  const forms = [text, text.replace(/ies$/, "y"), text.replace(/s$/, "")];
  for (const form of new Set(forms)) {
    const exact = names.filter(n => n === form);
    const matchingNames = exact.length ? exact : names.filter(n => form.includes(" ") && n.endsWith(" " + form));
    if (matchingNames.length) return { text: form, qty, matchingNames };
  }
  return null;
}

export function matchesNamedOrder(dishId: string, request: NamedOrder) {
  const dish = dishes.get(dishId);
  return !!dish && request.matchingNames.includes(baseName(dish.name));
}
