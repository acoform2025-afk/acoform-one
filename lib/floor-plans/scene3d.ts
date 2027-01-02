/**
 * 3D model of the typical floor for the browser viewer: walls (extruded wall outlines), wall panels on every
 * face, deck zones with every deck panel at the slab soffit, beams over openings and the slab.
 * Units: metres. Plan axes x (right), y (down on the plan) → 3D x, z; height = y up.
 */
import polygonClipping, { type MultiPolygon } from "polygon-clipping";
import type { Pt } from "./calc";
import type { FaceLayout } from "@/lib/design-engine/floor-panels";
import { zoneLabelAt, type Zone } from "./zones";
import { fillRun, wallMarks, type StairGeo, type StairLayout } from "@/lib/design-engine/floor-panels";
import { inRings } from "@/lib/design-engine/design-check";
import { minOf, maxOf } from "@/lib/util/minmax";

export type Poly2 = Pt[][];                         // outer ring + holes (metres)
export type Panel3Kind = "std" | "top" | "fill" | "deck" | "dspec" | "ic" | "ec" | "sc" | "kick" | "bside" | "bbot" | "col" | "stair" | "riser" | "cheek" | "lsoff" | "tread" | "cchan" | "stp" | "tz" | "cpp" | "trec";
export type Panel3 = { p: [number, number, number][]; k: Panel3Kind; c: string; z?: string; n?: [number, number, number] };   // quad corners; z = zone / face the piece belongs to; n = the side away from the concrete (its rails and ribs stand out that way)
export type Scene3 = {
  H: number; slab: number; box: [number, number, number, number];
  walls: Poly2[]; slabPoly: Poly2[]; beams: { a: Pt; b: Pt; w: number; d: number }[];
  cols: Pt[][]; beamSolids: { ring: Pt[]; d: number; top?: number }[];   // top: a beam below the slab (stair landing), m above the floor
  steps: { c: [number, number, number]; s: [number, number, number]; rot: number }[];   // stair landings as boxes (centre, size x·y·z, rotation about y)
  stairSolids?: { prof: [number, number][]; o: [number, number]; u: [number, number]; ext: [number, number] }[];   // concrete of a flight: profile (s along the flight, y up) at plan point o, s-direction u, extruded across by ext
  panels: Panel3[]; mb: [Pt, Pt][]; keel?: { w: number; d: number }; zones: { code: string; at: Pt }[]; stats: { wall: number; deck: number; special: number };
  issues?: { id: string; sev: "error" | "warn"; text: string; at: Pt; y: number }[];
  wallBits?: { poly: Poly2; z0: number; z1: number; infill?: boolean }[];   // infill: block / brick wall round a window (not formed)          // concrete under windows (sill) and over openings (lintel)
  glass?: { p: [number, number, number][]; door: boolean }[];     // window panes / door leaves in the openings
  arch?: { k: "rail" | "parapet" | "proj"; a?: Pt; b?: Pt; ring?: Pt[] }[];   // railings, parapets, sunshades (not formwork)
  fit?: { id: string; text: string; at: Pt; y: number }[];           // fitting check: pieces that have no fitting where one is needed
  acc?: Acc3;                                                       // accessories: props, heads, ties, walers, push-pull props, riser brackets
};
/** Accessories, each as a straight piece between two points (x, y, z; metres) — drawn as a rod / tube of its kind. */
export type Acc3 = {
  props: [number, number, number, number, number][];    // x, z, bottom y, top y, kind (0 deck · 1 beam · 2 stair)
  ties: [number, number, number, number, number, number?][];   // x, y, z, normal x, normal z (tie end on a wall face); 6th = wall thickness it passes through (on the tie's first face only)
  walers: [number, number, number, number, number][];   // x0, y, z0, x1, z1
  pushPull: [number, number, number, number, number, number][];   // wall point x, y, z → floor point x, 0, z
  brackets: [number, number, number][];                 // riser brackets
  heads: [number, number, number, number, number?][];   // prop heads / drop heads: x, y, z, kind, direction of the keel it sits in (radians)
  pins?: [number, number, number, number, number][];    // round pin + wedge at the panel joints: x, y, z, direction of the pin along the wall (ux, uz)
  ribs?: [number, number, number, number, number][];    // back-ribs (detailed wall rules): x0, y, z0, x1, z1
  tubes?: [number, number, number, number, number][];   // square tubes (detailed wall rules): x0, y, z0, x1, z1
};

const ring = (r: Pt[]): [number, number][] => { const o = r.map((p) => [p[0], p[1]] as [number, number]); if (o.length && (o[0][0] !== o[o.length - 1][0] || o[0][1] !== o[o.length - 1][1])) o.push(o[0]); return o; };
const strip = (m: MultiPolygon): Poly2[] => m.map((poly) => poly.map((r) => r.slice(0, -1) as Pt[]));

/** A simple polygon (no holes) cut into triangles by ear clipping. */
function earClip(ring: Pt[]): Pt[][] {
  let v = ring.slice(); if (v.length > 1 && v[0][0] === v[v.length - 1][0] && v[0][1] === v[v.length - 1][1]) v = v.slice(0, -1);
  const area2 = v.reduce((a, p, i) => { const q = v[(i + 1) % v.length]; return a + (p[0] * q[1] - q[0] * p[1]); }, 0);
  if (area2 < 0) v.reverse();
  const cross = (a: Pt, b: Pt, c: Pt) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const out: Pt[][] = []; let guard = v.length * v.length + 10;
  while (v.length > 3 && guard-- > 0) {
    let cut = false;
    for (let i = 0; i < v.length; i++) {
      const a = v[(i + v.length - 1) % v.length], b = v[i], c = v[(i + 1) % v.length];
      if (cross(a, b, c) <= 1e-9) continue;
      if (v.some((q) => q !== a && q !== b && q !== c && cross(a, b, q) >= 0 && cross(b, c, q) >= 0 && cross(c, a, q) >= 0)) continue;
      out.push([a, b, c]); v.splice(i, 1); cut = true; break;
    }
    if (!cut) break;
  }
  if (v.length === 3 && cross(v[0], v[1], v[2]) > 1e-9) out.push([v[0], v[1], v[2]]);
  return out;
}

export function buildScene3(o: {
  zoneWalls: Pt[][]; zoneGaps: { a: Pt; b: Pt; thk: number }[]; decks: { pts: Pt[]; holes: Pt[][] }[];
  zones: Zone[]; faces: FaceLayout[]; mpp: number; floorHeight: number; slabMm: number; stdHeight: number; beamDepthMm: number;
  cols?: Pt[][]; beams3?: { ring: Pt[]; d: number; top?: number }[]; stairs?: [number, number, number, number][]; stairOrient?: ({ along: boolean; landHigh: boolean; upHigh?: boolean; spans?: [number, number][] } | null)[];
  stairGeo?: StairGeo[]; kickerMm?: number; scMm?: [number, number]; icMm?: number; ecMm?: number;
  openings?: { a: Pt; b: Pt; n: Pt; thk: number; door: boolean; sill: number; head: number; gap?: boolean; free?: boolean }[];
  arch?: { k: "rail" | "parapet" | "proj"; a?: Pt; b?: Pt; ring?: Pt[] }[];
  stairLay?: StairLayout[];                 // the stair panels the layout chose (soffit / cheek / landing pieces)
  propSpacing?: number; tieH?: number; tieV?: number;   // m, mm, mm
  midBeamMm?: number;                       // keel (mid beam) width; it carries the deck panels and the prop heads sit in it
  beamSideWidths?: number[];                // panel widths used for the beam side panels (the wall panel widths)
  pkWall?: { ribHeights: number[]; ribMax: number; tubeHeights: number[]; tubeMax: number; ribGap: number };   // detailed wall rules: rows of back-ribs and square tubes
}): Scene3 {
  const H = Math.max(0.5, o.floorHeight - o.slabMm / 1000), slab = o.slabMm / 1000;
  // walls: even-odd combination of the merged wall rings → proper polygons with holes
  let walls: MultiPolygon = [];
  for (const r of o.zoneWalls) if (r.length >= 3) { try { walls = walls.length ? polygonClipping.xor(walls, [ring(r)]) : [[ring(r)]]; } catch { /* skip */ } }
  // doors / windows inside the walls: a hole through the wall, sill wall under a window, lintel over the opening
  const wallBits: NonNullable<Scene3["wallBits"]> = [], glass: NonNullable<Scene3["glass"]> = [];
  const openPieces: { op: NonNullable<typeof o.openings>[number]; sill: number; head: number }[] = [];
  const glassOf = new Map<number, number>();          // opening → its pane
  for (const [oi, op] of (o.openings ?? []).entries()) {
    const e = 0.01, [nx, ny] = op.n;
    const at = (p: Pt, d: number): [number, number] => [p[0] + nx * d, p[1] + ny * d];
    const rect: [number, number][] = [at(op.a, -e), at(op.b, -e), at(op.b, op.thk + e), at(op.a, op.thk + e), at(op.a, -e)];
    if (!op.free) { try { walls = polygonClipping.difference(walls, [rect]); } catch { continue; } }
    const poly: Poly2 = [rect.slice(0, -1) as Pt[]];
    const sill = Math.min(op.sill / 1000, H), head = Math.min(op.head / 1000, H);
    const infill = op.free ? { infill: true } : {};
    if (sill > 0.02) wallBits.push({ poly, z0: 0, z1: sill, ...infill });
    if (H - head > 0.02) wallBits.push({ poly, z0: head, z1: H, ...infill });
    const m1 = at(op.a, op.thk / 2), m2 = at(op.b, op.thk / 2);
    glassOf.set(oi, glass.length);
    glass.push({ p: [[m1[0], sill, m1[1]], [m2[0], sill, m2[1]], [m2[0], head, m2[1]], [m1[0], head, m1[1]]], door: op.door });
    if (!op.free) openPieces.push({ op, sill, head });
  }
  let slabM: MultiPolygon = [];
  for (const d of o.decks) if (d.pts.length >= 3) { try { slabM = slabM.length ? polygonClipping.union(slabM, [ring(d.pts)]) : [[ring(d.pts)]]; } catch { /* skip */ } }
  const holes: MultiPolygon = o.decks.flatMap((d) => d.holes.filter((h) => h.length >= 3).map((h) => [ring(h)]));
  if (holes.length && slabM.length) { try { slabM = polygonClipping.difference(slabM, ...holes); } catch { /* keep */ } }
  // a door with open air on one side (no floor slab there) is a glazed door to the outside — shown as glass
  const inSlab = (q: Pt) => slabM.some((poly) => inRings(q, [poly[0].slice(0, -1) as Pt[]]) && !poly.slice(1).some((h) => inRings(q, [h.slice(0, -1) as Pt[]])));
  if (slabM.length) (o.openings ?? []).forEach((op, i) => {
    const gi = glassOf.get(i); if (!op.door || gi == null) return;
    const mid: Pt = [(op.a[0] + op.b[0]) / 2 + op.n[0] * op.thk / 2, (op.a[1] + op.b[1]) / 2 + op.n[1] * op.thk / 2];
    const d = op.thk / 2 + 0.4;
    if (!inSlab([mid[0] + op.n[0] * d, mid[1] + op.n[1] * d]) || !inSlab([mid[0] - op.n[0] * d, mid[1] - op.n[1] * d])) glass[gi].door = false;
  });

  const panels: Panel3[] = [];
  let wallN = 0, special = 0;
  const pinList: [number, number, number, number, number][] = [];
  // the short panels over each opening (head piece) and under each window (sill piece), on both faces of the wall
  for (const { op, sill, head } of openPieces) {
    const w = Math.round(Math.hypot(op.b[0] - op.a[0], op.b[1] - op.a[1]) * 1000);
    for (const d of [-0.005, op.thk + 0.005]) {
      const p0: Pt = [op.a[0] + op.n[0] * d, op.a[1] + op.n[1] * d], p1: Pt = [op.b[0] + op.n[0] * d, op.b[1] + op.n[1] * d];
      const q = (z0: number, z1: number, c: string) => { panels.push({ p: [[p0[0], z0, p0[1]], [p1[0], z0, p1[1]], [p1[0], z1, p1[1]], [p0[0], z1, p0[1]]], k: "fill", c }); special++; };
      if (H - head > 0.02) q(head, H, `over ${op.door ? "door" : "window"} · OH ${w} × ${Math.round((H - head) * 1000)}`);
      if (sill > 0.02) q(0, sill, `under window · OS ${w} × ${Math.round(sill * 1000)}`);
    }
  }
  // wall panels on each face (face geometry in plan px → metres), drawn 5 mm off the concrete
  const mpp = o.mpp;
  const markOf = new Map<string, string>();
  for (const t of wallMarks(o.faces)) for (const fc of t.faces) markOf.set(fc, t.code);
  for (const f of o.faces) {
    const fg = f.geo ?? f.geo3;
    if (!fg || !(mpp > 0)) continue;
    const base = !f.geo && f.geo3 ? f.geo3.z0 / 1000 : 0;      // a piece over / under a door or window
    const { a: A, b: B, off } = fg;
    const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy); if (!L) continue;
    const ux = dx / L, uy = dy / L, nx = -uy, ny = ux;
    const s = off < 0 ? -1 : 1, offM = (off * mpp) + s * 0.005;
    const a: Pt = [A[0] * mpp + nx * offM, A[1] * mpp + ny * offM];
    const len = (L * mpp);
    const at = (mm: number): Pt => { const t = Math.min(len, mm / 1000); return [a[0] + ux * t, a[1] + uy * t]; };
    const quad = (x0: number, x1: number, z0: number, z1: number, k: Panel3["k"], c: string) => {
      const p0 = at(x0), p1 = at(x1);
      const mk = f.geo ? markOf.get(f.code) : undefined;   // wall mark (same mark = same wall)
      panels.push({ p: [[p0[0], base + z0, p0[1]], [p1[0], base + z0, p1[1]], [p1[0], base + z1, p1[1]], [p0[0], base + z1, p0[1]]], k, c: mk && c.startsWith(f.code) ? `${f.code} [${mk}]${c.slice(f.code.length)}` : c, z: f.code, n: [nx * s, 0, ny * s] });
    };
    const Hm = f.height / 1000, main = Math.min(o.stdHeight / 1000, Hm), top = f.top / 1000;
    if (f.drop?.strip) quad(f.drop.from, f.drop.to, -f.drop.mm / 1000, 0, "fill", `${f.code} · bottom strip ${f.drop.mm} high (sunk floor)`);
    let run = 0;
    // round pin + wedge at every vertical joint between neighbouring panels of this face, one every 300 mm up the joint (the hole pitch of the rail)
    {
      const pr = f.panels.map((w) => w / 1000); if (f.filler) pr.push(f.filler / 1000);
      let at0 = 0;
      for (let i = 0; i < pr.length + 1; i++) {
        if (i > 0) at0 += pr[i - 1];       // joint i: 0 = face start (corner / stop-end beside it), last = face end
        if (i === 0 && f.geo3) continue;      // pieces over / under an opening have no corner at their ends
        if (i === pr.length && f.geo3) continue; const t = Math.min(len, at0), jx = a[0] + ux * t + nx * s * 0.035, jz = a[1] + uy * t + ny * s * 0.035;
        const jh = f.filler ? Hm : main, n = Math.max(1, Math.floor(jh / 0.3));
        for (let k = 0; k < n; k++) pinList.push([jx, base + 0.15 + k * 0.3, jz, ux, uy]);
      }
    }
    for (const [i, w] of f.panels.entries()) {
      if (f.odd?.includes(i)) { quad(run, run + w, 0, Hm, "fill", `${f.code} · made to size ${w} × ${f.height}`); special++; run += w; continue; }
      quad(run, run + w, 0, main, "std", `${f.code} · ${w} × ${o.stdHeight}`); wallN++;
      if (top > 0) { quad(run, run + w, main, main + top, "top", `${f.code} · top ${w} × ${f.top}`); special++; }
      run += w;
    }
    if (f.filler) { quad(run, run + f.filler, 0, Hm, "fill", f.end ? `${f.code} · wall end SE ${f.filler} × ${f.height} — stop-end panel across the wall end, pinned to the face panels on both sides` : `${f.code} · filler ${f.filler} × ${f.height}`); special++; }
  }
  // soffit corner on every wall face: a vertical leg on the wall top and a horizontal leg under the slab into the room
  const scV = (o.scMm?.[1] ?? 125) / 1000, scH = (o.scMm?.[0] ?? 100) / 1000;
  for (const f of o.faces) {
    if (f.sc === 0 && f.noDeck) continue;
    const fg = f.geoFull ?? f.geo ?? (f.geo3 && f.geo3.z0 + f.height >= H * 1000 - 10 ? f.geo3 : undefined);   // pieces under a window sill have none
    if (!fg || !(mpp > 0)) continue;
    const { a: A, b: B, off } = fg;
    const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy); if (!L) continue;
    const ux = dx / L, uy = dy / L, nx = -uy, ny = ux, s = off < 0 ? -1 : 1, offM = (off * mpp) + s * 0.005;
    const a: Pt = [A[0] * mpp + nx * offM, A[1] * mpp + ny * offM], b: Pt = [a[0] + ux * L * mpp, a[1] + uy * L * mpp];
    const Hf = Math.min(H, (f.geo ? 0 : f.geo3!.z0 / 1000) + (f.height + (f.sc ?? 0)) / 1000);
    const c = `${f.code} · soffit corner ${o.scMm?.[0] ?? 100} × ${o.scMm?.[1] ?? 125}`;
    panels.push({ p: [[a[0], Hf - scV, a[1]], [b[0], Hf - scV, b[1]], [b[0], Hf, b[1]], [a[0], Hf, a[1]]], k: "sc", c, z: f.code, n: [nx * s, 0, ny * s] });
    const ox = nx * s * scH, oy = ny * s * scH;      // horizontal leg, away from the concrete
    panels.push({ p: [[a[0], Hf, a[1]], [b[0], Hf, b[1]], [b[0] + ox, Hf, b[1] + oy], [a[0] + ox, Hf, a[1] + oy]], k: "sc", c, z: f.code, n: [0, -1, 0] });
  }
  // internal / external corners of the walls: a vertical piece at every corner (legs along both faces)
  const icL = (o.icMm ?? 100) / 1000, ecL = (o.ecMm ?? 65) / 1000;
  const seen = new Set<string>();
  for (const ring of o.zoneWalls) for (let i = 0; i < ring.length; i++) {
    const p = ring[i], key = `${Math.round(p[0] * 50)}:${Math.round(p[1] * 50)}`; if (seen.has(key)) continue; seen.add(key);
    let n = 0; for (let k = 0; k < 8; k++) { const ang = (k + 0.5) * Math.PI / 4; if (inRings([p[0] + Math.cos(ang) * 0.04, p[1] + Math.sin(ang) * 0.04], o.zoneWalls)) n++; }
    const ic = n >= 5 && n <= 7, ec = n >= 1 && n <= 3; if (!ic && !ec) continue;
    const prev = ring[(i - 1 + ring.length) % ring.length], next = ring[(i + 1) % ring.length];
    const leg = ic ? icL : ecL, k: Panel3Kind = ic ? "ic" : "ec", c = ic ? `internal corner ${o.icMm ?? 100} × ${o.icMm ?? 100}` : `external corner ${o.ecMm ?? 65}`;
    for (const q of [prev, next]) {
      const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy); if (!L) continue;
      const e: Pt = [p[0] + (dx / L) * Math.min(leg, L), p[1] + (dy / L) * Math.min(leg, L)];
      const mx = (p[0] + e[0]) / 2, my = (p[1] + e[1]) / 2, px = -dy / L, py = dx / L;
      const out = inRings([mx + px * 0.03, my + py * 0.03], o.zoneWalls) ? -1 : 1;
      panels.push({ p: [[p[0], 0, p[1]], [e[0], 0, e[1]], [e[0], H, e[1]], [p[0], H, p[1]]], k, c, n: [px * out, 0, py * out] });
    }
    // the real profile: an internal corner has a fillet web across the inside of the angle; an external corner is a plain thin L-angle (parts photo), drawn as its two legs only
    {
      const u1: Pt = [prev[0] - p[0], prev[1] - p[1]], u2: Pt = [next[0] - p[0], next[1] - p[1]], l1 = Math.hypot(...u1), l2 = Math.hypot(...u2);
      if (l1 > 0.1 && l2 > 0.1) {
        const d1: Pt = [u1[0] / l1, u1[1] / l1], d2: Pt = [u2[0] / l2, u2[1] / l2];
        const bx = d1[0] + d2[0], by = d1[1] + d2[1], bl = Math.hypot(bx, by) || 1;
        if (ic) {
          const f = 0.03, q1: Pt = [p[0] + d1[0] * f, p[1] + d1[1] * f], q2: Pt = [p[0] + d2[0] * f, p[1] + d2[1] * f];
          panels.push({ p: [[q1[0], 0, q1[1]], [q2[0], 0, q2[1]], [q2[0], H, q2[1]], [q1[0], H, q1[1]]], k, c: c + " · fillet web", n: [bx / bl, 0, by / bl] });
        }
        // external corner: the plain thin L-angle of the parts list (two legs, no tube) — the two legs above are the whole piece
      }
    }
  }
  // external kicker along the slab edge (outside face of the slab, above the wall panels)
  const kick = (o.kickerMm ?? 0) / 1000;
  if (kick > 0) for (const poly of slabM) { const r = poly[0]; for (let i = 0; i < r.length - 1; i++) { const a = r[i], b = r[i + 1]; panels.push({ p: [[a[0], H, a[1]], [b[0], H, b[1]], [b[0], H + slab + kick, b[1]], [a[0], H + slab + kick, a[1]]], k: "kick", c: `kicker ${o.kickerMm} mm` }); } }
  // beams drawn on a beam layer: side panels along every edge of the beam outline in standard widths (rails outwards),
  // bottom panels in standard lengths under it, made-to-size pieces where the run does not fill
  const bsW = (o.beamSideWidths ?? [600, 500, 450, 400, 300, 250, 200, 150, 100]).filter((w) => w > 0);
  const bbL = [1200, 1050, 900, 600, 300];
  for (const b3 of o.beams3 ?? []) {
    const d = Math.max(slab, b3.d / 1000), h = b3.top != null ? d : d - slab, T = b3.top ?? H; if (h <= 0.01 || b3.ring.length < 3) continue;
    const r = b3.ring, cx = r.reduce((x, q) => x + q[0], 0) / r.length, cy = r.reduce((x, q) => x + q[1], 0) / r.length;
    const hMm = Math.round(h * 1000);
    for (let i = 0; i < r.length; i++) {
      const a = r[i], b = r[(i + 1) % r.length]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.15) continue;
      let nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;             // outward: away from the beam's middle
      if (((a[0] + b[0]) / 2 - cx) * nx + ((a[1] + b[1]) / 2 - cy) * ny < 0) { nx = -nx; ny = -ny; }
      const ux = (b[0] - a[0]) / L, uy = (b[1] - a[1]) / L;
      const run = fillRun(Math.round(L * 1000), bsW);
      const pieces = [...run.panels.map((w) => ({ w, custom: false })), ...(run.left > 20 ? [{ w: run.left, custom: true }] : [])];
      let t = 0;
      for (const pc of pieces) {
        const p0: Pt = [a[0] + ux * t, a[1] + uy * t]; t += pc.w / 1000; const p1: Pt = [a[0] + ux * Math.min(L, t), a[1] + uy * Math.min(L, t)];
        panels.push({ p: [[p0[0], T - h, p0[1]], [p1[0], T - h, p1[1]], [p1[0], T, p1[1]], [p0[0], T, p0[1]]], k: "bside", c: `beam ${Math.round(b3.d)} deep · beam side panel BS ${hMm} × ${pc.w}${pc.custom ? " (made to size)" : ""} — soffit corner above, pinned to the beam bottom rail below`, n: [nx, 0, ny] });
      }
    }
    // bottom: the ring as a rectangle (beams are narrow strips), split along its length into standard bottom panels
    const xs = r.map((q) => q[0]), ys = r.map((q) => q[1]);
    const x0 = minOf(xs), x1 = maxOf(xs), y0 = minOf(ys), y1 = maxOf(ys), alongX = x1 - x0 >= y1 - y0;
    const Lb = alongX ? x1 - x0 : y1 - y0, wb = Math.round((alongX ? y1 - y0 : x1 - x0) * 1000);
    const runB = fillRun(Math.round(Lb * 1000), bbL);
    const piecesB = [...runB.panels.map((w) => ({ w, custom: false })), ...(runB.left > 20 ? [{ w: runB.left, custom: true }] : [])];
    let tb = 0;
    for (const pc of piecesB) {
      const s0 = tb, s1 = Math.min(Lb, tb + pc.w / 1000); tb = s1;
      const q = alongX ? [[x0 + s0, y0], [x0 + s1, y0], [x0 + s1, y1], [x0 + s0, y1]] : [[x0, y0 + s0], [x1, y0 + s0], [x1, y0 + s1], [x0, y0 + s1]];
      panels.push({ p: q.map((v) => [v[0], T - h, v[1]] as [number, number, number]), k: "bbot", c: `beam ${Math.round(b3.d)} deep · beam bottom panel BB ${wb} × ${pc.w}${pc.custom ? " (made to size)" : ""} — pinned to both side panels, on beam prop heads`, n: [0, -1, 0] });
    }
  }
  // lintel beams over the door / window gaps in the walls (no beam layer): the beam side panel on each face continues
  // the wall face above the opening — pinned to the wall panels at both ends and to the soffit corner on top; the beam
  // bottom panel spans the opening between the two wall ends, pinned to the side panels' bottom rails, carried on beam
  // prop heads; the rails of all three face outwards
  {
    const bw = o.beamSideWidths?.length ? o.beamSideWidths : [600, 500, 400, 300, 200, 100];
    const d = Math.max(slab, o.beamDepthMm / 1000), h = d - slab;
    if (h > 0.01) for (const g of o.zoneGaps) {
      const L = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]); if (L < 0.2) continue;
      const ux = (g.b[0] - g.a[0]) / L, uy = (g.b[1] - g.a[1]) / L, nx = -uy, ny = ux, t = Math.max(0.1, g.thk) / 2;
      const code = `LB ${Math.round(L * 1000)}`;
      for (const sgn of [1, -1]) {
        const ax = g.a[0] + nx * sgn * (t + 0.005), ay = g.a[1] + ny * sgn * (t + 0.005);
        const fit = fillRun(Math.round(L * 1000), bw);
        let run = 0;
        const put = (w: number, custom: boolean) => {
          const x0 = run / 1000, x1 = Math.min(L, (run + w) / 1000);
          const p0: Pt = [ax + ux * x0, ay + uy * x0], p1: Pt = [ax + ux * x1, ay + uy * x1];
          panels.push({ p: [[p0[0], H - h, p0[1]], [p1[0], H - h, p1[1]], [p1[0], H, p1[1]], [p0[0], H, p0[1]]], k: "bside", c: `${code} · beam side panel BS ${Math.round(h * 1000)} × ${w}${custom ? " (made to size)" : ""} — pinned to the wall panels at its ends, soffit corner above, beam bottom rail below`, n: [nx * sgn, 0, ny * sgn] });
          run += w; if (custom) special++;
        };
        for (const w of fit.panels) put(w, false);
        if (fit.left > 20) put(Math.round(fit.left / 5) * 5, true);
        // soffit corner on top of the beam side (joins it to the deck), same as on a wall
        const b0: Pt = [ax, ay], b1: Pt = [ax + ux * L, ay + uy * L], ox = nx * sgn * scH, oy = ny * sgn * scH;
        panels.push({ p: [[b0[0], H - scV, b0[1]], [b1[0], H - scV, b1[1]], [b1[0], H, b1[1]], [b0[0], H, b0[1]]], k: "sc", c: `${code} · soffit corner over the beam side`, n: [nx * sgn, 0, ny * sgn] });
        panels.push({ p: [[b0[0], H, b0[1]], [b1[0], H, b1[1]], [b1[0] + ox, H, b1[1] + oy], [b0[0] + ox, H, b0[1] + oy]], k: "sc", c: `${code} · soffit corner over the beam side`, n: [0, -1, 0] });
      }
      // beam bottom panel(s) between the two wall ends, 5 mm under the concrete
      const y = H - h - 0.005, c0: Pt = [g.a[0] - nx * t, g.a[1] - ny * t], c1: Pt = [g.a[0] + nx * t, g.a[1] + ny * t];
      const fit = fillRun(Math.round(L * 1000), [1200, 1050, 900, 600, 300]);
      let run = 0;
      const putB = (w: number, custom: boolean) => {
        const x0 = run / 1000, x1 = Math.min(L, (run + w) / 1000);
        panels.push({ p: [[c0[0] + ux * x0, y, c0[1] + uy * x0], [c0[0] + ux * x1, y, c0[1] + uy * x1], [c1[0] + ux * x1, y, c1[1] + uy * x1], [c1[0] + ux * x0, y, c1[1] + uy * x0]], k: "bbot", c: `${code} · beam bottom panel BB ${Math.round(t * 2000)} × ${w}${custom ? " (made to size)" : ""} — pinned to both side panels, on beam prop heads`, n: [0, -1, 0] });
        run += w; if (custom) special++;
      };
      for (const w of fit.panels) putB(w, false);
      if (fit.left > 20) putB(Math.round(fit.left / 5) * 5, true);
    }
  }
  // columns: a panel on every face
  for (const r of o.cols ?? []) for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.05) continue; panels.push({ p: [[a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], H, b[1]], [a[0], H, a[1]]], k: "col", c: `column face ${Math.round(L * 1000)} × ${Math.round(H * 1000)}` }); }
  // deck panels at the soffit (5 mm below)
  let deckN = 0;
  for (const z of o.zones) for (const p of z.panels) {
    const y = H - 0.005;
    panels.push({ p: [[p.x0, y, p.y0], [p.x1, y, p.y0], [p.x1, y, p.y1], [p.x0, y, p.y1]], k: p.custom ? "dspec" : "deck", c: `${p.no} · ${p.code}`, z: z.code, n: [0, -1, 0] });
    deckN++; if (p.custom) special++;
  }
  // what the standard rows leave (a column corner notch, an odd strip): the made-to-size deck specials of the zone,
  // drawn as rectangles so the 3D shows the slab closed there (they are in the parts list already)
  for (const z of o.zones) for (const sp of (z as { specials?: { rings: Pt[][]; area: number }[] }).specials ?? []) {
    const r = sp.rings[0]; if (!r || r.length < 3) continue;
    const holesIn = sp.rings.slice(1);
    // a piece with a slanted edge is drawn as its true shape (triangles), not as steps
    const slanted = r.some((q, i) => { const n = r[(i + 1) % r.length]; return Math.abs(q[0] - n[0]) > 0.003 && Math.abs(q[1] - n[1]) > 0.003; });
    if (slanted && !holesIn.length) {
      const tris = earClip(r);
      if (tris.length) {
        const y = H - 0.005, area = Math.round(sp.area * 100) / 100;
        for (const [ta, tb, tc] of tris) panels.push({ p: [[ta[0], y, ta[1]], [tb[0], y, tb[1]], [tc[0], y, tc[1]], [tc[0], y, tc[1]]], k: "dspec", c: `${z.code} · deck special (made to size, cut to shape) ${area} m²`, z: z.code, n: [0, -1, 0] });
        continue;
      }
    }
    const inRing = (q: Pt, ring: Pt[]) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, yi] = ring[i], [xj, yj] = ring[j]; if (yi > q[1] !== yj > q[1] && q[0] < ((xj - xi) * (q[1] - yi)) / (yj - yi) + xi) c = !c; } return c; };
    const xs = [...new Set(r.map((q) => Math.round(q[0] * 1000) / 1000))].sort((a2, b2) => a2 - b2);
    for (let i = 0; i + 1 < xs.length; i++) {
      const xa = xs[i], xb = xs[i + 1]; if (xb - xa < 0.02) continue;
      const xm = (xa + xb) / 2, ys: number[] = [];
      for (let k = 0, j = r.length - 1; k < r.length; j = k++) { const a2 = r[j], b2 = r[k]; if ((a2[0] - xm) * (b2[0] - xm) < 0) ys.push(a2[1] + ((b2[1] - a2[1]) * (xm - a2[0])) / (b2[0] - a2[0])); }
      ys.sort((a2, b2) => a2 - b2);
      for (let k = 0; k + 1 < ys.length; k += 2) {
        const ya = ys[k], yb = ys[k + 1]; if (yb - ya < 0.02 || holesIn.some((h) => inRing([xm, (ya + yb) / 2], h))) continue;
        const y = H - 0.005;
        panels.push({ p: [[xa, y, ya], [xb, y, ya], [xb, y, yb], [xa, y, yb]], k: "dspec", c: `${z.code} · deck special (made to size) ${Math.round((xb - xa) * 1000)} × ${Math.round((yb - ya) * 1000)}`, z: z.code, n: [0, -1, 0] });
      }
    }
  }
  // staircases: a dog-leg stair in each stair box — flight 1 up one half of the box, landing across the far end,
  // flight 2 back down the other half to the floor above (risers ≤ 170 mm, tread 270 mm)
  const steps: Scene3["steps"] = [];
  const stairSolids: NonNullable<Scene3["stairSolids"]> = [];
  const acc: Acc3 = { props: [], ties: [], walers: [], pushPull: [], brackets: [], heads: [] };
  const FH = o.floorHeight;
  (o.stairs ?? []).forEach(([x0, y0, x1, y1], si) => {
    // the climb direction and the landing end as read from the drawing; else flights along the long side, landing at the far end
    const ori = o.stairOrient?.[si];
    const along = ori ? ori.along : x1 - x0 >= y1 - y0;
    const Lb = along ? x1 - x0 : y1 - y0, Wb = along ? y1 - y0 : x1 - x0;
    if (Lb < 1.5 || Wb < 1) return;
    // measured flights when the drawing gave them (risers, tread, width), else a typical dog-leg
    const g = (o.stairGeo ?? []).filter((x) => !x.assumed)[si];
    const per = g ? Math.max(2, g.risers) : Math.max(2, Math.ceil(FH / 2 / 0.17)), rise = g ? g.riser / 1000 : FH / 2 / per;
    // assumed stair (no flight lines on the plan): 300 treads, and the mid-landing takes the rest of the stairwell so
    // the flights always reach it (a short well shortens the treads, never shorter than a 900 landing)
    const landA = Math.max(0.9, Lb - per * 0.3), treadA = Math.min(0.3, (Lb - landA) / per);
    const land = g && ori ? Math.max(0.9, Lb - (Math.max(2, g.risers) - 1) * (g.tread / 1000)) : g && g.landingM2 > 0 ? Math.min(Lb / 2, Math.max(0.9, g.landingM2 / Math.max(0.9, Wb))) : landA;
    const tread = g ? Math.min(g.tread / 1000, (Lb - land) / Math.max(1, per - 1)) : treadA;
    const half = g ? Math.min(g.width / 1000, Wb / 2) : Wb / 2;
    const fl = g ? Math.max(1, Math.min(2, g.flights)) : 2;
    const flipU = ori ? !ori.landHigh : false;               // landing at the low end: the plan is mirrored along the climb
    // where the two flights lie across the stairwell: from their tread lines when the drawing gave them (so a flight
    // never runs into a wall of a stepped stairwell), else one at each side; the first flight on the "UP" arrow side
    const sp2 = (ori?.spans ?? []).map(([a, b]) => [Math.max(0, a), Math.min(Wb, b)] as [number, number]).filter(([a, b]) => b - a >= 0.6).sort((p1, p2) => p1[0] - p2[0]);
    const spanLo = sp2[0], spanHi = sp2.length > 1 ? sp2[sp2.length - 1] : undefined;
    const flipV = !!ori?.upHigh && !spanLo;                   // (with spans the sides are picked directly)
    const P = (u0: number, v0: number): [number, number] => { const u = flipU ? Lb - u0 : u0, v = flipV ? Wb - v0 : v0; return along ? [x0 + u, y0 + v] : [x0 + v, y0 + u]; };
    const f1 = ori?.upHigh && spanHi ? spanHi : spanLo, f2 = ori?.upHigh && spanHi ? spanLo : spanHi;
    const v1A = f1 ? f1[0] : 0, v1B = f1 ? f1[1] : half, v2A = f2 ? f2[0] : Math.max(half, Wb - half), v2B = f2 ? f2[1] : Wb;
    const box = (u: number, v: number, du: number, dv: number, yb: number, yt: number) => {
      const [cx, cz] = P(u + du / 2, v + dv / 2);
      steps.push({ c: [cx, (yb + yt) / 2, cz], s: along ? [du, yt - yb, dv] : [dv, yt - yb, du], rot: 0 });
    };
    const topOf = per * rise;                                 // height reached by one flight
    box(Lb - land, 0, land, Wb, topOf - 0.15, topOf);                                                           // mid landing
    // stair formwork: the sloping soffit panel under each flight, the riser panels, the landing soffit
    const Q = (u0: number, v0: number, u1: number, v1: number, y0: number, y1: number, k: Panel3Kind, c: string) => {
      const [ax, az] = P(u0, v0), [bx, bz] = P(u1, v0), [cx2, cz2] = P(u1, v1), [dx2, dz2] = P(u0, v1);
      panels.push({ p: [[ax, y0, az], [bx, y1, bz], [cx2, y1, cz2], [dx2, y0, dz2]], k, c, z: `ST${si + 1}` });
    };
    const waist = (g?.waist ?? 150) / 1000, run1 = (per - 1) * tread;
    const ST = `ST${si + 1}`;
    // the stair panels the layout chose (Mivan dog-tooth system): soffit panels 楼梯底板 across the flight
    // (200 | 400 … | filler | 200) × lengths along the slope, dog-tooth side panels 狗牙板 on both sides (the teeth
    // form the step ends), L-shaped step panels 踏步板 (riser + tread cover) on a closed stair or riser shutters on an
    // open one, C-channel 楼梯C槽 at the foot, stop panel 挡板 at the top, trapezoidal / triangular wall panels on the
    // wall side; props under all of it
    const sl = g ? (o.stairLay ?? []).filter((x) => !x.assumed)[si] : undefined;
    const acrW = sl ? (sl.across.filler && sl.across.panels.length > 1 ? [...sl.across.panels.slice(0, -1), sl.across.filler, sl.across.panels[sl.across.panels.length - 1]] : [...sl.across.panels, ...(sl.across.filler ? [sl.across.filler] : [])]) : [Math.round(half * 1000)];
    const closedSt = sl?.closed ?? true;
    const hyp = Math.hypot(rise, tread), cos = tread / hyp, k1 = rise / tread;
    const algL = sl ? sl.along : [Math.round((run1 / cos) * 1000)];
    const T = (a: [number, number, number], b: [number, number, number], c: [number, number, number], k: Panel3Kind, c2: string) => panels.push({ p: [a, b, c, c], k, c: c2, z: ST });
    // one flight: starts at u0 (plan), runs in direction ud, across v from vA to vB; `base` = floor level at its foot,
    // its soffit starts at y0 and rises; openV / wallV = the open (stairwell) side and the wall side
    const flight = (fi: number, u0: number, ud: number, vA: number, vB: number, base: number, y0: number, wallV: number | null) => {
      const at = (s: number, v: number, y: number): [number, number, number] => { const [x, z] = P(u0 + ud * s, v); return [x, y, z]; };
      const soff = (s: number) => y0 + s * k1, inner = (s: number) => base + s * k1;      // soffit line / line through the step inner corners
      const nSteps = per - 1, sEnd = nSteps * tread;
      // the concrete of the flight: waist slab under the steps + the steps themselves (one profile, extruded across)
      {
        const prof: [number, number][] = [[0, soff(0)], [0, base]];
        for (let k = 0; k < nSteps; k++) prof.push([k * tread, base + (k + 1) * rise], [(k + 1) * tread, base + (k + 1) * rise]);
        prof.push([sEnd, soff(sEnd)]);
        const [ox, oz] = P(u0, vA), [sx, sz] = P(u0 + ud, vA), [ex, ez] = P(u0, vB);
        stairSolids.push({ prof, o: [ox, oz], u: [sx - ox, sz - oz], ext: [ex - ox, ez - oz] });
      }
      const india = sl?.style === "india" && !!sl.rows?.length;
      const sideName = (sv: number) => (india ? (wallV != null && Math.abs(sv - wallV) < 1e-6 ? "SPGUN (wall side)" : "SPCOVER (open side)") : "dog-tooth side panel DT");
      const cH = Math.round((sl?.cheekH ?? 0) || (waist / cos + rise) * 1000);
      // soffit: Indian Mivan rows (450 D 700 deck panels between 150 SPCPP prop strips) or dog-tooth soffit panels
      const segs: { a: number; b: number; k: "D" | "CPP" | "SS"; L: number }[] = [];
      { let s0 = 0; for (const r of india ? sl!.rows! : algL.map((L) => ({ k: "SS" as const, w: L }))) { segs.push({ a: s0, b: s0 + r.w, k: r.k, L: r.w }); s0 += r.w; } }
      const cppS: number[] = [];
      for (const sg of segs) {
        const sa = (sg.a / 1000) * cos, sb = Math.min(sEnd, (sg.b / 1000) * cos);
        if (sb - sa < 0.005) continue;
        if (sg.k === "CPP") {
          panels.push({ p: [at(sa, vA, soff(sa) - 0.004), at(sb, vA, soff(sb) - 0.004), at(sb, vB, soff(sb) - 0.004), at(sa, vB, soff(sa) - 0.004)], k: "cpp", c: `${ST} flight ${fi} · prop strip 150 SPCPP ${Math.round((vB - vA) * 1000)}`, z: ST }); special++;
          cppS.push((sa + sb) / 2);
        } else {
          let v = vA;
          for (const w of acrW) {
            const v1 = Math.min(vB, v + w / 1000); if (v1 - v < 0.01) break;
            panels.push({ p: [at(sa, v, soff(sa)), at(sb, v, soff(sb)), at(sb, v1, soff(sb)), at(sa, v1, soff(sa))], k: "stair", c: india ? `${ST} flight ${fi} · soffit deck panel ${sg.L} D ${w}` : `${ST} flight ${fi} · soffit panel SS ${w} × ${sg.L}${w === 200 ? " (edge / anti-penetration)" : ""}`, z: ST }); special++;
            v = v1;
          }
        }
      }
      // serrated side panels on both sides: the sloping strip from the soffit up to the step corners …
      for (const sv of [vA, vB]) { const sb = sEnd; panels.push({ p: [at(0, sv, soff(0)), at(sb, sv, soff(sb)), at(sb, sv, inner(sb)), at(0, sv, inner(0))], k: "cheek", c: `${ST} flight ${fi} · ${sideName(sv)} ${cH} deep`, z: ST }); special++; }
      // … and its teeth: one triangle per step, the riser and tread edges of the step end
      for (let k = 0; k < nSteps; k++) for (const sv of [vA, vB]) T(at(k * tread, sv, base + k * rise), at(k * tread, sv, base + (k + 1) * rise), at((k + 1) * tread, sv, base + (k + 1) * rise), "cheek", `${ST} flight ${fi} · ${sideName(sv)} — tooth of step ${k + 1}`);
      // step panels: L-shaped (riser + tread cover, Ø20 vent holes every 2nd tread) on a closed stair, riser shutters on an open one
      for (let k = 0; k < nSteps; k++) {
        const y1 = base + (k + 1) * rise, sa = k * tread, sb = (k + 1) * tread;
        const stepName = india ? `${Math.round(tread * 1000)}+${Math.round(rise * 1000)} SPTR` : "L-step panel TS";
        panels.push({ p: [at(sa, vA, base + k * rise), at(sa, vB, base + k * rise), at(sa, vB, y1), at(sa, vA, y1)], k: "riser", c: closedSt ? `${ST} flight ${fi} · ${stepName} step ${k + 1} — riser leg ${Math.round(rise * 1000)}` : `${ST} flight ${fi} · riser shutter RS ${k + 1}`, z: ST });
        if (closedSt) panels.push({ p: [at(sa, vA, y1), at(sb, vA, y1), at(sb, vB, y1), at(sa, vB, y1)], k: "tread", c: `${ST} flight ${fi} · ${stepName} step ${k + 1} — tread cover ${Math.round(tread * 1000)}${k % 2 === 1 ? " · Ø20 vent holes" : ""}`, z: ST });
        // nosing corner angle 65 + 65 (SPTREC) joining the step panels
        if (closedSt && india) {
          panels.push({ p: [at(sa - 0.004, vA, y1 + 0.004), at(sa + 0.065, vA, y1 + 0.004), at(sa + 0.065, vB, y1 + 0.004), at(sa - 0.004, vB, y1 + 0.004)], k: "trec", c: `${ST} flight ${fi} · 65+65 SPTREC nosing angle, step ${k + 1}`, z: ST });
          panels.push({ p: [at(sa - 0.004, vA, y1 - 0.065), at(sa - 0.004, vB, y1 - 0.065), at(sa - 0.004, vB, y1 + 0.004), at(sa - 0.004, vA, y1 + 0.004)], k: "trec", c: `${ST} flight ${fi} · 65+65 SPTREC nosing angle, step ${k + 1}`, z: ST });
        }
        acc.brackets.push(at(sa, vA, y1), at(sa, vB, y1));
      }
      // top riser at the landing / floor above
      panels.push({ p: [at(sEnd, vA, base + nSteps * rise), at(sEnd, vB, base + nSteps * rise), at(sEnd, vB, base + per * rise), at(sEnd, vA, base + per * rise)], k: "riser", c: `${ST} flight ${fi} · riser shutter RS (top step)`, z: ST });
      // C-channel at the foot (closes the waist end against the slab) and stop panel at the top end of the waist
      if (soff(0) < base - 0.01) panels.push({ p: [at(0, vA, soff(0)), at(0, vB, soff(0)), at(0, vB, base), at(0, vA, base)], k: "cchan", c: `${ST} flight ${fi} · stair C-channel CC at the foot`, z: ST });
      panels.push({ p: [at(sEnd, vA, soff(sEnd)), at(sEnd, vB, soff(sEnd)), at(sEnd, vB, inner(sEnd)), at(sEnd, vA, inner(sEnd))], k: "stp", c: `${ST} flight ${fi} · stop panel STP (top of the flight)`, z: ST });
      // wall side: wall panels under the flight cut to the slope — triangular at the foot, trapezoidal 400 after it
      if (wallV != null) {
        const lo = base - (fi === 1 ? 0 : base);             // flight 2 wall panels stand on the floor below
        const sz = Math.max(0, (lo - y0) / k1);              // where the soffit leaves the floor
        const eps = wallV === vA ? -0.004 : 0.004;
        let s = sz;
        if (soff(s) <= lo + 0.02 && sEnd - s > 0.05) { const s1 = Math.min(sEnd, s + 0.4); T(at(s, wallV + eps, lo), at(s1, wallV + eps, lo), at(s1, wallV + eps, soff(s1)), "tz", `${ST} flight ${fi} · triangular wall panel ${india ? "SPW-TRI" : "TRI"}`); s = s1; }
        while (sEnd - s > 0.02) { const s1 = Math.min(sEnd, s + 0.4); panels.push({ p: [at(s, wallV + eps, lo), at(s1, wallV + eps, lo), at(s1, wallV + eps, soff(s1)), at(s, wallV + eps, soff(s))], k: "tz", c: `${ST} flight ${fi} · special wall panel ${india ? "SPW" : "TZ"} ${Math.round((s1 - s) * 1000)} (top cut to the slope)`, z: ST }); s = s1; }
      }
      // props under the soffit: under every prop strip (Indian rows) or rows every prop spacing along the flight;
      // lines every 1.2 m across (+ both edges)
      const sp = o.propSpacing ?? 1.2, nAl = Math.max(1, Math.ceil(run1 / sp)), nAc = Math.max(1, Math.ceil((vB - vA) / 1.2));
      const rowsU = india && cppS.length ? cppS : Array.from({ length: nAl + 1 }, (_, i) => Math.min(run1, 0.15 + (i * (run1 - 0.3)) / nAl));
      for (const du of rowsU) for (let j = 0; j <= nAc; j++) {
        const v = vA + 0.15 + (j * (vB - vA - 0.3)) / nAc;
        const [x, z] = P(u0 + ud * du, v), top = y0 + du * k1 - 0.005;
        if (top > 0.3) { acc.props.push([x, z, 0, top, 2]); acc.heads.push([x, top, z, 2]); }
      }
    };
    flight(1, 0, 1, v1A, v1B, 0, -waist, v1A < Wb - v1B ? v1A : v1B);
    // landing soffit: panels across the landing at its underside, props under it
    const ly = topOf - 0.15;
    {
      const lAcr = sl?.landing ? [...sl.landing.across.panels, ...(sl.landing.across.filler ? [sl.landing.across.filler] : [])] : [Math.round(land * 1000)];
      let u = Lb - land;
      for (const w of lAcr) {
        const u1 = Math.min(Lb, u + w / 1000); if (u1 - u < 0.01) break;
        Q(u, 0, u1, Wb, ly, ly, "lsoff", `${ST} landing soffit panel LS ${w} × ${Math.round(Wb * 1000)}`); special++;
        u = u1;
      }
      const nA = Math.max(1, Math.ceil(land / 1.2)), nB = Math.max(1, Math.ceil(Wb / 1.2));
      for (let i = 0; i <= nA; i++) for (let j = 0; j <= nB; j++) {
        const [x, z] = P(Lb - land + 0.15 + (i * (land - 0.3)) / nA, 0.15 + (j * (Wb - 0.3)) / nB);
        acc.props.push([x, z, 0, ly - 0.005, 2]); acc.heads.push([x, ly - 0.005, z, 2]);
      }
    }
    if (fl > 1) flight(2, Lb - land, -1, v2A, v2B, topOf, topOf - waist, v2A < Wb - v2B ? v2A : v2B);      // the other side; the gap between the flights stays open
  });
  // ---- accessories (the same rules as the parts list) ----
  // deck props: a prop with a drop head under every mid-beam end and along it at the prop spacing
  const sp = o.propSpacing ?? 1.2, seenP = new Set<string>(), KEEL_D = 0.1;
  const addProp = (x: number, z: number, top: number, kind: number, ang = 0) => { const k = `${Math.round(x * 20)}:${Math.round(z * 20)}:${kind}`; if (seenP.has(k)) return; seenP.add(k); acc.props.push([x, z, 0, top, kind]); acc.heads.push([x, top, z, kind, ang]); };
  // the keel (mid beam) runs wall to wall; its ends sit on the soffit corners and the prop heads are set in it at the
  // prop spacing — the props stand under the heads only (they stay when the keel and deck are struck: early striking)
  for (const zn of o.zones) for (const [a, b] of zn.mb) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]); if (L < 0.2) continue;
    const n = Math.max(1, Math.ceil((L - 0.3) / sp)), ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const ts = n === 1 ? [0.5] : Array.from({ length: n - 1 }, (_, i) => (i + 1) / n);
    for (const t of ts) addProp(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, H - KEEL_D, 0, ang);
  }
  // beam props: under every lintel beam over a wall gap, at the prop spacing (ends 150 mm in)
  {
    const d = Math.max(slab, o.beamDepthMm / 1000), h = d - slab;
    if (h > 0.01) for (const g of o.zoneGaps) {
      const L = Math.hypot(g.b[0] - g.a[0], g.b[1] - g.a[1]); if (L < 0.2) continue;
      const n = Math.max(1, Math.ceil((L - 0.3) / sp));
      for (let i = 0; i <= n; i++) { const t = L <= 0.5 ? 0.5 : (0.15 + (i * (L - 0.3)) / n) / L; addProp(g.a[0] + (g.b[0] - g.a[0]) * t, g.a[1] + (g.b[1] - g.a[1]) * t, H - h - 0.005, 1); if (L <= 0.5) break; }
    }
  }
  // beam props: under every beam bottom along its length
  for (const b3 of o.beams3 ?? []) {
    const d = Math.max(slab, b3.d / 1000), h = b3.top != null ? d : d - slab, T = b3.top ?? H; if (h <= 0.01 || b3.ring.length < 3) continue;
    const xs2 = b3.ring.map((q) => q[0]), ys2 = b3.ring.map((q) => q[1]);
    const x0 = minOf(xs2), x1 = maxOf(xs2), y0 = minOf(ys2), y1 = maxOf(ys2), along = x1 - x0 >= y1 - y0;
    const L = along ? x1 - x0 : y1 - y0, n = Math.max(1, Math.ceil(L / 1.2));
    for (let i = 0; i <= n; i++) { const t = 0.1 + (i * (L - 0.2)) / n; addProp(along ? x0 + t : (x0 + x1) / 2, along ? (y0 + y1) / 2 : y0 + t, T - h - 0.005, 1); }
  }
  // wall ties go THROUGH the wall: at the panel joints of one face, in rows up the wall, with their other end on the
  // opposite face (same position). Walers (2 rows) on both faces; push-pull props on one face of each wall.
  const tH = (o.tieH ?? 800) / 1000, tV = (o.tieV ?? 800) / 1000;
  for (const f of o.faces) {
    if (!f.geo || !(mpp > 0) || f.set === "column" || f.end) continue;      // a stop-end is pinned to the face panels, no ties of its own
    const { a: A, b: B, off } = f.geo;
    const dx = B[0] - A[0], dy = B[1] - A[1], Lp = Math.hypot(dx, dy); if (!Lp) continue;
    const ux = dx / Lp, uy = dy / Lp; let nx = -uy, ny = ux;
    const a: Pt = [A[0] * mpp + nx * (off * mpp), A[1] * mpp + ny * (off * mpp)], L = Lp * mpp;
    // the face looks away from its wall: the side where the wall is not
    const probe: Pt = [a[0] + ux * L / 2 + nx * 0.03, a[1] + uy * L / 2 + ny * 0.03];
    if (inRings(probe, o.zoneWalls)) { nx = -nx; ny = -ny; }
    const hF = Math.min(H, f.height / 1000);
    // one face of each wall carries the ties (the face looking +x, or +y when square to it); the other gets their far ends
    const pick = nx > 0.01 || (Math.abs(nx) <= 0.01 && ny > 0);
    if (f.ties ? f.ties.length : pick) {
      // wall thickness behind this face (probe into the wall, up to 600 mm)
      const mx = a[0] + ux * L / 2, my = a[1] + uy * L / 2;
      let thk = 0; for (let d = 0.02; d <= 0.6; d += 0.01) { if (!inRings([mx - nx * d, my - ny * d], o.zoneWalls)) break; thk = d; }
      if (thk < 0.05) thk = 0.2;
      const rows = Math.max(1, Math.floor(hF / tV));
      // tie positions along the wall: at the joints between the wall panels (ties pass through the panel edge ribs),
      // else at the tie spacing
      const pos: number[] = [];
      if (f.ties) pos.push(...f.ties.map((x) => x / 1000));
      else if (f.panels.length > 1) { let run = 0; for (let i = 0; i < f.panels.length - 1; i++) { run += f.panels[i] / 1000; pos.push(run); } if (f.filler) pos.push(run + f.panels[f.panels.length - 1] / 1000); }
      else { const nT = Math.max(1, Math.ceil(L / tH)); for (let i = 0; i < nT; i++) pos.push(((i + 0.5) * L) / nT); }
      for (const t of pos) {
        if (t > L - 0.03) continue;
        for (let j = 0; j < rows; j++) {
          const y = Math.min(hF - 0.2, 0.3 + j * tV), x = a[0] + ux * t, z = a[1] + uy * t;
          acc.ties.push([x, y, z, nx, ny, thk]);                                        // this face, with the wall thickness
          acc.ties.push([x - nx * thk, y, z - ny * thk, -nx, -ny]);                     // its far end on the opposite face
        }
      }
    }
    if (L >= 0.6) {
      const o2 = 0.09;
      for (const y of [0.6, Math.max(1.2, hF - 0.7)]) acc.walers.push([a[0] + nx * o2, y, a[1] + ny * o2, a[0] + ux * L + nx * o2, a[1] + uy * L + ny * o2]);
      if (o.pkWall) {
        // back-ribs and square tubes in rows at the heights of the rules, cut into pieces no longer than the stock length
        const cut = (hs: number[], max: number, off: number, out: Acc3["ribs"] & object) => {
          for (const hmm of hs) {
            const y = hmm / 1000; if (y >= hF) continue;
            const n = Math.max(1, Math.ceil(L / (max / 1000))), seg = L / n, gap = Math.min(o.pkWall!.ribGap / 1000, seg / 4);
            for (let i = 0; i < n; i++) { const t0 = i * seg + (i ? gap / 2 : 0), t1 = (i + 1) * seg - (i < n - 1 ? gap / 2 : 0); out.push([a[0] + ux * t0 + nx * off, y, a[1] + uy * t0 + ny * off, a[0] + ux * t1 + nx * off, a[1] + uy * t1 + ny * off]); }
          }
        };
        (acc.ribs ??= []); (acc.tubes ??= []);
        cut(o.pkWall.ribHeights, o.pkWall.ribMax, o2, acc.ribs); cut(o.pkWall.tubeHeights, o.pkWall.tubeMax, o2 + 0.05, acc.tubes);
      }
      if (pick) {
        const nP = Math.floor(L / 3);
        for (let i = 1; i <= nP; i++) { const t = (i * L) / (nP + 1), wx = a[0] + ux * t + nx * o2, wz = a[1] + uy * t + ny * o2; acc.pushPull.push([wx, Math.min(2.1, hF - 0.4), wz, wx + nx * 1.6, wz + ny * 1.6, 0]); }
      }
    }
  }
  const xs: number[] = [], ys: number[] = [];
  for (const poly of slabM) for (const [x, y] of poly[0]) { xs.push(x); ys.push(y); }
  for (const poly of walls) for (const [x, y] of poly[0]) { xs.push(x); ys.push(y); }
  const box: [number, number, number, number] = xs.length ? [minOf(xs), minOf(ys), maxOf(xs), maxOf(ys)] : [0, 0, 10, 10];
  // fitting check: every full wall panel must have a tie through it (ties go through the panel rails at the joints of one face and
  // end on the opposite face) — a panel with no tie end inside its area on its face is listed
  const fit: NonNullable<Scene3["fit"]> = [];
  {
    const T = acc.ties;
    for (const f of o.faces) {
      const fg = f.geo; if (!fg || !(mpp > 0) || f.set === "column" || f.end || !f.panels.length) continue;
      const { a: A, b: B, off } = fg; const dx = B[0] - A[0], dy = B[1] - A[1], Lp = Math.hypot(dx, dy); if (!Lp) continue;
      const ux = dx / Lp, uy = dy / Lp, nx = -uy, ny = ux;
      const a0: Pt = [A[0] * mpp + nx * off * mpp, A[1] * mpp + ny * off * mpp];
      const main = Math.min(o.stdHeight / 1000, f.height / 1000);
      let run = 0;
      for (const w of f.panels) {
        const t0 = run, t1 = run + w / 1000; run = t1;
        if (w < 300) continue;
        const ok = T.some((t) => { const rx = t[0] - a0[0], rz = t[2] - a0[1]; const along = rx * ux + rz * uy, dist = Math.abs(rx * nx + rz * ny); return dist <= 0.08 && along >= t0 - 0.04 && along <= t1 + 0.04 && t[1] >= 0 && t[1] <= main + 0.05; });
        if (!ok && fit.length < 150) fit.push({ id: `FIT-${fit.length + 1}`, text: `${f.code}: panel ${w} × ${o.stdHeight} has no wall tie through it`, at: [a0[0] + ux * (t0 + t1) / 2, a0[1] + uy * (t0 + t1) / 2], y: main / 2 });
      }
    }
  }
  // deck: every mid beam (keel) is carried by prop heads along it — a stretch of keel with no deck head within 700 mm is listed
  {
    const H0 = acc.heads.filter((h) => h[3] === 0); let miss = 0;
    for (const [m0, m1] of o.zones.flatMap((z) => z.mb)) {
      const L = Math.hypot(m1[0] - m0[0], m1[1] - m0[1]); if (L < 0.3) continue;
      const n = Math.max(1, Math.ceil(L / 1.2));
      for (let i = 0; i <= n; i++) {
        const t = i / n, x = m0[0] + (m1[0] - m0[0]) * t, z = m0[1] + (m1[1] - m0[1]) * t;
        if (H0.some((h) => Math.abs(h[0] - x) < 0.7 && Math.abs(h[2] - z) < 0.7 && Math.hypot(h[0] - x, h[2] - z) < 0.7)) continue;
        if (fit.length < 150) fit.push({ id: `FIT-${fit.length + 1}`, text: `deck mid beam (${Math.round(L * 1000)} mm long): no prop head within 700 mm of this point`, at: [x, z], y: H - 0.1 });
        miss++; break;
      }
    }
  }
  const r3 = (v: number) => Math.round(v * 1000) / 1000;
  for (const p of panels) p.p = p.p.map((v) => [r3(v[0]), r3(v[1]), r3(v[2])]) as Panel3["p"];
  return {
    H, slab, box, walls: strip(walls), slabPoly: strip(slabM),
    beams: o.zoneGaps.map((g) => ({ a: g.a, b: g.b, w: Math.max(0.1, g.thk), d: Math.max(slab, o.beamDepthMm / 1000) })),
    cols: (o.cols ?? []).filter((r) => r.length >= 3), beamSolids: (o.beams3 ?? []).filter((b) => b.ring.length >= 3).map((b) => ({ ring: b.ring, d: Math.max(slab, b.d / 1000), ...(b.top != null ? { top: b.top } : {}) })), steps, stairSolids,
    panels, mb: o.zones.flatMap((z) => z.mb), keel: { w: (o.midBeamMm ?? 150) / 1000, d: 0.1 }, zones: o.zones.map((z) => ({ code: z.code, at: zoneLabelAt(z) })),
    stats: { wall: wallN, deck: deckN, special },
    fit: fit.map((x) => ({ ...x, at: [r3(x.at[0]), r3(x.at[1])] as Pt, y: r3(x.y) })),
    acc: { props: acc.props.map((v) => v.map(r3) as Acc3["props"][number]), ties: acc.ties.map((v) => v.map((x) => (x === undefined ? x : r3(x))) as Acc3["ties"][number]), walers: acc.walers.map((v) => v.map(r3) as Acc3["walers"][number]), pushPull: acc.pushPull.map((v) => v.map(r3) as Acc3["pushPull"][number]), brackets: acc.brackets.map((v) => v.map(r3) as Acc3["brackets"][number]), heads: acc.heads.map((v) => v.map((x) => r3(x ?? 0)) as Acc3["heads"][number]), pins: pinList.map((v) => v.map(r3) as NonNullable<Acc3["pins"]>[number]), ...(acc.ribs ? { ribs: acc.ribs.map((v) => v.map(r3) as NonNullable<Acc3["ribs"]>[number]), tubes: (acc.tubes ?? []).map((v) => v.map(r3) as NonNullable<Acc3["tubes"]>[number]) } : {}) },
    arch: (o.arch ?? []).map((x) => ({ k: x.k, ...(x.a ? { a: [r3(x.a[0]), r3(x.a[1])] as Pt } : {}), ...(x.b ? { b: [r3(x.b[0]), r3(x.b[1])] as Pt } : {}), ...(x.ring ? { ring: x.ring.map((q) => [r3(q[0]), r3(q[1])] as Pt) } : {}) })),
    wallBits, glass: glass.map((g) => ({ ...g, p: g.p.map((v) => [r3(v[0]), r3(v[1]), r3(v[2])]) as [number, number, number][] })),
  };
}
