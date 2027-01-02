/**
 * The concrete of the typical floor as upright boxes, and the order to paint them in so that what stands in front covers
 * what is behind it (the 3D picture of the quotation). Plain geometry, no PDF library.
 */
import type { Pt } from "@/lib/floor-plans/calc";
import type { SheetGeo } from "./area-sheet-document";
import { minOf, maxOf } from "@/lib/util/minmax";

export type Solid = { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; c: [string, string, string, string]; top: boolean; sx: boolean; sy: boolean; e: [boolean, boolean, boolean, boolean]; v: [boolean, boolean, boolean] };

/** Is the point inside the outline? */
const inRing = (q: [number, number], r: [number, number][]) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) if (r[i][1] > q[1] !== r[j][1] > q[1] && q[0] < ((r[j][0] - r[i][0]) * (q[1] - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) c = !c; return c; };

/** An outline (metres) as upright boxes: its own corners make the grid, so an L or C shaped wall keeps its true shape.
 *  Only the sides and edges on the outline itself are drawn. A slanting outline becomes thin boxes of at most 0.3 m. */
export function outlineBoxes(r: [number, number][], z0: number, z1: number, c: Solid["c"]): Solid[] {
  const uniq = (v: number[]) => [...v].sort((a, b) => a - b).filter((x, i, a) => !i || x - a[i - 1] > 0.004);
  let X = uniq(r.map((q) => q[0])), Y = uniq(r.map((q) => q[1]));
  const slant = r.some((q, i) => { const n = r[(i + 1) % r.length]; return Math.min(Math.abs(q[0] - n[0]), Math.abs(q[1] - n[1])) > 0.01; });
  if (slant) { const fine = (A: number[]) => A.flatMap((v, i) => { if (!i) return [v]; const n = Math.min(40, Math.ceil((v - A[i - 1]) / 0.3)); return Array.from({ length: n }, (_, k) => A[i - 1] + ((v - A[i - 1]) * (k + 1)) / n); }); X = fine(X); Y = fine(Y); }
  if (X.length > 60 || Y.length > 60) { X = [X[0], X[X.length - 1]]; Y = [Y[0], Y[Y.length - 1]]; }
  const at = (i: number, j: number) => i >= 0 && j >= 0 && i + 1 < X.length && j + 1 < Y.length && inRing([(X[i] + X[i + 1]) / 2, (Y[j] + Y[j + 1]) / 2], r);
  const out: Solid[] = [];
  for (let i = 0; i + 1 < X.length; i++) for (let j = 0; j + 1 < Y.length; j++) {
    if (!at(i, j)) continue;
    const L = !at(i - 1, j), R = !at(i + 1, j), D = !at(i, j - 1), U = !at(i, j + 1);   // sides on the outline: x−, x+, y−, y+
    out.push({ x0: X[i], y0: Y[j], z0, x1: X[i + 1], y1: Y[j + 1], z1, c, top: true, sx: R, sy: U, e: [L, R, D, U], v: [(R && (U || at(i + 1, j + 1))) || (U && (R || at(i + 1, j + 1))), R && (D || at(i + 1, j - 1)), U && (L || at(i - 1, j + 1))] });
  }
  return out;
}

/** Back-to-front order for a viewer at +x +y +z: a box that can cover another one is drawn after it. */
export function paintOrder(b: Solid[]): number[] {
  const n = b.length, e = 0.012, c30 = Math.cos(Math.PI / 6);
  // the box on paper: across (y − x) and down (x + y) / 2 − z
  const s = b.map((q) => [(q.y0 - q.x1) * c30, (q.y1 - q.x0) * c30, (q.x0 + q.y0) / 2 - q.z1, (q.x1 + q.y1) / 2 - q.z0]);
  const mayCover = (a: Solid, o: Solid) => !(a.x1 <= o.x0 + e || a.y1 <= o.y0 + e || a.z1 <= o.z0 + e);   // a is in front of / above some part of o
  const after: number[][] = b.map(() => []), wait = new Array<number>(n).fill(0), key = b.map((q) => q.x0 + q.x1 + q.y0 + q.y1 + (q.z0 + q.z1) * 0.5);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    if (s[i][1] <= s[j][0] + 1e-4 || s[j][1] <= s[i][0] + 1e-4 || s[i][3] <= s[j][2] + 1e-4 || s[j][3] <= s[i][2] + 1e-4) continue;
    const ij = mayCover(b[i], b[j]), ji = mayCover(b[j], b[i]); if (ij === ji) { if (!ij) continue; const f = key[i] > key[j]; after[f ? j : i].push(f ? i : j); wait[f ? i : j]++; continue; }
    after[ij ? j : i].push(ij ? i : j); wait[ij ? i : j]++;
  }
  const out: number[] = [], done = new Array<boolean>(n).fill(false), byKey = [...Array(n).keys()].sort((x, y) => key[x] - key[y]);
  const ready = byKey.filter((i) => !wait[i]); let at = 0;
  while (out.length < n) {
    let i = ready.pop();
    if (i == null) { while (done[byKey[at]]) at++; i = byKey[at]; }      // boxes that lock each other: the one further back first
    if (done[i]) continue; done[i] = true; out.push(i);
    for (const k of after[i]) if (--wait[k] === 0 && !done[k]) ready.push(k);
  }
  return out;
}

/** The concrete of the typical floor as boxes (metres; x, y as on the drawing): walls, parapets, columns, beams at their
 *  own level, staircases and chajjas. */
export function floorSolids(geo: SheetGeo, H: number, parapetH: number, unitToM: number, slabM: number): Solid[] {
  const m = (p: Pt): [number, number] => [(p[0] - geo.box[0]) * unitToM, (p[1] - geo.box[1]) * unitToM], top = H + slabM, S: Solid[] = [];
  const add = (r: Pt[], z0: number, z1: number, c: Solid["c"]) => { if (r.length >= 3 && z1 - z0 > 0.005) S.push(...outlineBoxes(r.map(m), z0, z1, c)); };
  for (const r of geo.walls) add(r, 0, H, ["#c7d2fe", "#a5b4fc", "#818cf8", "#3730a3"]);
  for (const r of geo.parapets ?? []) add(r, 0, parapetH, ["#e9d5ff", "#d8b4fe", "#c084fc", "#7e22ce"]);
  for (const r of geo.columns) add(r, 0, H, ["#fde68a", "#fcd34d", "#f59e0b", "#b45309"]);
  // beams hang under the slab; a landing beam of a staircase lies at its own, lower level
  (geo.beams ?? []).forEach((r, i) => {
    const d = (geo.beamDepths?.[i] ?? 600) / 1000, l = geo.beamLvls?.[i] ?? 0, t = l > 0 ? l / 1000 : l < 0 ? top + l / 1000 : H;
    add(r, Math.max(0, l ? t - d : H - Math.max(0.1, d - slabM)), t, ["#d6b48a", "#c19a6b", "#a47a4b", "#7c4a1e"]);
  });
  const GREEN: Solid["c"] = ["#86efac", "#4ade80", "#22c55e", "#15803d"];
  for (const st of geo.stairs3 ?? []) {
    const [bx0, by0] = m([st.box[0], st.box[1]]), [bx1, by1] = m([st.box[2], st.box[3]]), X = st.run === "x";
    const lo = X ? bx0 : by0, hi = X ? bx1 : by1, v0 = X ? by0 : bx0, v1 = X ? by1 : bx1, len = hi - lo;
    const going = Math.min(len - 0.8, st.goingM > 0 ? st.goingM : len - 0.42 * (v1 - v0)); if (!(going > 0.5)) continue;
    // the mid-landing: level with the landing beam beside it when its level is on the drawing, else half way up
    const n = Math.max(3, Math.min(20, st.steps)), waist = 0.15, e = 0.1 / unitToM;
    const lb = (geo.beams ?? []).findIndex((r, i) => { const l = geo.beamLvls?.[i]; if (!l) return false; const xs = r.map((q) => q[0]), ys = r.map((q) => q[1]); return minOf(xs) < st.box[2] + e && maxOf(xs) > st.box[0] - e && minOf(ys) < st.box[3] + e && maxOf(ys) > st.box[1] - e; });
    const l = lb >= 0 ? geo.beamLvls![lb] : 0, mid = l ? (l > 0 ? l / 1000 : top + l / 1000) : top / 2;
    const at = (s: number) => (st.landHigh ? lo + s : hi - s);      // s = 0 at the floor end, rising towards the landing
    const put = (s0: number, s1: number, a: number, b: number, z0: number, z1: number) => { const p = at(s0), q = at(s1), u0 = Math.min(p, q), u1 = Math.max(p, q), all: Solid["e"] = [true, true, true, true]; S.push({ x0: X ? u0 : a, x1: X ? u1 : b, y0: X ? a : u0, y1: X ? b : u1, z0, z1, c: GREEN, top: true, sx: true, sy: true, e: all, v: [true, true, true] }); };
    const off = X ? geo.box[1] : geo.box[0], spans = st.spans.map((v): [number, number] => [(v[0] - off) * unitToM, (v[1] - off) * unitToM]);
    spans.forEach((sp, i) => {
      const first = spans.length === 1 || (st.upHigh ? i === spans.length - 1 : i === 0), g = going / n;   // the first flight is on the "UP" arrow side
      for (let k = 0; k < n; k++) { const rise = (first ? mid : top - mid) / (n + 1), z = first ? rise * (k + 1) : top - rise * (k + 1); put(k * g, (k + 1) * g, sp[0], sp[1], Math.max(0, z - rise - waist), z); }
    });
    put(going, len, v0, v1, mid - 0.15, mid);
  }
  for (const c of geo.chajjas ?? []) { const t = c.lvl < 0 ? top + c.lvl / 1000 : c.lvl / 1000, k = c.thk / 1000; if (t > 0) add(c.ring, c.lvl < 0 ? Math.max(0, t - k) : t, c.lvl < 0 ? t : t + k, ["#e0f2fe", "#bae6fd", "#7dd3fc", "#0369a1"]); }
  return S;
}

