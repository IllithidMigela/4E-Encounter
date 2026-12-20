import type { ReactNode } from "react";
import type { RuleEntry, RulesPayload } from "./types";

export type Book = "万律书" | "玩家手册1" | "城主手册1";
export async function loadManual(book: Book): Promise<RulesPayload> {
  const file = book === "玩家手册1" ? "phb1" : "dmg1";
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
    })
  }));
  return { chapters, entries, schemaVersion: 1, source: book, generatedAt: "", total: entries.length };
}

export function manualBody(text: string) {
  const result: ReactNode[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith("|")) {
      const rows: string[][] = [];
      while (lines[i]?.startsWith("|")) {
        rows.push(lines[i++].replace(/^\||\|$/g, "").split("|").map(cell => cell.trim()));
      }
      i--;
      result.push(<div className="manual-table" key={i}><table><tbody>
        {rows.map((row,r) => <tr key={r}>{row.map((cell,c) => <td key={c}>{cell}</td>)}</tr>)}
      </tbody></table></div>);
    } else if (line.startsWith("## ")) result.push(<h4 key={i}>{line.slice(3)}</h4>);
    else result.push(<p key={i}>{line}</p>);
  }
  return result;
}
