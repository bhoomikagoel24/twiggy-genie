import type { ChatEvent } from "./types";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message); this.name = "ApiError"; this.status = status;
  }
}
async function failure(response: Response) {
  const payload = await response.json().catch(() => null) as { error?: string } | null;
  return new ApiError(response.status, payload?.error ?? (response.status === 401 ? "Please sign in again." : "The server could not complete the request."));
}
export async function api<T>(path: string, options: { token?: string; method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    method: options.method ?? "GET", headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: options.signal, cache: "no-store",
  });
  if (!response.ok) throw await failure(response);
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
}

/** POST + bearer authentication requires fetch streaming, not EventSource. */
export async function streamChat(token: string, body: { message: string; conversation_id?: string }, onEvent: (event: ChatEvent) => void, signal: AbortSignal) {
  const response = await fetch("/api/genie/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "text/event-stream", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body), signal, cache: "no-store",
  });
  if (!response.ok) throw await failure(response);
  if (!response.body || !response.headers.get("content-type")?.includes("text/event-stream")) throw new Error("The chat stream is unavailable.");
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let doneEvent = false;
  function dispatch(frame: string) {
    const data = frame.split(/\r?\n/).filter(s => s.startsWith("data:")).map(s => s.slice(5).trimStart()).join("\n");
    if (!data) return; // Ignore keep-alive comments.
    const event = JSON.parse(data) as ChatEvent;
    if (event.type === "done") doneEvent = true;
    onEvent(event);
  }
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let match: RegExpExecArray | null;
      while ((match = /\r?\n\r?\n/.exec(buffer))) {
        const index = match.index;
        dispatch(buffer.slice(0, index));
        buffer = buffer.slice(index + match[0].length);
      }
      if (done) break;
    }
    if (buffer.trim()) dispatch(buffer);
    if (!doneEvent && !signal.aborted) throw new Error("The chat stream ended early. Refresh your cart before retrying.");
  } finally { await reader.cancel().catch(() => undefined); reader.releaseLock(); }
}

export const errorText = (e: unknown) => e instanceof ApiError || e instanceof Error ? e.message : "Something went wrong. Please try again.";
export const money = (amount: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 0 }).format(amount);

/** Only explicit recording consent initiates this request; never submits a chat. */
export async function transcribeAudio(token:string, audio:Blob, language:string, signal:AbortSignal) {
  const response=await fetch("/api/genie/voice/transcribe?language="+encodeURIComponent(language),{
    method:"POST",headers:{Authorization:"Bearer "+token,"Content-Type":audio.type,Accept:"application/json"},
    body:audio,signal,cache:"no-store",
  });
  if(!response.ok)throw await failure(response);
  const data=await response.json() as {text?:unknown;truncated?:unknown};
  if(typeof data.text!=="string"||!data.text.trim()||data.text.length>2000)throw new Error("No usable transcript returned. Try again.");
  return {text:data.text.trim(),truncated:data.truncated===true};
}
