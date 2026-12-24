import { useEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, History, MessageCircle, RefreshCw, X, Search, MoreHorizontal, Pencil, Trash2, Check } from "lucide-react";
import type { ConversationSummary, SavedConversation } from "../types";
import { Markdown } from "./Markdown";
import { MessageActions } from "./MessageActions";
import { ReadAloud } from "./VoiceControls";

export type HistoryProps = {
  items: ConversationSummary[]; selected: string | null; loading: boolean;
  error: string; busy: boolean; onOpen: (id: string) => void; onRetry: () => void;
  onRename?: (id:string,title:string)=>void; onDelete?: (id:string)=>void;
};

function date(value: string) {
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? new Intl.DateTimeFormat("en-IN", {day:"numeric",month:"short"}).format(time) : "";
}
export function historyGroup(value:string,now=new Date()){
  const t=new Date(value);if(!Number.isFinite(t.getTime()))return "Earlier";
  const day=(d:Date)=>new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime();
  const yesterday=new Date(now);yesterday.setDate(now.getDate()-1);
  if(day(t)===day(now))return "Today";
  if(day(t)===day(yesterday))return "Yesterday";
  return "Earlier";
}
export function filterHistory(items:ConversationSummary[],query:string){
  const q=query.trim().toLocaleLowerCase();return items.filter(c=>c.title.toLocaleLowerCase().includes(q));
}
export function HistoryList({items,selected,loading,error,busy,onOpen,onRetry,onRename,onDelete}:HistoryProps) {
  const [query,setQuery]=useState("");
  const [menu,setMenu]=useState<string|null>(null);
  const [editing,setEditing]=useState<string|null>(null);
  const [title,setTitle]=useState("");
  const [deleting,setDeleting]=useState<string|null>(null);
  const shown=filterHistory(items,query);
  return <section className="conversation-history" aria-label="Previous conversations">
    <div className="history-heading"><History size={14}/><h2>Recent chats</h2></div>
    {items.length>0&&<label className="history-search"><Search size={14}/><input aria-label="Search chats" placeholder="Find a chat…" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" aria-label="Clear history search" onClick={()=>setQuery("")}><X size={14}/></button>}</label>}
    {loading&&!items.length?<p className="history-empty" role="status">Loading chats…</p>:null}
    {error?<div className="history-error"><p role="status">{error}</p><button type="button" disabled={busy||loading} onClick={onRetry}><RefreshCw size={13}/> Retry</button></div>:null}
    {!loading&&!error&&!items.length?<p className="history-empty">Your previous chats will appear here.</p>:null}
    {items.length>0&&!shown.length&&<p className="history-empty">No matching conversations.</p>}
    <div className="history-items">{["Today","Yesterday","Earlier"].map(group=>{
      const rows=shown.filter(c=>historyGroup(c.updated_at)===group);if(!rows.length)return null;
      return <div className="history-group" key={group}><h3>{group}</h3>{rows.map(c=><div className="history-entry" key={c.conversation_id}>
        {editing===c.conversation_id?<form className="history-edit" onSubmit={e=>{e.preventDefault();if(title.trim()){onRename?.(c.conversation_id,title.trim());setEditing(null);setMenu(null);}}}>
          <input aria-label="Conversation title" autoFocus value={title} maxLength={80} onChange={e=>setTitle(e.target.value)} required/><button type="submit" aria-label="Save title" disabled={busy||!title.trim()}><Check size={15}/></button><button type="button" aria-label="Cancel rename" onClick={()=>setEditing(null)}><X size={14}/></button>
        </form>:<div className="history-entry-row"><button type="button" aria-current={selected===c.conversation_id?"page":undefined} disabled={busy} className={selected===c.conversation_id?"history-item active":"history-item"} onClick={()=>onOpen(c.conversation_id)} title={c.title}>
          <MessageCircle size={15}/><span><strong>{c.title}</strong><small>{date(c.updated_at)}</small></span>
        </button>{(onRename||onDelete)&&<button className="history-more" type="button" aria-label={"Options for "+c.title} aria-expanded={menu===c.conversation_id} disabled={busy} onClick={()=>{setMenu(menu===c.conversation_id?null:c.conversation_id);setDeleting(null);}}><MoreHorizontal size={17}/></button>}</div>}
        {menu===c.conversation_id&&editing!==c.conversation_id&&<div className="history-menu" onKeyDown={e=>{if(e.key==="Escape"){setMenu(null);setDeleting(null);}}}>
          {deleting===c.conversation_id?<><p>Delete this chat? Orders and cart are unaffected.</p><button type="button" disabled={busy} className="history-delete" onClick={()=>{onDelete?.(c.conversation_id);setDeleting(null);setMenu(null);}}>Delete chat</button><button type="button" onClick={()=>setDeleting(null)}>Cancel</button></>:<>
            {onRename&&<button type="button" onClick={()=>{setTitle(c.title);setEditing(c.conversation_id);}}><Pencil size={14}/> Rename</button>}
            {onDelete&&<button type="button" onClick={()=>setDeleting(c.conversation_id)}><Trash2 size={14}/> Delete</button>}
          </>}
        </div>}
      </div>)}</div>;
    })}</div>
  </section>;
}

export function HistoryDialog({onClose,...props}: HistoryProps & {onClose:()=>void}) {
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const d=dialog.current;d?.showModal();return()=>d?.close();},[]);
  return <dialog ref={dialog} className="profile-dialog history-dialog" aria-label="Chat history" onCancel={e=>{e.preventDefault();onClose();}}>
    <div className="modal-head"><div><h2>Chat history</h2><p>Revisit or continue a previous conversation.</p></div><button className="icon-btn" aria-label="Close history" onClick={onClose}><X size={22}/></button></div>
    <HistoryList {...props}/>
  </dialog>;
}
export function SavedChat({record,onBack,onContinue,onReuse,busy=false}: {record:SavedConversation;onBack:()=>void;onContinue?:()=>void;onReuse?:(text:string)=>void;busy?:boolean}) {
  return <section className="saved-chat" aria-label="Saved conversation">
    <header className="saved-chat-header">
      <button className="back-chat" onClick={onBack}><ArrowLeft size={17}/> Back to current chat</button>
      <div className="saved-heading"><div><h1>{record.title}</h1><p>Read-only conversation · {date(record.updated_at)}. Your current cart and order are unchanged.</p></div>{onContinue&&<button className="primary continue-chat" disabled={busy} onClick={onContinue}>Continue chat <ArrowRight size={16}/></button>}</div>
      {onContinue&&<p className="resume-note">Continue as a new chat with this context. Current cart stays; previous approvals and request limits are not restored.</p>}
    </header>
    <div className="saved-messages">
      {record.messages.map((m,i)=><article className={m.role==="user"?"saved-message saved-user":"saved-message"} key={i}><small>{m.role==="user"?"You":"Genie"}{m.role==="assistant"&&<ReadAloud text={m.content}/>}</small><div className="saved-bubble">{m.role==="assistant"?<Markdown text={m.content}/>:m.content}</div><MessageActions text={m.content} disabled={busy} onReuse={m.role==="user"&&onReuse?()=>onReuse(m.content):undefined}/></article>)}
      {!record.messages.length&&<p>No messages saved.</p>}
    </div>
  </section>;
}
