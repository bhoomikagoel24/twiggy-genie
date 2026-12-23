import { useEffect, useRef } from "react";
import { ArrowLeft, History, MessageCircle, RefreshCw, X } from "lucide-react";
import type { ConversationSummary, SavedConversation } from "../types";

export type HistoryProps = {
  items: ConversationSummary[]; selected: string | null; loading: boolean;
  error: string; busy: boolean; onOpen: (id: string) => void; onRetry: () => void;
};

function date(value: string) {
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? new Intl.DateTimeFormat("en-IN", {day:"numeric",month:"short"}).format(time) : "";
}

export function HistoryList({items,selected,loading,error,busy,onOpen,onRetry}:HistoryProps) {
  return <section className="conversation-history" aria-label="Previous conversations">
    <div className="history-heading"><History size={14}/><h2>Recent chats</h2></div>
    {loading&&!items.length?<p className="history-empty" role="status">Loading chats…</p>:null}
    {error?<div className="history-error"><p role="status">{error}</p><button type="button" disabled={busy||loading} onClick={onRetry}><RefreshCw size={13}/> Retry</button></div>:null}
    {!loading&&!error&&!items.length?<p className="history-empty">Your previous chats will appear here.</p>:null}
    <div className="history-items">{items.map(c=><button type="button" key={c.conversation_id} aria-current={selected===c.conversation_id?"page":undefined} disabled={busy} className={selected===c.conversation_id?"history-item active":"history-item"} onClick={()=>onOpen(c.conversation_id)} title={c.title}>
      <MessageCircle size={15}/><span><strong>{c.title}</strong><small>{date(c.updated_at)}</small></span>
    </button>)}</div>
  </section>;
}

export function HistoryDialog({onClose,...props}: HistoryProps & {onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const d=dialog.current;d?.showModal();return()=>d?.close();},[]);
  return <dialog ref={dialog} className="profile-dialog history-dialog" aria-label="Chat history" onCancel={e=>{e.preventDefault();onClose();}}>
    <div className="modal-head"><div><h2>Chat history</h2><p>Revisit previous conversations.</p></div><button className="icon-btn" aria-label="Close history" onClick={onClose}><X size={22}/></button></div>
    <HistoryList {...props}/>
  </dialog>;
}

export function SavedChat({record,onBack}: {record:SavedConversation;onBack:()=>void}) {
  return <section className="saved-chat" aria-label="Saved conversation">
    <header className="saved-chat-header">
      <button className="back-chat" onClick={onBack}><ArrowLeft size={17}/> Back to current chat</button>
      <h1>{record.title}</h1><p>Read-only conversation · {date(record.updated_at)}. Your current cart and order are unchanged.</p>
    </header>
    <div className="saved-messages">
      {record.messages.map((m,i)=><article className={m.role==="user"?"saved-message saved-user":"saved-message"} key={i}><small>{m.role==="user"?"You":"Genie"}</small><p>{m.content}</p></article>)}
      {!record.messages.length&&<p>No messages saved.</p>}
    </div>
  </section>;
}
