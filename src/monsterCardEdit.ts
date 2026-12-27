import type { CombatantStats } from "./types";
import { parseCreature } from "./monsterParse";
import { descriptionText } from "./monsterEffectEdit";

const stats = {生命值:"maxHp",重伤:"bloodied",先攻:"init",AC:"ac",强韧:"fort",反射:"ref",意志:"will",速度:"speed"} as const;
type Field = {label:string; value:string; start:number; end:number; group:string; numeric:boolean};
export function cardFields(c: CombatantStats) {
  const raw=c.rawText ?? "";
  const fields: Field[]=[];
  let group="基本资料", span=0;
  function add(label:string,start:number,source:string,value=descriptionText(source),numeric=false) {
    fields.push({label,start,end:start+source.length,value,group,numeric});
  }
  add("怪物名称",-1,"",c.name);
  add("英文名",-2,"",c.nameEn ?? "");
  const re=/<span\b[^>]*>([\s\S]*?)<\/span>|<div class="?(bold font-size-h4 bg-category|bold bg-power|description)"?>([\s\S]*?)<\/div>/g;
  for (const m of raw.matchAll(re)) {
    const start=m.index!+m[0].indexOf(">")+1;
    const text=m[1] ?? m[3];
    if (m[2]?.includes("bg-category")) {
      group=descriptionText(text);
      add("动作分区",start,text);
    } else if (m[2]==="bold bg-power") {
      const title=text.replace(/^(?:\{\{[^}]+\}\}\s*)+/,"").replace(/(?:\{\{[^}]+\}\})+$/,"");
      const pos=start+text.indexOf(title);
      const split=title.indexOf("✦");
      add("威能名称",pos,split<0?title:title.slice(0,split));
      if (split>=0) add("频率",pos+split+1,title.slice(split+1));
    } else if (m[2]==="description") {
      add("效果",start,text);
    } else {
      span++;
      if (span===1 && raw.slice(0,start).includes("bg-title")) continue;
      const labels=[...text.matchAll(/''([^']+)''/g)];
      if (!labels.length) {
        add(["","","等级与职能","体型与类别","经验值"][span] || "资料",start,text);
        continue;
      }
      if (group!=="基本资料") group="其他资料";
      labels.forEach((item,i)=>{
        const label=item[1], offset=item.index!+item[0].length;
        const part=text.slice(offset,labels[i+1]?.index);
        const key=stats[label as keyof typeof stats];
        const n=part.match(/[+-]?\s*\d+(?:,\d{3})*/);
        if (key && n) {
          add(label,start+offset+n.index!,n[0],String(c[key]),true);
          if (key==="speed" && part.slice(n.index!+n[0].length).trim())
            add("移动方式",start+offset+n.index!+n[0].length,part.slice(n.index!+n[0].length));
        } else add(label,start+offset,part);
      });
    }
  }
  return fields;
}

const escapeText=(s:string)=>s.replace(/&/g,"&#38;").replace(/</g,"&#60;").replace(/>/g,"&#62;").replace(/\r?\n/g,"<br>");
export function applyCard(c: CombatantStats, fields:Field[], values:string[]) {
  const raw=c.rawText!;
  const changes=fields.map((f,i)=>({...f,next:values[i].trim()})).filter(f=>f.value!==f.next);
  const renames=changes.filter(f=>f.label==="威能名称" && f.value);
  const replacements=new Map(renames.map(f=>[f.value,f.next]));
  for (const f of renames) {
    if (fields.filter(x=>x.label===f.label && x.value===f.value).length>1) replacements.delete(f.value);
  }
  const refs=replacements.size ? new RegExp([...replacements.keys()].sort((a,b)=>b.length-a.length)
    .map(s=>s.replace(/[.*+?^{}$()|[\]\\]/g,"\\$&")).join("|"),"g") : null;
  const patch: Partial<CombatantStats>={};
  let rawText=raw;
  for (let i=fields.length-1;i>=0;i--) {
    const f=fields[i];
    let v=values[i].trim();
    if (refs && f.label==="效果") {
      // Only redirect power references, leaving ordinary prose (e.g. a power called 标记) intact.
      v=v.replace(refs,(s,offset:number)=>{
        const prefix=v.slice(0,offset);
        return /(?:进行|使用|发动|施展|施放|改用|以|或|和)(?:了)?(?:[一二两三四五六七八九十0-9]+次)?$/.test(prefix)
          ? replacements.get(s)! : s;
      });
    }
    if (v===f.value) continue;
    if (!v && f.label!=="英文名") throw Error(f.label+"不能为空");
    if (f.start===-1) {patch.name=v;continue;}
    if (f.start===-2) {patch.nameEn=v;continue;}
    if (f.numeric) {
      if (!/^[+-]?\d+$/.test(v) || !Number.isSafeInteger(+v) || (f.label!=="先攻" && +v<0))
        throw Error("请检查"+f.label+"数值");
      v=" "+(f.label==="先攻" && +v>=0?"+":"")+Number(v);
    }
    rawText=rawText.slice(0,f.start)+escapeText(v)+rawText.slice(f.end);
  }
  const parse=(sourceText:string)=>parseCreature({id:"local",name:c.name,category:"creature",tags:[],sourceText});
  const prev=parse(raw), next=parse(rawText);
  if (!prev || !next || prev.attacks.length!==next.attacks.length)
    throw Error("无法解析怪物卡，请检查生命值和威能名称");
  const attacks=c.attacks.slice();
  const used=new Set<number>();
  next.attacks.forEach((a,i)=>{
    const old=prev.attacks[i];
    const slot=c.attacks[i]?.name===old.name && !used.has(i) ? i : c.attacks.findIndex((x,j)=>!used.has(j) && x.name===old.name);
    if (slot>=0) used.add(slot);
    if (JSON.stringify(a)===JSON.stringify(old)) return;
    if (slot<0) throw Error("未匹配到原威能："+old.name);
    attacks[slot]={...a,key:c.attacks[slot].key};
  });
  for (const key of ["level","tier","tierTags","role","xp","origin","category","species","size","sizeClass",
    "maxHp","bloodied","init","ac","fort","ref","will","speed","movementModes","vision","immunities",
    "resistances","vulnerabilities","insubstantial","regeneration"] as const) {
    if (JSON.stringify(prev[key])!==JSON.stringify(next[key])) Object.assign(patch,{[key]:next[key]});
  }
  for (const f of changes.filter(f=>f.numeric)) Object.assign(patch,{[stats[f.label as keyof typeof stats]]:+f.next});
  if (patch.maxHp!==undefined) {
    if (patch.maxHp<1) throw Error("生命值上限至少为 1");
    patch.hp=c.hp===c.maxHp ? patch.maxHp : Math.min(c.hp,patch.maxHp);
  }
  return {...patch,rawText,attacks};
}

// 按各自的原卡重算差异，保留个体属性、威能键和当前生命值。
export function applyGroupCard(actor: CombatantStats, targets: CombatantStats[], values: string[]) {
  const source = cardFields(actor);
  if (source.length !== values.length) throw Error("怪物卡已变化，请重新编辑。");
  return targets.map(target => {
    const fields = cardFields(target);
    if (!target.rawText || fields.length !== source.length ||
        fields.some((f,i) => f.label !== source[i].label ||
          (f.label === "威能名称" && f.value !== source[i].value))) {
      throw Error("同名棋子的卡片结构或威能名称不同，未批量修改。可单独保存当前棋子。");
    }
    return applyCard(target, fields, fields.map((f,i) =>
      source[i].value === values[i] ? f.value : values[i]));
  });
}
