"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Check, CircleAlert, Loader2, TriangleAlert } from "lucide-react";
import { fmtArea, type Pt } from "@/lib/floor-plans/calc";
import type { RuleResult } from "@/lib/floor-plans/civil-rules";
import type { ConfirmItem, ConfirmState, Sev, TwinResult, WallLayer } from "@/lib/floor-plans/confirm";

export type WallKind = "rcc" | "block" | "ignore";
const ICON: Record<Sev, React.ReactNode> = {
  ok: <Check className="size-4 shrink-0 text-signal-green" aria-label="Read from the drawing" />,
  check: <TriangleAlert className="size-4 shrink-0 text-signal-amber" aria-label="Please check" />,
  gap: <CircleAlert className="size-4 shrink-0 text-signal-red" aria-label="Missing or different" />,
};

/** The first step on a plan: plan, walls, heights, beams — each with where it was read — then one Confirm button. */
export function ConfirmPanel({ state, at, by, planTitle, planSize, planSev, planNote, onPickShell, onChoose, layers, onLayer, onLook, looking, items, onFix, rules, onRule, twins, canEdit, busy, onConfirm }: {
  state: ConfirmState; at?: string; by?: string; planTitle: string | null; planSize: string; planSev: Sev; planNote: string;
  onPickShell?: () => void; onChoose: () => void;
  layers: WallLayer[]; onLayer: (name: string, k: WallKind) => void; onLook: (name: string | null) => void; looking: string | null;
  rules: RuleResult[]; onRule: (at: Pt) => void;
  items: ConfirmItem[]; onFix: (f: NonNullable<ConfirmItem["fix"]>) => void; twins: TwinResult[]; canEdit: boolean; busy: boolean; onConfirm: () => void;
}) {
  const [open, setOpen] = useState(state !== "yes");
  const [seen, setSeen] = useState<Record<string, string>>({});   // red and "RCC or block?" points ticked as right, with the value they were ticked for
  const points = useMemo(() => [
    ...(planSev !== "ok" ? [{ id: "plan", key: `${planTitle}|${planNote}` }] : []),
    ...layers.filter((l) => l.doubt).map((l) => ({ id: `l:${l.name}`, key: l.role })),
    ...items.filter((i) => i.sev === "gap").map((i) => ({ id: i.id, key: `${i.value}|${i.from}` })),
    ...rules.filter((r) => r.sev !== "ok").map((r) => ({ id: `r:${r.id}`, key: `${r.at.length}|${r.note}` })),
    ...twins.filter((w) => w.diffPct > 1).map((w) => ({ id: `t:${w.id}`, key: w.diffPct.toFixed(1) })),
  ], [planSev, planTitle, planNote, layers, items, rules, twins]);
  const ticked = (id: string) => { const p = points.find((x) => x.id === id); return !!p && seen[id] === p.key; };
  const left = points.filter((p) => seen[p.id] !== p.key).length;
  const tick = (id: string, label: string) => canEdit && points.some((p) => p.id === id) ? (
    <label className="mt-1 flex items-center gap-1.5 text-xs text-graphite-200">
      <input type="checkbox" checked={ticked(id)} onChange={(e) => { const p = points.find((x) => x.id === id)!; setSeen((s) => ({ ...s, [id]: e.target.checked ? p.key : "" })); }} />{label}
    </label>
  ) : null;
  const walls = layers.filter((l) => l.role !== "ignore" || l.block), rest = layers.filter((l) => l.role === "ignore" && !l.block);
  const head = state === "yes" ? "border-signal-green/50" : "border-signal-amber";
  const row = (l: WallLayer) => (
    <li key={l.name} className="py-1.5">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => onLook(looking === l.name ? null : l.name)} aria-pressed={looking === l.name} title="Show only this layer on the drawing"
          className={`min-w-0 flex-1 truncate text-left text-xs underline-offset-2 hover:underline ${looking === l.name ? "font-semibold text-brand-orange" : "text-graphite-100"}`}>{l.name}</button>
        <span className="shrink-0 font-mono text-[11px] text-graphite-400">{l.len.toFixed(0)} m</span>
        {l.role === "columns" ? <span className="w-[104px] shrink-0 text-right text-[11px] text-graphite-400">RCC column</span> : (
          <select aria-label={`What is ${l.name}?`} disabled={!canEdit} value={l.block ? "block" : l.role === "ignore" ? "ignore" : "rcc"} onChange={(e) => onLayer(l.name, e.target.value as WallKind)}
            className="w-[104px] shrink-0 rounded border border-graphite-700 bg-graphite-950 px-1.5 py-1 text-xs text-graphite-100">
            <option value="rcc">RCC wall</option><option value="block">Block wall</option><option value="ignore">Not a wall</option>
          </select>
        )}
      </div>
      {l.doubt ? <div className="text-[11px] text-signal-amber">RCC or block wall? The name does not say.{tick(`l:${l.name}`, "Yes, this is RCC")}</div> : null}
    </li>
  );
  return (
    <section id="confirm-drawing" className={`rounded-lg border bg-graphite-900 p-3 ${head}`}>
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex w-full items-center gap-2 text-left">
        {state === "yes" ? ICON.ok : ICON.check}
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-medium text-graphite-50">{state === "yes" ? "Drawing confirmed" : state === "changed" ? "Changed since it was confirmed" : "Confirm drawing"}</span>
          <span className="block text-[11px] text-graphite-400">{state === "yes" ? `${at ? new Date(at).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : ""}${by ? ` by ${by}` : ""}` : "Check these points first. The areas below are not confirmed yet."}</span>
        </span>
        <span className="text-xs text-graphite-400">{open ? "Hide" : "Show"}</span>
      </button>
      {open ? (
        <div className="mt-3 space-y-4">
          <div>
            <h4 className="text-xs font-semibold text-graphite-200">1. Plan counted</h4>
            <div className="mt-1 flex gap-2">{ICON[planSev]}<div className="min-w-0 text-xs text-graphite-100"><div className="break-words">{planTitle ?? "Hand-marked area"}</div><div className="text-graphite-400">{planSize}{planNote ? ` · ${planNote}` : ""}</div>{planSev !== "ok" ? tick("plan", "This is the right plan") : null}</div></div>
            {canEdit ? <div className="mt-1.5 flex gap-2 pl-6">{onPickShell ? <button type="button" onClick={onPickShell} className="rounded-md bg-brand-orange px-2.5 py-1 text-xs font-medium text-white">Use the shell plan</button> : null}<button type="button" onClick={onChoose} className="rounded-md border border-graphite-600 px-2.5 py-1 text-xs text-graphite-200">Choose another plan</button></div> : null}
          </div>
          <div>
            <h4 className="text-xs font-semibold text-graphite-200">2. Walls and columns</h4>
            <p className="text-[11px] text-graphite-500">Click a name to see only that layer. Your choice is remembered for the next drawing.</p>
            {walls.length ? <ul className="divide-y divide-graphite-800">{walls.map(row)}</ul> : <p className="mt-1 text-xs text-signal-red">No wall or column layer is counted on this plan.</p>}
            {rest.length ? <details className="mt-1"><summary className="cursor-pointer text-[11px] text-graphite-400">{rest.length} more wall-like layer{rest.length > 1 ? "s" : ""}, not counted</summary><ul className="divide-y divide-graphite-800">{rest.map(row)}</ul></details> : null}
          </div>
          <div>
            <h4 className="text-xs font-semibold text-graphite-200">3. Heights, slab, beams and stairs</h4>
            <ul className="mt-1 space-y-2">
              {items.map((i) => (
                <li key={i.id} className="flex gap-2">{ICON[i.sev]}
                  <div className="min-w-0 flex-1 text-xs"><div className="text-graphite-100">{i.label}: <b>{i.value}</b></div><div className={i.sev === "gap" ? "text-signal-red" : "text-graphite-400"}>{i.from}</div>
                    {i.fix && canEdit ? <button type="button" onClick={() => onFix(i.fix!)} className="mt-1 rounded-md border border-graphite-600 px-2 py-1 text-xs text-graphite-100">Use the drawing&apos;s figure</button> : null}
                    {i.sev === "gap" ? tick(i.id, "Right as it is") : null}
                  </div>
                </li>
              ))}
            </ul>
          </div>
          {rules.length ? (
            <div>
              <h4 className="text-xs font-semibold text-graphite-200">4. Building rules</h4>
              <ul className="mt-1 space-y-1.5">
                {rules.map((r) => (
                  <li key={r.id} className="flex gap-2">{ICON[r.sev]}
                    <div className="min-w-0 flex-1 text-xs"><div className="text-graphite-100">{r.rule}</div>
                      {r.sev !== "ok" ? <><div className={r.sev === "gap" ? "text-signal-red" : "text-signal-amber"}>{r.note}</div>
                        <div className="mt-1 flex flex-wrap gap-1">{r.at.slice(0, 8).map((q, i) => <button key={i} type="button" onClick={() => onRule(q)} className="rounded border border-graphite-600 px-1.5 py-0.5 text-[11px] text-graphite-200">Show {i + 1}</button>)}</div>
                        {tick(`r:${r.id}`, "I have checked these, they are right")}</> : null}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {twins.length ? (
            <div>
              <h4 className="text-xs font-semibold text-graphite-200">5. Twin tower</h4>
              {twins.map((w) => (
                <div key={w.id} className="mt-1 flex gap-2">{ICON[w.diffPct > 1 ? "gap" : "ok"]}
                  <div className="min-w-0 flex-1 text-xs text-graphite-100">
                    <Link href={`/floor-plans/${w.id}`} className="break-words underline-offset-2 hover:underline">{w.tower.length < 3 ? `Tower ${w.tower}` : w.name}</Link> differs by <b>{w.diffPct.toFixed(1)}%</b>{w.diffPct > 1 ? "" : " (within 1%)"}
                    {w.diffPct > 1 ? (
                      <>
                        {!w.sameSize ? <div className="text-signal-red">The two plans are not the same size. One of them may be on the wrong drawing.</div> : null}
                        {w.heights ? <div className="text-signal-red">Heights differ: {w.heights}</div> : null}
                        <table className="mt-1 w-full text-[11px]"><thead><tr className="text-graphite-500"><th className="text-left font-normal">Part</th><th className="text-right font-normal">This</th><th className="text-right font-normal">Tower {w.tower}</th></tr></thead>
                          <tbody>{w.rows.map((r) => <tr key={r.label} className={r.diffPct > 1 ? "text-signal-red" : "text-graphite-300"}><td>{r.label}</td><td className="text-right font-mono">{fmtArea(r.mine)}</td><td className="text-right font-mono">{fmtArea(r.theirs)}</td></tr>)}</tbody></table>
                        {tick(`t:${w.id}`, "The towers are really different")}
                      </>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          ) : null}
          {canEdit && state !== "yes" ? (
            <div className="border-t border-graphite-800 pt-3">
              <button type="button" disabled={left > 0 || busy} onClick={onConfirm} className="inline-flex w-full items-center justify-center gap-2 rounded-md bg-signal-green px-3 py-2 text-sm font-medium text-white disabled:opacity-40">{busy ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}Confirm drawing</button>
              {left ? <p className="mt-1 text-[11px] text-signal-amber">{left} point{left > 1 ? "s" : ""} left: correct it, or tick it as right.</p> : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
