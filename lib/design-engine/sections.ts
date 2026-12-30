/** The sections a floor needs: one for every kind of wall (thickness + what stands on each side) and every beam size. */
import type { BeamLayout, FaceLayout } from "./floor-panels";
import { beamParts, faceParts, faceWhat, type Part } from "./height-makeup";

export type SideSection = { what: string; parts: Part[]; sum: number; should: number; ok: boolean; deck: boolean; drop: number };
export type WallSection = { mark: string; thk: number; left: SideSection; right: SideSection | null; n: number; length: number; faces: string[] };
export type BeamSection = { mark: string; b: number; d: number; parts: Part[]; ok: boolean; bottom: boolean; inner: boolean; outer: boolean; n: number; length: number; codes: string[] };

export function sectionTypes(o: { faces: FaceLayout[]; beams: BeamLayout[]; floorMm: number; slabMm: number }): { walls: WallSection[]; beams: BeamSection[] } {
  const by = new Map(o.faces.map((f) => [f.code, f]));
  const side = (f: FaceLayout): SideSection => { const { parts, should } = faceParts(f, o.floorMm, o.slabMm), sum = Math.round(parts.reduce((a, x) => a + x.mm, 0)); return { what: faceWhat(f), parts, sum, should: Math.round(should), ok: Math.abs(sum - should) <= 5, deck: !f.noDeck, drop: f.drop?.strip ? f.drop.mm : 0 }; };
  const key = (s: SideSection) => `${s.what}:${s.parts.map((p) => p.name + p.mm).join("+")}`;
  const usable = (f?: FaceLayout) => !!f && !f.end && f.panels.length > 0 && !/-O\d+[HS]$/.test(f.code);
  const W = new Map<string, WallSection>(), seen = new Set<string>();
  for (const f of o.faces) {
    if (!usable(f)) continue;
    const opp = (f.opp ?? []).filter((q) => usable(by.get(q.code)) && q.mm >= 100);
    for (const q of opp.length ? opp : [null]) {
      if (q) { const pair = [f.code, q.code].sort().join("|"); if (seen.has(pair)) continue; seen.add(pair); }
      let l = side(f), r = q ? side(by.get(q.code)!) : null;
      if (r && key(r) < key(l)) [l, r] = [r, l];
      const k = `${q?.thk ?? 0}|${key(l)}|${r ? key(r) : "-"}`;
      const e = W.get(k) ?? { mark: "", thk: q?.thk ?? 0, left: l, right: r, n: 0, length: 0, faces: [] };
      e.n++; e.length += q ? q.mm : f.full ?? f.length; e.faces.push(q ? `${f.code}/${q.code}` : f.code); W.set(k, e);
    }
  }
  const B = new Map<string, BeamSection>();
  for (const b of o.beams) {
    if (!(b.b > 0) || !(b.d > o.slabMm)) continue;
    const parts = beamParts(b, o.slabMm), faces = b.inner != null || b.outer != null;
    const inner = !faces || (b.inner ?? 0) > 50, outer = (b.outer ?? 0) > 50;
    const k = `${b.b}|${b.d}|${parts.map((p) => p.mm).join("+")}|${b.bottom}|${inner}|${outer}`;
    const e = B.get(k) ?? { mark: "", b: b.b, d: b.d, parts, ok: Math.abs(parts.reduce((a, x) => a + x.mm, 0) - b.d) <= 5, bottom: b.bottom, inner, outer, n: 0, length: 0, codes: [] };
    e.n++; e.length += b.length; if (!e.codes.includes(b.code)) e.codes.push(b.code); B.set(k, e);
  }
  const walls = [...W.values()].sort((a, b) => b.length - a.length), beams = [...B.values()].sort((a, b) => b.length - a.length);
  walls.forEach((w, i) => { w.mark = `W${i + 1}`; }); beams.forEach((b, i) => { b.mark = `B${i + 1}`; });
  return { walls, beams };
}
