"use client";

import { useMemo, useState } from "react";
import { codesInCsv, codesInTexts, compareLists, type Found } from "@/lib/floor-plans/compare-drawing";

type Item = { code: string; w: number; h: number; qty: number; group: string; custom: boolean };
const GROUPS: [string, string, string[]][] = [["all", "Everything", []], ["special", "Made-to-size panels only", []], ["wall", "Wall panels", ["wall", "wall-top", "filler", "end"]], ["deck", "Deck panels", ["deck"]], ["beam", "Beam panels", ["beam"]], ["column", "Column panels", ["column"]]];

export function CompareTool({ list, planName }: { list: Item[]; planName: string }) {
  const [found, setFound] = useState<Found[] | null>(null);
  const [name, setName] = useState(""), [err, setErr] = useState<string | null>(null), [busy, setBusy] = useState(false);
  const [part, setPart] = useState("all"), [onlyBad, setOnlyBad] = useState(true);
  const res = useMemo(() => {
    if (!found) return null;
    const g = GROUPS.find((x) => x[0] === part)!;
    const mine = part === "all" ? list : part === "special" ? list.filter((x) => x.custom) : list.filter((x) => g[2].includes(x.group));
    // a drawing of one family is only judged on that family: codes of the other families are left out
    const rest = new Set(list.filter((x) => !mine.includes(x)).map((x) => x.code.toUpperCase()));
    return compareLists(mine, found.filter((f) => !rest.has(f.code)));
  }, [found, part, list]);

  const read = async (file: File) => {
    setBusy(true); setErr(null); setFound(null); setName(file.name);
    try {
      let f: Found[];
      if (/\.csv$|\.txt$/i.test(file.name)) f = codesInCsv(await file.text());
      else if (/\.dxf(\.gz)?$/i.test(file.name)) {
        const [{ dxfTextFromBlob }, { readDxf }] = await Promise.all([import("@/lib/floor-plans/dxf-text"), import("@/lib/floor-plans/dxf")]);
        f = codesInTexts(readDxf(await dxfTextFromBlob(file)).texts ?? [], list.map((x) => x.code));
      } else throw new Error("Choose a DXF drawing or a CSV list. In AutoCAD: Save as → DXF. In Excel: Save as → CSV.");
      if (!f.length) throw new Error("No panel codes found in this file (looked for codes such as WP-600-2400, DP 500x1200, BS-375-1200).");
      setFound(f);
    } catch (e) { setErr(e instanceof Error ? e.message : "This file could not be read."); }
    setBusy(false);
  };
  const download = () => {
    if (!res) return;
    const c = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const csv = "\uFEFF" + [["Code", "Width mm", "Height / length mm", "Panel list", "Drawing", "Difference", "Result", "Written on the drawing as"], ...res.rows.map((r) => [r.code, r.w || "", r.h || "", r.list, r.drawing, r.drawing - r.list, r.status, r.as ?? ""])].map((r) => r.map(c).join(",")).join("\r\n");
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv" })); a.download = `Compare_${planName}.csv`.replace(/[^\w.\- ]+/g, "_"); a.click(); URL.revokeObjectURL(a.href);
  };
  const rows = res ? (onlyBad ? res.rows.filter((r) => r.status !== "same") : res.rows) : [];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-graphite-800 bg-graphite-900 p-4 text-xs text-graphite-400">
        <label className="flex flex-col gap-1">Drawing (DXF) or list (CSV)
          <input type="file" accept=".dxf,.gz,.csv,.txt" onChange={(e) => { const f = e.target.files?.[0]; if (f) void read(f); }} className="text-sm text-graphite-200" /></label>
        <label className="flex flex-col gap-1">What does it show?
          <select value={part} onChange={(e) => setPart(e.target.value)} className="rounded border border-graphite-700 bg-graphite-950 px-2 py-1 text-sm text-graphite-100">{GROUPS.map((g) => <option key={g[0]} value={g[0]}>{g[1]}</option>)}</select></label>
        {res ? <label className="flex items-center gap-1.5 text-graphite-200"><input type="checkbox" checked={onlyBad} onChange={(e) => setOnlyBad(e.target.checked)} />Only differences</label> : null}
        {res ? <button type="button" onClick={download} className="rounded-md border border-graphite-700 px-3 py-1.5 text-graphite-100 hover:bg-graphite-800">Download (Excel)</button> : null}
      </div>
      {busy ? <p className="text-sm text-graphite-400">Reading {name} …</p> : null}
      {err ? <p className="text-sm text-signal-red" role="alert">{err}</p> : null}
      {res ? (
        <>
          <p className="text-sm text-graphite-200"><b className="text-blue-400">{res.same} panel types are the same</b> · <b className="text-signal-red">{res.bad} are different</b> <span className="text-graphite-500">({name})</span></p>
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-graphite-500"><tr><th className="py-1.5 pr-3">Code</th><th className="pr-3 text-right">Size mm</th><th className="pr-3 text-right">Panel list</th><th className="pr-3 text-right">Drawing</th><th className="pr-3 text-right">Difference</th><th>Result</th></tr></thead>
            <tbody>
              {rows.slice(0, 600).map((r) => (
                <tr key={`${r.code}|${r.status}`} className={`border-t border-graphite-800 ${r.status === "same" ? "text-blue-400" : "text-signal-red"}`}>
                  <td className="py-1 pr-3 font-mono text-xs">{r.code}{r.as ? <span className="ml-1 text-graphite-500">(drawing: {r.as})</span> : null}</td>
                  <td className="pr-3 text-right font-mono text-xs">{r.w ? `${r.w} × ${r.h}` : ""}</td><td className="pr-3 text-right font-mono">{r.list}</td><td className="pr-3 text-right font-mono">{r.drawing}</td>
                  <td className="pr-3 text-right font-mono">{r.drawing - r.list || ""}</td><td className="text-xs">{r.status}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.length > 600 ? <p className="text-xs text-graphite-500">+ {rows.length - 600} more — download the list.</p> : null}
        </>
      ) : null}
    </div>
  );
}
