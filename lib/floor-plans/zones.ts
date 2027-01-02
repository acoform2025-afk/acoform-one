/**
 * Deck zones and numbered deck-panel layout (installation drawing), in the style of aluminium-formwork design
 * software: the slab is split into zones M1, M2 … (rooms / bays between walls and the beams over openings), each
 * zone is filled with deck panels in rows of the deck length with a mid beam (prop-head line) between rows, and
 * every panel gets a number (M12-07). Coordinates in metres (plan axes: x right, y down).
 */
import type { FaceLayout } from "@/lib/design-engine/floor-panels";
import { stripPieces } from "@/lib/design-engine/wall-faces";
import polygonClipping, { type MultiPolygon, type Polygon } from "polygon-clipping";
import { polyArea, type Pt } from "./calc";
import { fillRun, intervalsAt, overlap } from "@/lib/design-engine/floor-panels";
import { minOf, maxOf } from "@/lib/util/minmax";

export type DeckPanel = { no: string; x0: number; y0: number; x1: number; y1: number; w: number; L: number; custom: boolean; code: string };
export type Zone = { code: string; rings: Pt[][]; area: number; box: [number, number, number, number]; along: "x" | "y"; panels: DeckPanel[]; mb: [Pt, Pt][]; specials: { rings: Pt[][]; area: number }[]; specialArea: number };

const ring = (pts: Pt[]): [number, number][] => { const r = pts.map((p) => [p[0], p[1]] as [number, number]); if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push(r[0]); return r; };
const safeDiff = (a: MultiPolygon, ...b: MultiPolygon[]): MultiPolygon => {
  const cuts = b.filter((m) => m.length);
  // all cuts in one sweep (much faster than one by one); one by one only if a bad piece breaks the sweep
  try { return cuts.length ? polygonClipping.difference(a, ...cuts) : a; } catch { /* fall back */ }
  let out = a;
  // a set that breaks the sweep is cut piece by piece, and the piece that breaks it is moved by a fraction of a
  // millimetre: one awkward outline must never leave all the lifts, stairs and ducts of a floor covered with deck
  const nudge = (p: Polygon, e: number): Polygon => p.map((r) => r.map(([x, y]) => [x + e, y + e * 0.7] as [number, number])) as Polygon;
  for (const m of cuts) {
    try { out = polygonClipping.difference(out, m); continue; } catch { /* piece by piece */ }
    for (const p of m) for (const e of [0, 0.0003, -0.0005, 0.0011, -0.0017]) { try { out = polygonClipping.difference(out, [e ? nudge(p, e) : p]); break; } catch { /* next nudge */ } }
  }
  return out;
};

/**
 * Zones = slab outlines − walls − beams over openings (strips across the wall gaps) − ducts.
 * wallRings: merged wall outline rings (outer rings and their holes, any order — combined even-odd).
 */
export function deckZones(slabs: { pts: Pt[]; holes: Pt[][] }[], wallRings: Pt[][], gaps: { a: Pt; b: Pt; thk: number }[], minArea = 0.25, solids: Pt[][] = []): { rings: Pt[][]; area: number; box: [number, number, number, number] }[] {
  let slab: MultiPolygon = [];
  for (const s of slabs) if (s.pts.length >= 3) { try { slab = slab.length ? polygonClipping.union(slab, [ring(s.pts)]) : [[ring(s.pts)]]; } catch { /* skip */ } }
  if (!slab.length) return [];
  let walls: MultiPolygon = [];
  for (const r of wallRings) if (r.length >= 3) { try { walls = walls.length ? polygonClipping.xor(walls, [ring(r)]) : [[ring(r)]]; } catch { /* skip */ } }
  const strips: MultiPolygon = [];
  for (const g of gaps) {
    const dx = g.b[0] - g.a[0], dy = g.b[1] - g.a[1], L = Math.hypot(dx, dy); if (!L) continue;
    const h = Math.max(0.1, g.thk || 0.15) / 2, nx = (-dy / L) * h, ny = (dx / L) * h;
    strips.push([ring([[g.a[0] + nx, g.a[1] + ny], [g.b[0] + nx, g.b[1] + ny], [g.b[0] - nx, g.b[1] - ny], [g.a[0] - nx, g.a[1] - ny]])] as Polygon);
  }
  const holes: MultiPolygon = slabs.flatMap((s) => s.holes.filter((h) => h.length >= 3).map((h) => [ring(h)] as Polygon));
  // beams and columns grown by 3 mm: two that only touch (a beam butting onto a column face) leave a zero-width slit
  // in the difference, which joins the decks on both sides of the beam into one zone (panels then cross the beam and
  // are dropped, leaving bare strips)
  const grow = (r: Pt[]): Pt[] => { const xs = r.map((q) => q[0]), ys = r.map((q) => q[1]); const cx = (minOf(xs) + maxOf(xs)) / 2, cy = (minOf(ys) + maxOf(ys)) / 2, e = 0.003; return r.map((q) => [q[0] + (q[0] > cx ? e : q[0] < cx ? -e : 0), q[1] + (q[1] > cy ? e : q[1] < cy ? -e : 0)] as Pt); };
  const solid0: MultiPolygon = solids.filter((r) => r.length >= 3).map((r) => [ring(r)] as Polygon);
  const solid: MultiPolygon = solids.filter((r) => r.length >= 3).map((r) => [ring(grow(r))] as Polygon);
  // the slab outline trimmed 40 mm inwards along its outer edge: a slab edge drawn a few cm outside the wall (groove
  // lines, edge lines) must not leave a sliver that chains rooms together along the outside of the wall
  const skin: MultiPolygon = [];
  for (const poly of slab) for (const r0 of [poly[0].slice(0, -1) as Pt[]]) for (let i = 0; i < r0.length; i++) { const r = r0;
    const a = r[i], b = r[(i + 1) % r.length], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); if (L < 0.02) continue;
    const h = 0.04, nx = (-dy / L) * h, ny = (dx / L) * h, ex = (dx / L) * h, ey = (dy / L) * h;
    skin.push([ring([[a[0] + nx - ex, a[1] + ny - ey], [b[0] + nx + ex, b[1] + ny + ey], [b[0] - nx + ex, b[1] - ny + ey], [a[0] - nx - ex, a[1] - ny - ey]])] as Polygon);
  }
  // the zones are found with the grown solids (so they are split at every beam), then given back their exact size:
  // each grown-solid zone, widened by the same 3 mm, cut from the exact (ungrown) difference
  const zonesG = safeDiff(slab, walls, strips, holes, skin, ...solid.map((p) => [p] as MultiPolygon));
  const exact = solids.length ? safeDiff(slab, walls, strips, holes, skin, ...solid0.map((p) => [p] as MultiPolygon)) : zonesG;
  let zones: MultiPolygon = zonesG;
  if (solids.length) {
    zones = [];
    for (const poly of zonesG) {
      let part: MultiPolygon = [];
      try { part = polygonClipping.intersection(exact, [[ring(grow(poly[0].slice(0, -1) as Pt[]))]]); } catch { part = [poly]; }
      // a widened zone can catch a sliver of its neighbour across a touching beam end: keep only its own piece(s)
      const big = part.filter((q) => Math.abs(polyArea(q[0].slice(0, -1) as Pt[])) >= 0.02);
      zones.push(...(big.length ? big : [poly]));
    }
  }
  const out: { rings: Pt[][]; area: number; box: [number, number, number, number] }[] = [];
  for (const poly of zones) {
    const rings = poly.map((r) => r.slice(0, -1) as Pt[]);
    const area = Math.abs(polyArea(rings[0])) - rings.slice(1).reduce((a, r) => a + Math.abs(polyArea(r)), 0);
    const xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]);
    const box: [number, number, number, number] = [minOf(xs), minOf(ys), maxOf(xs), maxOf(ys)];
    if (area < minArea || box[2] - box[0] < 0.3 || box[3] - box[1] < 0.3) continue;
    out.push({ rings, area, box });
  }
  // reading order: rows from the top of the plan, left to right
  out.sort((a, b) => a.box[1] - b.box[1]);
  const rows: (typeof out)[] = [];
  for (const z of out) { const r = rows.find((q) => z.box[1] < q[0].box[1] + (q[0].box[3] - q[0].box[1]) * 0.5); if (r) r.push(z); else rows.push([z]); }
  return rows.flatMap((r) => r.sort((a, b) => a.box[0] - b.box[0]));
}

function inPoly(p: Pt, poly: Pt[]) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/** Fill one zone with deck panels: rows of the deck length (mm) across the short side, a mid beam between rows. */
/**
 * Rows across a span (mm): the fewest rows of the allowed deck lengths with a mid beam between rows that fill the
 * span; what is left (under the shortest length) becomes a last short row of special panels.
 */
export function planRows(span: number, lens: number[], gap: number): number[] {
  const step = 25, U = Math.floor((span + gap) / step);
  // cost: fewest rows first, then the preferred lengths (earlier in the list)
  const items = [...new Set(lens)].map((l, k) => ({ u: Math.round((l + gap) / step), c: 100 + k })).filter((x) => x.u > 0);
  const best: (number | null)[] = Array(U + 1).fill(null); const pick = Array(U + 1).fill(0); best[0] = 0;
  for (let i = 1; i <= U; i++) for (const it of items) { const p = i >= it.u ? best[i - it.u] : null; if (p != null && (best[i] == null || p + it.c < best[i]!)) { best[i] = p + it.c; pick[i] = it.u; } }
  let i = U; while (i > 0 && best[i] == null) i--;
  const rows: number[] = []; let used = 0;
  while (i > 0) { const l = pick[i] * step - gap; rows.push(l); used += l + gap; i -= pick[i]; }
  rows.sort((a, b) => b - a);
  const left = span - (used - (rows.length ? gap : 0)) - (rows.length ? gap : 0);
  if (left >= 150) rows.push(Math.floor(left / 5) * 5);
  return rows;
}

export function layoutZone(code: string, z: { rings: Pt[][]; area: number; box: [number, number, number, number] }, deckW: number[], deckLens: number | number[], codeFor: (w: number, L: number) => string, mbGap = 100, tol = 25, edgeMm = 0, stripMode: "end" | "edges" | "middle" = "end", refill = true, minStrip = 0): Zone {
  const lensList = Array.isArray(deckLens) ? deckLens : [deckLens];
  const deckLen = lensList[0];
  const G = mbGap / 1000;
  const panels: DeckPanel[] = []; const mb: [Pt, Pt][] = [];
  // soffit corners round the room take the first `edgeMm` at every wall / beam side: the deck starts inside them
  const E = edgeMm / 1000;

  /** Rows of deck panels over one region (rings = outer ring + holes), rows of the deck length stepping along `al`.
   *  Pure: returns the panels (numbered later) and mid beams, so several tries can be compared. */
  const place = (rings: Pt[][], al: "x" | "y", e: number) => {
    const ps: DeckPanel[] = []; const mbs: [Pt, Pt][] = [];
    const sw = (p: Pt): Pt => (al === "x" ? p : [p[1], p[0]]);
    const outer = rings[0].map(sw), holes = rings.slice(1).map((r) => r.map(sw));
    const xs = outer.map((p) => p[0]); const s0 = minOf(xs) + e, s1 = maxOf(xs) - e;
    // rows sized to this region: the allowed lengths that fill the span best (one length = fixed rows as before)
    const rowLens = lensList.length > 1 ? planRows((s1 - s0) * 1000, lensList, mbGap) : [];
    let ri = 0;
    for (let sa = s0; sa < s1 - 0.05; ri++) {
      const L = (rowLens.length ? rowLens[Math.min(ri, rowLens.length - 1)] : deckLen) / 1000;
      const sb = Math.min(sa + L, s1), len = Math.round((sb - sa) * 1000 / 5) * 5;
      const ints = overlap(intervalsAt(sa + 0.02, outer, holes), intervalsAt(sb - 0.02, outer, holes));
      for (const [lo0, hi0] of ints) {
        const lo = lo0 + e, hi = hi0 - e; if (hi - lo < 0.05) continue;
        const run = (hi - lo) * 1000;
        const { panels: ws, left } = deckW.length ? fillRun(run, deckW) : { panels: [], left: run };
        let t = lo;
        const put = (wmm: number, custom: boolean) => {
          const t1 = t + wmm / 1000;
          // a wall / column corner pushing into the row: leave this panel out (the spot becomes a special)
          const ee = 0.03, inZone = (x: number, y: number) => inPoly([x, y], outer) && !holes.some((h) => inPoly([x, y], h));
          const xsS = [sa + ee, (sa + sb) / 2, sb - ee], ysS = [t + ee, (t + t1) / 2, t1 - ee];
          if (!xsS.every((x) => ysS.every((y) => inZone(x, y)))) { t = t1; return; }
          const a = sw([sa, t]), b = sw([sb, t1]);
          const cust = custom || !lensList.includes(len);
          ps.push({ no: "", x0: Math.min(a[0], b[0]), y0: Math.min(a[1], b[1]), x1: Math.max(a[0], b[0]), y1: Math.max(a[1], b[1]), w: wmm, L: len, custom: cust, code: cust ? `DS-${wmm}-${len}` : codeFor(wmm, len) });
          t = t1;
        };
        let fl = left <= tol ? 0 : Math.round(left / 5) * 5;
        // a strip too narrow to make or fit (a 35 mm sliver): join it with the narrowest panel of the row, one wider made-to-size piece
        if (fl > 0 && fl < minStrip && ws.length) { const k = ws.indexOf(minOf(ws)); fl += ws[k]; ws.splice(k, 1); }
        if (fl && stripMode === "edges" && fl >= 100) {          // left-over strip split in two, one at each edge of the row
          const h1 = Math.round(fl / 2 / 5) * 5;
          put(h1, true); for (const wm of ws) put(wm, false); put(fl - h1, true);
        } else if (fl && stripMode === "middle") {                // left-over strip in the middle of the row
          const half = Math.floor(ws.length / 2);
          for (const wm of ws.slice(0, half)) put(wm, false); put(fl, true); for (const wm of ws.slice(half)) put(wm, false);
        } else {
          for (const wm of ws) put(wm, false);
          if (fl) put(fl, true);
        }
      }
      if (sb < s1 - 0.05) {                                  // mid beam line between this row and the next
        const mid = sb + G / 2;
        for (const [lo, hi] of intervalsAt(mid, outer, holes)) mbs.push([sw([mid, lo]), sw([mid, hi])]);
      }
      sa += L + G;
    }
    return { ps, mbs };
  };
  const w0 = z.box[2] - z.box[0], h0 = z.box[3] - z.box[1];
  // rows run across the short side: the 1200 length spans the short direction, so rows step along the long side
  const along: "x" | "y" = w0 >= h0 ? "x" : "y";
  { const r = place(z.rings, along, E); panels.push(...r.ps); mb.push(...r.mbs); }

  // what the panels and mid beams do not cover (odd corners, narrow strips): made-to-size deck specials
  const restOf = (): MultiPolygon => {
    let rest: MultiPolygon = [z.rings.map(ring)];
    const cover: MultiPolygon = [
      ...panels.map((p) => [ring([[p.x0, p.y0], [p.x1, p.y0], [p.x1, p.y1], [p.x0, p.y1]])] as Polygon),
      ...mb.map(([a, b]) => { const h = G / 2 + 0.002; const v = a[0] === b[0]; return [ring(v ? [[a[0] - h, a[1]], [a[0] + h, a[1]], [b[0] + h, b[1]], [b[0] - h, b[1]]] : [[a[0], a[1] - h], [b[0], b[1] - h], [b[0], b[1] + h], [a[0], a[1] + h]])] as Polygon; }),
      // the soffit-corner band along every side of the room
      ...(E > 0 ? z.rings.flatMap((r) => r.map((a, i) => { const b = r[(i + 1) % r.length]; const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1; const nx = (-dy / L) * (E + 0.002), ny = (dx / L) * (E + 0.002); return [ring([[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]])] as Polygon; })) : []),
    ];
    // the clipping library can fail on near-touching edges (panels laid exactly against the zone outline): retry with
    // every point snapped to the millimetre before giving up, so the specials are not silently lost
    if (cover.length) {
      try { rest = polygonClipping.difference(rest, ...cover); }
      catch {
        const snap = (m: MultiPolygon): MultiPolygon => m.map((poly) => poly.map((r) => r.map(([x, y]) => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000] as [number, number])));
        try { rest = polygonClipping.difference(snap(rest), ...cover.map((c) => snap([c]))); } catch { rest = []; }
      }
    }
    return rest;
  };
  let rest = restOf();

  // a big zone is laid in one row grid over the whole floor, so a wall off that grid leaves long bands (1.2 m wide, metres long).
  // Lay those left-over regions again with rows of their own, trying both directions and keeping the one that covers more
  if (refill) {
    const extra: DeckPanel[] = []; const extraMb: [Pt, Pt][] = [];
    for (const poly of rest) {
      const rings = poly.map((r) => r.slice(0, -1) as Pt[]);
      const xs = rings[0].map((p) => p[0]), ys = rings[0].map((p) => p[1]);
      const bw = maxOf(xs) - minOf(xs), bh = maxOf(ys) - minOf(ys);
      const area = Math.abs(polyArea(rings[0])) - rings.slice(1).reduce((x, r) => x + Math.abs(polyArea(r)), 0);
      if (area < 0.4 || Math.min(bw, bh) < 0.3) continue;
      let best: { ps: DeckPanel[]; mbs: [Pt, Pt][] } | null = null, bestCov = 0;
      for (const al of ["x", "y"] as const) {
        const r = place(rings, al, 0);
        const cov = r.ps.reduce((a, q) => a + (q.w * q.L) / 1e6, 0);
        if (cov > bestCov + 1e-6) { best = r; bestCov = cov; }
      }
      if (best && bestCov >= 0.5 * area) { extra.push(...best.ps); extraMb.push(...best.mbs); }
    }
    if (extra.length) { panels.push(...extra); mb.push(...extraMb); rest = restOf(); }
  }
  panels.forEach((p, k) => { p.no = `${code}-${String(k + 1).padStart(2, "0")}`; });
  const specials = rest.map((poly) => { const rings = poly.map((r) => r.slice(0, -1) as Pt[]); return { rings, area: Math.abs(polyArea(rings[0])) - rings.slice(1).reduce((x, r) => x + Math.abs(polyArea(r)), 0) }; }).filter((q) => q.area > 0.02);
  return { code, rings: z.rings, area: z.area, box: z.box, along, panels, mb, specials, specialArea: specials.reduce((x, q) => x + q.area, 0) };
}

/** Every wall panel numbered face by face (F12-01 …), in the order laid from the start of the face. */
export function wallPanelNumbers(faces: { code: string; height: number; panels: number[]; filler: number; top: number; end?: boolean; odd?: number[]; drop?: FaceLayout["drop"]; codes?: Record<string, string> }[], stdHeight: number, codeFor: (w: number) => string) {
  const out: { no: string; face: string; code: string; w: number; h: number }[] = [];
  for (const f of faces) {
    let k = 0;
    for (const s of stripPieces(f)) out.push({ no: `${f.code}-${String(s.k + 1).padStart(2, "0")}B`, face: f.code, code: `WB-${s.w}-${f.drop!.mm}`, w: s.w, h: f.drop!.mm });
    for (const [i, w] of f.panels.entries()) {
      if (f.odd?.includes(i)) { out.push({ no: `${f.code}-${String(++k).padStart(2, "0")}F`, face: f.code, code: f.codes?.[i] ?? `WF-${w}-${f.height}`, w, h: f.height }); continue; }
      out.push({ no: `${f.code}-${String(++k).padStart(2, "0")}`, face: f.code, code: f.codes?.[i] ?? codeFor(w), w, h: stdHeight });
      if (f.top > 0) out.push({ no: `${f.code}-${String(k).padStart(2, "0")}T`, face: f.code, code: f.codes?.[`${i}T`] ?? `WT-${w}-${f.top}`, w, h: f.top });
    }
    if (f.filler) out.push({ no: `${f.code}-${String(++k).padStart(2, "0")}${f.end ? "E" : "F"}`, face: f.code, code: f.end ? `SE-${f.filler}-${f.height}` : f.codes?.[f.panels.length] ?? `WF-${f.filler}-${f.height}`, w: f.filler, h: f.height });
  }
  return out;
}

/** Where to write a zone's label: the middle of its bounding box, unless that falls in a void / courtyard the zone
 *  wraps round — then the centre of the deck panel nearest the middle. */
export function zoneLabelAt(z: { box: [number, number, number, number]; panels: { x0: number; y0: number; x1: number; y1: number }[] }): Pt {
  const cx = (z.box[0] + z.box[2]) / 2, cy = (z.box[1] + z.box[3]) / 2;
  if (!z.panels.length) return [cx, cy];
  if (z.panels.some((p) => cx >= p.x0 && cx <= p.x1 && cy >= p.y0 && cy <= p.y1)) return [cx, cy];
  let best = z.panels[0], bd = Infinity;
  for (const p of z.panels) { const d = Math.hypot((p.x0 + p.x1) / 2 - cx, (p.y0 + p.y1) / 2 - cy); if (d < bd) { bd = d; best = p; } }
  return [(best.x0 + best.x1) / 2, (best.y0 + best.y1) / 2];
}
