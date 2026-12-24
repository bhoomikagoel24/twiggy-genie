import { pool, tx } from "../../db";
import type { Session } from "./state";
import type { HistoryMessage } from "../types";

const MAX_CONVERSATIONS = 20;

export function transcriptSnapshot(session: Session) {
  const messages = (session.transcript ?? session.history)
    .filter(m => (m.role === "user" || m.role === "assistant") && m.content.trim())
    .slice(-80).map(m => ({role: m.role, content: m.content.slice(0, 6000)}));
  const title = (session.title ?? messages.find(m => m.role === "user")?.content ?? "Food chat")
    .trim().replace(/\s+/g, " ").slice(0, 80);
  return { title, messages };
}

export async function saveConversation(session: Session) {
  const { title, messages } = transcriptSnapshot(session);
  if (!messages.length) return;
  await tx(async c => {
    // The primary key is scoped to the user. Only plain conversation text is saved.
    await c.query(`insert into genie_conversations(user_id,conversation_id,title,messages)
      values($1,$2,$3,$4::jsonb)
      on conflict(user_id,conversation_id) do update
      set title=excluded.title,messages=excluded.messages,updated_at=now()`,
      [session.ownerId,session.id,title,JSON.stringify(messages)]);
    await c.query(`delete from genie_conversations where user_id=$1 and conversation_id in (
      select conversation_id from genie_conversations where user_id=$1
      order by updated_at desc, conversation_id desc offset $2)`,[session.ownerId,MAX_CONVERSATIONS]);
  });
}

export type ConversationSummary = { conversation_id: string; title: string; updated_at: Date };
export async function listConversations(userId: string): Promise<ConversationSummary[]> {
  const { rows } = await pool.query<ConversationSummary>(
    "select conversation_id,title,updated_at from genie_conversations where user_id=$1 order by updated_at desc,conversation_id desc limit $2",
    [userId,MAX_CONVERSATIONS]);
  return rows;
}
export async function readConversation(userId: string, id: string) {
  const { rows } = await pool.query<ConversationSummary & {messages:HistoryMessage[]}>(
    "select conversation_id,title,updated_at,messages from genie_conversations where user_id=$1 and conversation_id=$2",[userId,id]);
  return rows[0] ?? null;
}

export async function renameConversation(userId:string,id:string,title:string) {
  const {rowCount}=await pool.query("update genie_conversations set title=$3 where user_id=$1 and conversation_id=$2",[userId,id,title]);
  return rowCount===1;
}
export async function deleteConversation(userId:string,id:string) {
  const {rowCount}=await pool.query("delete from genie_conversations where user_id=$1 and conversation_id=$2",[userId,id]);
  return rowCount===1;
}
