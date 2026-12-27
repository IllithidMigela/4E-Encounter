/** 计划只包含描述。确认顺序前禁止调用结算器或消耗骰子。 */
export interface PhaseItem {
  id: string;
  label: string;
  source: string;
  // 仅确定不会读取其他对象时才声明独立范围。
  scope?: string;
  optional?: boolean;
  manual?: boolean;
  response?: "auto" | "review";
}
export interface PhaseChoice {
  order:string[];
  declined:string[];
}
export interface PhasePrompt {
  key: string;
  at: "start" | "end" | "response";
  name: string;
  items: PhaseItem[];
}
export function needsChoice(items: PhaseItem[], always: boolean) {
  if (items.some(x => x.optional || x.manual)) return true;
  if (items.length < 2 || items.every(x=>x.response==="auto")) return false;
  return always || items.some(x => !x.scope) || new Set(items.map(x => x.scope)).size !== items.length;
}
export function arrange<T extends PhaseItem>(items: T[], choice?: PhaseChoice) {
  if (!choice) return items;
  const byId = new Map(items.map(x => [x.id,x]));
  const {order, declined} = choice;
  if (order.length !== items.length || new Set(order).size !== items.length ||
      order.some(k => !byId.has(k)) || declined.some(k => !byId.get(k)?.optional)) return null;
  const ordered=order.map(k => byId.get(k)!);
  // 触发项可以与到期、豁免等任务调整相对位置，卡面内部的顺序固定。
  const responses = (rows:T[])=>rows.filter(x=>x.response);
  const original=responses(items);
  if (responses(ordered).some((x,i)=>x!==original[i])) return null;
  return ordered;
}
