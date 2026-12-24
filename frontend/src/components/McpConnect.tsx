import { useId, useState } from "react";
import { ChevronDown, Code2, Copy, Eye, EyeOff, LockKeyhole } from "lucide-react";

const TOOLS = [
  ["search_restaurants","Discover compatible dishes"],
  ["get_menu","Inspect a restaurant menu"],
  ["add_to_cart","Set quantity or remove an item"],
  ["view_cart","Read your current cart"],
  ["preview_order","Generate an expiring confirmation"],
  ["place_order","Submit an approved confirmation"],
  ["track_order","Get simulated order status"],
  ["cancel_order","Cancel before preparation"],
] as const;

/** Opt-in settings panel. It never connects or authorizes Genie itself. */
export function McpConnect({ token, disabled = false }: {token:string; disabled?:boolean}) {
  const [expanded,setExpanded]=useState(false);
  const panelId=useId();
  return <section className="developer-integration">
    <button type="button" className="developer-toggle" disabled={disabled} aria-expanded={expanded} aria-controls={panelId} onClick={()=>setExpanded(v=>!v)}>
      <Code2 size={17}/><span>Developer integration<small>Optional · external MCP clients</small></span><ChevronDown size={16} className={expanded?"developer-chevron expanded":"developer-chevron"}/>
    </button>
    <div id={panelId} hidden={!expanded}>{expanded&&<IntegrationDetails token={token}/>}</div>
  </section>;
}

function IntegrationDetails({ token }: {token:string}) {
  const [revealed,setRevealed]=useState(false);
  const [notice,setNotice]=useState("");
  // Vite's dev server proxies REST, but MCP clients use the backend directly.
  const origin=import.meta.env.DEV?"http://localhost:3000":window.location.origin;
  const endpoint=origin+"/mcp";
  const inspector='npx @modelcontextprotocol/inspector --cli '+endpoint+' --transport http';
  const auth=' --header "Authorization: Bearer $token"';
  const command=inspector+' --method tools/list'+auth;
  const trapCommand=inspector+' --method tools/call --tool-name add_to_cart --tool-arg dish_id=D2103 --tool-arg qty=1'+auth;
  const example='$profile = @{ diet = "veg"; allergens = @("peanut"); city = "Bengaluru"; budget = 500 } | ConvertTo-Json -Compress\n'+
    '$token = (Invoke-RestMethod -Method Post -Uri "'+origin+'/api/eval/token" -ContentType "application/json" -Body $profile).token';
  async function copy(value:string,label:string) {
    try{await navigator.clipboard.writeText(value);setNotice(label+" copied.");}
    catch{setNotice("Clipboard unavailable. Select the text and copy it manually.");}
  }
  return <div className="integration-details">
    <p className="integration-intro">Genie uses MCP automatically. Configure a separate client only if you want to access Twiggy outside this app.</p>
    <section className="connect-section">
      <h3>External server details</h3>
      <div className="connect-meta"><span>Transport</span><strong>Streamable HTTP</strong></div>
      <div className="connect-meta"><span>Authentication</span><strong>Bearer token</strong></div>
      <label>Endpoint<div className="copy-field"><input readOnly value={endpoint} aria-label="MCP endpoint"/><button type="button" className="icon-btn" title="Copy endpoint" aria-label="Copy endpoint" onClick={()=>void copy(endpoint,"Endpoint")}><Copy size={17}/></button></div></label>
      <details className="connection-secret" onToggle={e=>{if(!e.currentTarget.open)setRevealed(false);}}>
        <summary><LockKeyhole size={15}/> Use your own account (optional)</summary>
        <div className="credential-body"><p>Only share this with a trusted client. It can act on your account, including placing or cancelling orders. Signing out revokes this token.</p>
        <button className="secondary" type="button" onClick={()=>{setRevealed(v=>!v);setNotice("");}}>{revealed?<EyeOff size={16}/>:<Eye size={16}/>} {revealed?"Hide credential":"Reveal credential"}</button>
        {revealed&&<><label>Authorization header<div className="copy-field"><input aria-label="Authorization header" readOnly value={"Bearer "+token}/><button className="icon-btn" type="button" title="Copy private credential" aria-label="Copy private credential" onClick={()=>void copy("Bearer "+token,"Private credential")}><Copy size={17}/></button></div></label><small>Do not include this in screenshots or commit it to GitHub.</small></>}
        </div>
      </details>
    </section>
    <details className="connect-section integration-guide">
      <summary>External client setup guide</summary>
      <div className="guide-content"><h3>Try with MCP Inspector</h3><p>Recommended: use a fresh, isolated evaluation account to test tools. In PowerShell, run these commands with the server available.</p>
      <div className="command-label"><strong>1. Create test token</strong><button type="button" className="text-button" onClick={()=>void copy(example,"Test token command")}>Copy</button></div>
      <pre className="command-block">{example}</pre>
      <div className="command-label"><strong>2. Discover tools</strong><button type="button" className="text-button" onClick={()=>void copy(command,"Inspector command")}>Copy</button></div>
      <pre className="command-block">{command}</pre>
      <details className="connect-trap"><summary>Inspect a real allergen guardrail</summary><p>Using the fresh vegetarian, peanut-excluding evaluation profile above, attempt to add the dataset dish D2103 (Lemon Rice containing peanut). Expect the MCP tool to return an error and leave the cart unchanged.</p><div className="command-label"><strong>Run a blocked tool call</strong><button type="button" className="text-button" onClick={()=>void copy(trapCommand,"Guardrail command")}>Copy</button></div><pre className="command-block">{trapCommand}</pre></details>
      <p>External clients must obtain explicit user approval before placing an order. The server validates the confirmation ID, cart snapshot and expiry, and requires an additional acknowledgement above ₹2,000.</p>
      </div>
    </details>
    <details className="connect-section integration-guide"><summary>Tool contract · 8 tools</summary><div className="tool-contract">{TOOLS.map(([name,desc])=><div key={name}><code>{name}</code><small>{desc}</small></div>)}</div></details>
    <p role="status" className="copy-feedback">{notice}</p>
  </div>;
}
