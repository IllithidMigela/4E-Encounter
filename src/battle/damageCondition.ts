import type { DamageTrigger } from "../types"
import type { ConfirmedDamage } from "./events"

export type DamageCheck =
  | {status:"met"|"unmet"; actual:number; minimum:number}
  | {status:"unknown"; reason:"不支持此受伤条件"|"实际扣血阈值无效"|"缺少可靠的实际扣血量"}

/** 已匹配持有者后只读本包事实。缺省条件沿用旧规则，未知限制不能当成缺省。 */
export function checkDamageCondition(when:DamageTrigger["when"], packet:Pick<ConfirmedDamage,"hpLoss">):DamageCheck|undefined {
  if(Object.keys(when).some(key=>key!=="recipient" && key!=="hpLossAtLeast"))
    return {status:"unknown",reason:"不支持此受伤条件"}
  if(!Object.hasOwn(when,"hpLossAtLeast"))return
  const minimum=when.hpLossAtLeast
  if(typeof minimum!=="number" || !Number.isSafeInteger(minimum) || minimum<0)
    return {status:"unknown",reason:"实际扣血阈值无效"}
  const actual=packet.hpLoss
  if(!Number.isSafeInteger(actual) || actual<0)
    return {status:"unknown",reason:"缺少可靠的实际扣血量"}
  return {status:actual>=minimum?"met":"unmet",actual,minimum}
}
