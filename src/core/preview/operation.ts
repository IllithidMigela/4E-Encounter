/** 内部只读协议。不能把依据或诊断直接发给玩家，也不提供提交函数。 */
export interface Operation {
  readonly id: string
  readonly actor: string
  readonly target: string
  readonly rule: { readonly id: string; readonly revision: string; readonly binding: string }
}

export interface SceneVersion {
  readonly encounter: string
  readonly branch: string
  readonly version: number
}

export type Preview<I extends Operation, B, R> =
  | { status: "ready"; operation: I; scene: SceneVersion; basis: B; result: R }
  | { status: "missing" | "invalid" | "ineligible" | "dm"; reason: string }

export interface Change<K extends string, V> {
  entity: string
  field: K
  before: V
  after: V
}

/** 同一局不同分支可能有相同 version。版本一致时仍需由调用方复核具体依据。 */
export function sameScene(a: SceneVersion, b: SceneVersion) {
  return a.encounter === b.encounter && a.branch === b.branch && a.version === b.version
}
