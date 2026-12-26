// 怪物英文原文卡：与中文怪卡并排对照展示（仅 DDI 导入怪物提供 en 原始正文）
// 数据：构建时由 scripts/import-ddi.mjs 生成 public/data/creature-en.json（ddiId → 英文原文 HTML），
// 首次查看时按需加载并全局缓存，未打开英文原文不产生额外请求。
import { useEffect, useState } from "react";
import type { CombatantStats } from "./types";
import { loadCreatureEn } from "./data";

interface Props {
  monster: CombatantStats;
}

type LoadState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; map: Record<string, string> }
  | { status: "error"; message: string };

export default function EnglishStatBlock({ monster }: Props) {
  const ddiId = monster.ddiId;
  const [state, setState] = useState<LoadState>({ status: "idle" });

  useEffect(() => {
    if (!ddiId) return;
    let alive = true;
    setState({ status: "loading" });
    loadCreatureEn()
      .then((map) => {
        if (alive) setState({ status: "ready", map });
      })
      .catch((e: unknown) => {
        if (alive) setState({ status: "error", message: e instanceof Error ? e.message : String(e) });
      });
    return () => {
      alive = false;
    };
  }, [ddiId]);

  if (!ddiId) {
    return <div className="wst-en-placeholder">该条目不是 DDI 导入怪物，暂未收录英文原文。</div>;
  }
  if (state.status === "idle" || state.status === "loading") {
    return <div className="wst-en-placeholder">正在加载英文原文…</div>;
  }
  if (state.status === "error") {
    return <div className="wst-en-placeholder">英文原文加载失败：{state.message}</div>;
  }
  const html = state.map[ddiId];
  if (!html) {
    return <div className="wst-en-placeholder">未找到该怪物的英文原文。</div>;
  }

  return (
    <div className="estk en-pane">
      <div className="estk-wiki wst-en">
        <div className="wst-en-tag">
          英文原文
          <span className="wst-en-tag-sub">English Original</span>
        </div>
        <div className="wst-en-body" dangerouslySetInnerHTML={{ __html: html }} />
      </div>
    </div>
  );
}
