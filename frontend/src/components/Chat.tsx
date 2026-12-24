import { useEffect, useRef } from "react";
import { ArrowUp, ArrowUpRight, ChevronDown, Clock, Leaf, ShieldCheck, Code2, Search, ShoppingBag, Sparkles, Utensils, CheckCircle2, AlertCircle, LoaderCircle, Square } from "lucide-react";
import type { Message, Profile, Preview } from "../types";
import { dietLabel } from "./ProfileFields";
import { VoiceInput, ReadAloud } from "./VoiceControls";
import { Markdown } from "./Markdown";
import { MessageActions } from "./MessageActions";
import { ItemFacts } from "./CartEvidence";
import type { CartEvidence } from "../evidence";
import { cartSignature } from "../evidence";
import { money } from "../api";

const suggestions = [
  { icon: Search, title: "Spicy & quick", text: "Order something spicy under ₹300 that arrives in 30 minutes", detail: "Under ₹300 · 30 min" },
  { icon: Leaf, title: "A lighter lunch", text: "Suggest a light lunch that matches my dietary preferences", detail: "Explore recommendations" },
  { icon: Utensils, title: "My usual", text: "What’s my usual?", detail: "Recall past orders" },
  { icon: ShoppingBag, title: "Review my cart", text: "Checkout", detail: "Review before ordering" },
];
const toolLabels: Record<string,string> = { search_restaurants:"Find matching dishes", get_menu:"Check restaurant menu", add_to_cart:"Update cart", view_cart:"Read current cart", preview_order:"Prepare order preview", place_order:"Place confirmed order", track_order:"Track order", read_order_preferences:"Read your order history", cancel_order:"Cancel confirmed order" };
const displayArgs = (args: Record<string,unknown>) => Object.entries(args).map(([k,v])=>`${k.replaceAll("_"," ")}: ${String(v)}`).join(" · ");

export function Chat({ messages, profile, draft, onDraft, onSend, busy, chatBusy, onStop, hasCart=false, evidence, preview, token }: {
  token?:string; messages: Message[]; profile: Profile; draft: string; onDraft:(v:string)=>void; onSend:(v:string)=>void; busy:boolean; chatBusy:boolean; onStop:()=>void; hasCart?:boolean; evidence?:CartEvidence|null; preview?:Preview|null;
}) {
  const end = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const lastAssistant=messages.findLast(m=>m.role==="assistant"&&m.kind!=="order_update");
  const verified=evidence&&preview&&preview.expires_at>Date.now()&&cartSignature(evidence)===cartSignature(preview)&&!evidence.request_issue&&evidence.items.every(i=>i.facts?.open&&!i.profile_issue&&!i.request_issue)?evidence:null;
  const reuse=(text:string)=>{onDraft(text.slice(0,2000));composer.current?.focus();};
  const scroll = useRef<HTMLDivElement>(null);
  const shouldStick = useRef(true);
  useEffect(() => { if (shouldStick.current) end.current?.scrollIntoView({block:"end",behavior:busy?"auto":"smooth"}); }, [messages,busy]);
  const submit = () => { if (!busy && draft.trim()) { shouldStick.current=true; onSend(draft); } };
  return <section className="chat-section" aria-label="Genie chat">
    <div className="chat-scroll" ref={scroll} onScroll={() => { const e=scroll.current; if(e) shouldStick.current=e.scrollHeight-e.scrollTop-e.clientHeight<110; }}>
      {messages.length===0 ? <div className="welcome">
        <div className="food-hero">
          <div className="hero-content">
            <h1>Good food.<br/><em>Your way.</em></h1>
            <p>Tell Genie what you're craving. Your preferences, budget and delivery time are part of the search.</p>
          </div>
        </div>
        <div className="profile-summary"><span><Leaf size={15}/>{dietLabel(profile.diet)}</span><span><ShoppingBag size={15}/>₹{profile.budget} budget</span>{profile.allergens.length>0&&<span><AlertCircle size={15}/>Avoids {profile.allergens.join(", ").replaceAll("_"," ")}</span>}</div>
        <h2 className="suggestions-heading">Try asking Genie</h2>
        <div className="suggestions">{suggestions.filter(s=>hasCart||s.title!=="Review my cart").map(({icon:Icon,title,text,detail})=><button key={title} disabled={busy} onClick={()=>{shouldStick.current=true;onSend(text);}}><span className="suggestion-icon"><Icon size={20}/></span><span><strong>{title}</strong><small>{detail}</small></span><ArrowUpRight className="suggestion-arrow" size={16}/></button>)}</div>
      </div> : <div className="messages" role="log" aria-busy={chatBusy}>
        {messages.map(m=><article key={m.id} className={`message ${m.role}`}>
          {m.role==="assistant"&&<div className="assistant-avatar"><Sparkles size={19}/></div>}
          <div className="message-inner">
            <small className="message-label">{m.role==="assistant"?(m.kind==="order_update"?"Order update":"Genie"):"You"}{m.role==="assistant"&&m.content&&!busy&&<ReadAloud text={m.content}/>}</small>
            {m.trace&&m.trace.length>0&&<details className="trace" open={m.trace.some(t=>t.status==="running")||undefined}><summary><span><Code2 size={15}/><strong>Execution trace</strong><span className="trace-count">{m.trace.filter(t=>t.name!=="read_order_preferences").length} MCP{m.trace.some(t=>t.name==="read_order_preferences")?" · memory":""}</span></span><ChevronDown size={14}/></summary>
              <div className="trace-list">{m.trace.map((t,i)=><div key={i} className={`trace-row ${t.status==="running"?"trace-active":""}`}>
                {t.status==="running"?<LoaderCircle className="spin" size={15}/>:t.status==="success"?<CheckCircle2 size={15} className="success-icon"/>:<AlertCircle size={15} className="danger-icon"/>}
                <div><strong>{toolLabels[t.name]??t.name}</strong><code>{t.name}</code><small className="trace-source">{t.name==="read_order_preferences"?"Application · preferences":"MCP · Streamable HTTP"}</small>{displayArgs(t.args)&&<small>{displayArgs(t.args)}</small>}{t.summary&&t.status==="error"&&<small className="danger-icon">{t.summary}</small>}</div>{t.duration!==undefined&&<small className="duration">{t.duration}ms</small>}
              </div>)}</div>
            </details>}
            {m.policy&&m.policy.length>0&&<section className="policy-note" aria-label="Policy checks"><div><ShieldCheck size={17}/><strong>Policy prevented an action</strong></div>{m.policy.map(reason=><p key={reason}>{reason}</p>)}<small>Checked in application code. No order was authorized by this action.</small></section>}
            {m.content ? <div className={`bubble ${m.error?"message-error":""}`}>{m.role==="assistant"?<Markdown text={m.content}/>:m.content}</div> : busy&&m.role==="assistant"?<div className="bubble thinking" role="status"><span/><span/><span/><small>{toolLabels[m.trace?.findLast(t=>t.status==="running")?.name??""]??"Preparing a response"}…</small></div>:null}
            {m.trace?.some(t=>t.name==="read_order_preferences"&&t.status==="success")&&<div className="memory-source"><ShieldCheck size={14}/> Checked your order history</div>}
            {verified&&!busy&&lastAssistant?.id===m.id&&<section className="verified-selection" aria-label="Verified cart selection"><div className="verified-title"><ShieldCheck size={17}/><strong>Catalogue-matched selection</strong><span>{money(verified.total)}</span></div>{verified.items.map(i=><div className="verified-dish" key={i.dish_id}><strong>{i.qty} × {i.name}</strong><ItemFacts item={i}/></div>)}<small>Based on current cart and recorded catalogue data. Review in your bag before approving.</small></section>}
            {m.content&&!busy&&<MessageActions text={m.content} onReuse={m.role==="user"?()=>reuse(m.content):undefined}/>}
            {m.metrics&&<div className="message-meta"><Clock size={13}/>{(m.metrics.latency_ms/1000).toFixed(1)}s · {m.metrics.tool_calls} operations {m.metrics.input_tokens!==null&&m.metrics.output_tokens!==null&&`· ${m.metrics.input_tokens+m.metrics.output_tokens} tokens`}</div>}
          </div>
        </article>)}
        <div ref={end}/>
      </div>}
    </div>
    <div className="composer-wrap">
      <form className="composer" onSubmit={e=>{e.preventDefault();submit();}}>
        <textarea ref={composer} aria-label="Message Genie" placeholder="Ask Genie to find your next meal…" rows={2} maxLength={2000} value={draft} onChange={e=>onDraft(e.target.value)} onKeyDown={e=>{if(e.key==="Enter"&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();submit();}}}/>
        <VoiceInput token={token} disabled={busy} onText={text=>{onDraft([draft.trim(),text].filter(Boolean).join(" ").slice(0,2000));composer.current?.focus();}}/>
        {chatBusy?<button type="button" className="send-button stop" aria-label="Stop generation" onClick={onStop}><Square size={18} fill="currentColor"/></button>:<button type="submit" className="send-button" aria-label="Send message" disabled={busy||!draft.trim()}><ArrowUp size={21}/></button>}
      </form>
      <p className="composer-note">Genie prepares your cart; you confirm before an order is placed. All orders are simulated.</p>
    </div>
  </section>;
}
