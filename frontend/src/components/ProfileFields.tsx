import type { ProfileForm } from "../types";

export const CITIES = ["Bengaluru", "Chennai", "Delhi", "Hyderabad", "Mumbai", "Pune"];
export const DIETS = [
  ["veg", "Vegetarian"],
  ["jain", "Jain"],
  ["eggetarian", "Eggetarian"],
  ["nonveg", "Non-vegetarian"],
] as const;
export const ALLERGENS = [["peanut", "Peanut"], ["tree_nut", "Tree nuts"], ["dairy", "Dairy"], ["gluten", "Gluten"], ["soy", "Soy"], ["egg", "Egg"], ["shellfish", "Shellfish"]] as const;
export const defaultProfile: ProfileForm = { address: "", city: "Bengaluru", diet: "veg", allergens: [], budget: 500 };
export const dietLabel = (diet: string) => DIETS.find(d => d[0] === diet)?.[1] ?? diet;
export function ProfileFields({ value, onChange }: { value: ProfileForm; onChange: (form: ProfileForm) => void }) {
  return <>
    <div className="field-row">
      <label>Delivery city<select value={value.city} onChange={e => onChange({...value, city:e.target.value})}>{CITIES.map(c => <option key={c}>{c}</option>)}</select></label>
      <label>Diet<select value={value.diet} onChange={e => onChange({...value, diet:e.target.value as ProfileForm["diet"]})}>{DIETS.map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select></label>
    </div>
    <label>Delivery address<input value={value.address} required minLength={5} maxLength={300} placeholder="House, street, locality" autoComplete="street-address" onChange={e => onChange({...value,address:e.target.value})}/></label>
    <label>Default budget (₹)<input type="number" min={1} max={100000} required value={value.budget || ""} onChange={e => onChange({...value,budget:Number(e.target.value)})}/></label>
    <fieldset className="allergens"><legend>Allergens to avoid</legend><div className="chips">{ALLERGENS.map(([v,l]) => <button type="button" className={value.allergens.includes(v)?"chip active":"chip"} aria-pressed={value.allergens.includes(v)} key={v} onClick={()=>onChange({...value,allergens:value.allergens.includes(v)?value.allergens.filter(a=>a!==v):[...value.allergens,v]})}>{l}</button>)}</div></fieldset>
    <p className="field-note">Diet and allergens are enforced by the backend. Delivery estimates use the city's dataset coordinates.</p>
  </>;
}
