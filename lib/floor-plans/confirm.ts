/**
 * "Confirm drawing": what the designer checks before a plan's figures are trusted — the plan counted, which wall layers
 * are RCC, the heights, slab and beam depths — each with where it was read and a red mark where nothing was found.
 * The confirmation is kept on the plan with a key of those inputs, so it lapses by itself when one of them is changed.
 */
import type { DxfAuto, LayerRole, Pt, Takeoff } from "./calc";
import { drawingSection, floorInfoFromTexts, slabFromNotes, type DxfModel } from "./dxf";
import type { ProjectFacts } from "./project-facts";

const fnv = (s: string) => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(16).padStart(8, "0"); };

/** Everything the designer confirms, as one short key. */
export function confirmKey(t: Takeoff): string {
  const d = t.dxf, p = t.params;
  return fnv(JSON.stringify([
    d ? [d.units, d.wallsDrawn, (d.region ?? []).map((v) => Math.round(v)), Object.entries(d.layerRoles).filter(([, r]) => r !== "ignore").map(([k, r]) => `${k}=${r}`).sort(), [...(d.blockLayers ?? [])].sort()] : null,
    Math.round((Number(p.floorHeight) || 0) * 1000), Number(p.slabMm) || 0, Number(p.beamDepthMm) || 0, Number(p.minWallMm) || 0, t.structural?.planId ?? "",
  ]));
}
export type ConfirmState = "yes" | "changed" | "no" | "none";
/** none = nothing to confirm (a picture / PDF plan, or no plan chosen yet). */
export function confirmState(t: Partial<Takeoff> | null | undefined): ConfirmState {
  if (!t?.dxf || !t.params) return "none";
  return !t.confirmed ? "no" : t.confirmed.key === confirmKey(t as Takeoff) ? "yes" : "changed";
}

export type WallLayer = { name: string; role: LayerRole; len: number; block: boolean; doubt: boolean };
/** The wall, column and wall-like layers drawn inside the counted plan, longest first. doubt = an architect's wall layer
 *  counted as concrete: RCC or block work cannot be told from its name. */
export function wallLayers(model: DxfModel, t: Takeoff, unitToM: number, keep?: (p: { pts: Pt[] }) => boolean): WallLayer[] {
  const len = new Map<string, number>(), roles = t.dxf?.layerRoles ?? {};
  for (const p of model.paths) {
    const r = roles[p.layer] ?? "ignore";
    if (r !== "walls" && r !== "columns" && !(r === "ignore" && /wall|r\.?\s?c\.?\s?c|column|brick|block|masonry/i.test(p.layer))) continue;
    if (keep && !keep(p)) continue;
    let L = 0; for (let i = 1; i < p.pts.length; i++) L += Math.hypot(p.pts[i][0] - p.pts[i - 1][0], p.pts[i][1] - p.pts[i - 1][1]);
    if (p.closed && p.pts.length > 2) { const a = p.pts[0], b = p.pts[p.pts.length - 1]; L += Math.hypot(a[0] - b[0], a[1] - b[1]); }
    len.set(p.layer, (len.get(p.layer) ?? 0) + L * unitToM);
  }
  const blocks = new Set(t.dxf?.blockLayers ?? []);
  return [...len].filter(([, v]) => v >= 0.3).map(([name, v]) => {
    const role = roles[name] ?? "ignore", bare = name.slice(name.lastIndexOf("$") + 1);
    return { name, role, len: v, block: blocks.has(name), doubt: role === "walls" && (/^a[-_ ]|arch|brick|block|masonry|ledge|partition/i.test(bare)) && !/r\.?c\.?c|shear|conc|lift|core/i.test(bare) };
  }).sort((a, b) => b.len - a.len);
}

export type Sev = "ok" | "check" | "gap";
export type ConfirmItem = { id: string; label: string; value: string; from: string; sev: Sev; fix?: { floorMm?: number; slabMm?: number } };
const mm = (v: number) => `${Math.round(v).toLocaleString("en-IN")} mm`;

/** Floor height, slab and beams: the figure used, where the drawing states it, and what is missing or disagrees. */
export function heightItems(model: DxfModel, t: Takeoff, auto: DxfAuto | null, unitToM: number, project: ProjectFacts | null, planName: string, keep?: (p: { pts: Pt[] }) => boolean): ConfirmItem[] {
  const out: ConfirmItem[] = [], texts = model.texts ?? [];
  const own = drawingSection(model), sec = own ?? project?.section ?? null, secFrom = own ? "the sections in this drawing" : `the section in "${project?.sectionFrom ?? "another drawing"}"`;
  const info = floorInfoFromTexts(texts, unitToM, [planName]);
  // floor to floor
  {
    const used = Math.round((Number(t.params.floorHeight) || 0) * 1000), read = sec?.floorMm ?? info.heightMm ?? project?.floorMm;
    const from = sec?.floorMm ? secFrom : info.heightMm ? (info.source ? info.source : "a note in this drawing") : project?.floorMm ? `"${project.floorMmFrom}"` : "";
    out.push(!read ? { id: "floor", label: "Floor to floor", value: mm(used), from: used === 3000 ? "Not found in the drawing. 3,000 is only the starting value." : "Not found in the drawing. Typed by you.", sev: used === 3000 ? "gap" : "check" }
      : Math.abs(read - used) <= 2 ? { id: "floor", label: "Floor to floor", value: mm(used), from: `Read from ${from}`, sev: "ok" }
      : { id: "floor", label: "Floor to floor", value: mm(used), from: `The drawing says ${mm(read)} (${from})`, sev: "gap", fix: { floorMm: read } });
  }
  // slab: the thickness written on the plan itself ("125THK" in every room) comes first
  {
    const used = Number(t.params.slabMm) || 0, cnt = new Map<number, number>();
    for (const x of texts) { const m = x.text.trim().match(/^(\d{2,3})\s*(?:mm)?\s*THK\.?$/i); if (!m || +m[1] < 75 || +m[1] > 400 || (keep && !keep({ pts: [[x.x, x.y]] }))) continue; cnt.set(+m[1], (cnt.get(+m[1]) ?? 0) + 1); }
    const top = [...cnt].sort((a, b) => b[1] - a[1]), note = slabFromNotes(texts);
    const read = top[0]?.[0] ?? sec?.slabMm ?? note?.mm ?? project?.slabMm;
    const from = top.length ? `"${top[0][0]}THK" written on the plan (${top[0][1]} places)` : sec?.slabMm ? secFrom : note ? note.note : project?.slabMm ? `"${project.slabFrom}"` : "";
    const others = top.slice(1).map(([v, n]) => `${v} (${n} places)`).join(", ");
    out.push(!read ? { id: "slab", label: "Slab thickness", value: mm(used), from: "Not found in the drawing.", sev: "gap" }
      : read === used ? { id: "slab", label: "Slab thickness", value: mm(used), from: `Read from ${from}${others ? `. Also on the plan: ${others}` : ""}`, sev: others ? "check" : "ok" }
      : { id: "slab", label: "Slab thickness", value: mm(used), from: `The drawing says ${mm(read)} (${from})`, sev: "gap", fix: { slabMm: read } });
  }
  // beams
  const sized = auto?.beamSized ?? [], by = new Map<number, { n: number; len: number }>();
  for (const b of sized) { const g = by.get(b.d) ?? { n: 0, len: 0 }; g.n += b.count; g.len += b.len; by.set(b.d, g); }
  if (by.size) out.push({ id: "beams", label: "Beam depths", value: [...by].sort((a, b) => b[1].len - a[1].len).map(([d, g]) => `${d} mm: ${g.n} beams, ${g.len.toFixed(0)} m`).join(" · "), from: "Read from the sizes written for each beam", sev: "ok" });
  const lone = auto?.beamLineLength ?? 0, def = Number(t.params.beamDepthMm) || 600;
  const most = by.size > 0 && lone < 0.1 * sized.reduce((a, b) => a + b.len, 0);   // marks without a schedule size matter only where beams were left without a size
  if (lone >= 1) out.push({ id: "lone", label: "Beams without a size", value: `${lone.toFixed(0)} m taken as ${def} mm deep`, from: "These beam lines have no size written near them.", sev: most ? "check" : "gap" });
  if (auto?.beamMarksMissing?.length && !most) out.push({ id: "marks", label: "Beams not in the schedule", value: auto.beamMarksMissing.slice(0, 12).join(", "), from: "The beam schedule gives no size for these marks.", sev: "gap" });
  if (!by.size && lone < 1 && !(t.beams ?? []).length && !t.shapes.some((s) => s.kind === "beam")) out.push({ id: "beams", label: "Beams", value: "None found", from: "Beams over door and window openings are estimated.", sev: "check" });
  if (auto?.beamAir?.length) out.push({ id: "air", label: "Beam ends touching nothing", value: `${auto.beamAir.length}`, from: "A wall, column or beam was not read there. They are ringed red on the drawing.", sev: "gap" });
  // stairs
  const st = auto?.stairCount ?? 0, read = (auto?.stairsMeasured ?? []).filter((m) => m.flights.length).length;
  const word = texts.some((x) => /\bstair/i.test(x.text) && (!keep || keep({ pts: [[x.x, x.y]] })));
  out.push(st ? { id: "stairs", label: "Staircases", value: `${st} found`, from: read === st ? "Steps read from the drawing" : `Steps read for ${read} of ${st}`, sev: read === st ? "ok" : "check" }
    : { id: "stairs", label: "Staircases", value: "None found", from: word ? "The plan has the word STAIR on it, but no steps were read." : "No steps are drawn on this plan.", sev: word ? "gap" : "check" });
  return out;
}

/* ---------- twin towers ---------- */
export type TwinPlan = { id: string; name: string; takeoff: unknown; totals: unknown };
const towerOf = (s: string) => { const m = s.match(/\b(?:tower|block|wing|building|bldg)\s*[-_ ]?\s*([a-z]|\d{1,2})\b/i) ?? s.match(/\b([a-z]|\d{1,2})\s*[-_ ]?\s*(?:tower|block|wing)\b/i); return m ? m[1].toUpperCase() : null; };
const sides = (t: Partial<Takeoff> | null): [number, number] | null => { const r = t?.dxf?.region, k = Number(t?.metersPerPx); if (!r || !(k > 0)) return null; const a = Math.abs(r[2] - r[0]) * k, b = Math.abs(r[3] - r[1]) * k; return a < b ? [a, b] : [b, a]; };
export type TwinResult = { id: string; name: string; tower: string; diffPct: number; sameSize: boolean; rows: { label: string; mine: number; theirs: number; diffPct: number }[]; heights?: string };
/** The same plan of the other tower(s) of this lead. Same size (in any rotation or mirror) → their areas must agree. */
export function twinCheck(me: { id: string; name: string; t: Takeoff; totals: Record<string, unknown> }, others: TwinPlan[]): TwinResult[] {
  const mine = towerOf(me.name), s0 = sides(me.t), out: TwinResult[] = []; if (!mine || me.t.parentPlan) return out;
  const n = (o: Record<string, unknown>, k: string) => Number(o[k]) || 0, pct = (a: number, b: number) => (Math.max(a, b) > 0 ? (Math.abs(a - b) / Math.max(a, b)) * 100 : 0);
  for (const o of others) {
    const tw = towerOf(o.name), t = (o.takeoff && typeof o.takeoff === "object" ? o.takeoff : null) as Partial<Takeoff> | null, tot = (o.totals && typeof o.totals === "object" ? o.totals : {}) as Record<string, unknown>;
    if (!tw || tw === mine || !t || t.parentPlan || !(n(tot, "contact_area") > 0)) continue;
    const s1 = sides(t); if (!s0 || !s1) continue;
    // the chosen boxes differ by what is drawn round the plan (notes, legends): 6 %
    const sameSize = pct(s0[0], s1[0]) <= 6 && pct(s0[1], s1[1]) <= 6;
    // "Tower A typical" and "Tower B typical": twins by name even when one of them is on the wrong drawing
    const strip = (s: string) => s.toLowerCase().replace(/\.(dwg|dxf)$/, "").replace(/\b(?:tower|block|wing|building|bldg)\s*[-_ ]?\s*(?:[a-z]|\d{1,2})\b/g, "").replace(/\d{1,4}[.\-_]\d{1,2}[.\-_]\d{1,4}/g, "").replace(/[^a-z0-9]+/g, "");
    if (!sameSize && strip(o.name) !== strip(me.name)) continue;
    const rows = ([["Walls", "wall_area"], ["Columns", "column_area"], ["Beams", "beam_area"], ["Slab", "slab_soffit"], ["Stairs, chajjas and others", "extra_area"]] as const).map(([label, k]) => ({ label, mine: n(me.totals, k), theirs: n(tot, k), diffPct: pct(n(me.totals, k), n(tot, k)) })).filter((r) => r.mine > 0 || r.theirs > 0);
    const h0 = Math.round((me.t.params.floorHeight || 0) * 1000), h1 = Math.round((Number(t.params?.floorHeight) || 0) * 1000), b0 = Number(me.t.params.slabMm), b1 = Number(t.params?.slabMm);
    out.push({ id: o.id, name: o.name, tower: tw, sameSize, diffPct: pct(n(me.totals, "contact_area"), n(tot, "contact_area")), rows, ...(h0 !== h1 || b0 !== b1 ? { heights: `floor ${mm(h0)} / slab ${mm(b0)} here, ${mm(h1)} / ${mm(b1)} there` } : {}) });
  }
  return out;
}
