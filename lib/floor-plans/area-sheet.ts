/**
 * Turns a take-off result into the rows of ACOFORM's "tentative area calculation" sheet
 * (1 slab − wall tops − ducts · 2 walls · 3 beams · 4 staircase · 5 columns …).
 */
import type { DxfAuto, Pt, Takeoff, Totals } from "./calc";
import type { SheetGeo, SheetSection } from "@/lib/pdf/area-sheet-document";
import { minOf, maxOf } from "@/lib/util/minmax";

const f2 = (v: number) => (Math.round(v * 100) / 100).toString();
const f3 = (v: number) => (Math.round(v * 1000) / 1000).toString();
const m3 = (mm: number) => (mm / 1000).toString();

export function sheetSections(t: Takeoff, totals: Totals, auto: DxfAuto | null): SheetSection[] {
  const it = totals.items;
  const sum = (pred: (i: Totals["items"][number]) => boolean) => it.filter(pred).reduce((s, i) => s + i.area, 0);
  const H = Math.round((t.params.floorHeight || 0) * 1000), tS = Math.round(t.params.slabMm || 0);
  const out: SheetSection[] = [];
  let no = 0;

  // 1 slab
  const slab = sum((i) => i.group === "slab");
  const duct = -sum((i) => i.group === "deduct" && i.code !== "WT" && i.code !== "CT");
  const wt = totals.wall_top_area, ct = -sum((i) => i.code === "CT");
  const edge = totals.slab_edge;
  const ded = [wt, duct, ct].filter((x, k) => k < 2 || x > 0);
  const lines = [`SLAB AREA = ${f2(slab)}`, `WALL TOP AREA= ${f2(wt)}`, ...(ct > 0 ? [`COLUMN TOP AREA= ${f2(ct)}`] : []), `DUCT AREA= ${f2(duct)}`];
  if (edge > 0) lines.push(`SLAB & DUCT EDGES = ${f2(edge)}`);
  out.push({
    no: ++no, key: "slab", title: "CONCRETE AREA FOR SLAB", heading: "SLAB", lines,
    total: `TOTAL SLAB AREA =${f2(slab)}-(${ded.map(f2).join("+")})${edge > 0 ? `+${f2(edge)}` : ""} =${f2(totals.slab_soffit + edge)}Sqm`,
    value: totals.slab_soffit + edge, figure: f2(slab), panes: ["slab", "duct", "walltop"],
  });

  // 2 walls (upstands / balcony parapets are listed on their own below)
  const ups = it.filter((i) => i.group === "wall" && /^U\d/.test(i.code));
  const upA = ups.reduce((s, i) => s + i.area, 0);
  const wallA = totals.wall_area - upA;
  const faces = totals.wall_length * 2;
  const plain = faces * (H - tS) / 1000;
  const wl = [`FLOOR HEIGHT = ${H}`, `SLAB THICKNESS = ${tS}`, `WALL LENGTH = ${f2(faces)}`];
  const doors = wallA - plain;
  if (Math.abs(doors) > 0.01) wl.push(`OPENINGS (net: doors / windows, reveals, sills) = ${f2(doors)}`);
  out.push({
    no: ++no, key: "wall", title: "CONCRETE AREA FOR WALL", heading: "WALL LENGTH", lines: wl,
    total: `TOTAL WALL AREA =${f2(faces)} X (${m3(H)} - ${m3(tS)})${Math.abs(doors) > 0.01 ? ` ${doors > 0 ? "+" : "-"} ${f2(Math.abs(doors))}` : ""} = ${f3(wallA)}Sqm`,
    value: wallA, figure: f2(faces), panes: ["walls"],
  });
  if (ups.length) {
    out.push({
      no: ++no, key: "upstand", title: "CONCRETE AREA FOR UPSTAND", heading: "UPSTAND / PARAPET",
      lines: ups.slice(0, 6).map((u) => `${u.label.replace(/ \(railing on the drawing\)/, "")}: ${u.calc.replace(/ \(parapet height\)/, "")}`),
      total: `TOTAL UPSTAND AREA = ${f2(upA)}Sqm`, value: upA, figure: f2(upA), panes: ["none"],
    });
  }

  // 3 beams
  if (totals.beam_area > 0) {
    const beams = it.filter((i) => i.group === "beam");
    const D = Number(t.params.beamDepthMm) || 600;
    const entered = t.params.beamLenM != null && String(t.params.beamLenM) !== "" ? Number(t.params.beamLenM) : null;
    const autoOnly = entered != null || (beams.length === 1 && /auto/.test(beams[0].label) && !!auto?.gapSpan);
    const L = entered ?? (autoOnly ? 2 * (auto!.gapSpan ?? 0) : 0);
    out.push({
      no: ++no, key: "beam", title: "CONCRETE AREA FOR BEAM", heading: "BEAM LENGTH",
      lines: autoOnly ? [`SLAB THICKNESS = ${tS}`, `BEAM DEPTH = ${D}`, `BEAM LENGTH = ${f2(L)}`, ...(entered == null ? [`(both sides of ${auto!.gapCount} openings)`] : [])] : [`SLAB THICKNESS = ${tS}`, ...beams.slice(0, 6).map((b) => `${b.code}: ${b.calc}`)],
      total: autoOnly ? `TOTAL BEAM AREA = ${f2(L)}X (${m3(D)} - ${m3(tS)}) = ${f2(totals.beam_area)}Sqm` : `TOTAL BEAM AREA = ${f2(totals.beam_area)}Sqm`,
      value: totals.beam_area, figure: autoOnly ? f2(L) : f2(totals.beam_area), panes: ["beams"],
    });
  }

  // 4 staircase / other lump sums
  const extras = it.filter((i) => i.group === "extra");
  if (extras.length) {
    const v = extras.reduce((s, i) => s + i.area, 0);
    out.push({
      no: ++no, key: "stair", title: "CONCRETE AREA FOR STAIRCASE", heading: "STAIRCASE",
      lines: extras.slice(0, 6).map((e) => `${e.code} =${f2(e.area)}${/allowance|lump/.test(e.label + e.calc) ? "" : ` (${e.calc})`}`),
      total: `TOTAL STAIRCASE AREA = ${f2(v)}`, value: v, figure: f2(v), panes: ["stairs"],
    });
  }

  // 5 columns
  if (totals.column_area > 0) {
    out.push({
      no: ++no, key: "col", title: "CONCRETE AREA FOR COLUMN", heading: "COLUMNS",
      lines: [`COLUMNS = ${totals.column_count} nos`, ...totals.column_sizes.slice(0, 5).map((c) => `${c.qty} × ${c.size}`), `HEIGHT = ${m3(H)} - ${m3(tS)}`],
      total: `TOTAL COLUMN AREA = ${f2(totals.column_area)}Sqm`, value: totals.column_area, figure: `${totals.column_count} nos`, panes: ["columns"],
    });
  }
  // lofts / ledges
  const loft = it.filter((i) => i.group === "loft");
  if (loft.length) {
    const v = loft.reduce((s, i) => s + i.area, 0);
    out.push({ no: ++no, key: "loft", title: "CONCRETE AREA FOR LOFT / LEDGE", heading: "LOFT", lines: loft.slice(0, 6).map((l) => `${l.code}: ${l.calc}`), total: `TOTAL LOFT AREA = ${f2(v)}Sqm`, value: v, figure: f2(v), panes: ["none"] });
  }
  return out;
}

/** The flights of every staircase as the 3D picture draws them: read from the tread lines, else a dog-leg stair in the box. */
function stairs3(auto: DxfAuto): NonNullable<SheetGeo["stairs3"]> {
  type M = { run?: "x" | "y"; landPt?: Pt; upPt?: Pt; flights: { width: number; treads: number; tread: number; span?: [number, number] }[] };
  return (auto.stairBoxes ?? []).map((box, i) => {
    const m = (auto.stairsMeasured as M[] | undefined)?.[i], run = m?.run ?? (box[2] - box[0] >= box[3] - box[1] ? "x" : "y");
    const a0 = run === "x" ? box[1] : box[0], a1 = run === "x" ? box[3] : box[2], mid = (a0 + a1) / 2;
    const lm = run === "x" ? (box[0] + box[2]) / 2 : (box[1] + box[3]) / 2;
    const spans = (m?.flights ?? []).map((f) => f.span).filter((v): v is [number, number] => !!v && Math.abs(v[1] - v[0]) > 0).map((v): [number, number] => [Math.min(...v), Math.max(...v)]).sort((p, q) => p[0] - q[0]);
    const f = m?.flights[0], up = m?.upPt ? (run === "x" ? m.upPt[1] : m.upPt[0]) : null;
    return { box, run, landHigh: m?.landPt ? (run === "x" ? m.landPt[0] : m.landPt[1]) > lm : true, ...(up != null && up >= a0 && up <= a1 ? { upHigh: up > mid } : {}),
      spans: spans.length ? spans : [[a0, a0 + 0.47 * (a1 - a0)], [a1 - 0.47 * (a1 - a0), a1]], steps: f?.treads ?? 9, goingM: f ? (f.treads * f.tread) / 1000 : 0 };
  });
}

/** Geometry for the sheet's small drawings (drawing units), from the automatic DXF quantities. */
export function sheetGeo(auto: DxfAuto | null): SheetGeo | null {
  // a shear-wall building has walls; a column-and-beam frame may have almost none — its columns and beams are the drawing
  if (!auto || !(auto.wallRings?.length || auto.wallLoose?.length || auto.columnRings?.length || auto.beamRings?.length)) return null;
  const all: Pt[] = [...(auto.wallRings ?? []).flat(), ...(auto.wallLoose ?? []).flat(), ...(auto.slabLoops ?? []).flat(), ...(auto.columnRings ?? []).flat(), ...(auto.beamRings ?? []).flat()];
  if (!all.length) return null;
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  return {
    box: [minOf(xs), minOf(ys), maxOf(xs), maxOf(ys)],
    walls: [...(auto.wallRings ?? []), ...(auto.wallOpenRings ?? [])], wallLines: auto.wallLoose ?? [],
    slab: auto.slabLoops ?? [], ducts: auto.openingLoops ?? [],
    gaps: (auto.gaps ?? []).map((g) => [g.a, g.b] as [Pt, Pt]),
    stairs: auto.stairBoxes ?? [], columns: auto.columnRings ?? [], stairs3: stairs3(auto),
    chajjas: (auto.chajja ?? []).flatMap((c) => (c.rings ?? []).map((ring) => ({ ring, lvl: c.lvl, thk: c.thk || 150 }))),
    parapets: auto.parapetRings ?? [], edgeBeams: auto.edgeBeams ?? [],
    beams: auto.beamRings ?? [], beamDepths: auto.beamRingDepth ?? [], beamLvls: auto.beamRingLvl,
  };
}

/** 3D / coloured-plan geometry of a HAND-TRACED plan (picture / PDF): walls as thick strips, slab, columns, stair box,
 *  door / window gaps. Units are the plan picture's pixels (y flipped up, like a drawing); unitToM = metersPerPx. */
export function sheetGeoFromShapes(t: Takeoff): SheetGeo | null {
  const mpp = Number(t.metersPerPx); if (!(mpp > 0) || !Array.isArray(t.shapes) || !t.shapes.length) return null;
  const fl = (p: Pt): Pt => [p[0], -p[1]];
  const defT = Number(t.params?.wallThkMm) || 150;
  const strip = (a: Pt, b: Pt, thkMm: number): Pt[] => {
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy); if (!L) return [];
    const h = (thkMm / 1000 / mpp) / 2, nx = (-dy / L) * h, ny = (dx / L) * h;
    const q: Pt[] = [[a[0] + nx, a[1] + ny], [b[0] + nx, b[1] + ny], [b[0] - nx, b[1] - ny], [a[0] - nx, a[1] - ny]];
    return q.map(fl);
  };
  const walls: Pt[][] = [], parapets: Pt[][] = [], slab: Pt[][] = [], ducts: Pt[][] = [], columns: Pt[][] = [], gaps: [Pt, Pt][] = [];
  const stairs: [number, number, number, number][] = [];
  for (const s of t.shapes) {
    if (s.kind === "wall" && s.pts.length >= 2) {
      const r = strip(s.pts[0], s.pts[s.pts.length - 1], s.t ?? defT);
      if (r.length) (s.h && s.h < 1500 ? parapets : walls).push(r);
    } else if (s.kind === "slab" && s.pts.length >= 3) slab.push(s.pts.map(fl));
    else if (s.kind === "opening" && s.pts.length >= 3) {
      if (/stair/i.test(s.label ?? "")) { const xs = s.pts.map((q) => q[0]), ys = s.pts.map((q) => -q[1]); stairs.push([minOf(xs), minOf(ys), maxOf(xs), maxOf(ys)]); }
      else ducts.push(s.pts.map(fl));
    } else if (s.kind === "column" && s.pts.length >= 3) columns.push(s.pts.map(fl));
    else if ((s.kind === "door" || s.kind === "window") && s.pts.length >= 2) gaps.push([fl(s.pts[0]), fl(s.pts[s.pts.length - 1])]);
  }
  const all = [...walls, ...parapets, ...slab, ...columns].flat();
  if (!all.length) return null;
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  return { box: [minOf(xs), minOf(ys), maxOf(xs), maxOf(ys)], walls, wallLines: [], slab, ducts, gaps, stairs, columns, parapets, edgeBeams: [], beams: [], beamDepths: [] };
}
