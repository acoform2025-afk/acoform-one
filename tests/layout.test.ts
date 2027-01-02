/** Self-check of the wall layout rules. Run: npx tsx tests/layout.test.ts */
import { civilRules, trimBeamsAtWalls } from "@/lib/floor-plans/civil-rules";
import { outlineBoxes, paintOrder } from "../lib/pdf/floor-solids";
import { confirmKey, confirmState, twinCheck } from "../lib/floor-plans/confirm";
import { beamEndsInAir, ringRects } from "../lib/floor-plans/dxf";
import { emptyTakeoff, type DxfAuto, type Takeoff } from "../lib/floor-plans/calc";
import assert from "node:assert/strict";
import { layoutFloor, type Face } from "@/lib/design-engine/floor-panels";
import { PRESETS } from "@/lib/design-engine/layout-rules";
import { facePieces } from "@/lib/design-engine/wall-faces";
import { designCheck } from "@/lib/design-engine/design-check";
import { applyDetails } from "@/lib/design-engine/details";
import { offGridPanels, deckHoleGaps } from "@/lib/design-engine/hole-match";
import { sectionTypes } from "@/lib/design-engine/sections";
import { wallPanelNumbers } from "@/lib/floor-plans/zones";
import { codesInTexts, compareLists } from "@/lib/floor-plans/compare-drawing";
import { cleanFlats } from "@/lib/floor-plans/flats";
import { isGroupOfPlans, isShellTitle, typicalPart } from "@/lib/floor-plans/dxf";
import { oneStrokeXBox, oneStrokeXLoop } from "@/lib/floor-plans/geom";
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
// 6 · sunk room, slab dropping too: strip + shorter top piece, same height, panels level with the other side
{
  const g = (y: number, rev = false): { a: Pt; b: Pt; off: number } => (rev ? { a: [12, y], b: [0, y], off: 0 } : { a: [0, y], b: [12, y], off: 0 });
  const mk = (flat: boolean) => layoutFloor([
    { code: "wet", length: 1200, height: 2850, geo: g(1.5), n: [0, 1], drop: { mm: 150, from: 0, to: 1200 } },
    { code: "dry", length: 1200, height: 2850, geo: g(0, true), n: [0, -1] }], [], [], 0, cat, { ...opt("acoform"), clearH: 2850, sunkFlat: flat });
  const a = mk(false), w = a.faces.find((f) => f.code === "wet")!;
  assert.equal(w.top, 300); assert.ok(w.drop?.within); assert.equal(a.bom.find((b) => b.code === "WB-600-150")?.qty, 2);
  const s = sectionTypes({ faces: a.faces, beams: [], floorMm: 3000, slabMm: 150 });
  assert.equal(s.walls.length, 1); assert.equal(s.walls[0].thk, 150); assert.ok(s.walls[0].left.ok && s.walls[0].right!.ok);
  const b = mk(true), v = b.faces.find((f) => f.code === "wet")!;
  assert.equal(v.top, 450); assert.ok(sectionTypes({ faces: b.faces, beams: [], floorMm: 3000, slabMm: 150 }).walls[0].left.ok);
  // 7 · a sleeve goes through both panels at the same place, whichever way the face runs
  const plain = mk(false), d = applyDetails(plain, [{ id: "1", kind: "sleeve", on: "dry", x: 200, z: 1000, size: 50 }]);
  assert.deepEqual(d.done[0].panels, ["dry-01", "wet-02"]);                               // 200 from the left in the dry room = 1000 from the left in the wet room
  assert.ok(d.result.bom.some((x) => x.code === "WP-600-2400/S50@200.1000")); assert.ok(d.result.bom.some((x) => x.code === "WP-600-2400/S50@400.1000"));
  near(d.result.bom.reduce((x, y) => x + y.area, 0), plain.bom.reduce((x, y) => x + y.area, 0), 1e-6);
  const nos = wallPanelNumbers(d.result.faces, 2400, (q) => `WP-${q}-2400`);
  for (const r of d.result.bom.filter((x) => /^W[A-Z]?-\d/.test(x.code))) assert.equal(nos.filter((x) => x.code === r.code).length, r.qty, r.code);
  // the same face read from right to left
  const f = { ...plain.faces.find((x) => x.code === "dry")!, flip: true, opp: [] };
  const e = applyDetails({ ...plain, faces: [f] }, [{ id: "1", kind: "sleeve", on: "dry", x: 200, z: 1000, size: 50 }]);
  assert.deepEqual(e.done[0].panels, ["dry-02"]); assert.ok(e.result.bom.some((x) => x.code === "WP-600-2400/S50@200.1000"));
}
// 8 · pin holes: a 230 in the middle pushes the panels behind it off the grid, at the end it does not
{
  const f = (panels: number[]) => ({ code: "F", length: 0, height: 2400, panels, filler: 0, top: 0 });
  assert.equal(offGridPanels(f([600, 230, 600, 230, 600])).length, 3); assert.equal(offGridPanels(f([600, 450, 230])).length, 0); assert.equal(offGridPanels(f([230, 450, 600])).length, 1);
  const p = (no: string, x: number, y: number) => ({ no, code: "", x0: x, y0: y, x1: x + 1.2, y1: y + 0.6, w: 600, L: 1200 });
  assert.equal(deckHoleGaps([p("a", 0, 0), p("b", 0.3, 0.6)]).length, 0); assert.equal(deckHoleGaps([p("a", 0, 0), p("b", 0.33, 0.6)]).length, 1);
}
// 9 · drawing against list
{
  const t = (text: string, y: number, x = 0) => ({ text, x, y, h: 5 });
  const found = codesInTexts([t("WP-600-2400 x 12 nos", 0), t("DP 500 x 1200", 100), t("QTY: 7", 100, 60), t("SCB-100x175-1800", 200), t("SCB-100x175-1800", 300), t("F12-03", 400), t("30-12-2026", 500)]);
  const c = compareLists([{ code: "WP-600-2400", w: 600, h: 2400, qty: 12 }, { code: "DP-500-1200", w: 500, h: 1200, qty: 8 }, { code: "SCB-100x175-1800", w: 275, h: 1800, qty: 2 }, { code: "BB-200-900", w: 200, h: 900, qty: 1 }], found);
  assert.equal(c.same, 2); assert.deepEqual(c.rows.filter((r) => r.status !== "same").map((r) => `${r.code} ${r.list} ${r.drawing}`), ["DP-500-1200 8 7", "BB-200-900 1 0"]);
  assert.deepEqual(cleanFlats("101, 102", "M12 = 102, M3 M4=101, M5=999"), { names: ["101", "102"], moves: { M12: "102", M3: "101", M4: "101" } });
}
// 10 · choosing the plan: a box round two plans is not one floor; the formwork's own shell plan comes first
{
  assert.ok(isGroupOfPlans([0, 0, 60, 120], [[2, 2, 56, 50], [3, 65, 58, 112]])); assert.ok(!isGroupOfPlans([0, 0, 60, 60], [[2, 2, 56, 56]])); assert.ok(!isGroupOfPlans([0, 0, 60, 120], [[2, 2, 56, 50], [0, 60, 8, 68]]));
  assert.ok(isShellTitle("TOWER-A TYPICAL FLOOR SHELL PLAN")); assert.ok(!isShellTitle("PRJ-126 TOWER A SHELL PLAN AND CHECKLIST#1")); assert.ok(!isShellTitle("TYPICAL SHELL PLAN DETAIL"));
  const pick = typicalPart([{ kind: "plan", title: "STR. LAYOUT AT 2ND TO 14TH FLOOR", count: 900, w: 50, h: 50 }, { kind: "plan", title: "TOWER-A TYPICAL FLOOR SHELL PLAN", count: 60, w: 60, h: 54 }]);
  assert.equal(pick?.title, "TOWER-A TYPICAL FLOOR SHELL PLAN");
}
// 11 · a cut-out drawn in one stroke (box + X)
{
  const x: Pt[] = [[0, 0], [2, 2], [2, 0], [0, 2], [0, 0], [2, 0], [2, 2], [0, 2]];
  assert.deepEqual(oneStrokeXBox(x), [[0, 0], [2, 0], [2, 2], [0, 2]]);
  const L: [number, number][] = [[2, 2], [0, 2], [0, 0], [1.8, 0], [1.8, 0.8], [2, 0.8], [2, 2]];                             // L-shaped duct, its X in the same stroke
  assert.deepEqual(oneStrokeXLoop([...L, [0, 0], [1.8, 0], [0, 2]]), L.slice(0, 6));
  assert.equal(oneStrokeXLoop([...L, [0, 0], [1.8, 0], [1.8, 0.8]]), null);                              // one diagonal only
  assert.equal(oneStrokeXBox([[0, 0], [2, 0], [2, 2], [0, 2], [0, 0], [1, 1], [2, 2]]), null);          // a point inside
  assert.equal(oneStrokeXBox([[0, 0], [2, 0], [2, 2], [0, 2], [0, 0], [2, 2]]), null);                  // one diagonal only
}
/* 12. confirm drawing: lapses when a confirmed input changes; twin towers are matched by name and size; chajja strips */
{
  const t = { ...emptyTakeoff(), metersPerPx: 0.1, params: { ...emptyTakeoff().params, floorHeight: 3.15, slabMm: 125 }, dxf: { units: "mm", layerRoles: { W: "walls", X: "ignore" }, wallsDrawn: "faces", region: [0, 0, 600, 530] } } as Takeoff;
  assert.equal(confirmState(t), "no");
  const ok = { ...t, confirmed: { at: "2027-01-02", key: confirmKey(t) } };
  assert.equal(confirmState(ok), "yes");
  assert.equal(confirmState({ ...ok, params: { ...ok.params, slabMm: 150 } }), "changed");
  assert.equal(confirmState({ ...ok, dxf: { ...ok.dxf!, layerRoles: { W: "ignore", X: "ignore" } } }), "changed");
  const twin = (area: number, region: number[], name = "PRJ TOWER-B") => twinCheck({ id: "a", name: "PRJ TOWER-A", t, totals: { contact_area: 4000, wall_area: 1350 } }, [{ id: "b", name, totals: { contact_area: area, wall_area: 1350 }, takeoff: { ...t, dxf: { ...t.dxf!, region } } }]);
  assert.equal(twin(4010, [0, 0, 530, 600]).length, 1);                                                  // turned by 90°: still the twin
  assert.ok(twin(4010, [0, 0, 530, 600])[0].diffPct < 1 && twin(3900, [0, 0, 600, 530])[0].diffPct > 1);
  assert.equal(twin(4010, [0, 0, 300, 200])[0].sameSize, false);                                         // same name, other size: wrong drawing picked
  assert.equal(twin(4010, [0, 0, 600, 530], "PRJ TOWER-A 21ST FLOOR").length, 0);
  assert.deepEqual(ringRects([[0, 0], [3000, 0], [3000, 500], [500, 500], [500, 2000], [0, 2000]], 0.001), [[500, 3000], [500, 1500]]);   // L-shaped chajja
}

/* 13. beams: an end that touches nothing is reported; the 3D picture covers what is behind */
{
  const beam: Pt[] = [[0, 0], [3000, 0], [3000, 300], [0, 300]], wall = (x: number): Pt[] => [[x, -500], [x + 300, -500], [x + 300, 800], [x, 800]];
  const base = { beamRings: [beam], columnRings: [] } as unknown as DxfAuto;
  assert.equal(beamEndsInAir({ ...base, wallRings: [wall(-300), wall(3000)] }, 0.001).length, 0);
  assert.deepEqual(beamEndsInAir({ ...base, wallRings: [wall(-300)] }, 0.001), [[3000, 150]]);
  const corner: Pt[] = [[2700, 300], [3000, 300], [3000, 3000], [2700, 3000]];                        // corner joint: one beam ends on the side of the other
  assert.equal(beamEndsInAir({ ...base, beamRings: [beam, corner], wallRings: [wall(-300), [[2500, 3000], [3200, 3000], [3200, 3300], [2500, 3300]]] }, 0.001).length, 0);
  const c: [string, string, string, string] = ["", "", "", ""], box = (x: number, y: number, z0: number, z1: number) => outlineBoxes([[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]], z0, z1, c)[0];
  assert.deepEqual(paintOrder([box(2, 2, 0, 3), box(0, 0, 1, 2)]), [1, 0]);                            // the wall in front is painted after the chajja behind it
  assert.deepEqual(paintOrder([box(0, 0, 1.2, 2), box(0, 0, 0, 1)]), [1, 0]);                            // the upper one last
  assert.equal(outlineBoxes([[0, 0], [3, 0], [3, 1], [1, 1], [1, 3], [0, 3]], 0, 1, c).length, 3);      // L shape keeps its shape
}

/* 14. building rules: beams stop at the wall face; readings that cannot be right are reported */
{
  const R = (x0: number, y0: number, x1: number, y1: number): Pt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  const a = { wallRings: [R(0, 0, 300, 3000), R(5000, 0, 5300, 3000)], columnRings: [], beamRings: [R(0, 1000, 5000, 1300), R(50, 2000, 250, 2300), R(300, 2000, 5000, 2300)], beamRingDepth: [600, 450, 150] } as unknown as DxfAuto;
  trimBeamsAtWalls(a, 0.001);
  assert.deepEqual(a.beamRingDepth, [600, 150]);                                                         // the stub inside the wall is gone, its depth with it
  assert.equal(Math.min(...a.beamRings![0].map((q) => q[0])), 300);
  const bad = (x: DxfAuto, fl = 3000) => civilRules(x, 0.001, fl, 125).filter((r) => r.sev !== "ok").map((r) => r.id);
  assert.deepEqual(bad(a), ["depth"]);                                                                   // 4.7 m on 150 deep
  assert.deepEqual(bad({ ...a, beamRingDepth: [600, 450], openingLoops: [R(1000, 500, 3000, 2500)] }), ["hole"]);
  const st = (treads: number, width: number) => ({ stairsMeasured: [{ box: [0, 0, 3000, 5000], flights: [0, 1].map(() => ({ width, treads, tread: 300 })) }] }) as unknown as DxfAuto;
  assert.deepEqual(bad(st(9, 1500), 3150), []);
  assert.deepEqual(bad(st(5, 1500), 3150), ["stair"]);
  assert.deepEqual(bad(st(9, 700), 3150), ["stair"]);
}

console.log("layout rules: all checks passed");
