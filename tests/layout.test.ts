/** Self-check of the wall layout rules. Run: npx tsx tests/layout.test.ts */
import assert from "node:assert/strict";
import { layoutFloor, type Face } from "@/lib/design-engine/floor-panels";
import { PRESETS } from "@/lib/design-engine/layout-rules";
import { facePieces } from "@/lib/design-engine/wall-faces";
import { designCheck } from "@/lib/design-engine/design-check";
import type { Pt } from "@/lib/floor-plans/calc";

const near = (a: number, b: number, e = 0.02) => assert.ok(Math.abs(a - b) <= e, `${a} should be ${b}`);
const cat = [600, 500, 450, 400, 350, 300, 250, 200, 150, 100].map((w) => ({ id: "", panel_code: `WP-${w}-2400`, panel_category: "wall_panel", width_mm: w, height_mm: 2400, weight_kg: 1, area_sqm: w * 0.0024 }))
  .concat([{ id: "", panel_code: "IC-100-2400", panel_category: "internal_corner", width_mm: 100, height_mm: 2400, weight_kg: 11.4, area_sqm: 0.24 }]);
const opt = (sys: keyof typeof PRESETS, over = {}) => { const R = { ...PRESETS[sys].rules, ...over }; return { stdHeight: 2400, kgPerM2: 20, propSpacing: 1.2, deckLen: 1200, soffitArea: 0, slabMm: 150, tieH: 800, tieV: 800, rules: R }; };
const area = (r: ReturnType<typeof layoutFloor>, g: string[]) => r.bom.filter((b) => g.includes(b.group)).reduce((a, b) => a + b.area, 0);
const W = ["wall", "wall-top", "filler", "corner"];

// 1 · a closed 3 × 4 m room: panels + corner pieces = the concrete they form, nothing twice
for (const sys of ["acoform", "tierod"] as const) {
  const faces: Face[] = [3000, 4000, 3000, 4000].map((length, i) => ({ code: `F${i + 1}`, length, height: 2400, ic0: true, ic1: true }));
  near(area(layoutFloor(faces, [], [], 4, cat, opt(sys)), W), 14 * 2.4);
}
// 2 · the soffit-corner leg comes off the wall height and is formed by the soffit corner
{
  const faces: Face[] = [{ code: "F1", length: 3600, height: 2850 }];
  const r = layoutFloor(faces, [], [], 0, cat, { ...opt("tierod"), soffitArea: 10, clearH: 2850 });
  const f = r.faces[0]; assert.equal(f.sc, 125); assert.equal(f.height, 2725); assert.equal(f.top, 325);
  assert.equal(f.top + 2400 + f.sc!, 2850);
}
// 3 · beam side = depth − slab − corner leg (900 deep, slab 125, leg 125 → 650, as in the SpeedPlan demo)
{
  const r = layoutFloor([], [], [{ code: "B", length: 1200, b: 200, d: 900, sides: 2, bottom: true }], 0, cat, { ...opt("tierod", { beamCapLeg: 125 }), slabMm: 125, soffitArea: 10 });
  assert.ok(r.bom.some((b) => b.code === "BS-650-1200"));
}
// 4 · the two faces of a 150 wall: same joints, ties once per wall, at the joints
{
  const px = 0.01, g = (x0: number, x1: number, y: number): { a: Pt; b: Pt; off: number } => ({ a: [x0 * px, y * px], b: [x1 * px, y * px], off: 0 });
  const faces: Face[] = [
    { code: "in", length: 3140, height: 2400, geo: g(150, 3290, 150), n: [0, 1], ic0: true, ic1: true },
    { code: "out", length: 3440, height: 2400, geo: g(3440, 0, 0), n: [0, -1] },          // drawn the other way round
  ];
  const r = layoutFloor(faces, [], [], 2, cat, opt("acoform"));
  const [a, b] = r.faces;
  const joints = (f: typeof a, rev: boolean) => { const p = facePieces(f), out: number[] = []; let x = 0; for (const q of p.slice(0, -1)) { x += q.w; out.push(rev ? 3440 - x : 250 + x); } return out; };
  const ja = joints(a, false), jb = joints(b, true);
  for (const j of ja) assert.ok(jb.some((k) => Math.abs(k - j) <= 1), `joint ${j} has no partner in ${jb.join()}`);
  assert.equal(facePieces(b).reduce((s, p) => s + p.w, 0), 3440);
  assert.equal(a.ties!.length, ja.length); assert.equal(b.ties!.length, 0);
}
// 5 · the height check: a face laid too low is reported in red
{
  const f = { code: "F1", length: 1200, height: 2400, panels: [600, 600], filler: 0, top: 0, sc: 100 };
  const c = designCheck({ faces: [f], mpp: 0, walls: [], gaps: [], zones: [], specs: [], H: 2850, stdHeight: 2400, deckCount: 0, slabCount: 1 });
  assert.ok(c.issues.some((i) => i.kind === "face-height" && i.sev === "error"));
}
console.log("layout rules: all checks passed");
