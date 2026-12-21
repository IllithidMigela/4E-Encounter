/** 计划只包含描述。确认顺序前禁止调用结算器或消耗骰子。 */
export interface PhaseItem {
  id: string;
  label: string;
  source: string;
  // 仅确定不会读取其他对象时才声明独立范围。
  scope?: string;
  optional?: boolean;
  manual?: boolean;
}
export interface PhaseChoice {
  order:string[];
  declined:string[];
}
export interface PhasePrompt {
  key: string;
  at: "start" | "end";
  name: string;
  items: PhaseItem[];
}
export function needsChoice(items: PhaseItem[], always: boolean) {
  if (items.some(x => x.optional || x.manual)) return true;
  if (items.length < 2) return false;
  return always || items.some(x => !x.scope) || new Set(items.map(x => x.scope)).size !== items.length;
}
export function arrange<T extends PhaseItem>(items: T[], choice?: PhaseChoice) {
  if (!choice) return items;
  const byId = new Map(items.map(x => [x.id,x]));
  const {order, declined} = choice;
  if (order.length !== items.length || new Set(order).size !== items.length ||
      order.some(k => !byId.has(k)) || declined.some(k => !byId.get(k)?.optional)) return null;
  return order.map(k => byId.get(k)!);
}
