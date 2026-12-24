import { withRateLimitRetry } from "./rate-limit";
import type { ChatMessage, Completion, Llm, ToolCall, ToolDefinition, Usage } from "../types";

const missingUsage = (): Usage => ({ inputTokens: 0, outputTokens: 0, complete: false });
function usageOf(value: unknown): Usage {
  const u = value as { prompt_tokens?: unknown; completion_tokens?: unknown } | undefined;
  if (typeof u?.prompt_tokens !== "number" || typeof u?.completion_tokens !== "number") return missingUsage();
  return { inputTokens: u.prompt_tokens, outputTokens: u.completion_tokens, complete: true };
}
// Allow-list categories only: failed_generation, raw messages, prompts and keys
// must never be printed even when debugging an upstream request.
export function providerErrorCategory(body: unknown): string {
  if (!body || typeof body !== "object" || !("error" in body)) return "unknown";
  const e = body.error;
  if (!e || typeof e !== "object") return "unknown";
  const allowed = new Set(["tool_use_failed", "invalid_request_error", "context_length_exceeded",
    "invalid_api_key", "rate_limit_exceeded", "model_not_found"]);
  for (const key of ["code", "type"] as const) {
    const value = (e as Record<string, unknown>)[key];
    if (typeof value === "string" && allowed.has(value)) return value;
  }
  return "unknown";
}

export class ProviderError extends Error {
  constructor(message: string) { super(message); this.name = "ProviderError"; }
}

export function createLlm(): Llm {
  // Fixed allowlisted destinations: never accept provider URLs from user input.
  const provider = (process.env.GENIE_PROVIDER || "groq").toLowerCase();
  const settings = provider === "groq"
    ? { url: "https://api.groq.com/openai/v1/chat/completions", key: process.env.GROQ_API_KEY, defaultModel: "openai/gpt-oss-20b" }
    : provider === "gemini"
      ? { url: "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", key: process.env.GEMINI_API_KEY, defaultModel: "" }
      : null;
  if (!settings) throw new ProviderError("Unsupported Genie provider");
  const model = process.env.GENIE_MODEL || settings.defaultModel;
  const key = settings.key;
  if (!key || !model) throw new ProviderError("Configure Genie model and provider API key");
  const endpoint = settings.url;

  async function send(messages: ChatMessage[], tools: ToolDefinition[], stream: boolean, signal?: AbortSignal) {
    const timeout = AbortSignal.timeout(45_000);
    const body = {
      model, messages, stream, max_tokens: 1200,
      ...(stream && provider === "gemini" ? { stream_options: { include_usage: true } } : {}),
      ...(tools.length ? {
        tools: tools.map(t => ({ type: "function", function: {
          name: t.name, description: t.description, parameters: t.inputSchema,
        }})),
        tool_choice: "auto",
      } : {}),
    };
    let response: Response;
    const activeSignal = signal ? AbortSignal.any([signal, timeout]) : timeout;
    try {
      response = await withRateLimitRetry(() => fetch(endpoint, {
        method: "POST", redirect: "error",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: activeSignal,
      }), activeSignal);
    } catch { throw new ProviderError("AI provider connection failed or timed out"); }
    if (!response.ok) {
      // Never expose provider response bodies, which may contain credentials or prompts.
      if (response.status === 400) {
        const category = providerErrorCategory(await response.json().catch(() => null));
        console.warn(JSON.stringify({ event: "genie_provider_bad_request", provider, status: 400, category }));
      } else {
        await response.body?.cancel().catch(() => undefined);
      }
      throw new ProviderError(response.status === 429 ? "AI provider rate limit reached; retry later"
        : `AI provider request failed (HTTP ${response.status})`);
    }
    return response;
  }

  return {
    async complete(messages, tools, signal): Promise<Completion> {
      const response = await send(messages, tools, false, signal);
      const data = await response.json() as {
        choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[];
        usage?: unknown;
      };
      const message = data.choices?.[0]?.message;
      if (!message) throw new ProviderError("No response from AI provider");
      return { text: message.content ?? "", calls: message.tool_calls ?? [], usage: usageOf(data.usage) };
    },
    async stream(messages, onDelta, signal): Promise<Usage> {
      const response = await send(messages, [], true, signal);
      if (!response.body) throw new ProviderError("AI provider did not return a stream");
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let usage = missingUsage();
      let completed = false;
      function handleLine(line: string) {
        if (!line.startsWith("data:")) return;
        const raw = line.slice(5).trim();
        if (!raw) return;
        if (raw === "[DONE]") { completed = true; return; }
        const chunk = JSON.parse(raw) as {
          choices?: { delta?: { content?: string }; finish_reason?: string | null }[];
          usage?: unknown; x_groq?: { usage?: unknown };
        };
        const delta = chunk.choices?.[0]?.delta?.content;
        if (delta) onDelta(delta);
        if (chunk.choices?.[0]?.finish_reason) completed = true;
        const nextUsage = usageOf(chunk.usage ?? chunk.x_groq?.usage);
        if (nextUsage.complete) usage = nextUsage;
      }
      try {
        for (;;) {
          const { value, done } = await reader.read();
          buffer += decoder.decode(value, { stream: !done });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) handleLine(line.trim());
          if (done) break;
        }
        if (buffer.trim()) handleLine(buffer.trim());
        if (!completed) throw new ProviderError("AI response was interrupted");
        return usage;
      } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
    },
  };
}
