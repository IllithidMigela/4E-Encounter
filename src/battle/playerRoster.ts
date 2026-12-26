import { CONDITION_LABEL, DAMAGE_TYPE_LABEL, type Combatant, type DamageType } from "../types";
import { effectiveStatsOf } from "./effectiveStats";
import { isDead } from "../engine";
import { tokenNumbers } from "./tokenNumbers";

export const columns = {
  name:"真实名称", init:"先攻", health:"伤势", hp:"生命值", temp:"临时生命", ac:"AC", fort:"强韧", ref:"反射", will:"意志",
  surge:"恢复力值", uses:"恢复力", status:"异常状态", effects:"效果",
};
type Column = keyof typeof columns;
export const keys = Object.keys(columns) as Column[];
export type Selection = { ids:string[]; pc:Column[]; monster:Column[] };

/** 玩家窗口的一行：只有可公开的文字，绝不携带棋子对象、内部数值或备注 */
export type PlayerRow = {
  cid:string;
  kind:"pc"|"monster";
  name:string;
  active:boolean;
  /** 未勾选公开的棋子：行仍在（与战斗数据一样的行集合），数值一律「—」 */
  hidden:boolean;
  dead:boolean;
  /** 伤势（生命值列）是否重伤标红 */
  hurt:boolean;
  values:Partial<Record<Column,string>>;
};
export type PlayerView = { round:number; rows:PlayerRow[] };

/** 默认公开项：所有已放置棋子；玩家角色全字段，怪物只公开真名/伤势/异常状态/效果 */
export function initialSelection(list: Combatant[]): Selection {
  return {ids:list.filter(c=>c.pos && !c.rosterHidden).map(c=>c.cid),
    pc:[...keys], monster:["name","health","status","effects"]};
}

/** 重伤 / 濒死 / 死亡：伤势需要红色提示（与主界面战斗数据 hp-low 的判定一致） */
function isBloodied(c:Combatant):boolean {
  return isDead(c) || c.hp<=0 || (c.bloodied!=null && c.hp<=c.bloodied);
}

function cell(c:Combatant, key:Column):string {
  switch(key) {
    case "name": return c.name;
    case "init": return String(c.initResult ?? "—");
    // 伤势只公开「掉了多少血」，不写 maxHp；重伤/濒死/死亡附状态词，由展示窗口标红
    case "health": {
      const lost=Math.max(0,c.maxHp-c.hp);
      if(isDead(c)) return "死亡"+(lost?` -${lost}`:"");
      if(c.hp<=0) return `濒死 -${lost}`;
      if(c.bloodied!=null && c.hp<=c.bloodied) return `重伤 -${lost}`;
      return lost>0 ? `-${lost}` : "—";
    }
    case "hp": return c.hp+"/"+c.maxHp;
    case "temp": return c.tempHp>0 ? "+"+c.tempHp : "—";
    case "ac": case "fort": case "ref": case "will": return String(effectiveStatsOf(c)[key].effective);
    case "surge": return String(c.surgeValue ?? "—");
    case "uses": return c.surges == null ? "—" : (c.surgesLeft ?? c.surges)+"/"+c.surges;
    case "status": return [
      ...c.conditions.filter(k=>k!=="bloodied" && k!=="dying").map(k=>CONDITION_LABEL[k]),
      ...(c.ongoingDamage ?? []).map(d=>"持续"+(DAMAGE_TYPE_LABEL[d.type as DamageType] ?? "")+"伤害 "+d.value),
    ].filter(Boolean).join("、") || "—";
    case "effects": return c.effects?.filter(e=>e.kind!=="note").map(e=>e.label).join("、") || "—";
  }
}

// 只构造可公开的文字，不向展示窗口发送棋子对象、内部 ID、备注或完整面板快照。
// 行集合与战斗数据一致（所有已放置棋子），公开项写在 values 里，未公开的一律由窗口显示「—」。
export function playerData(list:Combatant[], order:string[], index:number, round:number, choice:Selection): PlayerView {
  const numbers=tokenNumbers(list);
  const rank=new Map(order.map((id,i)=>[id,i]));
  const visible=list.filter(c=>c.pos && !c.rosterHidden);
  const sorted=order.length && visible.every(c=>order.includes(c.cid))
    ? [...visible].sort((a,b)=>(rank.get(a.cid)??Infinity)-(rank.get(b.cid)??Infinity)) : visible;
  const aliases=new Map<string,string>();
  for(const kind of ["pc","monster"] as const) {
    visible.filter(c=>c.kind===kind).forEach((c,i)=>
      aliases.set(c.cid,(kind==="pc"?"角色":"怪物")+" "+(i+1)));
  }
  return {round, rows:sorted.map(c=>{
    const open=(k:Column)=>choice[c.kind].includes(k);
    const hidden=!choice.ids.includes(c.cid);
    const values:Partial<Record<Column,string>>={};
    if(!hidden) for(const k of keys) if(k!=="name" && open(k)) values[k]=cell(c,k);
    return {
      cid:c.cid, kind:c.kind as "pc"|"monster",
      name:!hidden && open("name") ? c.name+(numbers.has(c.cid) ? " #"+numbers.get(c.cid) : "") : aliases.get(c.cid) ?? "—",
      active:order[index]===c.cid,
      hidden,
      dead:isDead(c)||c.hp<=0,
      hurt:!hidden && open("health") && isBloodied(c),
      values,
    };
  })};
}
