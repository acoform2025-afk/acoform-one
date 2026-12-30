/**
 * Detail marks: a sleeve, a chamfer or a drip groove is marked once on the wall face / beam it belongs to, and the panels
 * that carry it change by themselves — own code, own line in the lists, drawn on the production drawing. A sleeve goes
 * through the wall, so the panel on the other side gets its hole at the matching place.
 * Positions are given as seen standing in front of the formed face: x from the left end of the wall face, z from the floor.
 */
import type { BomRow, FaceLayout, PanelResult } from "./floor-panels";

export type DetailKind = "sleeve" | "chamfer" | "drip";
export type DetailMark = { id: string; kind: DetailKind; on: string; x?: number; z?: number; size: number; end?: "left" | "right" | "both" };
/** One mark on one panel, seen from the front of the formed face: x from its left edge, z from its base (mm). */
export type PanelMark = { kind: DetailKind; size: number; x: number; z: number };
export type DetailResult = { result: PanelResult; done: { mark: DetailMark; panels: string[]; note?: string }[] };

export const DETAIL_LABEL: Record<DetailKind, string> = { sleeve: "Sleeve hole", chamfer: "Chamfer strip", drip: "Drip groove" };
const sig = (m: PanelMark) => (m.kind === "sleeve" ? `S${m.size}@${Math.round(m.x)}.${Math.round(m.z)}` : m.kind === "chamfer" ? `CH${m.size}${m.x > 0 ? "R" : "L"}` : `DG${m.size}`);
const words = (m: PanelMark) => (m.kind === "sleeve" ? `hole Ø${m.size} at ${Math.round(m.x)} from left, ${Math.round(m.z)} up` : m.kind === "chamfer" ? `chamfer strip ${m.size} on the ${m.x > 0 ? "right" : "left"} edge` : `drip groove strip ${m.size}`);

/** Beams with the same code and size are one kind (key shown in the list of marks). */
export const beamKey = (b: { code: string; b: number; d: number }) => `${b.code} ${b.b}x${b.d}`;

export function cleanDetails(raw: unknown): DetailMark[] {
  if (!Array.isArray(raw)) return [];
  const out: DetailMark[] = [];
  for (const r of raw.slice(0, 500) as Record<string, unknown>[]) {
    const kind = r?.kind as DetailKind, on = String(r?.on ?? "").slice(0, 60), size = Math.round(Number(r?.size));
    if (!(kind in DETAIL_LABEL) || !on || !(size >= 5 && size <= 600)) continue;
    const x = Math.round(Number(r.x)), z = Math.round(Number(r.z));
    if (kind === "sleeve" && !(x >= 0 && z >= 0 && x < 100000 && z < 10000)) continue;
    out.push({ id: String(r.id ?? out.length + 1).replace(/[^\w-]/g, "").slice(0, 24) || String(out.length + 1), kind, on, size, ...(kind === "sleeve" ? { x, z } : {}), ...(kind === "chamfer" ? { end: r.end === "left" || r.end === "right" ? r.end : "both" } : {}) });
  }
  return out;
}

type Piece = { k: number; tail: "" | "T"; x: number; w: number; z: number; h: number; codes: RegExp; };
/** Every panel of a face with its place, in the layout's own direction (x from the start of the panels). */
function pieces(f: FaceLayout, bom: BomRow[]): Piece[] {
  const out: Piece[] = []; let x = 0;
  const all = [...f.panels, ...(f.filler ? [f.filler] : [])];
  all.forEach((w, k) => {
    const odd = k >= f.panels.length || !!f.odd?.includes(k);
    if (odd) out.push({ k, tail: "", x, w, z: 0, h: f.height, codes: new RegExp(`^(WF|CF)-${w}-`) });
    else {
      const strip = f.top > 0 && bom.some((r) => r.code === `WS-${w}-${f.top}`), main = f.height - f.top;     // full-height system: the small piece stands at the bottom
      const rk = f.top > 0 && bom.find((r) => new RegExp(`^WR[A-G]-${w}$`).test(r.code) && r.h === f.height);
      if (rk) out.push({ k, tail: "", x, w, z: 0, h: f.height, codes: new RegExp(`^${rk.code}$`) });
      else {
        out.push({ k, tail: "", x, w, z: strip ? f.top : 0, h: main, codes: new RegExp(`^(?!WF|WT|WS|WB|CF|CT|OH|OS|SE)\\w+-${w}(-|$)`) });
        if (f.top > 0) out.push({ k, tail: "T", x, w, z: strip ? 0 : main, h: f.top, codes: new RegExp(`^(WT|WS|CT)-${w}-${f.top}$`) });
      }
    }
    x += w;
  });
  return out;
}

export function applyDetails(res: PanelResult, marks: DetailMark[]): DetailResult {
  if (!marks.length) return { result: res, done: [] };
  const bom = res.bom.map((r) => ({ ...r })), faces = res.faces.map((f) => ({ ...f })), beams = res.beams;
  const by = new Map(faces.map((f) => [f.code, f]));
  const got = new Map<string, { f: FaceLayout; p: Piece; list: PanelMark[] }>();       // face|piece → its marks
  const beamMarks = new Map<string, PanelMark>();
  const done: DetailResult["done"] = [];
  const nameOf = (f: FaceLayout, p: Piece) => `${f.code}-${String(p.k + 1).padStart(2, "0")}${p.tail || (p.k >= f.panels.length || f.odd?.includes(p.k) ? "F" : "")}`;
  const put = (f: FaceLayout, p: Piece, m: PanelMark) => { const k = `${f.code}|${p.k}${p.tail}`; const e = got.get(k) ?? { f, p, list: [] }; e.list.push(m); got.set(k, e); return nameOf(f, p); };
  // heights from the normal floor: the floor of a sunk room lies lower; its panels stand on it, or at the normal level when a bottom strip is used
  const floorAt = (f: FaceLayout) => (f.drop ? -f.drop.mm : 0), panelsAt = (f: FaceLayout) => (f.drop && !f.drop.strip ? -f.drop.mm : 0);
  /** sleeve at net position n (layout direction) of a face, zw above the normal floor */
  const sleeve = (f: FaceLayout, n: number, zw: number, size: number): { names: string[]; note?: string } => {
    const zz = zw - panelsAt(f), r = size / 2;
    const p = pieces(f, bom).find((q) => n >= q.x && n < q.x + q.w && zz >= q.z && zz < q.z + q.h);
    if (!p) return { names: [], note: n < 0 || n > f.length ? "falls on a corner piece" : zz < 0 ? "falls on the bottom strip" : "is above the wall panels (soffit corner / slab)" };
    const left = f.flip ? p.x + p.w - n : n - p.x;
    const edge = Math.min(n - p.x, p.x + p.w - n, zz - p.z, p.z + p.h - zz) - r;
    const nm = put(f, p, { kind: "sleeve", size, x: left, z: zz - p.z });
    return { names: [nm], ...(edge < 25 ? { note: `is ${edge < 0 ? "across the joint" : `only ${Math.round(edge)} mm from the edge`} of ${nm} — move it or change the panels there` } : {}) };
  };
  for (const m of marks) {
    if (m.kind === "drip") {
      const hit = beams.filter((b) => beamKey(b) === m.on && b.bottom);
      if (!hit.length) { done.push({ mark: m, panels: [], note: "this beam is not in the layout any more" }); continue; }
      beamMarks.set(m.on, { kind: "drip", size: m.size, x: 0, z: 0 });
      done.push({ mark: m, panels: [`bottom panels of ${hit.length} beam run${hit.length > 1 ? "s" : ""}`] }); continue;
    }
    const f = by.get(m.on);
    if (!f || f.end) { done.push({ mark: m, panels: [], note: "this wall face is not in the layout any more" }); continue; }
    if (m.kind === "chamfer") {
      const ps = pieces(f, bom), lastK = Math.max(...ps.map((p) => p.k)); const names: string[] = [];
      for (const side of ["left", "right"] as const) if (m.end === side || m.end === "both" || !m.end) {
        const k = (side === "left") !== !!f.flip ? 0 : lastK;
        for (const p of ps.filter((q) => q.k === k)) names.push(put(f, p, { kind: "chamfer", size: m.size, x: side === "right" ? p.w : 0, z: 0 }));
      }
      done.push({ mark: m, panels: names }); continue;
    }
    // sleeve: x is measured on the whole wall face from the left end as seen; the panels start after the corner leg
    const full = f.full ?? f.length, n = (f.flip ? full - m.x! : m.x!) - (f.ic?.[0] ?? 0);
    const zw = m.z! + floorAt(f), a = sleeve(f, n, zw, m.size), names = [...a.names], notes = a.note ? [a.note] : [];
    const q = f.opp?.find((o) => o.from != null && n >= o.from && n <= o.to!);
    const other = q && by.get(q.code);
    if (other && q) { const b = sleeve(other, q.rev ? q.to! - n : n - q.from!, zw, m.size); names.push(...b.names); if (b.note) notes.push(`on the other side ${b.note}`); }
    else notes.push("no panel found on the other side of the wall — check that face");
    done.push({ mark: m, panels: names, ...(notes.length ? { note: notes.join("; ") } : {}) });
  }
  // the marked panels leave their standard line and get a line of their own
  const move = (match: (r: BomRow) => boolean, list: PanelMark[], qty: number, first?: BomRow["group"]): string | null => {
    const ok = (r: BomRow) => match(r) && !r.marks && r.qty >= qty;
    let i = first ? bom.findIndex((r) => r.group === first && ok(r)) : -1; if (i < 0) i = bom.findIndex(ok); if (i < 0) return null;
    const r = bom[i], uniq = [...new Map(list.map((m) => [sig(m), m])).values()].sort((a, b) => sig(a).localeCompare(sig(b)));
    const code = `${r.code}/${uniq.map(sig).join("+")}`, area = (r.area / r.qty) * qty, weight = (r.weight / r.qty) * qty;
    const e = bom.find((x) => x.code === code && x.group === r.group);
    if (e) { e.qty += qty; e.area += area; e.weight += weight; }
    else bom.splice(i + 1, 0, { ...r, code, description: `${r.description} — ${uniq.map(words).join(", ")}`, qty, area, weight, custom: true, marks: uniq });
    r.qty -= qty; r.area -= area; r.weight -= weight;
    return code;
  };
  for (const { f, p, list } of got.values()) {
    const code = move((r) => p.codes.test(r.code) && ["wall", "wall-top", "filler", "column"].includes(r.group), list, 1, f.set === "column" ? "column" : undefined);
    if (code) f.codes = { ...f.codes, [`${p.k}${p.tail}`]: code };
  }
  for (const [key, m] of beamMarks) {
    const n = new Map<string, number>();
    for (const b of beams) if (beamKey(b) === key && b.bottom) for (const L of b.pieces) n.set(`BB-${b.b}-${L}`, (n.get(`BB-${b.b}-${L}`) ?? 0) + 1);
    let moved = 0;
    for (const [code, q] of n) if (move((r) => r.code === code, [m], q)) moved++;
    const d = done.find((x) => x.mark.on === key && x.mark.kind === "drip");
    if (d && moved < n.size) d.note = moved ? "some bottom panels of this beam were not found in the list" : "the bottom panels of this beam are not in the list in this formwork system";
  }
  const left = bom.filter((r) => r.qty > 1e-6);
  const spec = left.filter((r) => r.custom && r.group !== "accessory");
  const panels = left.filter((r) => r.group !== "accessory"), pa = panels.reduce((s, r) => s + r.area, 0), std = panels.filter((r) => !r.custom).reduce((s, r) => s + r.area, 0);
  return {
    done,
    result: { ...res, bom: left, faces, summary: { ...res.summary, standardPct: pa ? Math.min(res.summary.standardPct, Math.round((std / pa) * 1000) / 10) : res.summary.standardPct, specials: { types: spec.length, pcs: spec.reduce((s, r) => s + r.qty, 0), area: Math.round(spec.reduce((s, r) => s + r.area, 0) * 100) / 100 } } },
  };
}
