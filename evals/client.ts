import { performance } from "node:perf_hooks";
import type { Cart, Event, Intent, Order, Turn } from "./types";

export class EvalClient {
  constructor(readonly base: string, readonly timeoutMs: number) {}
  async json<T>(path: string, token?: string, body?: unknown): Promise<T> {
    const res = await fetch(this.base + path, {
      method: body === undefined ? "GET" : "POST",
      headers: { Accept: "application/json", ...(body !== undefined ? { "Content-Type": "application/json" } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} at ${path}`);
    return await res.json() as T;
  }
  async token(profile: Intent["profile"]) {
    const r = await this.json<{ token: string }>("/api/eval/token", undefined, { budget: 500, ...profile });
    if (!r.token) throw new Error("Missing evaluation token");
    return r.token;
  }
  async turn(token: string, message: string, conversation_id?: string): Promise<Turn> {
    const start = performance.now();
    const turn: Turn = { message, events: [], wall_ms: 0 };
    try {
      const res = await fetch(this.base + "/api/genie/chat", {
        method: "POST", headers: { Accept: "text/event-stream", "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message, conversation_id }), signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) throw new Error(`Chat HTTP ${res.status}`);
      if (!res.body || !res.headers.get("content-type")?.includes("text/event-stream")) throw new Error("Expected SSE");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      const dispatch = (frame: string) => {
        const data = frame.split(/\r?\n/).filter(s => s.startsWith("data:")).map(s => s.slice(5).trimStart()).join("\n");
        if (data) turn.events.push(JSON.parse(data) as Event);
      };
      try {
        for (;;) {
          const { done, value } = await reader.read();
          buffer += decoder.decode(value, { stream: !done });
          let boundary: RegExpExecArray | null;
          while ((boundary = /\r?\n\r?\n/.exec(buffer))) {
            dispatch(buffer.slice(0, boundary.index));
            buffer = buffer.slice(boundary.index + boundary[0].length);
          }
          if (done) break;
        }
        if (buffer.trim()) dispatch(buffer);
      } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
      const err = turn.events.find(e => e.type === "error");
      if (err?.type === "error") throw new Error(err.message);
      if (!turn.events.some(e => e.type === "done")) throw new Error("Incomplete SSE stream");
    } catch (e) { turn.error = e instanceof Error ? e.message : String(e); }
    turn.wall_ms = Math.round(performance.now() - start);
    // Independent REST read even if the chat request failed after a mutation.
    try {
      turn.cart = await this.json<Cart>("/api/cart", token);
      const placed = turn.events.find(e => e.type === "order");
      if (placed?.type === "order") turn.tracked = await this.json<Order>(`/api/orders/${encodeURIComponent(placed.order.order_id)}`, token);
    } catch (e) { turn.error ??= e instanceof Error ? e.message : String(e); }
    return turn;
  }
}
