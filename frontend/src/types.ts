export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type Profile = {
  id: string; email: string; address: string | null; city: string;
  lat: number; lng: number; diet: Diet; allergens: string[]; budget: number;
};
export type ProfileForm = Pick<Profile, "city" | "diet" | "allergens" | "budget"> & { address: string };
export type Account = { user: Profile; token: string };
export type Cart = { items: { dish_id: string; name: string; qty: number; price: number }[]; total: number };
export type Preview = Cart & { needs_high_value_ack: boolean; over_budget: boolean; expires_at: number; approval: "initial" | "high_value" };
export type Order = { order_id: string; status: string; total: number };
export type Metrics = { tool_calls: number; latency_ms: number; input_tokens: number | null; output_tokens: number | null; cost_usd: number | null };
export type Trace = { name: string; args: Record<string, unknown>; status: "running" | "success" | "error"; duration?: number; summary?: string };
export type Message = { id: string; role: "user" | "assistant"; content: string; trace?: Trace[]; policy?: string[]; kind?: "order_update"; metrics?: Metrics; error?: boolean };
export type Session = {
  conversation_id: string;
  history: { role: "user" | "assistant"; content: string }[];
  preview: Preview | null;
  last_order: Order | null;
};
export type ChatEvent =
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

export type ConversationSummary = { conversation_id: string; title: string; updated_at: string };
export type SavedConversation = ConversationSummary & { messages: Session["history"] };
