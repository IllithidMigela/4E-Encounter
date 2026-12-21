import { CONDITION_LABEL, DAMAGE_TYPE_LABEL, type Combatant, type DamageType } from "../types";
import { defModOf, isDead } from "../engine";
import { tokenNumbers } from "./tokenNumbers";

export const columns = {
  name:"真实名称", init:"先攻", health:"伤势", hp:"生命值", temp:"临时生命", ac:"AC", fort:"强韧", ref:"反射", will:"意志",
  surge:"恢复力值", uses:"恢复力", status:"异常状态", effects:"效果",
};
type Column = keyof typeof columns;
export const keys = Object.keys(columns) as Column[];
export type Selection = { ids:string[]; pc:Column[]; monster:Column[] };
export type DisplayData = { round:number; headings:string[]; rows:{name:string; active:boolean; cells:string[]}[] };

export function initialSelection(list: Combatant[]): Selection {
  return {ids:list.filter(c=>c.pos && c.kind==="pc" && !c.rosterHidden).map(c=>c.cid),
    pc:["name","init","hp","temp","status"], monster:["name","health","status"]};
}

function cell(c:Combatant, key:Column):string {
  switch(key) {
    case "name": return c.name;
    case "init": return String(c.initResult ?? "—");
    case "health": return isDead(c) ? "死亡" : c.hp<=0 ? "濒死" : c.hp<=c.bloodied ? "重伤" : "未重伤";
    case "hp": return c.hp+"/"+c.maxHp;
    case "temp": return c.tempHp>0 ? "+"+c.tempHp : "—";
    case "ac": case "fort": case "ref": case "will": return String(c[key]+defModOf(c,key));
    case "surge": return String(c.surgeValue ?? "—");
    case "uses": return c.surges == null ? "—" : (c.surgesLeft ?? c.surges)+"/"+c.surges;
    case "status": return [
      ...c.conditions.filter(k=>k!=="bloodied" && k!=="dying").map(k=>CONDITION_LABEL[k]),
      ...(c.ongoingDamage ?? []).map(d=>"持续"+(DAMAGE_TYPE_LABEL[d.type as DamageType] ?? "")+"伤害 "+d.value),
    ].filter(Boolean).join("、") || "—";
    case "effects": return c.effects?.filter(e=>e.kind!=="note").map(e=>e.label).join("、") || "—";
  }
}

// 仅构造可公开的文字，不向展示窗口发送棋子对象、内部 ID、备注或完整面板快照。
export function playerData(list:Combatant[], order:string[], index:number, round:number, choice:Selection): DisplayData {
  const numbers=tokenNumbers(list);
  const rank=new Map(order.map((id,i)=>[id,i]));
  const visible=list.filter(c=>c.pos && !c.rosterHidden && choice.ids.includes(c.cid))
    .sort((a,b)=>(rank.get(a.cid)??Infinity)-(rank.get(b.cid)??Infinity));
  const fields=keys.filter(k=>k!=="name" && visible.some(c=>choice[c.kind].includes(k)));
  const aliases=new Map<string,string>();
  for(const kind of ["pc","monster"] as const) {
    list.filter(c=>c.kind===kind && visible.includes(c)).forEach((c,i)=>
      aliases.set(c.cid,(kind==="pc"?"角色":"怪物")+" "+(i+1)));
  }
  return {round, headings:fields.map(k=>columns[k]), rows:visible.map(c=>({
    name:choice[c.kind].includes("name") ? c.name+(numbers.has(c.cid) ? " #"+numbers.get(c.cid) : "") : aliases.get(c.cid)!,
    active:order[index]===c.cid,
    cells:fields.map(k=>choice[c.kind].includes(k) ? cell(c,k) : "—"),
  }))};
}
