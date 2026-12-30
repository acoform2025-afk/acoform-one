/**
 * Do the pin holes of neighbouring panels meet? Every edge is drilled on a grid from its own end (fabrication.ts), so two
 * edges only match when the panels start on the same grid. Checked here from the real positions of the panels:
 *  • wall panels against the soffit corner above them (both 50 mm grid): a 230, 225, 125 or odd panel in the run
 *    pushes every panel behind it off the grid;
 *  • wall panels side by side when the standard height is not on the 200 mm grid (the top panel starts its own holes);
 *  • deck panels lying side by side but shifted along their length (100 mm grid).
 */
import type { FaceLayout } from "./floor-panels";
import { edgeHoles, fabSpec } from "./fabrication";
import { facePieces } from "./wall-faces";

const near = (a: number, b: number) => Math.abs(a - b) <= 3;

/** Pins that can be driven between two edges lying against each other, and the holes there are on the overlap. */
export function pinsBetween(a: { at: number; len: number; holes: number[] }, b: { at: number; len: number; holes: number[] }) {
  const lo = Math.max(a.at, b.at), hi = Math.min(a.at + a.len, b.at + b.len);
  const A = a.holes.map((h) => a.at + h).filter((x) => x > lo && x < hi), B = b.holes.map((h) => b.at + h).filter((x) => x > lo && x < hi);
  return { overlap: Math.max(0, hi - lo), have: Math.min(A.length, B.length), match: A.filter((x) => B.some((y) => near(x, y))).length };
}

/** Panels of a face whose top holes miss the 50 mm grid of the soffit corner (corner laid from the better end). */
export function offGridPanels(f: FaceLayout): { k: number; w: number; at: number; after: number }[] {
  if (f.end || !f.panels.length || f.noDeck) return [];
  const p = facePieces(f), total = p.reduce((s, x) => s + x.w, 0);
  const from = (rev: boolean) => {
    const out: { k: number; w: number; at: number; after: number }[] = []; let at = 0, cause = 0;
    const idx = p.map((_, i) => i); if (rev) idx.reverse();
    for (const i of idx) {
      // holes sit at 50, 100 … from the panel's left end; seen from the right end they start at w − 50·n
      const phase = rev ? (at + p[i].w) % 50 : at % 50;
      if (phase > 3 && phase < 47 && p[i].w >= 75) out.push({ k: i, w: p[i].w, at: rev ? total - at - p[i].w : at, after: cause || p[i].w });
      if (p[i].w % 50) cause = p[i].w;
      at += p[i].w;
    }
    return out;
  };
  const a = from(false), b = from(true);
  return b.length < a.length ? b : a;
}

type DeckP = { no: string; code: string; x0: number; y0: number; x1: number; y1: number; w: number; L: number };
/** Deck panels lying side by side whose edge holes do not meet anywhere. */
export function deckHoleGaps(panels: DeckP[]): { a: string; b: string; shift: number; at: [number, number] }[] {
  const out: { a: string; b: string; shift: number; at: [number, number] }[] = [];
  const mm = (v: number) => Math.round(v * 1000);
  const holes = new Map<string, number[]>();
  const hs = (p: DeckP) => { const k = `${p.w}x${p.L}`; let h = holes.get(k); if (!h) { h = fabSpec("DP", "", p.w, p.L, 1).holesH; holes.set(k, h); } return h; };
  // only true rectangles of the panel's own size; the long edges run along x or y
  const items = panels.flatMap((p): { p: DeckP; ax: "x" | "y" }[] => {
    const dx = mm(p.x1 - p.x0), dy = mm(p.y1 - p.y0);
    if (Math.abs(dx - p.L) <= 6 && Math.abs(dy - p.w) <= 6) return [{ p, ax: "x" }];
    if (Math.abs(dy - p.L) <= 6 && Math.abs(dx - p.w) <= 6) return [{ p, ax: "y" }];
    return [];
  });
  for (const { p: a, ax } of items) for (const { p: b, ax: bx } of items) {
    if (a === b || ax !== bx) continue;
    const side = ax === "x" ? mm(b.y0 - a.y1) : mm(b.x0 - a.x1); if (Math.abs(side) > 5) continue;
    const sa = ax === "x" ? mm(a.x0) : mm(a.y0), sb = ax === "x" ? mm(b.x0) : mm(b.y0);
    const r = pinsBetween({ at: sa, len: a.L, holes: hs(a) }, { at: sb, len: b.L, holes: hs(b) });
    // the holes of a panel can also be read from its other end (panels are turned round on site)
    const turned = pinsBetween({ at: sa, len: a.L, holes: hs(a) }, { at: sb, len: b.L, holes: hs(b).map((h) => b.L - h) });
    if (r.overlap >= 200 && r.have >= 2 && !r.match && !turned.match) out.push({ a: a.no, b: b.no, shift: Math.abs(sb - sa), at: ax === "x" ? [(Math.max(a.x0, b.x0) + Math.min(a.x1, b.x1)) / 2, a.y1] : [a.x1, (Math.max(a.y0, b.y0) + Math.min(a.y1, b.y1)) / 2] });
  }
  return out;
}

/** Does the hole pattern of a standard panel + top panel run on as one grid (so it meets a one-piece filler beside it)? */
export const topGridOk = (stdHeight: number, top: number) => {
  if (top < 60) return true;
  const one = edgeHoles(stdHeight + top), two = edgeHoles(top).map((h) => h + stdHeight);
  return two.every((h) => one.some((x) => near(x, h)));
};
