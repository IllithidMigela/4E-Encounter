// 私设视图：内嵌车卡器的资源包管理页（导入/新建/编辑/导出 .d4e）。
// 与车卡视图一样放在 .es-4e 作用域内，样式随 4ebuild 同步更新。
import HomebrewView from "../4ebuild/HomebrewView";
import ThemeScope from "../carbuild/ThemeScope";
import "../4ebuild/sheet.css";
import "../4ebuild/sheet-extra.css";
import "../4ebuild/sheet-glance.css";

export default function HomebrewPage() {
  return (
    <div className="es-view homebrew">
      <header className="es-view-head">
        <h2>私设</h2>
        <span className="es-view-sub">管理浏览器内的 .d4e 资源包；启用的资源包会即时参与角色卡解析与战斗结算。</span>
      </header>
      <div className="es-4e es-homebrew-body">
        <ThemeScope>
          <HomebrewView layout="double" />
        </ThemeScope>
      </div>
    </div>
  );
}
