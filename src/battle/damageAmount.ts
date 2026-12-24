import type { DamageAmount } from "../types"
import type { ConfirmedDamage } from "./events"

export type AmountResult =
  | {kind:"fixed"; value:number}
  | {kind:"scaled"; actual:number; numerator:number; denominator:number; floor:string; cap:number; value:number}
  | {kind:"unknown"; reason:string}

const natural=(n:number)=>Number.isSafeInteger(n) && n>=0

/** 只计算数值，不读取结算中的棋子，也不决定如何应用效果。 */
export function resolveDamageAmount(amount:DamageAmount, packet:Pick<ConfirmedDamage,"hpLoss">):AmountResult {
  if(typeof amount==="number")return natural(amount) && amount<=999999
    ? {kind:"fixed",value:amount}
    : {kind:"unknown",reason:"固定数值须为 0 至 999999 的整数"}
  if(!amount || amount.source!=="hpLoss" ||
    Object.keys(amount).some(key=>!["source","numerator","denominator","cap"].includes(key)))
    return {kind:"unknown",reason:"不支持此效果数值配置"}
  const {numerator,denominator,cap}=amount
  if(!natural(numerator) || !natural(denominator) || denominator===0)
    return {kind:"unknown",reason:"比例须用非负整数分子和正整数分母"}
  if(!natural(cap) || cap>999999)
    return {kind:"unknown",reason:"上限须为 0 至 999999 的整数"}
  const actual=packet.hpLoss
  if(!natural(actual))return {kind:"unknown",reason:"缺少可靠的实际扣血量"}
  // 避免大比例乘积丢失精度。只将可序列化的明细与封顶后的安全整数写入回执。
  const floor=BigInt(actual)*BigInt(numerator)/BigInt(denominator)
  return {kind:"scaled",actual,numerator,denominator,floor:String(floor),cap,
    value:floor>BigInt(cap)?cap:Number(floor)}
}
