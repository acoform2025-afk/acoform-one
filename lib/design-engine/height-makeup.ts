/** What the floor height is made of, wall by wall and beam by beam: the pieces must add up (the first check of every aluminium-formwork design). */
import type { BeamLayout, FaceLayout } from "./floor-panels";

export type HeightRow = { what: string; n: number; parts: { name: string; mm: number }[]; sum: number; should: number; ok: boolean };

export function heightMakeup(o: { faces: FaceLayout[]; beams: BeamLayout[]; floorMm: number; slabMm: number; stdHeight: number; capLeg: number }): HeightRow[] {
  const rows = new Map<string, HeightRow>();
  const put = (what: string, parts: { name: string; mm: number }[], should: number, n = 1) => {
    const p = parts.filter((x) => x.mm > 0), key = `${what}|${p.map((x) => `${x.name}${x.mm}`).join("+")}|${should}`;
    const e = rows.get(key); if (e) { e.n += n; return; }
    const sum = Math.round(p.reduce((a, x) => a + x.mm, 0));
    rows.set(key, { what, n, parts: p, sum, should: Math.round(should), ok: Math.abs(sum - should) <= 5 });
  };
  for (const f of o.faces) {
    if (!f.panels.length || f.end || /-O\d+[HS]$/.test(f.code) || f.height < 0.6 * (o.floorMm - o.slabMm)) continue;
    const main = f.height - f.top;
    put(f.noDeck ? "Wall, outside / shaft face" : f.set === "column" ? "Core / shear wall face" : "Wall, room face", [{ name: "Wall panel", mm: main }, { name: "Top panel", mm: f.top }, { name: "Soffit corner", mm: f.sc ?? 0 }, { name: "Slab", mm: o.slabMm }], o.floorMm);
  }
  for (const b of o.beams) {
    if (!(b.d > o.slabMm) || !(b.b > 0)) continue;
    put(`Beam ${b.b} × ${b.d}`, [{ name: "Beam side", mm: b.side }, { name: "Soffit corner", mm: b.cap ?? 0 }, { name: "Slab", mm: o.slabMm }], b.d);
  }
  return [...rows.values()].sort((a, b) => Number(a.ok) - Number(b.ok) || b.n - a.n);
}
