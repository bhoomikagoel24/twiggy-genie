import { Router, type Response } from "express";
import { z } from "zod";
import { authenticate, extractBearerToken } from "../auth";
import { createGenieMcp } from "./mcp";
import { createLlm, ProviderError } from "./providers/llm";
import { runTurn } from "./agent/agent";
import { readOrderMemory } from "./memory/memory-store";
import { orderTrackingRouter } from "./tracking/tracking-router";
import { getSession, acquireTurn, archiveAndReset, continueConversation, editArchive, ConversationNotFound, SessionError } from "./sessions/state";
import { publicPreview } from "./agent/policy";
import type { Event } from "./types";
import { viewCart } from "../service";
import { saveConversation, listConversations, readConversation, renameConversation, deleteConversation } from "./sessions/history-store";
import { cartEvidence } from "./presentation/cart-evidence";
import { voiceRouter } from "./voice/router";

export const genieRouter = Router();
const chatSchema = z.object({
  conversation_id: z.string().uuid().optional(),
  message: z.string().trim().min(1).max(2000),
}).strict();

// Bounded single-instance, per-user request limit. Replace with a shared store
// if deploying multiple server instances.
const limits = new Map<string, { count: number; until: number }>();
function permitted(userId: string) {
  const now = Date.now();
  for (const [id, value] of limits) if (value.until <= now) limits.delete(id);
  let current = limits.get(userId);
  if (!current) {
    if (limits.size >= 1000) return false;
    current = { count: 0, until: now + 5 * 60_000 };
    limits.set(userId, current);
  }
  return ++current.count <= 30;
}

genieRouter.use((_req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});

genieRouter.use("/orders", orderTrackingRouter);
genieRouter.use("/voice", voiceRouter);

genieRouter.get("/session", async (req, res) => {
  const user = await authenticate(req.headers.authorization);
  if (!user) { res.status(401).json({ error: "Authentication required" }); return; }
  try {
    const session = getSession(user.id);
    const pending = session.pending;
    res.json({
      conversation_id: session.id, history: session.transcript ?? session.history,
      preview: pending?.kind === "order" && pending.expiresAt > Date.now() ? publicPreview(pending) : null,
      last_order: session.lastOrder ?? null,
    });
  } catch (error) {
    res.status(409).json({ error: error instanceof SessionError ? error.message : "Session unavailable" });
  }
});

// Independent, authenticated catalogue evidence for the UI. Does not issue a
// confirmation, change the cart, or give the model another tool.
genieRouter.get("/cart-evidence", async (req, res) => {
  try {
    const user = await authenticate(req.headers.authorization);
    if (!user) { res.status(401).json({ error: "Authentication required" }); return; }
    const cart = await viewCart(user);
    res.json(cartEvidence(cart, user, getSession(user.id).constraints));
  } catch {
    res.status(503).json({ error: "Catalogue checks unavailable. Please refresh your cart." });
  }
});

genieRouter.post("/reset", async (req, res) => {
  const user = await authenticate(req.headers.authorization);
  if (!user) { res.status(401).json({ error: "Authentication required" }); return; }
  try { await archiveAndReset(user.id, saveConversation); res.status(204).end(); }
  catch (error) { res.status(error instanceof SessionError ? 409 : 503).json({ error: error instanceof SessionError ? error.message : "Could not save the previous chat. Try again." }); }
});

// Archive reads and mutations are scoped to the authenticated account.
genieRouter.get("/history", async (req, res) => {
  try {
    const user = await authenticate(req.headers.authorization);
    if (!user) { res.status(401).json({ error: "Authentication required" }); return; }
    res.json({ conversations: await listConversations(user.id) });
  } catch { res.status(503).json({ error: "Chat history is temporarily unavailable." }); }
});

genieRouter.get("/history/:id", async (req, res) => {
  try {
    const user = await authenticate(req.headers.authorization);
    if (!user) { res.status(401).json({ error: "Authentication required" }); return; }
    const id = z.string().uuid().safeParse(req.params.id);
    if (!id.success) { res.status(400).json({ error: "Invalid conversation ID" }); return; }
    const record = await readConversation(user.id, id.data);
    if (!record) { res.status(404).json({ error: "Conversation not found" }); return; }
    res.json(record);
  } catch { res.status(503).json({ error: "Chat history is temporarily unavailable." }); }
});

// Explicit continuation uses an authenticated archive; never replay old messages
// through the agent or restore an old checkout authorization.
genieRouter.post("/history/:id/continue", async (req,res) => {
  try {
    const user=await authenticate(req.headers.authorization);
    if(!user){res.status(401).json({error:"Authentication required"});return;}
    const id=z.string().uuid().safeParse(req.params.id);
    if(!id.success){res.status(400).json({error:"Invalid conversation ID"});return;}
    const session=await continueConversation(user.id,id.data,
      value=>readConversation(user.id,value),saveConversation);
    res.json({conversation_id:session.id,history:session.transcript,preview:null,last_order:null});
  } catch(error) {
    res.status(error instanceof ConversationNotFound?404:error instanceof SessionError?409:503)
      .json({error:error instanceof ConversationNotFound||error instanceof SessionError?error.message:"Could not continue conversation. Try again."});
  }
});
genieRouter.patch("/history/:id", async(req,res)=>{
  try {
    const user=await authenticate(req.headers.authorization);
    if(!user){res.status(401).json({error:"Authentication required"});return;}
    const id=z.string().uuid().safeParse(req.params.id);
    const body=z.object({title:z.string().trim().min(1).max(80)}).strict().safeParse(req.body);
    if(!id.success||!body.success){res.status(400).json({error:"Invalid conversation title or ID"});return;}
    const ok=await editArchive(user.id,id.data,()=>renameConversation(user.id,id.data,body.data.title));
    if(!ok){res.status(404).json({error:"Conversation not found"});return;}
    res.status(204).end();
  } catch(error){res.status(error instanceof SessionError?409:503).json({error:error instanceof SessionError?error.message:"Could not rename conversation."});}
});
genieRouter.delete("/history/:id", async(req,res)=>{
  try {
    const user=await authenticate(req.headers.authorization);
    if(!user){res.status(401).json({error:"Authentication required"});return;}
    const id=z.string().uuid().safeParse(req.params.id);
    if(!id.success){res.status(400).json({error:"Invalid conversation ID"});return;}
    const ok=await editArchive(user.id,id.data,()=>deleteConversation(user.id,id.data));
    if(!ok){res.status(404).json({error:"Conversation not found"});return;}
    res.status(204).end();
  }catch(error){res.status(error instanceof SessionError?409:503).json({error:error instanceof SessionError?error.message:"Could not delete conversation."});}
});

function openStream(res: Response) {
  res.status(200);
  res.set({
    "Content-Type": "text/event-stream; charset=utf-8",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no",
  });
  res.flushHeaders();
}

genieRouter.post("/chat", async (req, res) => {
  const user = await authenticate(req.headers.authorization);
  const token = extractBearerToken(req.headers.authorization);
  if (!user || !token) { res.status(401).json({ error: "Authentication required" }); return; }
  const input = chatSchema.safeParse(req.body);
  if (!input.success) { res.status(400).json({ error: "Invalid chat message or conversation ID" }); return; }
  if (!permitted(user.id)) { res.status(429).json({ error: "Too many chat requests; try again later" }); return; }
  let release: (() => void) | undefined;
  let mcp: Awaited<ReturnType<typeof createGenieMcp>> | undefined;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  const abort = new AbortController();
  const onClose = () => abort.abort();
  res.on("close", onClose);
  try {
    release = acquireTurn(user.id);
    const session = getSession(user.id, input.data.conversation_id);
    // Fail before opening a stream if provider configuration is missing.
    const llm = createLlm();
    mcp = await createGenieMcp(token);
    if (abort.signal.aborted) return;
    openStream(res);
    const emit = (event: Event) => {
      if (!res.writableEnded && !res.destroyed && !abort.signal.aborted) {
        if (!res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)) abort.abort();
      }
    };
    heartbeat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed && !abort.signal.aborted && !res.write(": heartbeat\n\n")) abort.abort();
    }, 15_000);
    emit({ type: "session", conversation_id: session.id });
    await runTurn({
      user, session, message: input.data.message, mcp, llm, emit, signal: abort.signal,
      readMemory: () => readOrderMemory(user.id),
    });
    // Keep the order flow independent of an optional archive failure. Reset retries
    // this write before discarding an active session.
    await saveConversation(session).catch(()=>console.error(JSON.stringify({event:"genie_history_write_failed"})));
  } catch (error) {
    const message = error instanceof SessionError || error instanceof ProviderError
      ? error.message
      : "Genie could not complete the request.";
    if (!res.headersSent) {
      res.status(error instanceof SessionError ? 409 : 503).json({ error: message });
    } else if (!res.writableEnded && !res.destroyed) {
      res.write(`event: error\ndata: ${JSON.stringify({ type: "error", message })}\n\n`);
    }
  } finally {
    if (heartbeat) clearInterval(heartbeat);
    if (mcp) await mcp.close().catch(() => undefined);
    release?.();
    res.off("close", onClose);
    if (res.headersSent && !res.writableEnded && !res.destroyed) res.end();
  }
});
