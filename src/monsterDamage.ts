import {parseDiceExpr} from "./dice.ts";
import {DAMAGE_TYPE_ZH,type AttackOption} from "./types.ts";

const amount=/(\d+d\d+(?:[+-]\d+)?|\d+)(?![\d格])/;
const critical=new RegExp(/(?:重击|暴击)(?:时|上的)?，?则?(?:该伤害为|该攻击改为造成|为)?/.source+amount.source);
const suffix=new RegExp("或"+amount.source+"伤害，?如果[^，。；]{1,15}重击");

/** 明示重击数值是替换骰式。先确认普通伤害在前，避免猜测两组数值的顺序。 */
export function readCritical(p:AttackOption) {
  if (p.attack===null || !p.hit || !p.damageExpr) return;
  const hit=p.hit.replace(/\s/g,"").replace(/＋/g,"+").replace(/[−－]/g,"-");
  const m=critical.exec(hit)??suffix.exec(hit);
  if (!m || !hit.slice(0,m.index).includes(p.damageExpr) || !parseDiceExpr(m[1])) return;
  p.critExpr=m[1];
  p.rollCritical=true;
  const threshold=p.effectText.replace(/\s/g,"").match(/(?:投出|重击范围)(1\d)-20/);
  if (threshold) p.criticalFrom=Number(threshold[1]);
  // 直接伤害的类型不从后面的持续伤害借用。
  const type=hit.replace(/（(?:若)?(?:重击|暴击)[^）]*）/g,"").match(/^\d+d\d+(?:[+-]\d+)?点?([\u4e00-\u9fa5]{0,3})伤害/);
  if (type) p.damageType=type[1]==="寒冷"?"cold":DAMAGE_TYPE_ZH[type[1]];
  if (p.coverage!=="fully") return;
  const unresolved=/前提|需求|冲锋|夹击|重伤期间|另一个敌人|次要攻击|加上|以及\d+d|和\d+d|伤害以及\d+点(?!持续)/.test(p.effectText.replace(/\s/g,""));
  if (unresolved || p.effect || p.effectSpecs?.some(s=>s.kind==="mark") ||
      (p.effectSpecs?.filter(s=>s.kind==="ongoing").length??0)>1) {
    p.coverage="partial";
    (p.unparsed??=[]).push("【重击以外的附加条件或效果】"+p.effectText);
  }
}
