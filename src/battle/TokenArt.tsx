import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { Combatant, TokenArt, TokenArtCrop } from "../types";
import { cacheGetImage, cachePutImage } from "../4ebuild/lib/imageCache";
import { compressDataUrlToBudget, readFileAsDataUrl } from "../4ebuild/lib/image";
import { getTokenArt, setTokenArt, tokenArtKeyOf, useTokenArt } from "./tokenArtStore";
import { loadPortraitData, PORTRAIT_CROPPED_KEY, PORTRAIT_ORIGINAL_KEY } from "./portraitStore";

/** 玩家棋子的默认立绘：优先角色卡已裁切图像，缺省回退原图。 */
export function portraitOf(c: Combatant): string | null {
  if (c.kind !== "pc" || !c.rawChar) return null;
  const cropped = c.rawChar.portraitCropped;
  const original = c.rawChar.portraitOriginal;
  if (typeof cropped === "string" && cropped) return cropped;
  if (typeof original === "string" && original) return original;
  return null;
}

/**
 * 角色立绘读取：内存里的 rawChar 有 data URL 时直接使用；
 * 只有引用键（立绘字节在 IndexedDB）时异步取回，找不到则回退纯色棋子。
 */
export function usePortraitSrc(c: Combatant): string | null {
  const direct = portraitOf(c);
  const raw = c.rawChar;
  const originalKey = raw && typeof raw[PORTRAIT_ORIGINAL_KEY] === "string" ? raw[PORTRAIT_ORIGINAL_KEY] : null;
  const croppedKey = raw && typeof raw[PORTRAIT_CROPPED_KEY] === "string" ? raw[PORTRAIT_CROPPED_KEY] : null;
  const needLoad = !direct && c.kind === "pc" && !!(originalKey || croppedKey);
  const [loaded, setLoaded] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoaded(null);
    if (!needLoad || !raw) return () => { active = false; };
    void loadPortraitData(raw).then(({ original, cropped }) => {
      if (active) setLoaded(cropped ?? original ?? null);
    });
    return () => { active = false; };
  }, [needLoad, originalKey, croppedKey]);

  return direct ?? loaded;
}

/** 以原图中心取最大正方形作为初始裁剪框（只作为起点，用户可自由拖动缩放）。 */
export function centerCrop(mediaWidth: number, mediaHeight: number, zoom = 1): TokenArtCrop {
  const side = Math.min(mediaWidth, mediaHeight) / zoom;
  return {
    x: (mediaWidth - side) / 2,
    y: (mediaHeight - side) / 2,
    width: side,
    height: side,
    mediaWidth,
    mediaHeight,
  };
}

/** 限制裁剪框落在原图范围内，避免拖出空白边。 */
export function clampCrop(crop: TokenArtCrop): TokenArtCrop {
  const width = Math.max(1, Math.min(crop.width, crop.mediaWidth));
  const height = Math.max(1, Math.min(crop.height, crop.mediaHeight));
  return {
    ...crop,
    width,
    height,
    x: Math.max(0, Math.min(crop.x, crop.mediaWidth - width)),
    y: Math.max(0, Math.min(crop.y, crop.mediaHeight - height)),
  };
}

export interface ResolvedTokenArt {
  src: string;
  crop?: TokenArtCrop;
}

/** 解析最终图片；自定义缓存缺失时回退角色卡立绘，完全无图则保留纯色棋子。 */
export function resolveTokenArt(
  c: Combatant,
  art: TokenArt | undefined,
  customImage?: string | null,
  portraitSrc?: string | null,
): ResolvedTokenArt | null {
  if (art?.source === "none") return null;
  const src = art?.source === "custom" && art.imageKey && customImage ? customImage : (portraitSrc ?? portraitOf(c));
  if (!src) return null;
  return { src, crop: art?.crop };
}

/** 用裁剪框还原到方型棋子：按原图尺寸放大并平移，保证与裁剪界面所见一致。 */
export function tokenArtImageStyle(crop?: TokenArtCrop): CSSProperties {
  if (!crop) return { width: "100%", height: "100%", objectFit: "cover" };
  return {
    position: "absolute",
    width: `${(crop.mediaWidth / crop.width) * 100}%`,
    height: `${(crop.mediaHeight / crop.height) * 100}%`,
    left: `${(-crop.x / crop.width) * 100}%`,
    top: `${(-crop.y / crop.height) * 100}%`,
  };
}

/** 主地图、缩略图和编辑弹窗共用的图片图层。 */
export default function TokenArtImage({ combatant }: { combatant: Combatant }) {
  const art = useTokenArt(tokenArtKeyOf(combatant));
  const imageKey = art?.source === "custom" ? art.imageKey : undefined;
  const [customImage, setCustomImage] = useState<string | null>(null);
  const portraitSrc = usePortraitSrc(combatant);

  useEffect(() => {
    let active = true;
    setCustomImage(null);
    if (!imageKey) return () => { active = false; };
    void cacheGetImage(imageKey).then((data) => {
      if (active) setCustomImage(data);
    });
    return () => { active = false; };
  }, [imageKey]);

  const resolved = resolveTokenArt(combatant, art, customImage, portraitSrc);
  if (!resolved) return null;
  return (
    <span className="es-token-art" aria-hidden="true">
      <img src={resolved.src} alt="" draggable={false} style={tokenArtImageStyle(resolved.crop)} />
    </span>
  );
}

/**
 * 手动裁剪弹窗：拖动画面定位、滑块缩放；保存后按身份写入全局贴图，所有遭遇地图同步生效。
 */
export function TokenArtDialog({ combatant, onClose }: { combatant: Combatant; onClose: () => void }) {
  const key = tokenArtKeyOf(combatant);
  const [saved] = useState(() => getTokenArt(key));
  const [source, setSource] = useState<TokenArt["source"]>(saved?.source ?? "portrait");
  const [imageKey, setImageKey] = useState(saved?.imageKey);
  const [image, setImage] = useState<string | null>(null);
  const [crop, setCrop] = useState<TokenArtCrop | undefined>(saved?.crop);
  const savedZoom = saved?.crop ? Math.min(saved.crop.mediaWidth, saved.crop.mediaHeight) / saved.crop.width : 1;
  const [zoom, setZoom] = useState(Math.max(1, Math.min(5, savedZoom)));
  const [stageSize, setStageSize] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const dragRef = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const portraitSrc = usePortraitSrc(combatant);
  const hasPortrait = portraitSrc !== null;

  // 初始化显示图：自定义读缓存，否则用角色卡立绘（立绘字节可能在 IndexedDB，异步回填）
  useEffect(() => {
    let active = true;
    if (source === "portrait") {
      setImage(portraitSrc);
      return () => { active = false; };
    }
    if (source === "custom" && imageKey) {
      setImage(null);
      void cacheGetImage(imageKey).then((data) => {
        if (active) setImage(data);
      });
      return () => { active = false; };
    }
    setImage(null);
    return () => { active = false; };
  }, [source, imageKey, portraitSrc]);

  // 图片加载后补齐原图尺寸；没有历史裁剪框时给一个居中的最大正方形
  useEffect(() => {
    if (!image) return;
    let active = true;
    const probe = new Image();
    probe.onload = () => {
      if (!active) return;
      setCrop((prev) => (prev ? clampCrop({ ...prev, mediaWidth: probe.naturalWidth, mediaHeight: probe.naturalHeight }) : centerCrop(probe.naturalWidth, probe.naturalHeight)));
    };
    probe.src = image;
    return () => { active = false; };
  }, [image]);

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const update = () => setStageSize(el.getBoundingClientRect().width);
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const applyZoom = (next: number) => {
    const z = Math.max(1, Math.min(5, next));
    setZoom(z);
    setCrop((prev) => {
      if (!prev) return prev;
      const side = Math.min(prev.mediaWidth, prev.mediaHeight) / z;
      const cx = prev.x + prev.width / 2;
      const cy = prev.y + prev.height / 2;
      return clampCrop({ ...prev, x: cx - side / 2, y: cy - side / 2, width: side, height: side });
    });
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!crop) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { px: e.clientX, py: e.clientY, x: crop.x, y: crop.y };
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const start = dragRef.current;
    if (!start || !crop || !stageSize) return;
    const scale = crop.width / stageSize;
    setCrop(clampCrop({ ...crop, x: start.x - (e.clientX - start.px) * scale, y: start.y - (e.clientY - start.py) * scale }));
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
  };

  const upload = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setError("请选择图片文件。");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const raw = await readFileAsDataUrl(file);
      const dataUrl = await compressDataUrlToBudget(raw, 512 * 1024, { maxDim: 1024 });
      const nextKey = `tokenart-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      await cachePutImage(nextKey, dataUrl);
      setImageKey(nextKey);
      setSource("custom");
      setCrop(undefined);
      setZoom(1);
    } catch (e) {
      setError(e instanceof Error ? e.message : "图片读取失败。");
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    setTokenArt(key, { source, ...(source === "custom" && imageKey ? { imageKey } : {}), ...(crop ? { crop } : {}) });
    onClose();
  };

  const removeArt = () => {
    setTokenArt(key, { source: "none" });
    onClose();
  };

  return (
    <div className="es-token-art-overlay" onClick={onClose}>
      <div className="es-token-art-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="es-token-art-head">
          <span>棋子贴图</span>
          <button className="es-token-art-close" onClick={onClose} aria-label="关闭">✕</button>
        </div>
        <div
          className="es-token-art-stage"
          ref={stageRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
        >
          {image && crop && stageSize > 0 ? (
            <img
              src={image}
              alt=""
              draggable={false}
              style={{
                position: "absolute",
                width: (stageSize * crop.mediaWidth) / crop.width,
                height: (stageSize * crop.mediaHeight) / crop.height,
                left: (-crop.x * stageSize) / crop.width,
                top: (-crop.y * stageSize) / crop.height,
                maxWidth: "none",
              }}
            />
          ) : (
            <div className="es-token-art-empty">{source === "none" ? "当前为纯色棋子" : "暂无可用图片"}</div>
          )}
          <div className="es-token-art-mask" />
        </div>
        <div className="es-token-art-zoom">
          <button type="button" className="es-token-art-zoom-btn" onClick={() => applyZoom(zoom - 0.25)} aria-label="缩小">−</button>
          <input type="range" min={1} max={5} step={0.05} value={zoom} onChange={(e) => applyZoom(Number(e.target.value))} aria-label="缩放" />
          <button type="button" className="es-token-art-zoom-btn" onClick={() => applyZoom(zoom + 0.25)} aria-label="放大">＋</button>
        </div>
        <div className="es-token-art-actions">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="es-token-art-file"
            aria-label="棋子贴图文件"
            onChange={(e) => {
              const input = e.currentTarget;
              const file = input.files?.[0];
              input.value = "";
              void upload(file);
            }}
          />
          <button type="button" className="es-token-art-link" disabled={busy} onClick={() => fileRef.current?.click()}>
            {busy ? "处理中…" : source === "custom" ? "更换图片" : "上传图片"}
          </button>
          {hasPortrait && <button type="button" className="es-token-art-link" onClick={() => { setSource("portrait"); setZoom(1); setCrop(undefined); }}>角色卡图像</button>}
          <button type="button" className="es-token-art-link danger" onClick={removeArt}>移除贴图</button>
        </div>
        {error && <div className="es-token-art-error" role="alert">{error}</div>}
        <div className="es-token-art-foot">
          <button type="button" className="es-token-art-btn" onClick={onClose}>取消</button>
          <button type="button" className="es-token-art-btn primary" disabled={busy || !image} onClick={save}>保存</button>
        </div>
      </div>
    </div>
  );
}
