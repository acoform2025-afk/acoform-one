/**
 * Building rules a right reading of a typical floor always keeps. They do not design anything: a broken rule means the
 * drawing was read wrongly (or the building is unusual there), so each one is shown in "Confirm drawing" and ringed on
 * the plan. Limits are wide on purpose — only readings that cannot be right are reported.
 */
import polygonClipping, { type Polygon } from "polygon-clipping";
import type { DxfAuto, Pt } from "./calc";
import { deckZones } from "./zones";
import { minOf, maxOf } from "@/lib/util/minmax";

export type RuleResult = { id: string; rule: string; sev: "ok" | "check" | "gap"; note: string; at: Pt[] };
export const LIMITS = { spanDepth: 26, slabSpan: 45, riser: [120, 200], going: [230, 350], stairWidth: 900 } as const;   // span ÷ depth of a beam, short side of a slab bay ÷ its thickness, mm

const box = (r: Pt[]): [number, number, number, number] => [minOf(r.map((q) => q[0])), minOf(r.map((q) => q[1])), maxOf(r.map((q) => q[0])), maxOf(r.map((q) => q[1]))];
const shut = (r: Pt[]): [number, number][] => [...r, r[0]].map((q) => [q[0], q[1]]);
const ringArea = (r: number[][]) => { let a = 0; for (let i = 0; i + 1 < r.length; i++) a += r[i][0] * r[i + 1][1] - r[i + 1][0] * r[i][1]; return Math.abs(a) / 2; };
const mid = (b: number[]): Pt => [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
const meet = (a: number[], b: number[]) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];

/** A beam stops at the face of the wall it meets: the part of its outline drawn inside a wall is cut off. Runs before the beam levels are set, so only the depths go along. */
export function trimBeamsAtWalls(res: DxfAuto, u: number) {
  const walls = [...(res.wallRings ?? []), ...(res.wallOpenRings ?? [])].filter((r) => r.length >= 3).map((r) => ({ r, b: box(r) }));
  const cut = res.beamRings?.map((r): Pt[] | null => {
    if (r.length < 3) return r;
    const b = box(r), near = walls.filter((w) => meet(w.b, b)); if (!near.length) return r;
    try {
      const A = ringArea(shut(r)), rest = polygonClipping.difference([shut(r)], ...near.map((w): Polygon => [shut(w.r)])), parts = rest.map((p) => ({ p, a: p.reduce((s, q, i) => s + (i ? -1 : 1) * ringArea(q), 0) })).sort((x, y) => y.a - x.a);
      const left = parts.reduce((s, x) => s + x.a, 0); if (left < 0.02 * A) return null;   // a stub lying wholly inside a wall is the wall, not a beam
      if (!parts.length || A - left < 0.01 / (u * u) || parts[0].a < 0.9 * left || parts[0].p.length > 1) return r;   // not inside a wall, or a wall stands in the middle of it
      const q = parts[0].p[0].slice(0, -1) as Pt[], k = box(q); return ringArea(parts[0].p[0]) >= 0.97 * (k[2] - k[0]) * (k[3] - k[1]) ? q : r;
    } catch { return r; }
  });
  if (!cut) return;
  if (res.beamRingDepth) res.beamRingDepth = res.beamRingDepth.filter((_, i) => cut[i]);
  res.beamRings = cut.filter((r): r is Pt[] => !!r);
}

export function civilRules(a: DxfAuto, u: number, floorMm: number, slabMm: number): RuleResult[] {
  const out: RuleResult[] = [], beams = (a.beamRings ?? []).map((r, i) => ({ r, b: box(r), d: a.beamRingDepth?.[i] ?? 600 })).filter((x) => x.r.length >= 3);
  const say = (id: string, rule: string, at: Pt[], bad: "check" | "gap", text: string) => out.push({ id, rule, sev: at.length ? bad : "ok", note: at.length ? text : "", at });
  if (beams.length) {
    say("rest", "Every beam rests on a wall, column or beam at both ends", a.beamAir ?? [], "gap", `${a.beamAir?.length ?? 0} beam end${(a.beamAir?.length ?? 0) === 1 ? " touches" : "s touch"} nothing: a wall or beam was not read there`);
    const holes = (a.openingLoops ?? []).filter((r) => r.length >= 3).map((r) => ({ r, b: box(r) })), over: Pt[] = [];
    for (const x of beams) for (const h of holes) if (meet(h.b, x.b)) { try { const s = polygonClipping.intersection([shut(x.r)], [shut(h.r)]).reduce((t, p) => t + ringArea(p[0]), 0) * u * u; if (s > 0.06) over.push(mid(x.b)); } catch { /* skip */ } }
    say("hole", "No beam crosses a lift, duct or stair opening", over, "gap", `${over.length} beam${over.length === 1 ? " runs" : "s run"} through an opening`);
    const thin = beams.filter((x) => Math.max(x.b[2] - x.b[0], x.b[3] - x.b[1]) * u * 1000 > LIMITS.spanDepth * x.d).map((x) => mid(x.b));
    say("depth", `Beam depth suits its span (span not over ${LIMITS.spanDepth} × depth)`, thin, "check", `${thin.length} beam${thin.length === 1 ? " is" : "s are"} very shallow for the span: check the size, or a support in between was missed`);
  }
  if (a.slabLoops?.length && beams.length && slabMm > 0) {
    try {
      const M = (r: Pt[]) => r.map((q): Pt => [q[0] * u, q[1] * u]);
      const z = deckZones(a.slabLoops.map((s) => ({ pts: M(s), holes: [...(a.openingLoops ?? []), ...(a.stairBoxes ?? []).map((b): Pt[] => [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]])].map(M) })), [...(a.wallRings ?? []), ...(a.wallOpenRings ?? [])].map(M), [], 1, [...(a.beamRings ?? []), ...(a.columnRings ?? [])].map(M));
      const big = z.filter((x) => { const w = x.box[2] - x.box[0], h = x.box[3] - x.box[1]; return x.area > 0.8 * w * h && Math.min(w, h) * 1000 > LIMITS.slabSpan * slabMm; }).map((x): Pt => [(x.box[0] + x.box[2]) / 2 / u, (x.box[1] + x.box[3]) / 2 / u]);
      say("bay", `No slab bay is wider than ${((LIMITS.slabSpan * slabMm) / 1000).toFixed(1)} m (${LIMITS.slabSpan} × slab)`, big, "check", `${big.length} slab bay${big.length === 1 ? " is" : "s are"} too wide for ${slabMm} mm: a beam between may have been missed`);
    } catch { /* odd outline */ }
  }
  const st = a.stairsMeasured ?? [];
  if (st.length) {
    const bad: Pt[] = [], why = new Set<string>();
    for (const s of st) {
      if (!s.flights.length) continue;
      // on each flight the last riser leads on to the landing: risers = treads + 1
      const riser = floorMm / s.flights.reduce((t, f) => t + f.treads + 1, 0), say2 = (w: string) => { why.add(w); if (!bad.some((q) => q[0] === mid(s.box)[0] && q[1] === mid(s.box)[1])) bad.push(mid(s.box)); };
      if (s.flights.length <= 2 && (riser < LIMITS.riser[0] || riser > LIMITS.riser[1])) say2(`riser works out to ${Math.round(riser)} mm`);
      if (s.flights.some((f) => f.tread < LIMITS.going[0] || f.tread > LIMITS.going[1])) say2("tread size is not normal");
      if (s.flights.some((f) => f.width < LIMITS.stairWidth)) say2(`flight narrower than ${LIMITS.stairWidth} mm`);
    }
    say("stair", "Stair steps are of normal size (riser, tread, width)", bad, "check", [...why].join("; "));
  }
  return out;
}
