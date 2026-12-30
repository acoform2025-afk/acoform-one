"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { DetailKind, DetailMark } from "@/lib/design-engine/details";
import { savePlanDetails } from "../system-actions";

type F = { code: string; full: number; height: number; top: number; sc: number; strip: number; left: number; panels: number[]; other: string[] };
const KIND: Record<DetailKind, string> = { sleeve: "Sleeve hole", chamfer: "Chamfer", drip: "Drip groove" };
const INPUT = "rounded border border-graphite-700 bg-graphite-950 px-2 py-1 text-sm text-graphite-100";

export function DetailsEditor({ planId, faces, beams, saved, done, canEdit }: { planId: string; faces: F[]; beams: string[]; saved: DetailMark[]; done: { id: string; panels: string[]; note?: string }[]; canEdit: boolean }) {
  const [marks, setMarks] = useState<DetailMark[]>(saved);
  const [kind, setKind] = useState<DetailKind>("sleeve");
  const [face, setFace] = useState(faces[0]?.code ?? "");
  const [beam, setBeam] = useState(beams[0] ?? "");
  const [x, setX] = useState(""), [z, setZ] = useState(""), [size, setSize] = useState("50");
  const [end, setEnd] = useState<"left" | "right" | "both">("both");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const router = useRouter();
  const f = faces.find((q) => q.code.toLowerCase() === face.trim().toLowerCase());
  const dirty = JSON.stringify(marks) !== JSON.stringify(saved);

  const add = () => {
    setMsg(null);
    const s = Math.round(Number(size)); if (!(s >= 5 && s <= 600)) return setMsg("Enter the size in mm (5 to 600).");
    const on = kind === "drip" ? beam : f?.code; if (!on) return setMsg(kind === "drip" ? "Choose a beam." : `Wall face "${face}" is not in this layout.`);
    const m: DetailMark = { id: `d${Date.now().toString(36)}`, kind, on, size: s };
    if (kind === "sleeve") {
      const X = Math.round(Number(x)), Z = Math.round(Number(z));
      if (x === "" || z === "" || !(X >= 0 && X <= f!.full) || !(Z >= 0 && Z <= f!.height + f!.sc + f!.strip)) return setMsg("Click on the wall, or type the distance from the left end and the height from the floor.");
      m.x = X; m.z = Z;
    }
    if (kind === "chamfer") m.end = end;
    setMarks([...marks, m]);
  };
  const save = () => start(async () => {
    const r = await savePlanDetails(planId, marks);
    setMsg(r.error ?? "Saved — the panel list and the drawings now carry these details."); if (r.ok) router.refresh();
  });

  const W = 860, H = f ? f.height + f.sc + f.strip : 1, k = f ? Math.min((W - 40) / f.full, 300 / H) : 1;
  const px = (mm: number) => 20 + mm * k, py = (mm: number) => 10 + (H - mm) * k;
  const click = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!f || kind !== "sleeve") return;
    const b = e.currentTarget.getBoundingClientRect(), s = W / b.width;
    const X = Math.round(((e.clientX - b.left) * s - 20) / k / 5) * 5, Z = Math.round((H - ((e.clientY - b.top) * s - 10) / k) / 5) * 5;
    if (X >= 0 && X <= f.full && Z >= 0 && Z <= H) { setX(String(X)); setZ(String(Z)); }
  };
  const starts: number[] = []; if (f) { let run = f.left; for (const w of f.panels) { starts.push(run); run += w; } }
  const here = marks.filter((m) => f && m.on === f.code);
  const main = f ? f.height - f.top : 0;

  return (
    <div className="space-y-4">
      {canEdit ? (
        <div className="rounded-lg border border-graphite-800 bg-graphite-900 p-4">
          <div className="flex flex-wrap items-end gap-3 text-xs text-graphite-400">
            <label className="flex flex-col gap-1">Detail
              <select value={kind} onChange={(e) => { const v = e.target.value as DetailKind; setKind(v); setSize(v === "sleeve" ? "50" : "20"); }} className={INPUT}>{(Object.keys(KIND) as DetailKind[]).map((q) => <option key={q} value={q}>{KIND[q]}</option>)}</select></label>
            {kind === "drip" ? (
              <label className="flex flex-col gap-1">Beam (all runs of this beam)
                <select value={beam} onChange={(e) => setBeam(e.target.value)} className={INPUT}>{beams.map((b) => <option key={b}>{b}</option>)}</select></label>
            ) : (
              <label className="flex flex-col gap-1">Wall face
                <input list="faces" value={face} onChange={(e) => setFace(e.target.value)} className={`w-28 ${INPUT}`} /><datalist id="faces">{faces.map((q) => <option key={q.code} value={q.code} />)}</datalist></label>
            )}
            {kind === "sleeve" ? <>
              <label className="flex flex-col gap-1">From the left end (mm)<input type="number" value={x} onChange={(e) => setX(e.target.value)} className={`w-28 ${INPUT}`} /></label>
              <label className="flex flex-col gap-1">From the floor (mm)<input type="number" value={z} onChange={(e) => setZ(e.target.value)} className={`w-28 ${INPUT}`} /></label></> : null}
            {kind === "chamfer" ? <label className="flex flex-col gap-1">At
              <select value={end} onChange={(e) => setEnd(e.target.value as typeof end)} className={INPUT}><option value="both">both ends</option><option value="left">left end</option><option value="right">right end</option></select></label> : null}
            <label className="flex flex-col gap-1">{kind === "sleeve" ? "Hole Ø (mm)" : "Strip size (mm)"}<input type="number" value={size} onChange={(e) => setSize(e.target.value)} className={`w-24 ${INPUT}`} /></label>
            <button type="button" onClick={add} className="rounded-md border border-graphite-700 px-3 py-1.5 text-sm text-graphite-100 hover:bg-graphite-800">Add</button>
          </div>
          {kind !== "drip" && f ? (
            <>
              <svg viewBox={`0 0 ${W} ${H * k + 34}`} onClick={click} className={`mt-3 w-full rounded bg-graphite-950 ${kind === "sleeve" ? "cursor-crosshair" : ""}`}>
                <rect x={px(0)} y={py(H)} width={f.full * k} height={H * k} fill="#334155" stroke="#64748b" />
                {f.panels.map((w, i) => (
                  <g key={i}>
                    <rect x={px(starts[i])} y={py(f.strip + main)} width={w * k} height={main * k} fill="#dbe7fb" stroke="#1f2937" />
                    {f.top ? <rect x={px(starts[i])} y={py(f.strip + f.height)} width={w * k} height={f.top * k} fill="#fde9c8" stroke="#1f2937" /> : null}
                    {f.strip ? <rect x={px(starts[i])} y={py(f.strip)} width={w * k} height={f.strip * k} fill="#fecaca" stroke="#1f2937" /> : null}
                    {w * k > 22 ? <text x={px(starts[i] + w / 2)} y={py(f.strip + main / 2)} textAnchor="middle" fontSize={11} fill="#111">{w}</text> : null}
                  </g>
                ))}
                {here.map((m) => m.kind === "sleeve" ? <circle key={m.id} cx={px(m.x!)} cy={py(m.z!)} r={Math.max(4, (m.size / 2) * k)} fill="#7c3aed" /> : (
                  <g key={m.id}>{m.end !== "right" ? <rect x={px(f.left)} y={py(f.strip + f.height)} width={4} height={f.height * k} fill="#7c3aed" /> : null}{m.end !== "left" ? <rect x={px(f.left + f.panels.reduce((a, b) => a + b, 0)) - 4} y={py(f.strip + f.height)} width={4} height={f.height * k} fill="#7c3aed" /> : null}</g>))}
                {kind === "sleeve" && x !== "" && z !== "" ? <circle cx={px(Number(x))} cy={py(Number(z))} r={Math.max(4, (Number(size) / 2) * k)} fill="none" stroke="#dc2626" strokeWidth={2} /> : null}
                <text x={20} y={H * k + 26} fontSize={11} fill="#94a3b8">{`${f.code} · ${f.full} long · other side ${f.other.join(", ") || "not found"}`}</text>
              </svg>
              {kind === "sleeve" ? <p className="mt-1 text-xs text-graphite-500">Click on the wall to place the hole, correct the figures if needed, then Add.</p> : null}
            </>
          ) : null}
        </div>
      ) : null}

      {marks.length ? (
        <table className="w-full max-w-4xl text-left text-sm">
          <thead className="text-xs uppercase tracking-wide text-graphite-500"><tr><th className="py-1.5 pr-3">Detail</th><th className="pr-3">On</th><th className="pr-3">Place</th><th className="pr-3">Panels changed</th><th /></tr></thead>
          <tbody className="text-graphite-200">
            {marks.map((m) => { const d = done.find((q) => q.id === m.id); return (
              <tr key={m.id} className="border-t border-graphite-800 align-top">
                <td className="py-1.5 pr-3">{KIND[m.kind]} {m.kind === "sleeve" ? "Ø" : ""}{m.size}</td><td className="pr-3 font-mono text-xs">{m.on}</td>
                <td className="pr-3 text-xs">{m.kind === "sleeve" ? `${m.x} from left, ${m.z} up` : m.kind === "chamfer" ? (m.end === "both" ? "both ends" : `${m.end} end`) : "beam bottom"}</td>
                <td className="pr-3 text-xs">{d ? d.panels.join(", ") || "—" : <span className="text-graphite-500">after saving</span>}{d?.note ? <span className="block text-signal-amber">{d.note}</span> : null}</td>
                <td>{canEdit ? <button type="button" onClick={() => setMarks(marks.filter((q) => q.id !== m.id))} className="text-xs text-signal-red hover:underline">Remove</button> : null}</td>
              </tr>); })}
          </tbody>
        </table>
      ) : <p className="text-sm text-graphite-500">No details marked yet.</p>}
      {canEdit ? <button type="button" disabled={!dirty || busy} onClick={save} className="rounded-md bg-brand-orange px-4 py-2 text-sm font-medium text-white disabled:opacity-40">{busy ? "Saving …" : "Save"}</button> : null}
      {msg ? <p className="text-sm text-graphite-200" role="status">{msg}</p> : null}
    </div>
  );
}
