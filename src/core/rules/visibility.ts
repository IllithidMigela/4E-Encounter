/**
 * 视线/隐蔽判定的纯函数（万律书 ch3/视线、ch6/掩护和隐蔽/隐蔽程度）。
 *
 * 视线与效果线本身由 map.ts 的 hasLineOfSight / hasLineOfEffect 计算；
 * 这里只负责“障目程度 → 隐蔽等级 → 攻击骰减值”这一段。
 */

/** 格子的障目程度。 */
export type ObscurementDegree = "light" | "heavy" | "total";

/** 隐蔽等级：无 / 部分 / 全。 */
export type Concealment = "none" | "partial" | "total";

/** 威能类型。区域与近程威能不受隐蔽影响。 */
export type VisionPowerKind = "melee" | "ranged" | "area" | "close";

export type ConcealmentInput = {
  /** 目标所在格的障目程度；不受障目影响时传 undefined。 */
  targetObscured?: ObscurementDegree;
  /** 目标是否隐形。 */
  invisible?: boolean;
  /** 攻击者到目标的格距（切比雪夫距离）。 */
  distance: number;
  /** 威能类型；区域与近程威能不受隐蔽影响。 */
  powerKind?: VisionPowerKind;
};

/**
 * 判定隐蔽等级（万律书 隐蔽程度）：
 * - 部分隐蔽：目标在轻度障目格，或在重度障目格且邻近攻击者。
 * - 全隐蔽：目标隐形、在完全障目格，或在重度障目格且不邻近攻击者。
 */
export function concealmentOf(input: ConcealmentInput): Concealment {
  if (input.invisible) return "total";
  switch (input.targetObscured) {
    case "total":
      return "total";
    case "light":
      return "partial";
    case "heavy":
      return input.distance <= 1 ? "partial" : "total";
    default:
      return "none";
  }
}

/**
 * 隐蔽带来的攻击骰减值：部分隐蔽 −2、全隐蔽 −5。
 * 区域威能与近程威能不受隐蔽影响，恒为 0。
 */
export function concealmentPenalty(input: ConcealmentInput): number {
  if (input.powerKind === "area" || input.powerKind === "close") return 0;
  switch (concealmentOf(input)) {
    case "partial":
      return -2;
    case "total":
      return -5;
    default:
      return 0;
  }
}
