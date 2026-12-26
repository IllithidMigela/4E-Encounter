import type { Combatant, ActiveEffect, DefenseKey } from "../types";
import { tokenName } from "./ManualAttack";

export function StatusSource({target,all,patch}:{
  target:Combatant; all:Combatant[]; patch:(cid:string,p:Partial<Combatant>)=>void;
}){
  return <>{(["marked","grabbed"] as const).map(k=>{
    if(!target.conditions.includes(k))return null;
    const meta=target.condUntil?.[k];
    const value=meta?.markerId??meta?.appliedBy??"";
    return <label key={k} style={{display:"flex",alignItems:"center",gap:8,margin:"6px 0"}}>
      {k==="marked"?"标记者":"擒抱者"}
      <select value={value} style={{maxWidth:180}} onChange={e=>{
        const id=e.target.value||undefined;
        const anchor=meta?.source===value && value ? id : meta?.source;
        patch(target.cid,{condUntil:{...target.condUntil,[k]:{
          ...(!meta?{at:"end" as const,manualRemoval:true,dur:"手动解除"}:meta),
          source:anchor,appliedBy:id,markerId:k==="marked"?id:undefined
        }}});
      }}>
        <option value="">未指定</option>
        {value && !all.some(c=>c.cid===value) && <option value={value}>已离场</option>}
        {all.filter(c=>c.cid!==target.cid).map(c=><option key={c.cid} value={c.cid}>{tokenName(c,all)}</option>)}
      </select>
    </label>;
  })}</>;
}

export function timedBuff(label:string,duration:string,target:string,current:string):ActiveEffect {
  const at=duration==="直到你下回合开始"?"start":
    ["直到你下回合结束","直到目标下回合结束"].includes(duration)?"end":"keep";
  return {kind:"buff",label,duration:duration||undefined,
    manualTimer:{source:target,owner:target,at,skip:at==="end" && current===target}};
}

type EffectPreset = { label:string; stat?:DefenseKey|"atkMods"|"dmgMods" };
export const EFFECT_PRESETS: readonly EffectPreset[] = [
  {label:"全抗力"},
  {label:"攻击骰 +2",stat:"atkMods"},
  {label:"伤害骰 +2",stat:"dmgMods"},
  {label:"AC +2",stat:"ac"},
  {label:"反射 +2",stat:"ref"},
  {label:"意志 +2",stat:"will"},
  {label:"强韧 +2",stat:"fort"},
  {label:"再生"},
  {label:"隐形"},
  {label:"飞行"},
];

/** 仅在选择预设时检查结构化修正，同名旧记录和手输文字不占用预设。 */
export function hasPreset(effects:ActiveEffect[] = [], {label,stat}:EffectPreset) {
  if (!stat) return false;
  return effects.some(e => e.label === label &&
    (stat === "atkMods" || stat === "dmgMods" ? e[stat] : e.defMods?.[stat]) === 2);
}

export function presetBuff({label,stat}:EffectPreset,duration:string,target:string,current:string) {
  const effect = timedBuff(label,duration,target,current);
  if (stat === "atkMods" || stat === "dmgMods") effect[stat] = 2;
  else if (stat) effect.defMods = {[stat]:2};
  return effect;
}
