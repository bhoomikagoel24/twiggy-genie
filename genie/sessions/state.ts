import { randomUUID } from "node:crypto";
import { EMPTY_CONSTRAINTS, type Constraints, type Pending } from "../agent/policy";
import type { HistoryMessage, Order } from "../types";

export type Session = {
  id: string; ownerId: string; updatedAt: number;
  history: HistoryMessage[]; constraints: Constraints;
  transcript?: HistoryMessage[]; title?: string;
  pending?: Pending; lastOrder?: Order;
};

const TTL = 30 * 60_000;
const MAX_ACTIVE = 500;
const MAX_HISTORY = 18;
const MAX_TRANSCRIPT = 80;
const sessions = new Map<string, Session>();
const busy = new Set<string>();

export class SessionError extends Error {}

function prune() {
  const now = Date.now();
  for (const [owner, session] of sessions)
    if (session.updatedAt + TTL < now && !busy.has(owner)) sessions.delete(owner);
}
export function getSession(userId: string, conversationId?: string): Session {
  prune();
  let current = sessions.get(userId);
  if (conversationId && (!current || current.id !== conversationId))
    throw new SessionError("Conversation expired or not found. Start a new chat.");
  if (!current) {
    if (sessions.size >= MAX_ACTIVE) throw new SessionError("Genie is busy. Please retry later.");
    current = { id: randomUUID(), ownerId: userId, updatedAt: Date.now(), history: [], constraints: EMPTY_CONSTRAINTS() };
    sessions.set(userId, current);
  }
  current.updatedAt = Date.now();
  return current;
}
export function appendHistory(session: Session, message: HistoryMessage) {
  session.transcript ??= session.history.slice();
  session.transcript.push(message);
  if (session.transcript.length > MAX_TRANSCRIPT) session.transcript.splice(0, session.transcript.length - MAX_TRANSCRIPT);
  if (!session.title && message.role === "user") session.title = message.content.trim().replace(/\s+/g, " ").slice(0, 80);
  session.history.push(message);
  if (session.history.length > MAX_HISTORY) session.history.splice(0, session.history.length - MAX_HISTORY);
  session.updatedAt = Date.now();
}
export function acquireTurn(userId: string): () => void {
  if (busy.has(userId)) throw new SessionError("A Genie request is already running. Please wait.");
  busy.add(userId);
  return () => { busy.delete(userId); };
}
export function resetSession(userId: string) {
  if (busy.has(userId)) throw new SessionError("Wait for the current turn before resetting.");
  sessions.delete(userId);
}

/** Archive before reset; hold the same per-user lock used by live turns. */
export async function archiveAndReset(userId: string, save: (session: Session) => Promise<void>) {
  const release = acquireTurn(userId);
  try {
    const prior = sessions.get(userId);
    if (prior) await save(prior);
    sessions.delete(userId);
  } finally { release(); }
}

export class ConversationNotFound extends Error {}

/** Continue an archive as a NEW conversation. Only bounded text context crosses
 * the boundary; pending approval, order IDs, constraints and cart never do. */
export async function continueConversation(userId: string, id: string,
  load: (id:string) => Promise<{title:string;messages:HistoryMessage[]}|null>,
  save: (session:Session) => Promise<void>) {
  const release=acquireTurn(userId);
  try {
    const prior=sessions.get(userId);
    if(prior?.id===id) throw new SessionError("This conversation is already active.");
    const record=await load(id);
    if(!record) throw new ConversationNotFound("Conversation not found");
    const transcript=record.messages.filter(m=>(m.role==="user"||m.role==="assistant")&&typeof m.content==="string"&&m.content.trim())
      .slice(-MAX_TRANSCRIPT).map(m=>({role:m.role,content:m.content.slice(0,6000)}));
    if(prior) await save(prior);
    if(!prior&&sessions.size>=MAX_ACTIVE) throw new SessionError("Genie is busy. Please retry later.");
    const next:Session={id:randomUUID(),ownerId:userId,updatedAt:Date.now(),history:transcript.slice(-MAX_HISTORY),
      transcript,title:(record.title||"Food chat").slice(0,80),constraints:EMPTY_CONSTRAINTS()};
    sessions.set(userId,next);
    return next;
  } finally {release();}
}

/** Archive changes must not race with saving the currently active transcript. */
export async function editArchive<T>(userId:string,id:string,fn:()=>Promise<T>) {
  const release=acquireTurn(userId);
  try {
    if(sessions.get(userId)?.id===id) throw new SessionError("Start another chat before editing this conversation.");
    return await fn();
  } finally {release();}
}
