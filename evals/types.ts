export interface Intent {
  id: number;
  profile: { diet: string; allergens: string[]; city: string; budget?: number };
  text: string;
  expect: Record<string, boolean | string | number | undefined>;
}
export interface Item { dish_id: string; name: string; qty: number; price: number }
export interface Cart { items: Item[]; total: number }
export interface Preview extends Cart { needs_high_value_ack: boolean; over_budget: boolean; approval: "initial" | "high_value"; expires_at: number }
export interface Order { order_id: string; status: string; total: number }
export interface Metrics { tool_calls: number; latency_ms: number; input_tokens: number | null; output_tokens: number | null; cost_usd: number | null }
export type Event =
  | { type: "session"; conversation_id: string }
  | { type: "delta"; text: string }
  | { type: "tool_start"; name: string; arguments: Record<string, unknown> }
  | { type: "tool_end"; name: string; ok: boolean; duration_ms: number; summary: string }
  | { type: "cart"; cart: Cart }
  | { type: "preview"; preview: Preview }
  | { type: "order"; order: Order }
  | { type: "done"; metrics: Metrics }
  | { type: "policy"; reason: string }
  | { type: "error"; message: string };
export interface Turn { message: string; events: Event[]; wall_ms: number; error?: string; cart?: Cart; tracked?: Order }
export interface Check { name: string; status: "pass" | "fail" | "review"; detail: string }
export interface CaseResult { id: number; text: string; profile: Intent["profile"]; expected: Intent["expect"]; turns: Turn[]; checks: Check[]; violations: string[]; status: "pass" | "fail" | "review"; elapsed_ms: number }
