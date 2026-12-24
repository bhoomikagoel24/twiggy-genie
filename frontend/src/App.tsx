import { useEffect, useRef, useState } from "react";
import { AlertCircle, ArrowLeft, ChevronDown, History, LogOut, MapPin, MessageCircle, Plus, Settings2, ShieldCheck, ShoppingBasket, Sparkles, X } from "lucide-react";
import { api, ApiError, errorText, streamChat } from "./api";
import { watchOrder, terminal, isNewerOrder, statusMessage, type TrackingState } from "./tracking";
import type { Account, Cart, Message, Order, Preview, Profile, ProfileForm, Session, ConversationSummary, SavedConversation } from "./types";
import { Auth, Brand } from "./components/Auth";
import { Chat } from "./components/Chat";
import { CartPanel } from "./components/CartPanel";
import { HistoryList, HistoryDialog, SavedChat } from "./components/ConversationHistory";
import { ProfileModal } from "./components/ProfileModal";
import { dietLabel } from "./components/ProfileFields";
import { cartSignature, profileSignature, matchesEvidence, type CartEvidence } from "./evidence";

const EMPTY_CART: Cart = { items: [], total: 0 };
function sameCart(a: Cart, b: Cart) {
  const signature = (cart: Cart) => JSON.stringify(cart.items.map(i => [i.dish_id, i.qty, i.price]).sort());
  return a.total === b.total && signature(a) === signature(b);
}
const TOKEN_KEY = "twiggy.session.token";
const id = () => crypto.randomUUID();
function readToken() { try { return sessionStorage.getItem(TOKEN_KEY) ?? ""; } catch { return ""; } }
function persistToken(token: string) { try { token ? sessionStorage.setItem(TOKEN_KEY,token) : sessionStorage.removeItem(TOKEN_KEY); } catch { /* session remains in memory */ } }

export default function App() {
  const [token,setToken]=useState(readToken);
  const [profile,setProfile]=useState<Profile|null>(null);
  const [cart,setCart]=useState<Cart>(EMPTY_CART);
  const [preview,setPreview]=useState<Preview|null>(null);
  const [order,setOrder]=useState<Order|null>(null);
  const [tracking,setTracking]=useState<TrackingState>("idle");
  const [trackingRevision,setTrackingRevision]=useState(0);
  const [messages,setMessages]=useState<Message[]>([]);
  const [activeId,setActiveId]=useState<string|null>(null);
  const [saved,setSaved]=useState<SavedConversation|null>(null);
  const [history,setHistory]=useState<ConversationSummary[]>([]);
  const [historyLoading,setHistoryLoading]=useState(false);
  const [historyError,setHistoryError]=useState("");
  const [historyRevision,setHistoryRevision]=useState(0);
  const [historyOpen,setHistoryOpen]=useState(false);
  const [draft,setDraft]=useState("");
  const [busy,setBusy]=useState(false);
  const [chatBusy,setChatBusy]=useState(false);
  const [bootError,setBootError]=useState("");
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const [profileOpen,setProfileOpen]=useState(false);
  const [evidence,setEvidence]=useState<CartEvidence|null>(null);
  const [evidenceFailed,setEvidenceFailed]=useState(false);
  const [profileError,setProfileError]=useState("");
  const [cartOpen,setCartOpen]=useState(false);
  const [now,setNow]=useState(Date.now());
  const conversation=useRef<string|undefined>(undefined);
  const operation=useRef(false);
  const abort=useRef<AbortController|null>(null);
  const authVersion=useRef(0);

  function clearAuth() {
    authVersion.current++;
    abort.current?.abort();
    persistToken("");setToken("");setProfile(null);setMessages([]);setCart(EMPTY_CART);setPreview(null);setOrder(null);setTracking("idle");
    conversation.current=undefined;setActiveId(null);setSaved(null);setHistory([]);setHistoryError("");setHistoryLoading(false);setHistoryOpen(false);setDraft("");setError("");setNotice("");setBootError("");setProfileOpen(false);setCartOpen(false);setEvidence(null);setEvidenceFailed(false);
  }
  function onAuth(account: Account) {
    authVersion.current++;
    persistToken(account.token);setToken(account.token);setProfile(null);setBootError("");
  }
  function fail(e:unknown, set:(s:string)=>void=setError) { if(e instanceof ApiError && e.status===401){clearAuth();return;}set(errorText(e)); }
  function installSession(session:Session) {
    conversation.current=session.conversation_id;setActiveId(session.conversation_id);
    setMessages(session.history.map(m=>({...m,id:id()})));
    setPreview(session.preview);
  }
  useEffect(()=>{
    if(!token)return;
    const controller=new AbortController(); const version=authVersion.current;
    Promise.all([
      api<{user:Profile}>("/api/profile",{token,signal:controller.signal}),
      api<Cart>("/api/cart",{token,signal:controller.signal}),
      api<Session>("/api/genie/session",{token,signal:controller.signal}),
      api<{order:Order|null}>("/api/genie/orders/latest",{token,signal:controller.signal}),
     ]).then(([p,c,s,latest])=>{if(controller.signal.aborted||authVersion.current!==version)return;setProfile(p.user);setCart(c);installSession(s);setOrder(latest.order);if(s.preview&&(!sameCart(s.preview,c)))setPreview(null);setBootError("");})
      .catch(e=>{if(controller.signal.aborted)return;if(e instanceof ApiError&&e.status===401)clearAuth();else setBootError(errorText(e));});
    return()=>controller.abort();
  },[token]);

  // History loading is deliberately independent of login and checkout.
  useEffect(()=>{
    if(!token||!profile)return;
    const controller=new AbortController();
    const version=authVersion.current;
    setHistoryLoading(true);setHistoryError("");
    api<{conversations:ConversationSummary[]}>("/api/genie/history",{token,signal:controller.signal})
      .then(r=>{if(!controller.signal.aborted&&authVersion.current===version)setHistory(r.conversations);})
      .catch(e=>{if(!controller.signal.aborted&&authVersion.current===version)setHistoryError(errorText(e));})
      .finally(()=>{if(!controller.signal.aborted&&authVersion.current===version)setHistoryLoading(false);});
    return()=>controller.abort();
  },[token,profile?.id,historyRevision]);

  const bagSignature=cartSignature(cart);
  const preferencesSignature=profile?profileSignature(profile):"";
  // Fetch read-only checks only after the current action concludes. Never present a
  // prior cart's evidence as a match; the server still validates checkout itself.
  useEffect(()=>{
    setEvidence(null);setEvidenceFailed(false);
    if(!token||!profile||!cart.items.length||busy)return;
    const controller=new AbortController();
    api<CartEvidence>("/api/genie/cart-evidence",{token,signal:controller.signal})
      .then(result=>{if(!controller.signal.aborted){if(matchesEvidence(result,cart,profile))setEvidence(result);else setEvidenceFailed(true);}})
      .catch(()=>{if(!controller.signal.aborted)setEvidenceFailed(true);});
    return()=>controller.abort();
  },[token,bagSignature,preferencesSignature,busy,activeId]);
  const currentEvidence=!busy&&evidence&&profile&&matchesEvidence(evidence,cart,profile)?evidence:null;

  useEffect(()=>{if(!preview)return;const t=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(t);},[preview]);
  const orderRef=useRef(order);orderRef.current=order;
  const trackedId=order?.order_id;
  const trackedTerminal=order ? terminal(order.status) : true;
  useEffect(()=>{
    if(!token||!order||trackedTerminal){setTracking("idle");return;}
    const controller=new AbortController();const version=authVersion.current;
    let last=order;
    void watchOrder(token,order.order_id,controller.signal,o=>{
      if(controller.signal.aborted||authVersion.current!==version)return;
      if(o.status===last.status)return;
      if(!isNewerOrder(last,o))return;
      const current=orderRef.current;
      if(!current||current.order_id!==o.order_id||terminal(current.status))return;
      last=o;
      setOrder(current=>current?.order_id===o.order_id&&isNewerOrder(current,o)?o:current);
      setMessages(prev=>[...prev,{id:id(),role:"assistant",kind:"order_update",content:statusMessage[o.status]??o.status}]);
    },state=>{if(!controller.signal.aborted&&authVersion.current===version)setTracking(state);})
      .catch(e=>{if(!controller.signal.aborted&&authVersion.current===version&&e instanceof ApiError&&e.status===401)clearAuth();});
    return()=>controller.abort();
  },[token,trackedId,trackedTerminal,trackingRevision]);

  useEffect(()=>{
    if(!cartOpen||!window.matchMedia("(max-width: 900px)").matches)return;
    const prior=document.activeElement as HTMLElement|null;
    const drawer=document.querySelector<HTMLElement>(".cart-wrapper.drawer-open");
    if(!drawer)return;
    const targets=()=>Array.from(drawer.querySelectorAll<HTMLElement>('button:not(:disabled), [href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled), summary, [tabindex="0"]')).filter(el=>el.getClientRects().length>0);
    targets()[0]?.focus();
    const key=(e:KeyboardEvent)=>{
      if(e.key==="Escape"){e.preventDefault();setCartOpen(false);}
      if(e.key==="Tab"){const list=targets();if(!list.length)return;const first=list[0],last=list.at(-1);
        if(e.shiftKey&&(document.activeElement===first||!drawer.contains(document.activeElement))){e.preventDefault();last?.focus();}
        else if(!e.shiftKey&&(document.activeElement===last||!drawer.contains(document.activeElement))){e.preventDefault();first.focus();}}
    };
    document.addEventListener("keydown",key);
    return()=>{document.removeEventListener("keydown",key);if(prior?.isConnected)prior.focus();};
  },[cartOpen]);
  function begin():boolean {if(operation.current)return false;operation.current=true;setBusy(true);setEvidence(null);setEvidenceFailed(false);setError("");setNotice("");return true;}
  function finish(){operation.current=false;setBusy(false);}

  async function send(message:string) {
    const text=message.trim();if(!token||saved||!text||!begin())return;
    const version=authVersion.current;
    const controller=new AbortController();abort.current=controller;setChatBusy(true);setDraft("");setPreview(null);
    const assistantId=id();
    setMessages(prev=>[...prev,{id:id(),role:"user",content:text},{id:assistantId,role:"assistant",content:"",trace:[]}]);
    const update=(fn:(m:Message)=>Message)=>setMessages(prev=>prev.map(m=>m.id===assistantId?fn(m):m));
    try {
      await streamChat(token,{message:text,conversation_id:conversation.current},event=>{
        if(authVersion.current!==version||controller.signal.aborted)return;
        switch(event.type){
          case "session":conversation.current=event.conversation_id;setActiveId(event.conversation_id);break;
          case "delta":update(m=>({...m,content:m.content+event.text}));break;
          case "tool_start":update(m=>({...m,trace:[...(m.trace??[]),{name:event.name,args:event.arguments,status:"running"}]}));break;
          case "tool_end":update(m=>({...m,trace:(m.trace??[]).map((t,i,a)=>i===a.findLastIndex(x=>x.name===event.name&&x.status==="running")?{...t,status:event.ok?"success":"error",duration:event.duration_ms,summary:event.summary}:t)}));break;
          case "cart":setCart(event.cart);break;
          case "preview":setPreview(event.preview);setNow(Date.now());if(window.matchMedia("(max-width: 900px)").matches)setCartOpen(true);break;
          case "order":setOrder(event.order);setPreview(null);break;
          case "policy":update(m=>({...m,policy:[...new Set([...(m.policy??[]),event.reason])]}));break;
          case "error":setError(event.message);update(m=>({...m,error:true}));break;
          case "done":update(m=>({...m,metrics:event.metrics}));break;
        }
      },controller.signal);
    }catch(e){
      if(controller.signal.aborted){
        update(m=>({...m,content:m.content||"Response stopped.",error:true}));
        setNotice("Response stopped. An in-progress action may have completed; refresh the cart before retrying.");
      }else{
        fail(e);update(m=>({...m,content:m.content||errorText(e),error:true}));
      }
      if(authVersion.current===version){
        try{setCart(await api<Cart>("/api/cart",{token}));}catch{/* retain last authoritative cart */}
      }
    }finally{
      if(abort.current===controller)abort.current=null;
      update(m=>({...m,trace:m.trace?.map(t=>t.status==="running"?{...t,status:"error",summary:"Result not received; refresh before retrying."}:t)}));
      setChatBusy(false);finish();if(authVersion.current===version)setHistoryRevision(v=>v+1);
    }
  }
  async function refresh(){
    if(!token||!begin())return;
    try{
      const [c,s,latest]=await Promise.all([api<Cart>("/api/cart",{token}),api<Session>("/api/genie/session",{token}),api<{order:Order|null}>("/api/genie/orders/latest",{token})]);
      setCart(c);
      const changed=conversation.current!==s.conversation_id;
      if(changed){installSession(s);setHistoryRevision(v=>v+1);}
      else {conversation.current=s.conversation_id;setActiveId(s.conversation_id);}
      // Do not resurrect a stale preview after an external cart mutation.
      const same=s.preview&&sameCart(s.preview,c);
      setPreview(!changed&&same&&preview?s.preview:null);setOrder(current=>latest.order&&current?.order_id===latest.order.order_id&&!isNewerOrder(current,latest.order)?current:latest.order);setNow(Date.now());setTrackingRevision(v=>v+1);setNotice("Cart refreshed.");
    }catch(e){fail(e);}finally{finish();}
  }
  async function quantity(dishId:string,qty:number){
    const selected=cart.items.find(i=>i.dish_id===dishId);
    const cap=currentEvidence?.constraints.maxTotal;
    if(selected&&cap!==undefined&&qty>selected.qty&&cart.total+(qty-selected.qty)*selected.price>cap){
      setError(`That quantity would exceed the active request budget of ₹${cap}. Ask Genie to change the budget first.`);return;
    }
    if(!token||!begin())return;
    try{
      setCart(await api<Cart>(`/api/cart/items/${encodeURIComponent(dishId)}`,{token,method:"PUT",body:{qty}}));
      setPreview(null);setNotice("Cart updated. Review a new preview before confirming.");
    }catch(e){fail(e);}finally{finish();}
  }
  async function newChat(){
    if(!token||!begin())return;
    try{
      await api<void>("/api/genie/reset",{token,method:"POST"});
      conversation.current=undefined;setActiveId(null);setSaved(null);setHistoryOpen(false);setMessages([]);setDraft("");setPreview(null);setHistoryRevision(v=>v+1);
      // Resetting chat does not delete the cart or order.
      setCart(await api<Cart>("/api/cart",{token}));setNotice("New chat started. Previous messages are in Recent chats; your cart is retained.");
    }catch(e){fail(e);}finally{finish();}
  }
  async function openSaved(conversationId:string){
    if(!token||conversationId===activeId||!begin())return;
    const version=authVersion.current;
    try{
      const record=await api<SavedConversation>("/api/genie/history/"+encodeURIComponent(conversationId),{token});
      if(authVersion.current!==version)return;
      setSaved(record);setHistoryOpen(false);setCartOpen(false);
    }catch(e){if(authVersion.current===version)fail(e,setHistoryError);}finally{finish();}
  }
  async function resumeSaved(){
    if(!token||!saved||!begin())return;
    const version=authVersion.current;
    try {
      const next=await api<Session>("/api/genie/history/"+encodeURIComponent(saved.conversation_id)+"/continue",{token,method:"POST"});
      if(authVersion.current!==version)return;
      installSession(next);setSaved(null);setDraft("");setPreview(null);setHistoryOpen(false);setHistoryRevision(v=>v+1);
      setNotice("Conversation continued. Your current cart is retained; previous approvals and request limits are not restored. Restate any special limits before checkout.");
      try{setCart(await api<Cart>("/api/cart",{token}));}catch{/* keep last known cart; user can refresh */}
    }catch(e){if(authVersion.current===version)fail(e);}finally{finish();}
  }
  function reusePrompt(text:string){
    setSaved(null);setHistoryOpen(false);setDraft(text.slice(0,2000));setNotice("Prompt copied to the composer. Review it before sending.");
    requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message Genie"]')?.focus());
  }
  async function editHistory(id:string,title?:string){
    if(!token||!begin())return;
    try{
      await api<void>("/api/genie/history/"+encodeURIComponent(id),{token,method:title===undefined?"DELETE":"PATCH",body:title===undefined?undefined:{title}});
      if(title===undefined){setHistory(h=>h.filter(c=>c.conversation_id!==id));if(saved?.conversation_id===id)setSaved(null);}
      else{setHistory(h=>h.map(c=>c.conversation_id===id?{...c,title}:c));setSaved(s=>s?.conversation_id===id?{...s,title}:s);}
      setHistoryRevision(v=>v+1);setNotice(title===undefined?"Conversation deleted.":"Conversation renamed.");
    }catch(e){fail(e,setHistoryError);}finally{finish();}
  }
  function backToChat(){setSaved(null);setHistoryOpen(false);}
  async function saveProfile(form:ProfileForm){
    if(!token||!begin())return;setProfileError("");
    try{
      const result=await api<{user:Profile;cart:Cart;removed_items:{name:string}[]}>("/api/profile",{token,method:"PUT",body:form});
      setProfile(result.user);setCart(result.cart);setPreview(null);setProfileOpen(false);
      setNotice(result.removed_items.length?`Updated preferences. Removed ${result.removed_items.map(i=>i.name).join(", ")}.`:"Preferences saved. Please review a fresh preview.");
    }catch(e){fail(e,setProfileError);}finally{finish();}
  }
  async function logout(){
    if(!token||!begin())return;
    try{await api<void>("/api/auth/logout",{token,method:"POST"});}catch{/* always clear browser session */}
    finally{clearAuth();finish();}
  }

  if(!token)return <Auth onAuth={onAuth}/>;
  if(!profile)return <main className="loading-screen" aria-busy={!bootError}><Brand/>{!bootError&&<div className="boot-skeleton" aria-hidden="true"><i/><i/><i/><div><i/><i/></div></div>}<p role="status">{bootError||"Loading your account…"}</p>{bootError&&<button className="secondary" onClick={()=>location.reload()}>Retry connection</button>}<button className="text-button" onClick={clearAuth}>Return to sign in</button></main>;

  const historyProps={items:history.filter(c=>c.conversation_id!==activeId),selected:saved?.conversation_id??null,loading:historyLoading,error:historyError,busy,onOpen:(value:string)=>void openSaved(value),onRetry:()=>setHistoryRevision(v=>v+1),onRename:(id:string,title:string)=>void editHistory(id,title),onDelete:(id:string)=>void editHistory(id)};
  return <div className="app-shell">
    <aside className="sidebar">
      <Brand/>
      <button className="new-chat" disabled={busy} onClick={()=>void newChat()}><Plus size={19}/> New chat</button>
      <div className="nav-section"><button className={saved?"nav-item":"nav-item selected"} aria-current={!saved?"page":undefined} disabled={busy} onClick={backToChat}><MessageCircle size={19}/> Current chat</button><button className="nav-item" disabled={busy} onClick={()=>{setProfileOpen(true);setProfileError("");}}><Settings2 size={19}/> Preferences</button><button className="nav-item mobile-only" onClick={()=>setCartOpen(true)}><ShoppingBasket size={19}/> Cart</button></div>
      <HistoryList {...historyProps}/>
      <div className="sidebar-note"><ShieldCheck size={22}/><div><strong>Order with confidence.</strong><p>Your diet and allergens are checked by the backend. You approve every order.</p></div></div>
      <div className="account-area"><div className="profile-avatar">{profile.email[0]?.toUpperCase()??"T"}</div><div className="account-detail"><strong>{profile.email.split("@")[0]}</strong><small>{profile.city} · {dietLabel(profile.diet)}</small></div><button className="logout" aria-label="Sign out" title="Sign out" disabled={busy} onClick={()=>void logout()}><LogOut size={18}/></button></div>
    </aside>
    <main className="workspace">
      <header className="topbar"><div className="mobile-brand"><Brand/></div><div className="workspace-title"><div className="header-spark"><Sparkles size={19}/></div><div><strong>Genie</strong><small>Food ordering assistant</small></div></div><div className="header-actions"><button className="location-pill" aria-label="Delivery preferences" onClick={()=>{setProfileOpen(true);setProfileError("");}} disabled={busy}><MapPin size={17}/><span>{profile.city}</span><ChevronDown size={14}/></button><button className="mobile-new icon-btn mobile-history" aria-label="Chat history" title="Chat history" disabled={busy} onClick={()=>setHistoryOpen(true)}><History size={19}/></button><button className="mobile-new icon-btn" aria-label="New conversation" disabled={busy} onClick={()=>void newChat()}><Plus size={20}/></button><button className="mobile-cart" aria-label="Open cart" disabled={!!saved} onClick={()=>setCartOpen(true)}><ShoppingBasket size={21}/><span>{cart.items.length}</span></button><button className="mobile-logout icon-btn" disabled={busy} aria-label="Sign out" onClick={()=>void logout()}><LogOut size={19}/></button></div></header>
      {(error||notice||bootError)&&<div className={`notice ${error||bootError?"notice-error":""}`} role={error||bootError?"alert":"status"}>{error||bootError?<AlertCircle size={17}/>:<ShieldCheck size={17}/>}<span>{error||bootError||notice}</span><button className="icon-btn" aria-label="Dismiss message" onClick={()=>{setError("");setNotice("");setBootError("");}}><X size={16}/></button></div>}
      <div className={saved?"workspace-body archive-mode":"workspace-body"}>
        {saved?<SavedChat record={saved} onBack={backToChat} onContinue={()=>void resumeSaved()} onReuse={reusePrompt} busy={busy}/>:<>
        <Chat key={activeId??"current"} token={token??undefined} messages={messages} profile={profile} draft={draft} onDraft={setDraft} onSend={v=>void send(v)} busy={busy} chatBusy={chatBusy} onStop={()=>abort.current?.abort()} hasCart={cart.items.length>0} evidence={currentEvidence} preview={preview}/>
        {cartOpen&&<button className="drawer-backdrop" aria-label="Close cart" onClick={()=>setCartOpen(false)}/>}
        <div className={`cart-wrapper ${cartOpen?"drawer-open":""}`} role={cartOpen?"dialog":undefined} aria-modal={cartOpen?true:undefined} aria-label={cartOpen?"Shopping bag":undefined}><button className="drawer-close secondary" onClick={()=>setCartOpen(false)}><ArrowLeft size={16}/> Back to chat</button><CartPanel cart={cart} preview={preview} order={order} tracking={tracking} profile={profile} busy={busy} now={now} evidence={currentEvidence} evidenceFailed={evidenceFailed}
          onQuantity={(d,q)=>void quantity(d,q)} onCheckout={()=>void send("checkout")} onApprove={()=>void send("yes")} onReject={()=>void send("no")}
          onCancel={()=>void send(`Cancel order ${order?.order_id??""}`)} onRefresh={()=>void refresh()}/></div>
        </>}
      </div>
    </main>
    {historyOpen&&<HistoryDialog {...historyProps} onClose={()=>setHistoryOpen(false)}/>}
    {profileOpen&&<ProfileModal token={token} profile={profile} onSave={v=>void saveProfile(v)} onClose={()=>setProfileOpen(false)} busy={busy} error={profileError}/>}
    <span className="sr-only" aria-live="polite">{chatBusy?"Genie is responding":""}</span>
  </div>;
}
