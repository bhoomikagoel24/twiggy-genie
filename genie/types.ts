export type HistoryMessage = { role: "user" | "assistant"; content: string };
export type ToolDefinition = { name: string; description: string; inputSchema: Record<string, unknown> };
export type ToolCall = { id: string; type: "function"; function: { name: string; arguments: string } };
export type ChatMessage =
  | { role: "system" | "user"; content: string }
  | { role: "assistant"; content: string | null; tool_calls?: ToolCall[] }
  | { role: "tool"; tool_call_id: string; content: string };
export type Usage = { inputTokens: number; outputTokens: number; complete: boolean };
export type Completion = { text: string; calls: ToolCall[]; usage: Usage };
export type Llm = {
  complete(messages: ChatMessage[], tools: ToolDefinition[], signal?: AbortSignal): Promise<Completion>;
  stream(messages: ChatMessage[], onDelta: (text: string) => void, signal?: AbortSignal): Promise<Usage>;
};
export type Cart = { items: { dish_id: string; name: string; qty: number; price: number }[]; total: number };
export type Preview = Cart & { confirmation_id: string; needs_high_value_ack: boolean; over_budget: boolean };
export type Order = { order_id: string; status: string; total: number };
export type Mcp = {
  listModelTools(): Promise<ToolDefinition[]>;
  callModelTool(name: string, args?: Record<string, unknown>): Promise<Record<string, unknown>>;
  previewOrder(): Promise<Preview>;
  placeConfirmedOrder(id: string, highValueAcknowledged?: boolean): Promise<Order>;
  cancelConfirmedOrder(id: string): Promise<Order>;
  getCart(): Promise<Cart>;
  close(): Promise<void>;
};
export type PublicPreview = Omit<Preview, "confirmation_id"> & { expires_at: number; approval: "initial" | "high_value" };
export type Event =
  | { type: "session"; conversation_id: string }
  | { type: "delta"; text: string }
  | { type: "tool_start"; name: string; arguments: Record<string, unknown> }
  | { type: "tool_end"; name: string; ok: boolean; duration_ms: number; summary: string }
  | { type: "cart"; cart: Cart }
  | { type: "preview"; preview: PublicPreview }
  | { type: "order"; order: Order }
  | { type: "done"; metrics: { tool_calls: number; latency_ms: number; input_tokens: number | null; output_tokens: number | null; cost_usd: number | null } }
  | { type: "policy"; reason: string }
  | { type: "error"; message: string };
export type Emit = (event: Event) => void;
