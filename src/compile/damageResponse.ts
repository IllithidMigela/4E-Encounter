import type { Entry } from "../4ebuild/data/types"
import { ABILITY_ZH, abilityModifier, applyAbilityBonus, racialBonus, type Character } from "../4ebuild/sheet/character"
import { DAMAGE_TYPE_ZH, type Combatant, type DamageType } from "../types"
import type { Binding, DamageResponse } from "../battle/damageResponse"

// 只编译完整、独立的被动条款。带有动作、频率、代价、可选项或额外限制的句子不截取执行。
export function parseDamageResponse(id:string,text:string):DamageResponse|undefined{
  const clause=/^当(你|一个盟友|一个敌人)受到([\u4e00-\u9fff]*)伤害时[，,](你|该盟友|该敌人)(获得|恢复)(?:(\d+)点|等同于你(力量|体质|敏捷|智力|感知|魅力)调整值的)(临时生命值|生命值)[。.]?$/.exec(text.trim())
  if(!clause)return
  const [,subject,types,who,verb,fixed,ability,kind]=clause
  if((verb==="获得")!==(kind==="临时生命值") || (who!=="你" && who.slice(1)!==subject.slice(2)))return
  const when:DamageResponse["when"]={recipient:subject==="你"?"holder":subject==="一个盟友"?"ally":"enemy"}
  if(types){
    const matches:DamageType[]=[]
    for(const type of types.split("或")){
      if(!Object.hasOwn(DAMAGE_TYPE_ZH,type))return
      matches.push(DAMAGE_TYPE_ZH[type])
    }
    when.types=matches
  }
  return {id,event:"takeDamage",when,steps:[{id:"grant",target:who==="你"?"holder":"recipient",
    op:verb==="获得"?"setTempHp":"heal",amount:fixed?Number(fixed):{modifier:ability}}]}
}

// 读取实际装备的专长与当前车卡属性，不写入角色或遭遇存档，避免换卡、停用资源后仍持有旧绑定。
export function featResponses(units:readonly Combatant[],feats:ReadonlyMap<string,Entry>,races:ReadonlyMap<string,Entry>){
  const bindings=new Map<string,Binding[]>()
  for(const c of units){
    if(c.kind!=="pc" || !c.rawChar)continue
    const char=c.rawChar as unknown as Character
    const ids=new Set([char.featSlots,char.classGrantedFeatIds].flatMap(list=>Array.isArray(list)?list:[]))
    const rows:Binding[]=[]
    for(const id of ids){
      const feat=feats.get(id)
      const text=feat?.fields?.benefit
      if(!feat || typeof text!=="string" || (feat.benefit!==undefined && feat.benefit!==text))continue
      const rule=parseDamageResponse("专长 · "+id,text)
      if(!rule)continue
      const modifiers:Record<string,number>={}
      const race=char.raceId?races.get(char.raceId):undefined
      if(char.abilities && (!char.raceId || race)){
        const scores=applyAbilityBonus(char.abilities,racialBonus(race,char.raceAbility2Choice))
        for(const [label,key] of Object.entries(ABILITY_ZH)){
          if(Number.isSafeInteger(scores[key]) && scores[key]>0)modifiers[label]=abilityModifier(scores[key])
        }
      }
      const requirement=feat.fields.prerequisite?.replace(/\[\[([^|\]]+)(?:\|[^\]]*)?\]\]/g,"$1")
      const evidence=[feat.source,feat.fields.magazine,text,requirement && "请核对先决条件 "+requirement].filter(Boolean).join(" · ")
      rows.push({rule,evidence,modifiers})
    }
    if(rows.length)bindings.set(c.cid,rows)
  }
  return bindings
}
