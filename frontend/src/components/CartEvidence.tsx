import { AlertTriangle, CheckCircle2, ChevronDown, Clock, Flame, ShieldCheck, Star } from "lucide-react";
import { money } from "../api";
import type { CartEvidence } from "../evidence";
import { dietLabel } from "./ProfileFields";

const labels = (values: string[]) => values.map(a=>a.replaceAll("_"," ")).join(", ");
export function ItemFacts({ item }: {item: CartEvidence["items"][number]}) {
  const f=item.facts;
  if(!f)return <small className="evidence-warning">Catalogue details unavailable</small>;
  return <div className="item-facts">
    <small className="item-restaurant">{f.restaurant} · {f.cuisine}</small>
    <div className="fact-chips">
      <span><Clock size={12}/>{f.eta_min} min est.</span>
      <span><Flame size={12}/>{f.spice}/5</span>
      <span><Star size={12}/>{f.rating.toFixed(1)}</span>
      <span>{f.jain?"Jain-friendly":f.diet==="egg"?"Contains egg":dietLabel(f.diet)}</span>
    </div>
    {!f.open&&<small className="evidence-warning">Restaurant currently closed</small>}
  </div>;
}

export function EvidencePanel({ evidence, unavailable }: { evidence: CartEvidence|null; unavailable: boolean }) {
  if(!evidence)return <p className="evidence-loading" role="status">{unavailable?"Catalogue checks unavailable. Refresh the bag to retry.":"Checking catalogue details…"}</p>;
  const c=evidence.constraints;
  const hasRequest=c.maxTotal!==undefined||c.maxEta!==undefined||c.minSpice!==undefined||c.maxSpice!==undefined||!!c.diet||c.allergens.length>0;
  const allProfile=evidence.items.every(i=>i.facts&&!i.profile_issue&&i.facts.open);
  const validRequest=!evidence.request_issue&&evidence.items.every(i=>i.facts&&!i.request_issue&&i.facts.open);
  const issues=[...new Set(evidence.items.flatMap(i=>[i.profile_issue,i.request_issue]).concat(evidence.request_issue).filter((i):i is string=>!!i))];
  return <section className="evidence-panel" aria-label="Catalogue and request checks">
    <div className="evidence-heading">{allProfile?<ShieldCheck size={18}/>:<AlertTriangle size={18}/>}<div><h3>Catalogue checks</h3><p>Current bag · based on supplied data</p></div></div>
    <div className={allProfile?"evidence-pass":"evidence-warning"}>{allProfile?<CheckCircle2 size={15}/>:<AlertTriangle size={15}/>}<span>{allProfile?"Matches saved dietary and allergen preferences; restaurant open":"One or more profile or availability checks need attention"}</span></div>
    {evidence.eta_min!==null&&<div className="evidence-fact"><span>Estimated delivery</span><strong>{evidence.eta_min} min</strong></div>}
    {hasRequest&&<div className="request-checks">
      <div className={validRequest?"evidence-pass":"evidence-warning"}>{validRequest?<CheckCircle2 size={15}/>:<AlertTriangle size={15}/>}<span>{validRequest?"Matches recognized chat constraints":"Chat constraint mismatch"}</span></div>
      {c.maxTotal!==undefined&&<div className="evidence-fact"><span>Requested max total</span><strong>{money(evidence.total)} / {money(c.maxTotal)}</strong></div>}
      {c.maxEta!==undefined&&<div className="evidence-fact"><span>Requested delivery</span><strong>≤ {c.maxEta} min</strong></div>}
      {(c.minSpice!==undefined||c.maxSpice!==undefined)&&<div className="evidence-fact"><span>Requested spice</span><strong>{c.minSpice??0}–{c.maxSpice??5}/5</strong></div>}
      {c.diet&&<div className="evidence-fact"><span>Requested diet</span><strong>{dietLabel(c.diet)}</strong></div>}
      {c.allergens.length>0&&<div className="evidence-fact"><span>Requested exclusions</span><strong>{labels(c.allergens)}</strong></div>}
    </div>}
    {issues.length>0&&<ul className="evidence-issues">{issues.map(i=><li key={i}>{i}</li>)}</ul>}
    <details className="allergen-details"><summary>Declared allergens <ChevronDown size={14}/></summary>
      {evidence.items.map(i=><p key={i.dish_id}><strong>{i.name}</strong><span>{i.facts?.declared_allergens==null?"Not verified":i.facts.declared_allergens.length?labels(i.facts.declared_allergens):"None declared"}</span></p>)}
    </details>
    <p className="evidence-note">Dataset estimates, not a delivery guarantee. Allergen declarations do not establish absence of cross-contact.</p>
  </section>;
}
