import RulesView from "../RulesView";
import { useDeferredValue, useState } from "react";
import SearchView from "./SearchView";
import LearnView, { FORMULAS } from "./LearnView";
import RulesQuickSearch from "./rules/RulesQuickSearch";
import "./rules/manual.css";
import "./encyclopedia.css";

const sections = ["万律书", "玩家手册1", "城主手册1", "怪物图鉴1", "玩家资源", "表格速查", "全部搜索"] as const;
type Section = typeof sections[number];
const bookTabs = ["万律书", "玩家手册1", "城主手册1", "怪物图鉴1"] as const;
const isBookTab = (s: Section): s is typeof bookTabs[number] => (bookTabs as readonly string[]).includes(s);

export default function Encyclopedia({ layout, initialQuery = "", deploy }: { initialQuery?: string; deploy: (name: string) => boolean; layout: "single" | "double" }) {
  const [section, select] = useState<Section>("万律书");
  const [query, setQuery] = useState(initialQuery);
  const term = useDeferredValue(query.trim());
  const matches = (text: string) => text.toLowerCase().includes(term.toLowerCase());
  const formulas = FORMULAS.flatMap(f => f.rows.filter(row => matches([f.title, ...row].join(" "))));
  const tables = ["行动点", "22buy 购点法", "标准等级购物表", "升级信息"].filter(matches);

  return <div className="encyclopedia es-classic">
    <header className="es-view-head es-book-head">
      <h2>百科</h2>
      <nav aria-label="百科目录">
        {sections.map(name => <button key={name} className="es-book-nav-btn"
          aria-current={section === name ? "page" : undefined}
          onClick={() => select(name)}>{name}</button>)}
      </nav>
    </header>
    {isBookTab(section) &&
      <RulesView key={section} book={section} prefill={section === "万律书" ? initialQuery : ""} />}
    {section === "全部搜索" && <>
      <input type="search" className="es-search es-book-search" placeholder="跨书搜索词条、规则、公式或表名…" aria-label="全部搜索" value={query} onChange={e => setQuery(e.target.value)} />
      <div className="es-4e es-reference-scroll">
      {!term ? <div className="es-book-keywords">常用查询
        {["冲锋", "借机攻击", "战斗优势", "火球术", "矮人", "先攻"].map(word =>
          <button className="es-book-chip" key={word} onClick={() => setQuery(word)}>{word}</button>)}
      </div> : <>
        {(formulas.length > 0 || tables.length > 0) && <section className="block">
          <button className="es-book-nav-btn" onClick={() => select("表格速查")}>查看表格速查 →</button>
          {formulas.map(([key,value]) => <p key={key}><b>{key}</b>　{value}</p>)}
          {tables.join(" · ")}
        </section>}
        <div className="book-columns">
          <section><h3 className="block-title">玩家资源</h3><SearchView deploy={deploy} sharedQuery={term} /></section>
          {bookTabs.map(book =>
            <section key={book}><h3 className="block-title">{book}</h3><RulesQuickSearch book={book} sharedQuery={term} /></section>)}
        </div>
      </>}
      </div>
    </>}
    {section === "玩家资源" && <div className="es-4e es-reference-scroll"><SearchView deploy={deploy} /></div>}
    {section === "表格速查" && <div className="es-4e es-reference-scroll"><LearnView layout={layout} /></div>}
  </div>;
}
