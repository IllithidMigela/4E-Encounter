import type { Entry } from "../4ebuild/data/types";
import { stripTags } from "../monsterParse";

type Section = {label:string; rows:string[]; range?:string};
const clean = (html:string)=>stripTags(html).replace(/&nbsp;|&#160;|\s/gi,"");
const field = (row:string)=>clean(row.match(/<th[^>]*>([\s\S]*?)<\/th>/i)?.[1]??"").replace(/[：:]$/,"");

// 档位只继承基础字段，不能继承相邻强化档位的改动。保留原威能 ID 用于次数追踪。
export function augmentChoices(power:Entry):Entry[] {
  const html = power.details || power.fields?.details || "";
  if (!/强化\s*\d/.test(html)) return [];
  const base:Section={label:"未强化",rows:[]};
  const sections=[base];
  let current=base;
  for (const row of html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)??[]) {
    const text=clean(row);
    if (/^强化\d+/.test(text) && !/<\/th>\s*<td/i.test(row)) {
      current={label:text,rows:[]};
      sections.push(current);
    } else if (current!==base && /^(近战|远程|近程|区域|范围|自身)/.test(text) && !/<\/th>\s*<td/i.test(row)) {
      current.range=text;
    } else current.rows.push(row);
  }
  if (sections.length===1) return [];
  return sections.map(section=>{
    const replacements=new Set(section.rows.map(field).filter(Boolean));
    const inherited=section===base?[]:base.rows.filter(r=>!replacements.has(field(r)));
    const rows=section.rows.map(row=>{
      if (section===base || !row.includes("同上")) return row;
      const original=base.rows.find(r=>field(r)===field(row));
      const value=original?.match(/<td[^>]*>([\s\S]*?)<\/td>/i)?.[1];
      return value?row.replace("同上",()=>value.replace(/。$/,"")):row;
    });
    const details="<table><tbody>"+[...inherited,...rows].join("")+"</tbody></table>";
    const range=section.range||power.range||power.fields?.range;
    return {...power,name:power.name+" · "+section.label,range,details,
      fields:{...power.fields,details,...(range?{range}:{})}};
  });
}
