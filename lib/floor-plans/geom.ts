/**
 * Geometry helpers for reading RCC plans the way ACOFORM measures them:
 *  - wallUnion: wall outlines merged (overlapping / duplicated pieces counted once) → wall tops & face length
 *  - outlineFromWalls: outer boundary of the walls (gaps such as windows and doors closed) → slab outline
 *  - xMarkedBoxes: lift / duct cut-outs drawn as a box with an X
 * All inputs and outputs are in drawing units.
 */
import polygonClipping, { type MultiPolygon, type Polygon } from "polygon-clipping";
import { polyArea, polyLength, type Pt } from "./calc";
import { minOf, maxOf } from "@/lib/util/minmax";

export function wallUnion(polys: Pt[][], holes: Pt[][] = []): { area: number; perimeter: number; rings: Pt[][]; isHole?: boolean[] } {
  const input: Polygon[] = [];
  for (const p of polys) if (p.length >= 3 && Math.abs(polyArea(p)) > 0) input.push([[...p, p[0]] as [number, number][]]);
  if (!input.length) return { area: 0, perimeter: 0, rings: [] };
  let U: MultiPolygon = [];
  try {
    U = polygonClipping.union(input[0], ...input.slice(1));
  } catch {
    // a bad polygon: add them one by one, skipping the ones that fail
    for (const p of input) { try { U = polygonClipping.union(U.length ? U : p, p); } catch { /* skip */ } }
  }
  // loops drawn inside a wall outline (the inner face of a lift / stair core drawn as its own closed polyline) are
  // the space inside, not more wall
  if (holes.length) { try { U = polygonClipping.difference(U, ...holes.filter((h) => h.length >= 3).map((h) => [[...h, h[0]] as [number, number][]] as Polygon)); } catch { /* keep the union */ } }
  let area = 0, perimeter = 0; const rings: Pt[][] = []; const isHole: boolean[] = [];
  for (const poly of U) poly.forEach((ring, i) => {
    const r = ring.slice(0, -1) as Pt[]; const a = Math.abs(polyArea(r));
    area += i === 0 ? a : -a; perimeter += polyLength(r, true); rings.push(r); isHole.push(i > 0);   // holes: e.g. the shafts inside a lift core
  });
  return { area, perimeter, rings, isHole };
}

/** Is point p inside (or within tol of) any of the rings (even-odd per polygon set)? */
export function nearRings(p: Pt, rings: Pt[][], tol: number): boolean {
  let inside = false;
  const px = p[0], py = p[1], e = tol + 1e-9 * (Math.abs(px) + Math.abs(py) + 1);       // only edges whose box comes this near need the exact distance
  for (const r of rings) {
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const pi = r[i], pj = r[j], xi = pi[0], yi = pi[1], xj = pj[0], yj = pj[1];
      if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
      if ((xi < px - e && xj < px - e) || (xi > px + e && xj > px + e) || (yi < py - e && yj < py - e) || (yi > py + e && yj > py + e)) continue;
      const dx = xj - xi, dy = yj - yi, L2 = dx * dx + dy * dy;
      const t = L2 ? Math.max(0, Math.min(1, ((p[0] - xi) * dx + (p[1] - yi) * dy) / L2)) : 0;
      if (Math.hypot(p[0] - (xi + t * dx), p[1] - (yi + t * dy)) <= tol) return true;
    }
  }
  return inside;
}

/**
 * Outer outline of a plan from its walls: walls are rasterised, gaps up to 2 × closeR are closed, the outside is
 * flood-filled, and the boundary of everything else is traced. unit = drawing units per metre.
 */
export function outlineFromWalls(walls: { pts: Pt[]; closed: boolean }[], unit: number, closeR = 1.2): { area: number; loops: Pt[][] } {
  const pts = walls.flatMap((w) => w.pts);
  if (pts.length < 3) return { area: 0, loops: [] };
  const pad = (closeR + 0.5) * unit;
  const x0 = minOf(pts.map((p) => p[0])) - pad, y0 = minOf(pts.map((p) => p[1])) - pad;
  const x1 = maxOf(pts.map((p) => p[0])) + pad, y1 = maxOf(pts.map((p) => p[1])) + pad;
  let G = 0.025 * unit;                                             // 25 mm cells
  const maxCells = 4_000_000;
  if (((x1 - x0) / G) * ((y1 - y0) / G) > maxCells) G = Math.sqrt(((x1 - x0) * (y1 - y0)) / maxCells);
  const W = Math.ceil((x1 - x0) / G), H = Math.ceil((y1 - y0) / G), N = W * H;
  const g = new Uint8Array(N);
  const cell = (x: number, y: number) => { const i = Math.floor((x - x0) / G), j = Math.floor((y - y0) / G); if (i >= 0 && j >= 0 && i < W && j < H) g[j * W + i] = 1; };
  for (const w of walls) {
    const n = w.pts.length, segs = w.closed ? n : n - 1;
    for (let k = 0; k < segs; k++) {
      const a = w.pts[k], b = w.pts[(k + 1) % n];
      const st = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (G / 2)));
      for (let s = 0; s <= st; s++) cell(a[0] + ((b[0] - a[0]) * s) / st, a[1] + ((b[1] - a[1]) * s) / st);
    }
  }
  const r = Math.max(1, Math.round((closeR * unit) / G));
  const dilate = (src: Uint8Array): Uint8Array => {
    const tmp = new Uint8Array(N), out = new Uint8Array(N);
    for (let j = 0; j < H; j++) {
      let last = -1e9; for (let i = 0; i < W; i++) { if (src[j * W + i]) last = i; if (i - last <= r) tmp[j * W + i] = 1; }
      last = 1e9; for (let i = W - 1; i >= 0; i--) { if (src[j * W + i]) last = i; if (last - i <= r) tmp[j * W + i] = 1; }
    }
    for (let i = 0; i < W; i++) {
      let last = -1e9; for (let j = 0; j < H; j++) { if (tmp[j * W + i]) last = j; if (j - last <= r) out[j * W + i] = 1; }
      last = 1e9; for (let j = H - 1; j >= 0; j--) { if (tmp[j * W + i]) last = j; if (last - j <= r) out[j * W + i] = 1; }
    }
    return out;
  };
  const wall = dilate(g);
  const outside = new Uint8Array(N);
  const stack: number[] = [];
  for (let i = 0; i < W; i++) stack.push(i, (H - 1) * W + i);
  for (let j = 0; j < H; j++) stack.push(j * W, j * W + W - 1);
  while (stack.length) {
    const c = stack.pop()!; if (outside[c] || wall[c]) continue; outside[c] = 1;
    const i = c % W;
    if (i > 0) stack.push(c - 1); if (i < W - 1) stack.push(c + 1); if (c >= W) stack.push(c - W); if (c < N - W) stack.push(c + W);
  }
  const outGrown = dilate(outside);                                 // erode the closed shape back to the wall faces
  const inside = new Uint8Array(N); let count = 0;
  for (let c = 0; c < N; c++) if (!outGrown[c]) { inside[c] = 1; count++; }
  // trace boundary edges (cell sides between inside and not-inside), counter-clockwise around inside
  const next = new Map<number, number[]>();
  const key = (i: number, j: number) => j * (W + 1) + i;
  const addE = (a: number, b: number) => { (next.get(a) ?? next.set(a, []).get(a)!).push(b); };
  const isIn = (i: number, j: number) => i >= 0 && j >= 0 && i < W && j < H && inside[j * W + i] === 1;
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    if (!inside[j * W + i]) continue;
    if (!isIn(i, j - 1)) addE(key(i, j), key(i + 1, j));
    if (!isIn(i + 1, j)) addE(key(i + 1, j), key(i + 1, j + 1));
    if (!isIn(i, j + 1)) addE(key(i + 1, j + 1), key(i, j + 1));
    if (!isIn(i - 1, j)) addE(key(i, j + 1), key(i, j));
  }
  const loops: Pt[][] = [];
  for (const [start] of next) {
    while ((next.get(start)?.length ?? 0) > 0) {
      const loop: number[] = [start]; let cur = next.get(start)!.pop()!;
      for (let guard = 0; cur !== start && guard < 4 * N; guard++) { loop.push(cur); const nx = next.get(cur); if (!nx?.length) break; cur = nx.pop()!; }
      // simplify collinear, convert to drawing units
      const P = loop.map((k) => [x0 + (k % (W + 1)) * G, y0 + Math.floor(k / (W + 1)) * G] as Pt);
      const S: Pt[] = [];
      for (let i = 0; i < P.length; i++) {
        const a = P[(i - 1 + P.length) % P.length], b = P[i], c = P[(i + 1) % P.length];
        if ((b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]) !== 0) S.push(b);
      }
      if (S.length >= 3 && Math.abs(polyArea(S)) > 1 * unit * unit) loops.push(S);
    }
  }
  return { area: (count * G * G) / (unit * unit), loops };
}

/** Rectangles drawn as a box with an X: pairs of straight lines that are the two diagonals of the same box. */
/** tol: how far the two diagonals' boxes may differ; loose: hand-drawn crosses (diagonals that stop short of the
 *  corners or overrun them) — matched by centre and size within `loose`, the box is the union of both. */
/** A box with its X drawn in one stroke (one polyline: the four sides and both diagonals, all points on the corners) → the box. */
export function oneStrokeXBox(pts: Pt[], closed = false): Pt[] | null {
  if (pts.length < 6 || pts.length > 10) return null;
  const x0 = minOf(pts.map((q) => q[0])), y0 = minOf(pts.map((q) => q[1])), x1 = maxOf(pts.map((q) => q[0])), y1 = maxOf(pts.map((q) => q[1]));
  const W = x1 - x0, H = y1 - y0, tol = 0.03 * Math.min(W, H); if (!(W > 0) || !(H > 0)) return null;
  const at: number[] = [];                                  // corner of every point: bit 0 = right, bit 1 = top
  for (const [x, y] of pts) { const r = Math.abs(x - x1) <= tol, l = Math.abs(x - x0) <= tol, t = Math.abs(y - y1) <= tol, b = Math.abs(y - y0) <= tol; if ((!r && !l) || (!t && !b)) return null; at.push((r ? 1 : 0) + (t ? 2 : 0)); }
  if (closed) at.push(at[0]);
  const has = new Set<string>(); for (let i = 1; i < at.length; i++) has.add([at[i - 1], at[i]].sort().join(""));
  // both diagonals (corners 0–3 and 1–2) and at least two of the sides
  if (!has.has("03") || !has.has("12") || ["01", "02", "13", "23"].filter((k) => has.has(k)).length < 2) return null;
  return [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
}
/** The same for a cut-out that is not a plain box (L-shaped duct): a square-cornered loop that closes, then an X drawn
 *  between its own corners, all in one stroke → the loop. */
export function oneStrokeXLoop(pts: Pt[]): Pt[] | null {
  if (pts.length < 9 || pts.length > 16) return null;
  const W = maxOf(pts.map((q) => q[0])) - minOf(pts.map((q) => q[0])), H = maxOf(pts.map((q) => q[1])) - minOf(pts.map((q) => q[1])), tol = 0.03 * Math.min(W, H); if (!(tol > 0)) return null;
  const same = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= tol, skew = (a: Pt, b: Pt) => Math.abs(a[0] - b[0]) > tol && Math.abs(a[1] - b[1]) > tol;
  let n = 0; for (let i = 1; i < pts.length; i++) { if (skew(pts[i - 1], pts[i])) return null; if (i >= 4 && same(pts[i], pts[0])) { n = i; break; } }
  if (!n) return null;
  const loop = pts.slice(0, n), signs = new Set<number>();
  for (let i = n + 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i]; if (!loop.some((q) => same(q, b))) return null;
    if (skew(a, b) && Math.abs(a[0] - b[0]) >= 0.7 * W && Math.abs(a[1] - b[1]) >= 0.7 * H) signs.add(Math.sign((b[0] - a[0]) * (b[1] - a[1])));
  }
  return signs.size === 2 ? loop : null;
}
export function xMarkedBoxes(lines: { pts: Pt[]; closed: boolean }[], tol: number, loose = 0): Pt[][] {
  const segs = lines.filter((l) => !l.closed && l.pts.length === 2).map((l) => l.pts as [Pt, Pt]);
  const used = new Set<number>(); const out: Pt[][] = [];
  const bb = ([a, b]: [Pt, Pt]) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])];
  for (let i = 0; i < segs.length; i++) {
    if (used.has(i)) continue;
    const A = bb(segs[i]); if (A[2] - A[0] < tol * 10 || A[3] - A[1] < tol * 10) continue;
    for (let j = i + 1; j < segs.length; j++) {
      if (used.has(j)) continue;
      const B = bb(segs[j]);
      const near = A.every((v, k) => Math.abs(v - B[k]) <= tol) || (loose > 0 && Math.abs(A[0] + A[2] - B[0] - B[2]) / 2 <= 2 * loose && Math.abs(A[1] + A[3] - B[1] - B[3]) / 2 <= 2 * loose
        && Math.abs((A[2] - A[0]) - (B[2] - B[0])) <= Math.max(2 * loose, 0.25 * (A[2] - A[0])) && Math.abs((A[3] - A[1]) - (B[3] - B[1])) <= Math.max(2 * loose, 0.25 * (A[3] - A[1])));
      if (near) {
        const s1 = (segs[i][1][0] - segs[i][0][0]) * (segs[i][1][1] - segs[i][0][1]), s2 = (segs[j][1][0] - segs[j][0][0]) * (segs[j][1][1] - segs[j][0][1]);
        if (Math.sign(s1) !== Math.sign(s2)) {
          const U = [Math.min(A[0], B[0]), Math.min(A[1], B[1]), Math.max(A[2], B[2]), Math.max(A[3], B[3])];
          used.add(i); used.add(j); out.push([[U[0], U[1]], [U[2], U[1]], [U[2], U[3]], [U[0], U[3]]]); break;
        }
      }
    }
  }
  return out;
}

/**
 * Openings in wall lines (doors, windows, passages): two wall ends that face each other in line, with the same
 * thickness, 0.45–3.6 m apart. In aluminium formwork each one gets a beam / lintel over it up to the slab.
 * rings: merged wall outlines (drawing units); unitToM: metres per drawing unit.
 */
export function wallGaps(rings: Pt[][], unitToM: number, maxSide = 0): { span: number; thk: number; a: Pt; b: Pt }[] {
  type Cap = { c: Pt; n: Pt; t: number; used: boolean };
  const caps: Cap[] = [];
  for (const r of rings) {
    let sa = 0; for (let i = 0; i < r.length; i++) { const [x1, y1] = r[i], [x2, y2] = r[(i + 1) % r.length]; sa += x1 * y2 - x2 * y1; }
    const ccw = sa > 0;
    for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length];
      const dx = q[0] - p[0], dy = q[1] - p[1], L = Math.hypot(dx, dy), Lm = L * unitToM;
      if (Lm < 0.075 || Lm > 0.35) continue;
      const n: Pt = ccw ? [dy / L, -dx / L] : [-dy / L, dx / L];   // outward normal
      // an end cap: both neighbouring edges run away from it (roughly along -n)
      const pp = r[(i - 1 + r.length) % r.length], qq = r[(i + 2) % r.length];
      const e1 = [pp[0] - p[0], pp[1] - p[1]], e2 = [qq[0] - q[0], qq[1] - q[1]];
      const l1 = Math.hypot(e1[0], e1[1]), l2 = Math.hypot(e2[0], e2[1]);
      if (!l1 || !l2) continue;
      if ((e1[0] * n[0] + e1[1] * n[1]) / l1 > -0.9 || (e2[0] * n[0] + e2[1] * n[1]) / l2 > -0.9) continue;
      caps.push({ c: [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2], n, t: Lm, used: false });
    }
  }
  const out: { span: number; thk: number; a: Pt; b: Pt }[] = [];
  const cands: { i: number; j: number; d: number }[] = [];
  for (let i = 0; i < caps.length; i++) for (let j = i + 1; j < caps.length; j++) {
    const A = caps[i], B = caps[j];
    if (A.n[0] * B.n[0] + A.n[1] * B.n[1] > -0.98 || Math.abs(A.t - B.t) > 0.03) continue;
    const d: Pt = [B.c[0] - A.c[0], B.c[1] - A.c[1]];
    const along = (d[0] * A.n[0] + d[1] * A.n[1]) * unitToM, lat = Math.abs(d[0] * A.n[1] - d[1] * A.n[0]) * unitToM;
    if (along < 0.45 || along > 3.6 || lat > 0.05) continue;
    cands.push({ i, j, d: along });
  }
  cands.sort((x, y) => x.d - y.d);
  for (const k of cands) {
    const A = caps[k.i], B = caps[k.j];
    if (A.used || B.used) continue;
    A.used = B.used = true;
    out.push({ span: k.d, thk: (A.t + B.t) / 2, a: A.c, b: B.c });
  }
  // a wall end facing the side of another wall (door next to a cross wall): nearest hit straight ahead, ≤ maxSide
  if (maxSide > 0) for (const A of caps) {
    if (A.used) continue;
    let best = Infinity; let hit: Pt | null = null;
    for (const r of rings) for (let i = 0; i < r.length; i++) {
      const p = r[i], q = r[(i + 1) % r.length];
      const ex = q[0] - p[0], ey = q[1] - p[1];
      const den = A.n[0] * ey - A.n[1] * ex; if (Math.abs(den) < 1e-9) continue;
      const wx = p[0] - A.c[0], wy = p[1] - A.c[1];
      const tRay = (wx * ey - wy * ex) / den, u = (wx * A.n[1] - wy * A.n[0]) / den;
      if (u < 0 || u > 1 || tRay <= 1e-6) continue;
      const along = tRay * unitToM;
      if (along < best) { best = along; hit = [A.c[0] + A.n[0] * tRay, A.c[1] + A.n[1] * tRay]; }
    }
    if (hit && best >= 0.45 && best <= maxSide) { A.used = true; out.push({ span: best, thk: A.t, a: A.c, b: hit }); }
  }
  return out;
}

/**
 * Spaces named on the drawing (SHAFT, DUCT…): the free space around each label, bounded by the walls, found by a
 * flood fill on a 25 mm grid. Gaps in the walls up to 2 × close m are bridged (the fill runs on walls grown by
 * `close`, then grows back). Spaces that do not close within maxM2 are skipped. Areas in m², boxes in drawing units.
 */
export function labelledSpaces(rings: Pt[][], loose: Pt[][], points: Pt[], unitToM: number, maxM2 = 8, close = 0.3): { area: number; box: [number, number, number, number]; perimeter: number }[] {
  const C = 0.025, G = C / unitToM, k = Math.max(0, Math.round(close / C));
  const R = (Math.sqrt(maxM2) * 1.6) / unitToM + k * G;
  const out: { area: number; box: [number, number, number, number]; perimeter: number }[] = [];
  const done: [number, number, number, number][] = [];
  for (const P of points) {
    if (done.some((b) => P[0] >= b[0] && P[0] <= b[2] && P[1] >= b[1] && P[1] <= b[3])) continue;
    const x0 = P[0] - R, y0 = P[1] - R, W = Math.ceil((2 * R) / G), H = W;
    const g = new Uint8Array(W * H);
    const x1 = x0 + W * G, y1 = y0 + H * G;
    const mark = (a: Pt, b: Pt) => {
      if ((a[0] < x0 - G && b[0] < x0 - G) || (a[0] > x1 + G && b[0] > x1 + G) || (a[1] < y0 - G && b[1] < y0 - G) || (a[1] > y1 + G && b[1] > y1 + G)) return;   // outside this window
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]); const st = Math.max(1, Math.ceil(L / (G / 2)));
      for (let s = 0; s <= st; s++) { const i = Math.floor((a[0] + ((b[0] - a[0]) * s) / st - x0) / G), j = Math.floor((a[1] + ((b[1] - a[1]) * s) / st - y0) / G); if (i >= 0 && j >= 0 && i < W && j < H) g[j * W + i] = 1; }
    };
    for (const r of rings) for (let i = 0; i < r.length; i++) mark(r[i], r[(i + 1) % r.length]);
    for (const l of loose) for (let i = 1; i < l.length; i++) mark(l[i - 1], l[i]);
    // grow walls by k cells (square), so gaps up to 2k cells are closed
    const grown = new Uint8Array(W * H);
    if (k > 0) {
      const tmp = new Uint8Array(W * H);
      for (let j = 0; j < H; j++) { let last = -1e9; for (let i = 0; i < W; i++) { if (g[j * W + i]) last = i; if (i - last <= k) tmp[j * W + i] = 1; } last = 1e9; for (let i = W - 1; i >= 0; i--) { if (g[j * W + i]) last = i; if (last - i <= k) tmp[j * W + i] = 1; } }
      for (let i = 0; i < W; i++) { let last = -1e9; for (let j = 0; j < H; j++) { if (tmp[j * W + i]) last = j; if (j - last <= k) grown[j * W + i] = 1; } last = 1e9; for (let j = H - 1; j >= 0; j--) { if (tmp[j * W + i]) last = j; if (last - j <= k) grown[j * W + i] = 1; } }
    } else grown.set(g);
    let si = Math.floor((P[0] - x0) / G), sj = Math.floor((P[1] - y0) / G);
    if (grown[sj * W + si]) {                                   // label sits on a grown wall: try a little up / right (text base point)
      let found = false;
      for (let d = 1; d <= 3 * k + 20 && !found; d++) for (const [di, dj] of [[d, d], [0, d], [d, 0], [-d, d], [d, -d]]) { const a = si + di, b = sj + dj; if (a > 0 && b > 0 && a < W - 1 && b < H - 1 && !grown[b * W + a]) { si = a; sj = b; found = true; break; } }
      if (!found) continue;
    }
    const limit = maxM2 / (C * C);
    const seen = new Uint8Array(W * H); const st = [sj * W + si]; seen[st[0]] = 1;
    let n = 0, open = false;
    while (st.length) {
      const c = st.pop()!; n++;
      if (n > limit) { open = true; break; }
      const i = c % W, j = (c - i) / W;
      if (i === 0 || j === 0 || i === W - 1 || j === H - 1) { open = true; break; }
      for (const d of [c - 1, c + 1, c - W, c + W]) if (!grown[d] && !seen[d]) { seen[d] = 1; st.push(d); }
    }
    if (open) continue;
    // grow the filled space back by k cells (not into the drawn walls)
    // (ring by ring outwards, only from the cells added last)
    const reg = seen; let front: number[] = [];
    for (let c = 0; c < W * H; c++) if (seen[c]) front.push(c);
    for (let s = 0; s < k && front.length; s++) {
      const next: number[] = [];
      for (const q of front) for (const c of [q - 1, q + 1, q - W, q + W]) if (c >= W && c < W * H - W && !reg[c] && !g[c]) { reg[c] = 1; next.push(c); }
      front = next;
    }
    let cnt = 0, i0 = W, j0 = H, i1 = 0, j1 = 0;
    for (let c = 0; c < W * H; c++) if (reg[c]) { cnt++; const i = c % W, j = (c - i) / W; if (i < i0) i0 = i; if (i > i1) i1 = i; if (j < j0) j0 = j; if (j > j1) j1 = j; }
    const bw = (i1 - i0 + 1) * C, bh = (j1 - j0 + 1) * C;
    const area = cnt * C * C + (bw + bh) * C;                 // + half a cell along each wall line
    if (area < 0.3) continue;
    const box: [number, number, number, number] = [x0 + i0 * G, y0 + j0 * G, x0 + (i1 + 1) * G, y0 + (j1 + 1) * G];
    done.push(box);
    out.push({ area, box, perimeter: 2 * (bw + bh) });
  }
  return out;
}

/**
 * Walls drawn as loose lines (Revit / ArchiCAD exports: every wall face a separate LINE, nothing closed):
 * a wall is two parallel lines a wall thickness apart (minMm–maxMm). Each overlapping stretch of such a pair
 * becomes a thin rectangle; merged with wallUnion they give the wall outlines, so wall faces, wall tops and the
 * openings between wall ends (beams over doors / windows) are measured as for closed outlines. Door ticks,
 * window lines and other single lines without a partner are left out. Returns rectangles + length by thickness.
 */
export function pairedWallStrips(lines: Pt[][], unitToM: number, minMm = 75, maxMm = 300): { strips: Pt[][]; byThk: Record<number, number>; glazing: number } {
  type S = { a: Pt; b: Pt; L: number; ux: number; uy: number; bb: number[] };
  const u = unitToM, segs: S[] = [];
  for (const l of lines) for (let i = 1; i < l.length; i++) {
    const a = l[i - 1], b = l[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L * u < 0.1) continue;
    segs.push({ a, b, L, ux: (b[0] - a[0]) / L, uy: (b[1] - a[1]) / L, bb: [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])] });
  }
  const strips: Pt[][] = []; const byThk: Record<number, number> = {}; let glazing = 0;
  if (!segs.length) return { strips, byThk, glazing };
  // 1 m grid on the segment boxes (grown by the largest thickness) → candidate partners
  const C = 1 / u, pad = maxMm / 1000 / u, grid = new Map<string, number[]>();
  segs.forEach((s, i) => {
    for (let gx = Math.floor(s.bb[0] / C); gx <= Math.floor(s.bb[2] / C); gx++) for (let gy = Math.floor(s.bb[1] / C); gy <= Math.floor(s.bb[3] / C); gy++) {
      const k = `${gx},${gy}`; (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
    }
  });
  const lo = minMm / 1000 / u, hi = maxMm / 1000 / u, minOv = 0.1 / u;
  const near = (s: S, f: (j: number) => void) => {
    const seen = new Set<number>();
    for (let gx = Math.floor((s.bb[0] - pad) / C); gx <= Math.floor((s.bb[2] + pad) / C); gx++) for (let gy = Math.floor((s.bb[1] - pad) / C); gy <= Math.floor((s.bb[3] + pad) / C); gy++)
      for (const j of grid.get(`${gx},${gy}`) ?? []) if (!seen.has(j)) { seen.add(j); f(j); }
  };
  // finish / tile / skirting lines drawn just inside a wall face (≤ 40 mm off, mostly alongside a longer line):
  // left out, or they would pair with the far face as a second, wrong thickness
  const drop = new Uint8Array(segs.length), dupTol = 0.04 / u;
  segs.forEach((s, i) => near(s, (j) => {
    if (drop[i] || j === i || drop[j]) return;
    const t = segs[j];
    if (t.L < s.L || (t.L === s.L && j > i) || Math.abs(s.ux * t.uy - s.uy * t.ux) > 0.02) return;
    const d = Math.abs((s.a[0] - t.a[0]) * -t.uy + (s.a[1] - t.a[1]) * t.ux); if (d > dupTol) return;
    const p0 = (s.a[0] - t.a[0]) * t.ux + (s.a[1] - t.a[1]) * t.uy, p1 = (s.b[0] - t.a[0]) * t.ux + (s.b[1] - t.a[1]) * t.uy;
    if (Math.min(t.L, Math.max(p0, p1)) - Math.max(0, Math.min(p0, p1)) >= 0.7 * s.L) drop[i] = 1;
  }));
  // window walls / glazed façades drawn on the wall layer: a run of pieces whose two lines both stop at the same
  // place with a small gap (a mullion, 40–300 mm) and no wall crossing there. Real walls only break where another
  // wall crosses or at an opening. These pieces are not concrete.
  const tolL = 0.01 / u;
  const collinearNext = (s: S, at: number, dir: 1 | -1) => {      // a piece on the same line starting 40–300 mm on
    let best = Infinity;
    near(s, (j) => {
      const c = segs[j]; if (c === s || drop[j] || Math.abs(s.ux * c.uy - s.uy * c.ux) > 0.02) return;
      if (Math.abs((c.a[0] - s.a[0]) * -s.uy + (c.a[1] - s.a[1]) * s.ux) > tolL) return;
      const q0 = (c.a[0] - s.a[0]) * s.ux + (c.a[1] - s.a[1]) * s.uy, q1 = (c.b[0] - s.a[0]) * s.ux + (c.b[1] - s.a[1]) * s.uy;
      const g = dir > 0 ? Math.min(q0, q1) - at : at - Math.max(q0, q1);
      if (g >= 0.04 / u && g <= 0.3 / u) best = Math.min(best, g);
    });
    return best;
  };
  const crossed = (s: S, at: number, dir: 1 | -1, g: number, d: number) => {   // a wall line crossing the gap
    const ad = Math.abs(d); let hit = false;
    near(s, (j) => {
      if (hit) return;
      const c = segs[j]; if (Math.abs(s.ux * c.uy - s.uy * c.ux) <= 0.02 || c.L < 1.5 * ad) return;
      for (let k = 0; k <= 8 && !hit; k++) {
        const x = c.a[0] + ((c.b[0] - c.a[0]) * k) / 8, y = c.a[1] + ((c.b[1] - c.a[1]) * k) / 8;
        const al = (x - s.a[0]) * s.ux + (y - s.a[1]) * s.uy, ac = ((x - s.a[0]) * -s.uy + (y - s.a[1]) * s.ux) * Math.sign(d);
        const a0 = dir > 0 ? at - tolL : at - g - tolL, a1 = dir > 0 ? at + g + tolL : at + tolL;
        if (al >= a0 && al <= a1 && ac >= -tolL && ac <= ad + tolL) hit = true;
      }
      // a long line crossing the band between two sample points
      if (!hit) {
        const p0 = (c.a[0] - s.a[0]) * s.ux + (c.a[1] - s.a[1]) * s.uy, p1 = (c.b[0] - s.a[0]) * s.ux + (c.b[1] - s.a[1]) * s.uy;
        const n0 = ((c.a[0] - s.a[0]) * -s.uy + (c.a[1] - s.a[1]) * s.ux) * Math.sign(d), n1 = ((c.b[0] - s.a[0]) * -s.uy + (c.b[1] - s.a[1]) * s.ux) * Math.sign(d);
        if ((n0 - ad / 2) * (n1 - ad / 2) < 0) { const tt = (ad / 2 - n0) / (n1 - n0), al = p0 + (p1 - p0) * tt; const a0 = dir > 0 ? at : at - g, a1 = dir > 0 ? at + g : at; if (al >= a0 - tolL && al <= a1 + tolL) hit = true; }
      }
    });
    return hit;
  };
  const mullionEnd = (s: S, t: S, at: number, dir: 1 | -1, d: number) => {
    // both lines stop here
    const sEnd = dir > 0 ? Math.abs(at - s.L) <= tolL : Math.abs(at) <= tolL;
    const tp0 = (t.a[0] - s.a[0]) * s.ux + (t.a[1] - s.a[1]) * s.uy, tp1 = (t.b[0] - s.a[0]) * s.ux + (t.b[1] - s.a[1]) * s.uy;
    const tEnd = Math.abs((dir > 0 ? Math.max(tp0, tp1) : Math.min(tp0, tp1)) - at) <= tolL * 2;
    if (!sEnd || !tEnd) return false;
    const g = collinearNext(s, at, dir); if (!Number.isFinite(g)) return false;
    const gt = collinearNext(t, dir > 0 ? Math.max(tp0, tp1) : Math.min(tp0, tp1), (Math.sign(t.ux * s.ux + t.uy * s.uy) * dir) as 1 | -1);
    if (!Number.isFinite(gt)) { /* partner continues differently: not a mullion */ }
    if (!Number.isFinite(gt) || Math.abs(gt - g) > 0.03 / u) return false;
    return !crossed(s, at, dir, g, d);
  };
  segs.forEach((s, i) => {
    if (drop[i] || s.L * u < 0.2) return;
    const seen = new Set<number>();
    for (let gx = Math.floor((s.bb[0] - pad) / C); gx <= Math.floor((s.bb[2] + pad) / C); gx++) for (let gy = Math.floor((s.bb[1] - pad) / C); gy <= Math.floor((s.bb[3] + pad) / C); gy++) {
      for (const j of grid.get(`${gx},${gy}`) ?? []) {
        if (j <= i || seen.has(j) || drop[j]) continue; seen.add(j);
        const t = segs[j];
        if (Math.abs(s.ux * t.uy - s.uy * t.ux) > 0.02) continue;                     // parallel
        const d = (t.a[0] - s.a[0]) * -s.uy + (t.a[1] - s.a[1]) * s.ux;              // offset (signed)
        const ad = Math.abs(d); if (ad < lo || ad > hi) continue;
        const p0 = (t.a[0] - s.a[0]) * s.ux + (t.a[1] - s.a[1]) * s.uy, p1 = (t.b[0] - s.a[0]) * s.ux + (t.b[1] - s.a[1]) * s.uy;
        let o0 = Math.max(0, Math.min(p0, p1)), o1 = Math.min(s.L, Math.max(p0, p1));
        if (o1 - o0 < minOv) continue;
        if (mullionEnd(s, t, o0, -1, d) || mullionEnd(s, t, o1, 1, d)) { glazing += (o1 - o0) * u; continue; }
        // at an L / T corner the outer face runs on past the inner one by about the thickness: the strip runs on too,
        // so the corner square is filled (at a door / window jamb both lines stop together: nothing changes)
        o0 = Math.max(Math.min(0, p0, p1), o0 - ad * 1.05); o1 = Math.min(Math.max(s.L, p0, p1), o1 + ad * 1.05);
        const nx = -s.uy * d, ny = s.ux * d;
        const A: Pt = [s.a[0] + s.ux * o0, s.a[1] + s.uy * o0], B: Pt = [s.a[0] + s.ux * o1, s.a[1] + s.uy * o1];
        strips.push([A, B, [B[0] + nx, B[1] + ny], [A[0] + nx, A[1] + ny]]);
        const k = Math.round((ad * u * 1000) / 25) * 25; byThk[k] = (byThk[k] ?? 0) + (o1 - o0) * u;
      }
    }
  });
  return { strips, byThk, glazing };
}
