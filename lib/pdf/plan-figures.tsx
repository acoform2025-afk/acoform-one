/**
 * Vector drawings for the quotation PDF, built from the measured drawing:
 *  • PlanFigure   — the floor plan with every measured element in its own colour (walls, slab, ducts, beams over
 *                   openings, edge beams, balcony parapets, columns, stairs) + legend
 *  • IsoFigure    — isometric view of the concrete walls / parapets / columns / beams of the typical floor (what the
 *                   formwork forms), drawn from the same outlines
 *  • SectionFigure — a typical wall–slab–beam–parapet section with the formed faces marked and the plan's own
 *                   heights written on it
 * All are react-pdf <Svg>, so they print sharp at any size.
 */
import { G, Line, Path, Polygon, Rect, Svg, Text as SvgText } from "@react-pdf/renderer";
import type { Pt } from "@/lib/floor-plans/calc";
import type { SheetGeo } from "./area-sheet-document";
import { floorSolids, paintOrder } from "./floor-solids";
import { minOf, maxOf } from "@/lib/util/minmax";

export const FIG = {
  wall: { fill: "#c7d2fe", stroke: "#3730a3", label: "Concrete walls (both faces formed)" },
  parapet: { fill: "#e9d5ff", stroke: "#7e22ce", label: "Balcony parapets (upstand)" },
  slab: { fill: "#f0fdf4", stroke: "#15803d", label: "Slab outline (deck)" },
  duct: { fill: "#fee2e2", stroke: "#b91c1c", label: "Ducts / openings (deducted)" },
  gap: { stroke: "#ea580c", label: "Beams over doors / windows" },
  edge: { stroke: "#0e7490", label: "Edge beams (balcony / slab edge)" },
  column: { fill: "#fde68a", stroke: "#b45309", label: "Columns" },
  stair: { fill: "#e5e7eb", stroke: "#6b7280", label: "Staircases" },
};

const path = (r: Pt[], tx: (p: Pt) => [number, number], closed = true) => r.map((p, i) => { const [x, y] = tx(p); return `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`; }).join(" ") + (closed ? " Z" : "");

/** Fit the drawing box into w × h (points), y flipped (drawing y up → page y down). */
function fitter(box: [number, number, number, number], w: number, h: number, pad = 6) {
  const bw = Math.max(1, box[2] - box[0]), bh = Math.max(1, box[3] - box[1]);
  const k = Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh);
  const ox = pad + ((w - 2 * pad) - bw * k) / 2, oy = pad + ((h - 2 * pad) - bh * k) / 2;
  return { k, tx: (p: Pt): [number, number] => [ox + (p[0] - box[0]) * k, oy + (box[3] - p[1]) * k] };
}

export function PlanFigure({ geo, w, h, legend = true }: { geo: SheetGeo; w: number; h: number; legend?: boolean }) {
  const legendH = legend ? 30 : 0;
  const { k, tx } = fitter(geo.box, w, h - legendH);
  const sw = Math.max(0.3, Math.min(1.2, k * 60));
  const items = [
    geo.slab.length ? FIG.slab : null, geo.walls.length || geo.wallLines.length ? FIG.wall : null, geo.parapets?.length ? FIG.parapet : null,
    geo.ducts.length ? FIG.duct : null, geo.gaps.length ? FIG.gap : null, geo.edgeBeams?.length ? FIG.edge : null, geo.columns.length ? FIG.column : null, geo.stairs.length ? FIG.stair : null,
  ].filter(Boolean) as { fill?: string; stroke: string; label: string }[];
  return (
    <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {geo.slab.map((r, i) => <Path key={`s${i}`} d={path(r, tx)} fill={FIG.slab.fill} stroke={FIG.slab.stroke} strokeWidth={sw} />)}
      {geo.walls.map((r, i) => <Path key={`w${i}`} d={path(r, tx)} fill={FIG.wall.fill} stroke={FIG.wall.stroke} strokeWidth={sw * 0.6} />)}
      {geo.wallLines.map((r, i) => <Path key={`l${i}`} d={path(r, tx, false)} stroke={FIG.wall.stroke} strokeWidth={sw * 0.6} fill="none" />)}
      {(geo.parapets ?? []).map((r, i) => <Path key={`p${i}`} d={path(r, tx)} fill={FIG.parapet.fill} stroke={FIG.parapet.stroke} strokeWidth={sw * 0.6} />)}
      {geo.columns.map((r, i) => <Path key={`c${i}`} d={path(r, tx)} fill={FIG.column.fill} stroke={FIG.column.stroke} strokeWidth={sw * 0.6} />)}
      {geo.ducts.map((r, i) => <Path key={`d${i}`} d={path(r, tx)} fill={FIG.duct.fill} stroke={FIG.duct.stroke} strokeWidth={sw * 0.8} />)}
      {geo.stairs.map((b, i) => { const [x0, y0] = tx([b[0], b[3]]), [x1, y1] = tx([b[2], b[1]]); return <Rect key={`st${i}`} x={x0} y={y0} width={x1 - x0} height={y1 - y0} fill={FIG.stair.fill} stroke={FIG.stair.stroke} strokeWidth={sw * 0.6} />; })}
      {(geo.edgeBeams ?? []).map(([a, b], i) => { const [x0, y0] = tx(a), [x1, y1] = tx(b); return <Line key={`e${i}`} x1={x0} y1={y0} x2={x1} y2={y1} stroke={FIG.edge.stroke} strokeWidth={sw * 2.2} />; })}
      {geo.gaps.map(([a, b], i) => { const [x0, y0] = tx(a), [x1, y1] = tx(b); return <Line key={`g${i}`} x1={x0} y1={y0} x2={x1} y2={y1} stroke={FIG.gap.stroke} strokeWidth={sw * 2} />; })}
      {legend ? (
        <G>
          {items.map((it, i) => {
            const col = i % 4, row = Math.floor(i / 4), x = 8 + col * (w - 16) / 4, y = h - legendH + 6 + row * 12;
            return (
              <G key={it.label}>
                {it.fill ? <Rect x={x} y={y} width={9} height={7} fill={it.fill} stroke={it.stroke} strokeWidth={0.6} /> : <Line x1={x} y1={y + 3.5} x2={x + 9} y2={y + 3.5} stroke={it.stroke} strokeWidth={2} />}
                <SvgText x={x + 12} y={y + 6} style={{ fontSize: 6.5, fontFamily: "Carlito" }} fill="#333">{it.label}</SvgText>
              </G>
            );
          })}
        </G>
      ) : null}
    </Svg>
  );
}

/** The typical floor in 3D, seen from the top-right corner of the plan; what is behind is covered by what is in front. */
export function IsoFigure({ geo, H, parapetH, w, h, unitToM = 0.001, slabM = 0.15 }: { geo: SheetGeo; H: number; parapetH: number; w: number; h: number; unitToM?: number; slabM?: number }) {
  const c30 = Math.cos(Math.PI / 6), iso = (x: number, y: number, z: number): [number, number] => [(y - x) * c30, (x + y) / 2 - z];
  const S = floorSolids(geo, H, parapetH, unitToM, slabM), ground = geo.slab.map((r) => r.map((p) => iso((p[0] - geo.box[0]) * unitToM, (p[1] - geo.box[1]) * unitToM, 0)));
  const all = [...ground.flat(), ...S.flatMap((b) => [iso(b.x0, b.y0, b.z1), iso(b.x1, b.y0, b.z0), iso(b.x0, b.y1, b.z0), iso(b.x1, b.y1, b.z0)])];
  if (!all.length) return null;
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]), x0 = minOf(xs), y0 = minOf(ys), bw = Math.max(1e-6, maxOf(xs) - x0), bh = Math.max(1e-6, maxOf(ys) - y0), pad = 6;
  const k = Math.min((w - 2 * pad) / bw, (h - 2 * pad) / bh), ox = pad + (w - 2 * pad - bw * k) / 2, oy = pad + (h - 2 * pad - bh * k) / 2;
  const P = (p: [number, number]) => `${(ox + (p[0] - x0) * k).toFixed(2)} ${(oy + (p[1] - y0) * k).toFixed(2)}`, poly = (q: [number, number][]) => `M${q.map(P).join("L")}Z`, line = (a: [number, number], b: [number, number]) => `M${P(a)}L${P(b)}`;
  return (
    <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {ground.map((r, i) => <Path key={`g${i}`} d={poly(r)} fill="#f3f4f6" stroke="#9ca3af" strokeWidth={0.35} />)}
      {paintOrder(S).map((i) => {
        const b = S[i], t = (x: number, y: number) => iso(x, y, b.z1), f = (x: number, y: number) => iso(x, y, b.z0);
        const A = t(b.x0, b.y0), B = t(b.x1, b.y0), C = t(b.x1, b.y1), D = t(b.x0, b.y1);
        const edges = [b.e[0] && line(A, D), b.e[1] && line(B, C), b.e[2] && line(A, B), b.e[3] && line(D, C), b.sx && line(f(b.x1, b.y0), f(b.x1, b.y1)), b.sy && line(f(b.x0, b.y1), f(b.x1, b.y1)),
          b.v[0] && (b.sx || b.sy) && line(C, f(b.x1, b.y1)), b.v[1] && b.sx && line(B, f(b.x1, b.y0)), b.v[2] && b.sy && line(D, f(b.x0, b.y1))].filter(Boolean).join("");
        return (
          <G key={i}>
            {b.sx ? <Path d={poly([B, C, f(b.x1, b.y1), f(b.x1, b.y0)])} fill={b.c[1]} stroke={b.c[1]} strokeWidth={0.1} /> : null}
            {b.sy ? <Path d={poly([D, C, f(b.x1, b.y1), f(b.x0, b.y1)])} fill={b.c[2]} stroke={b.c[2]} strokeWidth={0.1} /> : null}
            <Path d={poly([A, B, C, D])} fill={b.c[0]} stroke={b.c[0]} strokeWidth={0.1} />
            {edges ? <Path d={edges} stroke={b.c[3]} strokeWidth={0.35} fill="none" /> : null}
          </G>
        );
      })}
    </Svg>
  );
}

/** Typical section through an external wall, slab, door beam and balcony parapet; formed faces in orange. */
/** Only what the drawing gives is drawn: no parapet when parapetMm is 0 / not given, no door height when doorMm is not
 *  given; the edge beam has its own depth (edgeBeamMm, default the beam depth) — in PRJ-126 edge beams are 700, inner 600. */
export function SectionFigure({ floorMm, slabMm, beamMm, edgeBeamMm, parapetMm, doorMm, w, h, thin = false }: { floorMm: number; slabMm: number; beamMm: number; edgeBeamMm?: number; parapetMm?: number; doorMm?: number; w: number; h: number; thin?: boolean }) {
  const eb = edgeBeamMm || beamMm, par = parapetMm && parapetMm > 0 ? parapetMm : 0;
  // scale: floor height + slab + parapet fits h
  const totalMm = floorMm + slabMm + Math.max(par, 300) + 300, k = (h - 24) / totalMm;
  const X0 = 40, ground = h - 14;                                 // page y of the lower slab top (FFL)
  const Y = (mm: number) => ground - mm * k;                      // mm above FFL → page y
  const wallT = 150 * k, beamW = 200 * k;
  const conc = "#d1d5db", concS = "#4b5563", formed = "#ef9d2f";
  const F = (x1: number, y1: number, x2: number, y2: number, key: string) => <Line key={key} x1={x1} y1={y1} x2={x2} y2={y2} stroke={formed} strokeWidth={2.2} />;
  const slabTop = Y(floorMm), slabBot = Y(floorMm - slabMm), wallTop = slabBot;
  const xw = X0 + 90;                                              // external wall left face
  const xDoor = xw + wallT + 70, xBal = X0;                         // door beam position, balcony edge
  const upT = Y(par);                                        // parapet top (on lower slab, balcony side)
  return (
    <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`}>
      {/* lower slab (FFL) */}
      <Rect x={xBal} y={ground} width={w - xBal - 8} height={slabMm * k} fill={conc} stroke={concS} strokeWidth={0.6} />
      {/* balcony parapet on the lower slab */}
      {par > 0 && <Rect x={xBal + 10} y={upT} width={wallT} height={ground - upT} fill={conc} stroke={concS} strokeWidth={0.6} />}
      {par > 0 && F(xBal + 10, upT, xBal + 10, ground, "p1")}{par > 0 && F(xBal + 10 + wallT, upT, xBal + 10 + wallT, ground, "p2")}
      {par > 0 && <SvgText x={xBal + 14 + wallT} y={(upT + ground) / 2} style={{ fontSize: 6, fontFamily: "Carlito" }} fill="#333">{`Parapet ${par}`}</SvgText>}
      {/* external wall, full height to the slab above */}
      <Rect x={xw} y={wallTop} width={wallT} height={ground - wallTop} fill={conc} stroke={concS} strokeWidth={0.6} />
      {F(xw, wallTop, xw, ground, "w1")}{F(xw + wallT, wallTop, xw + wallT, ground, "w2")}
      <SvgText x={xw - 36} y={(wallTop + ground) / 2} style={{ fontSize: 6, fontFamily: "Carlito" }} fill="#333">{`Wall ${floorMm - slabMm}`}</SvgText>
      {/* upper slab */}
      <Rect x={xBal} y={slabTop} width={w - xBal - 8} height={slabBot - slabTop} fill={conc} stroke={concS} strokeWidth={0.6} />
      {F(xw + wallT, slabBot, xDoor, slabBot, "d1")}{F(xDoor + beamW, slabBot, w - 8, slabBot, "d2")}{F(xBal, slabBot, xBal + 10, slabBot, "d0")}{F(xBal + 10 + wallT, slabBot, xw, slabBot, "d3")}
      <SvgText x={w - 70} y={slabTop - 3} style={{ fontSize: 6, fontFamily: "Carlito" }} fill="#333">{`Slab ${slabMm} · deck below`}</SvgText>
      {/* edge beam at the balcony edge (under the upper slab) */}
      <Rect x={xBal} y={slabBot} width={beamW} height={(eb - slabMm) * k} fill={conc} stroke={concS} strokeWidth={0.6} />
      {F(xBal, slabTop, xBal, slabBot + (eb - slabMm) * k, "e1")}{F(xBal + beamW, slabBot, xBal + beamW, slabBot + (eb - slabMm) * k, "e2")}{F(xBal, slabBot + (eb - slabMm) * k, xBal + beamW, slabBot + (eb - slabMm) * k, "e3")}
      <SvgText x={xBal + beamW + 3} y={slabBot + (eb - slabMm) * k - 2} style={{ fontSize: 6, fontFamily: "Carlito" }} fill="#333">{`Edge beam ${eb}`}</SvgText>
      {/* beam over a door */}
      <Rect x={xDoor} y={slabBot} width={beamW} height={(beamMm - slabMm) * k} fill={conc} stroke={concS} strokeWidth={0.6} />
      {F(xDoor, slabBot, xDoor, slabBot + (beamMm - slabMm) * k, "b1")}{F(xDoor + beamW, slabBot, xDoor + beamW, slabBot + (beamMm - slabMm) * k, "b2")}{F(xDoor, slabBot + (beamMm - slabMm) * k, xDoor + beamW, slabBot + (beamMm - slabMm) * k, "b3")}
      <SvgText x={xDoor + beamW + 3} y={slabBot + (beamMm - slabMm) * k - 2} style={{ fontSize: 6, fontFamily: "Carlito" }} fill="#333">{`Beam over door ${beamMm}`}</SvgText>
      <Line x1={xDoor + beamW / 2} y1={slabBot + (beamMm - slabMm) * k} x2={xDoor + beamW / 2} y2={Y(0)} stroke="#9ca3af" strokeWidth={0.5} strokeDasharray="2 2" />
      {doorMm ? <SvgText x={xDoor + beamW / 2 + 3} y={Y(doorMm / 2)} style={{ fontSize: 6, fontFamily: "Carlito" }} fill="#555">{`Door ${doorMm}`}</SvgText> : null}
      {/* dims */}
      <Line x1={w - 20} y1={ground} x2={w - 20} y2={slabTop} stroke="#333" strokeWidth={0.5} />
      <SvgText x={w - 18} y={(ground + slabTop) / 2} style={{ fontSize: 6, fontFamily: "Carlito" }} fill="#333">{`${floorMm}`}</SvgText>
      <SvgText x={X0} y={10} style={{ fontSize: 7, fontFamily: "Carlito" }} fill="#333">{thin ? "Typical section — walls under the block limit built in blockwork (not formed)" : "Typical section — orange = faces formed with aluminium formwork"}</SvgText>
    </Svg>
  );
}
