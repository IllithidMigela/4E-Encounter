/// <reference types="vite/client" />

/** 内嵌车卡器版本号（vite.config.ts define 注入，源自 src/4ebuild/version.json） */
declare const __CARBUILD_VERSION__: string;

/** 车卡器代码内部使用的版本常量（与 __CARBUILD_VERSION__ 同源） */
declare const __APP_VERSION__: string;

/** 车卡器 0.4.x 会探测安卓壳注入的桥接对象；内嵌（网页端）场景恒不存在，仅声明用到的成员。 */
interface Window {
  __4ENEXT_ANDROID__?: {
    setDarkTheme: (dark: boolean) => void;
  };
  /** 桌面外壳热重载钩子：刷新渲染层之前调用 save() 把当前遭遇落成热存档。 */
  __FIGHTFLOW_HOT__?: {
    save: () => Promise<boolean>;
  };
}
