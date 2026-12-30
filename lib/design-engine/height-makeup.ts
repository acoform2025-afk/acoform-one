/** What the floor height is made of, wall by wall and beam by beam: the pieces must add up (the first check of every aluminium-formwork design). */
import type { BeamLayout, FaceLayout } from "./floor-panels";

export type Part = { name: string; mm: number };
export type HeightRow = { what: string; n: number; parts: Part[]; sum: number; should: number; ok: boolean };

const some = (p: Part[]) => p.filter((x) => x.mm > 0);
/** The pieces of one wall face from the floor to the top of the slab, and the height they must add up to. */
export function faceParts(f: FaceLayout, floorMm: number, slabMm: number): { parts: Part[]; should: number } {
  return {
    parts: some([{ name: "Bottom strip", mm: f.drop?.strip ? f.drop.mm : 0 }, { name: "Wall panel", mm: f.height - f.top }, { name: "Top panel", mm: f.top }, { name: "Soffit corner", mm: f.sc ?? 0 }, { name: "Slab", mm: slabMm }]),
    // a strip under a soffit that stays level makes the wall taller; where the whole slab drops the height is the same
    should: floorMm + (f.drop?.strip && !f.drop.within ? f.drop.mm : 0),
  };
}
export const faceWhat = (f: FaceLayout) => f.noDeck ? "Wall, outside / shaft face"
  : `${f.set === "column" ? "Core / shear wall face" : "Wall, room face"}${f.drop ? ` (room sunk ${f.drop.mm}${f.drop.strip && !f.drop.within ? "" : ", floor and slab both lower"})` : ""}`;
export const beamParts = (b: BeamLayout, slabMm: number): Part[] => some([{ name: "Beam side", mm: b.side }, { name: "Soffit corner", mm: b.cap ?? 0 }, { name: "Slab", mm: slabMm }]);

export function heightMakeup(o: { faces: FaceLayout[]; beams: BeamLayout[]; floorMm: number; slabMm: number; stdHeight: number; capLeg: number }): HeightRow[] {
  const rows = new Map<string, HeightRow>();
  const put = (what: string, p: Part[], should: number, n = 1) => {
    const key = `${what}|${p.map((x) => `${x.name}${x.mm}`).join("+")}|${should}`;
    const e = rows.get(key); if (e) { e.n += n; return; }
    const sum = Math.round(p.reduce((a, x) => a + x.mm, 0));
    rows.set(key, { what, n, parts: p, sum, should: Math.round(should), ok: Math.abs(sum - should) <= 5 });
  };
  for (const f of o.faces) {
    if (!f.panels.length || f.end || /-O\d+[HS]$/.test(f.code) || f.height < 0.6 * (o.floorMm - o.slabMm)) continue;
    const { parts, should } = faceParts(f, o.floorMm, o.slabMm);
    put(faceWhat(f), parts, should);
  }
  for (const b of o.beams) {
    if (!(b.d > o.slabMm) || !(b.b > 0)) continue;
    put(`Beam ${b.b} × ${b.d}`, beamParts(b, o.slabMm), b.d);
  }
  return [...rows.values()].sort((a, b) => Number(a.ok) - Number(b.ok) || b.n - a.n);
}
