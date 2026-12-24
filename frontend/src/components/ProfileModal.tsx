import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { X } from "lucide-react";
import { ProfileFields } from "./ProfileFields";
import { McpConnect } from "./McpConnect";
import type { Profile, ProfileForm } from "../types";

export function ProfileModal({ token, profile, onSave, onClose, busy, error }: {token:string;profile:Profile;onSave:(v:ProfileForm)=>void;onClose:()=>void;busy:boolean;error:string}) {
  const [form,setForm]=useState<ProfileForm>({address:profile.address??"",city:profile.city,diet:profile.diet,allergens:profile.allergens,budget:profile.budget});
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const d=dialog.current;d?.showModal();return()=>d?.close();},[]);
  function submit(e:FormEvent){e.preventDefault();onSave(form);}
  return <dialog className="profile-dialog" aria-labelledby="profile-title" ref={dialog} onCancel={e=>{e.preventDefault();if(!busy)onClose();}}>
    <div className="modal-head"><div><h2 id="profile-title">Delivery preferences</h2><p>Changes may remove incompatible items and invalidate your preview.</p></div><button className="icon-btn" aria-label="Close profile" disabled={busy} onClick={onClose}><X size={22}/></button></div>
    <form onSubmit={submit}><ProfileFields value={form} onChange={setForm}/>{error&&<p role="alert" className="error-note">{error}</p>}<div className="modal-actions"><button type="button" className="secondary" disabled={busy} onClick={onClose}>Cancel</button><button type="submit" className="primary" disabled={busy}>{busy?"Saving…":"Save preferences"}</button></div></form>
    <McpConnect token={token} disabled={busy}/>
  </dialog>;
}
