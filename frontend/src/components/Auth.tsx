import { useState } from "react";
import type { FormEvent } from "react";
import { ArrowRight, Eye, EyeOff, ShieldCheck, ShoppingBag } from "lucide-react";
import { api, errorText } from "../api";
import type { Account } from "../types";
import { defaultProfile, ProfileFields } from "./ProfileFields";

export function Brand() {
  return <div className="brand"><span className="brandmark twiggy-mark" aria-hidden="true">t<span/></span><div><span className="brand-word">twiggy<span>.</span></span><small>GENIE</small></div></div>;
}
export function Auth({ onAuth }: { onAuth: (account: Account) => void }) {
  const [mode,setMode] = useState<"login"|"signup">("login");
  const [email,setEmail] = useState("");
  const [password,setPassword] = useState("");
  const [visible,setVisible] = useState(false);
  const [profile,setProfile] = useState(defaultProfile);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault(); if (busy) return;
    setBusy(true); setError("");
    try {
      const account = await api<Account>(`/api/auth/${mode}`, {method:"POST",body:mode==="login"?{email,password}:{email,password,...profile}});
      onAuth(account);
    } catch(e) {setError(errorText(e));} finally {setBusy(false);}
  }
  return <main className="auth-shell">
    <section className="auth-hero">
      <Brand/>
      <div className="auth-pitch"><h1>Good food.<br/><em>Your way.</em></h1><p>Tell us what you want. We’ll find the right food for your taste, budget and dietary preferences.</p>
      <div className="auth-points"><span><ShieldCheck size={20}/> Profile-aware food checks</span><span><ShoppingBag size={20}/> Preview every order before you confirm</span></div></div>
      <small className="auth-foot">Simulated ordering experience</small>
    </section>
    <section className="auth-form-wrap"><div className="auth-form">
      <div className="mobile-brand"><Brand/></div>
      <h2>{mode==="login"?"Welcome back":"Create your account"}</h2>
      <p className="muted">{mode==="login"?"Sign in to find your next favourite meal.":"Set your preferences so Genie can tailor your orders."}</p>
      <form onSubmit={submit}>
        <label>Email address<input type="email" autoComplete="email" maxLength={254} placeholder="you@example.com" required value={email} onChange={e=>setEmail(e.target.value)}/></label>
        <label>Password<div className="password-field"><input type={visible?"text":"password"} autoComplete={mode==="signup"?"new-password":"current-password"} placeholder={mode==="signup"?"At least 12 characters":"Enter your password"} required minLength={mode==="signup"?12:1} maxLength={128} value={password} onChange={e=>setPassword(e.target.value)}/><button type="button" aria-label={visible?"Hide password":"Show password"} onClick={()=>setVisible(!visible)}>{visible?<EyeOff size={18}/>:<Eye size={18}/>}</button></div></label>
        {mode==="signup"&&<ProfileFields value={profile} onChange={setProfile}/>}
        {error&&<p className="error-note" role="alert">{error}</p>}
        <button type="submit" className="primary auth-submit" disabled={busy}>{busy?"Please wait…":mode==="login"?"Sign in":"Create account"}<ArrowRight size={18}/></button>
      </form>
      <p className="auth-switch">{mode==="login"?"New to Twiggy?":"Already have an account?"} <button type="button" onClick={()=>{setMode(mode==="login"?"signup":"login");setError("");}}>{mode==="login"?"Create an account":"Sign in"}</button></p>
      <p className="privacy-note">Chat requests and relevant food preferences are processed by our configured AI provider. Do not enter payment details or passwords in chat.</p>
    </div></section>
  </main>;
}
