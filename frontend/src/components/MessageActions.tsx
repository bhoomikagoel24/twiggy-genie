import { useState } from "react";
import { Copy, RotateCcw, Check } from "lucide-react";
export function MessageActions({text,onReuse,disabled=false}:{text:string;onReuse?:()=>void;disabled?:boolean}){
  const [status,setStatus]=useState("");
  async function copy(){
    try{await navigator.clipboard.writeText(text);setStatus("Copied");}
    catch{setStatus("Select text to copy manually");}
  }
  return <span className="message-actions">
    <button type="button" className="message-action" title="Copy message" aria-label="Copy message" onClick={()=>void copy()}>{status==="Copied"?<Check size={14}/>:<Copy size={14}/>}</button>
    {onReuse&&<button type="button" className="message-action" title="Reuse prompt" aria-label="Reuse prompt" disabled={disabled} onClick={onReuse}><RotateCcw size={14}/></button>}
    {status&&<small role="status">{status}</small>}
  </span>;
}
