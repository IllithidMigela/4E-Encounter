import type { ReactNode } from "react";
import type { RuleEntry, RulesPayload } from "./types";
import StatCardSample, { isStatCardSample } from "./StatCardSample";

export type Book = "万律书" | "玩家手册1" | "城主手册1" | "怪物图鉴1";
const BOOK_FILES: Record<Exclude<Book, "万律书">, string> = {
  "玩家手册1": "phb1",
  "城主手册1": "dmg1",
  "怪物图鉴1": "mm1",
};
export async function loadManual(book: Exclude<Book, "万律书">): Promise<RulesPayload> {
  const file = BOOK_FILES[book];
  const response = await fetch(import.meta.env.BASE_URL + "data/" + file + ".json");
  if (!response.ok) throw new Error(book + "加载失败");
  const source: { title: string; pages: { title: string; text: string }[] }[] = await response.json();
  const entries: RuleEntry[] = [];
  const chapters = source.map(({title, pages}, order) => ({
    title, order, intro: "",
    sections: pages.map(page => {
      const id = book + "-" + entries.length;
      entries.push({ ...page, id, chapter: title, section: page.title, order: entries.length,
        kind: "rule", tags: [], fields: {}, links: [], transclusions: [], headings: [] });
      return { title: page.title, entries: [id] };
    }),
  }));
  return { chapters, entries, schemaVersion: 1, source: book, generatedAt: "", total: entries.length };
}

export function manualBody(text: string) {
  const result: ReactNode[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    if (line.trim() === "```") {
      const code: string[] = [];
      while (++i < lines.length && lines[i].trim() !== "```") code.push(lines[i]);
      result.push(isStatCardSample(code)
        ? <StatCardSample key={i} lines={code} />
        : <pre className="manual-code" key={i}><code>{code.join("\n")}</code></pre>);
    } else if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (lines[i]?.startsWith("|")) {
        rows.push(lines[i++].replace(/^\||\|$/g, "").split("|").map(cell => cell.trim()));
      }
      i--;
      result.push(<div className="manual-table" key={i}><table><tbody>
        {rows.map((row,r) => <tr key={r}>{row.map((cell,c) => <td key={c}>{cell}</td>)}</tr>)}
      </tbody></table></div>);
    } else if (line.startsWith("### ")) result.push(<h5 key={i}>{line.slice(4)}</h5>);
    else if (line.startsWith("## ")) result.push(<h4 key={i}>{line.slice(3)}</h4>);
    else if (line.startsWith("- ")) {
      const items: string[] = [];
      while (lines[i]?.startsWith("- ")) items.push(lines[i++].slice(2));
      i--;
      result.push(<ul key={i}>{items.map((item, k) => <li key={k}>{item}</li>)}</ul>);
    } else result.push(<p key={i}>{line}</p>);
  }
  return result;
}
