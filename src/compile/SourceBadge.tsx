/**
 * 来源标记（P6）：每个编译步骤旁边显示它是核心规则、自动映射还是人工修正。
 */
import type { SourceTag } from "./compiler";
import { SOURCE_LABEL } from "./compiler";

const STYLE: Record<SourceTag, { background: string; color: string }> = {
  core: { background: "#e6e9ef", color: "#3c4350" },
  auto: { background: "#e2ecff", color: "#274b8f" },
  ai: { background: "#efe2ff", color: "#5b2f8f" },
  manual: { background: "#ffe8cc", color: "#8a4d00" },
};

interface Props {
  source: SourceTag;
  /** 悬停说明，缺省用来源名。 */
  note?: string;
}

export default function SourceBadge({ source, note }: Props) {
  return (
    <span
      title={note ?? SOURCE_LABEL[source]}
      style={{
        display: "inline-block",
        padding: "0 7px",
        borderRadius: 999,
        fontSize: 11,
        lineHeight: "18px",
        whiteSpace: "nowrap",
        ...STYLE[source],
      }}
    >
      {SOURCE_LABEL[source]}
    </span>
  );
}
