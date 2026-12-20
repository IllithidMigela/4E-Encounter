// 颜色选择控件：色块外观 + 覆盖其上的原生 <input type="color">（点击弹出系统调色器，如 Chrome/Electron 的取色面板）
// 未设色时显示彩虹圆；已设色时显示当前颜色并在右上角提供「清除」（回到未设色 / 跟随编队色）
import { useEffect, useRef, useState } from "react";

export interface ColorSwatchProps {
  /** 当前颜色；undefined = 未设色（彩虹圈） */
  color?: string;
  /** 系统调色器确认后回调（#rrggbb） */
  onChange: (color: string) => void;
  /** 清除颜色；省略则不显示清除按钮 */
  onClear?: () => void;
  /** 调色器无障碍标签 / 提示 */
  label?: string;
  /** 清除按钮提示（清除后跟随编队颜色 / 无描边） */
  clearTitle?: string;
}

const HEX = /^#[0-9a-fA-F]{6}$/;
const FALLBACK = "#e5484d";

export default function ColorSwatch({ color, onChange, onClear, label = "选择颜色", clearTitle = "清除颜色" }: ColorSwatchProps) {
  // 调色器拖动期间的本地预览色；关闭调色器（change）时才写回全局，避免每帧重渲染地图
  const [draft, setDraft] = useState<string | undefined>(undefined);
  const inputRef = useRef<HTMLInputElement>(null);
  const commitRef = useRef(onChange);
  commitRef.current = onChange;
  const current = HEX.test(color ?? "") ? color! : FALLBACK;
  useEffect(() => setDraft(undefined), [color]);
  // 外部颜色变化（清除 / 其他面板改色）时同步到非受控 input
  useEffect(() => {
    const el = inputRef.current;
    if (el && !draft && el.value !== current) el.value = current;
  }, [color, current, draft]);
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    const onInput = () => setDraft(el.value);
    const onCommit = () => {
      setDraft(undefined);
      commitRef.current(el.value);
    };
    el.addEventListener("input", onInput);
    el.addEventListener("change", onCommit);
    return () => {
      el.removeEventListener("input", onInput);
      el.removeEventListener("change", onCommit);
    };
  }, []);
  const shown = draft ?? color;
  return (
    <span className="es-color-field">
      <span className={"es-char-color" + (shown ? "" : " none")} style={shown ? { background: shown } : undefined} aria-hidden="true" />
      <input
        ref={inputRef}
        type="color"
        className="es-color-native"
        defaultValue={current}
        aria-label={label}
        title={label}
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => e.stopPropagation()}
      />
      {color && onClear && (
        <button
          type="button"
          className="es-color-clear"
          aria-label={clearTitle}
          title={clearTitle}
          onClick={(e) => {
            e.stopPropagation();
            onClear();
          }}
        >
          ×
        </button>
      )}
    </span>
  );
}
