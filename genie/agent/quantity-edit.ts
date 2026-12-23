/** Exact, unambiguous single-item edits. Named/compound requests remain with the LLM. */
export type QuantityEdit = { kind: "set" | "add" | "multiply"; value: number };
const numbers: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};
export function quantityEdit(message: string): QuantityEdit | null {
  const s = message.toLowerCase().trim().replace(/[.!?]+$/, "").trim();
  const set = /^(?:please )?(?:make it|set it to|change it to)\s+(\d{1,3}|zero|one|two|three|four|five|six|seven|eight|nine|ten)(?: please)?$/.exec(s);
  if (set) {
    const value = numbers[set[1]!] ?? Number(set[1]);
    return { kind: "set", value };
  }
  if (/^(?:please )?double it$/.test(s)) return { kind: "multiply", value: 2 };
  if (/^(?:please )?add one more$/.test(s)) return { kind: "add", value: 1 };
  if (/^(?:please )?(?:remove it|remove the item)$/.test(s)) return { kind: "set", value: 0 };
  return null;
}
