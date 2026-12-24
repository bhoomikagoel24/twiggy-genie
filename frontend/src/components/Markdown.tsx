import { Fragment, type ReactNode } from "react";

/** Small deliberately bounded Markdown subset for assistant messages.
 * React text nodes escape HTML. No raw HTML, embeds, image URLs or eval. */
export function safeLink(raw:string):string|undefined {
  try {const u=new URL(raw);return u.protocol==="https:"||u.protocol==="http:"?u.href:undefined;}catch{return undefined;}
}
function Inline({text}:{text:string}){
  const pattern=/(`[^`\n]+`|\*\*[^*\n]+\*\*|__[^_\n]+__|\*[^*\n]+\*|\[[^\]\n]+\]\([^\s)]+\))/g;
  const out:ReactNode[]=[];let at=0;
  for(const m of text.matchAll(pattern)){
    const i=m.index??0;if(i>at)out.push(text.slice(at,i));const token=m[0];const key=i;
    if(token.startsWith("`"))out.push(<code key={key}>{token.slice(1,-1)}</code>);
    else if(token.startsWith("**")||token.startsWith("__"))out.push(<strong key={key}>{token.slice(2,-2)}</strong>);
    else if(token.startsWith("*"))out.push(<em key={key}>{token.slice(1,-1)}</em>);
    else {const parts=/^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);const href=parts&&safeLink(parts[2]);out.push(href?<a key={key} href={href} target="_blank" rel="noopener noreferrer">{parts![1]}</a>:<Fragment key={key}>{parts?.[1]??token}</Fragment>);}
    at=i+token.length;
  }
  if(at<text.length)out.push(text.slice(at));return <>{out}</>;
}
const header=/^#{1,6}\s+(.+)$/;
const list=/^\s*(?:([-+*])|(\d+)\.)\s+(.+)$/;
const cells=(s:string)=>s.trim().replace(/^\|/,"").replace(/\|$/,"").split("|").map(c=>c.trim());
const separator=(s:string)=>s.includes("|")&&cells(s).every(c=>/^:?-{3,}:?$/.test(c));
export function Markdown({text}:{text:string}){
  const lines=text.replace(/\r\n/g,"\n").split("\n");const result:ReactNode[]=[];
  let i=0;
  while(i<lines.length){
    const line=lines[i];const key=i;
    if(!line.trim()){i++;continue;}
    if(/^\s*```/.test(line)){
      const label=line.trim().slice(3).trim();const block:string[]=[];i++;
      while(i<lines.length&&!/^\s*```\s*$/.test(lines[i]))block.push(lines[i++]);
      if(i<lines.length)i++;
      result.push(<div key={key} className="markdown-code">{label&&<small>{label}</small>}<pre><code>{block.join("\n")}</code></pre></div>);continue;
    }
    const h=header.exec(line);
    if(h){result.push(<h3 key={key}><Inline text={h[1]}/></h3>);i++;continue;}
    if(line.includes("|")&&i+1<lines.length&&separator(lines[i+1])){
      const head=cells(line);i+=2;const rows:string[][]=[];
      while(i<lines.length&&lines[i].trim()&&lines[i].includes("|"))rows.push(cells(lines[i++]));
      result.push(<div className="markdown-table" key={key} tabIndex={0} role="region" aria-label="Scrollable table"><table><thead><tr>{head.map((c,j)=><th scope="col" key={j}><Inline text={c}/></th>)}</tr></thead><tbody>{rows.map((r,k)=><tr key={k}>{head.map((_,j)=><td key={j}><Inline text={r[j]??""}/></td>)}</tr>)}</tbody></table></div>);continue;
    }
    const l=list.exec(line);
    if(l){const ordered=!!l[2];const items:string[]=[];
      while(i<lines.length){const next=list.exec(lines[i]);if(!next||!!next[2]!==ordered)break;items.push(next[3]);i++;}
      const children=items.map((item,j)=><li key={j}><Inline text={item}/></li>);
      result.push(ordered?<ol key={key} start={Number(l[2])}>{children}</ol>:<ul key={key}>{children}</ul>);continue;
    }
    if(/^\s*>\s?/.test(line)){const quote:string[]=[];while(i<lines.length&&/^\s*>\s?/.test(lines[i]))quote.push(lines[i++].replace(/^\s*>\s?/,""));result.push(<blockquote key={key}><Inline text={quote.join("\n")}/></blockquote>);continue;}
    if(/^\s*(?:---+|\*\*\*+)\s*$/.test(line)){result.push(<hr key={key}/>);i++;continue;}
    const paragraph=[line];i++;
    while(i<lines.length&&lines[i].trim()&&!header.test(lines[i])&&!list.test(lines[i])&&!/^\s*(?:```|>|---+)/.test(lines[i])&&!(lines[i].includes("|")&&i+1<lines.length&&separator(lines[i+1])))paragraph.push(lines[i++]);
    result.push(<p key={key}><Inline text={paragraph.join("\n")}/></p>);
  }
  return <div className="markdown">{result}</div>;
}
