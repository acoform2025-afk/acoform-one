/**
 * Wall faces before panels are laid (the way SpeedPlan / PKPM work):
 *  1. the internal corner leg at each end of a face is taken off its length — the corner piece forms that strip;
 *  2. the two faces of one wall are laid with the same joints: the shorter face first, then its panels are repeated on
 *     the longer face and only what is left at the ends is filled;
 *  3. ties go through the wall at the panel joints, once per wall (not once per face).
 * Pure functions; lengths in mm, geometry in plan px.
 */
import type { Pt } from "@/lib/floor-plans/calc";

export type FaceIn = { length: number; ic0?: number; ic1?: number; n?: Pt; geo?: { a: Pt; b: Pt; off: number }; hand?: number[]; widths: number[]; skip?: boolean };
export type FacePlan = { panels: number[]; odd: number[]; left: number; mirrored: boolean; ties: number[]; opposed: boolean; opp?: { j: number; thk: number; mm: number; from: number; to: number; rev: boolean }[] };
type Fill = (run: number, widths: number[]) => { panels: number[]; left: number };

/** Longest wall the two faces of which are looked for (mm between the faces). */
const MAX_THK = 650, MIN_THK = 70;

/** Pairs of faces that are the two sides of one wall, with where the other face lies along this one (mm from its start). */
export function opposites(faces: FaceIn[]): { j: number; from: number; to: number; rev: boolean; thk: number }[][] {
  const g = faces.map((f) => {
    if (!f.geo || !f.n || f.skip || !(f.length > 0)) return null;
    const { a, b, off } = f.geo; const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); if (!L) return null;
    const u: Pt = [dx / L, dy / L], k = f.length / L;                          // mm per px
    return { a: [a[0] - u[1] * off, a[1] + u[0] * off] as Pt, u, k, n: f.n, L };
  });
  const out: { j: number; from: number; to: number; rev: boolean; thk: number }[][] = faces.map(() => []);
  for (let i = 0; i < faces.length; i++) {
    const A = g[i]; if (!A) continue;
    for (let j = 0; j < faces.length; j++) {
      const B = g[j]; if (!B || i === j) continue;
      if (A.n[0] * B.n[0] + A.n[1] * B.n[1] > -0.999) continue;                // they look away from each other
      const d = ((B.a[0] - A.a[0]) * A.n[0] + (B.a[1] - A.a[1]) * A.n[1]) * A.k;
      if (d > -MIN_THK || d < -MAX_THK) continue;                              // the other face lies behind this one, a wall thickness away
      const t0 = ((B.a[0] - A.a[0]) * A.u[0] + (B.a[1] - A.a[1]) * A.u[1]) * A.k;
      const rev = A.u[0] * B.u[0] + A.u[1] * B.u[1] < 0, t1 = t0 + (rev ? -1 : 1) * faces[j].length;
      const from = Math.min(t0, t1), to = Math.max(t0, t1);
      if (Math.min(to, faces[i].length) - Math.max(from, 0) < 50) continue;
      out[i].push({ j, from, to, rev, thk: Math.round(-d / 5) * 5 });
    }
    out[i].sort((x, y) => x.from - y.from);
  }
  return out;
}

const sum = (a: number[]) => a.reduce((s, v) => s + v, 0);

/** Panels and tie positions of every face. `length` is already net of the corner legs. */
export function planFaces(faces: FaceIn[], fill: Fill, o: { mirror: boolean; tol: number; tieMax: number }): FacePlan[] {
  const opp = opposites(faces);
  const out: (FacePlan | null)[] = faces.map(() => null);
  const own = (i: number): FacePlan => {
    const f = faces[i];
    if (f.hand?.length) return { panels: f.hand, odd: f.hand.flatMap((w, k) => (f.widths.length && !f.widths.includes(w) ? [k] : [])), left: Math.max(0, Math.round(f.length - sum(f.hand))), mirrored: false, ties: [], opposed: false };
    const r = f.widths.length ? fill(f.length, f.widths) : { panels: [], left: Math.round(f.length) };
    return { panels: r.panels, odd: [], left: r.left, mirrored: false, ties: [], opposed: false };
  };
  const order = faces.map((_, i) => i).filter((i) => !faces[i].skip).sort((a, b) => Number(!!faces[b].hand?.length) - Number(!!faces[a].hand?.length) || faces[a].length - faces[b].length || a - b);
  for (const i of order) {
    const f = faces[i];
    let plan: FacePlan | null = null;
    if (o.mirror && !f.hand?.length && f.widths.length) {
      // the shorter faces already laid on the other side that lie wholly along this one
      const within: { from: number; to: number; pieces: number[]; odd: boolean[] }[] = [];
      for (const q of opp[i]) {
        const p = out[q.j]; if (!p || !p.panels.length || q.from < -6 || q.to > f.length + 6) continue;
        if (within.length && q.from < within[within.length - 1].to - 6) continue;
        const leftJ = p.left >= o.tol ? Math.round(p.left) : 0;
        const pieces = [...p.panels, ...(leftJ ? [leftJ] : [])], odd = [...p.panels.map((_, k) => p.odd.includes(k)), ...(leftJ ? [true] : [])];
        if (q.rev) { pieces.reverse(); odd.reverse(); }
        // on a reversed face the open gap (if any) is at its start
        const gap = faces[q.j].length - sum(pieces);
        within.push({ from: q.from + (q.rev ? gap : 0), to: q.from + (q.rev ? gap : 0) + sum(pieces), pieces, odd });
      }
      if (within.length) {
        const panels: number[] = [], odd: number[] = []; let pos = 0, ok = true;
        const put = (w: number, isOdd: boolean) => { if (isOdd) odd.push(panels.length); panels.push(w); pos += w; };
        // what lies between two repeated stretches: standard panels, the odd rest joined to one of them so the next joint lines up
        const rest = (R: number) => {
          const r = Math.round(R); if (r <= 6) { if (r < -6) ok = false; return; }
          const x = fill(r, f.widths);
          if (x.left <= 6 && x.panels.length) { x.panels.forEach((w) => put(w, false)); pos += x.left; return; }
          if (!x.panels.length) { if (r < 40) { ok = false; return; } put(r, true); return; }
          if (x.left >= 100) { x.panels.forEach((w) => put(w, false)); put(Math.round(x.left), true); return; }
          const last = x.panels.pop()!; x.panels.forEach((w) => put(w, false)); put(Math.round(last + x.left), true);
        };
        for (const w of within) { rest(w.from - pos); if (!ok) break; w.pieces.forEach((p, k) => put(p, w.odd[k])); }
        if (ok) {
          const tail = Math.round(f.length - pos);
          if (tail > 6) { const x = fill(tail, f.widths); x.panels.forEach((w) => put(w, false)); plan = { panels, odd, left: x.left, mirrored: true, ties: [], opposed: true }; }
          else plan = { panels, odd, left: 0, mirrored: true, ties: [], opposed: true };
        }
      }
    }
    plan ??= own(i);
    // ties: at this face's joints where no face laid before it already carries the ties of this wall
    const covered = opp[i].filter((q) => out[q.j]).map((q) => [q.from - 60, q.to + 60] as [number, number]);
    plan.opposed = opp[i].length > 0;
    plan.opp = opp[i].map((q) => ({ j: q.j, thk: q.thk, mm: Math.min(q.to, f.length) - Math.max(q.from, 0), from: q.from, to: q.to, rev: q.rev }));
    const pieces = [...plan.panels, ...(plan.left >= o.tol ? [plan.left] : [])];
    const joints: number[] = []; let run = 0; for (let k = 0; k + 1 < pieces.length; k++) { run += pieces[k]; joints.push(run); }
    const free: [number, number][] = []; let p0 = 0;
    for (const [c0, c1] of covered.sort((x, y) => x[0] - y[0])) { if (c0 - p0 > 0) free.push([p0, c0]); p0 = Math.max(p0, c1); }
    if (f.length - p0 > 0) free.push([p0, f.length]);
    const minFree = covered.length ? o.tieMax : 0;                              // a short stretch beside a crossing wall is held by its corners
    for (const [s0, s1] of free) {
      if (s1 - s0 < Math.max(minFree, 150)) continue;
      const inS = joints.filter((x) => x >= s0 && x <= s1); const got: number[] = [];
      for (const x of inS) if (!got.length || x - got[got.length - 1] >= 150) got.push(x);
      // no joint in a stretch (one panel): one tie in the middle; two joints further apart than allowed: ties between them
      if (!got.length) got.push((s0 + s1) / 2);
      const all: number[] = [];
      got.forEach((x, k) => { all.push(x); const nx = got[k + 1]; if (nx != null && nx - x > o.tieMax + 1) { const m = Math.ceil((nx - x) / o.tieMax); for (let q = 1; q < m; q++) all.push(x + ((nx - x) * q) / m); } });
      plan.ties.push(...all);
    }
    out[i] = plan;
  }
  return out.map((p) => p ?? { panels: [], odd: [], left: 0, mirrored: false, ties: [], opposed: false });
}

/** The pieces of a face in the order they stand, standard or made to size (stretches repeated from the other face can hold an odd piece in the middle). */
export function facePieces(f: { panels: number[]; odd?: number[]; filler: number }): { w: number; custom: boolean }[] {
  return [...f.panels.map((w, i) => ({ w, custom: !!f.odd?.includes(i) })), ...(f.filler ? [{ w: f.filler, custom: true }] : [])];
}

/** The bottom strips under the panels of a face that stands in a sunk room: which piece (k) and how wide. */
export function stripPieces(f: { panels: number[]; filler: number; drop?: { from: number; to: number; strip: boolean } }): { k: number; w: number }[] {
  const d = f.drop; if (!d?.strip) return [];
  const out: { k: number; w: number }[] = []; let at = 0;
  [...f.panels, ...(f.filler ? [f.filler] : [])].forEach((w, k) => { const c = Math.round((Math.min(at + w, d.to) - Math.max(at, d.from)) / 5) * 5; at += w; if (c >= 25) out.push({ k, w: c }); });
  return out;
}
