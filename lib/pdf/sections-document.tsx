/** Section sheets (A3): one drawn section for every kind of wall and every beam size of the floor, with the formwork pieces and their heights. */
import path from "node:path";
import { Document, Font, G, Image, Line, Page, Rect, Svg, Text, View } from "@react-pdf/renderer";
import type { BeamSection, SideSection, WallSection } from "@/lib/design-engine/sections";

const PUBLIC = path.join(process.cwd(), "public");
Font.register({ family: "Carlito", fonts: [{ src: path.join(PUBLIC, "fonts", "Carlito-Regular.ttf") }, { src: path.join(PUBLIC, "fonts", "Carlito-Bold.ttf"), fontWeight: "bold" }] });
Font.registerHyphenationCallback((w) => [w]);
const LOGO = path.join(PUBLIC, "brand", "acoform-logo.png");
const ORANGE = "#ef9d2f", GRAY = "#6b6d68", RED = "#b91c1c", CONC = "#d1d5db", EDGE = "#4b5563", PANEL = "#dbe7fb", TOP = "#fde9c8", STRIP = "#fecaca", SC = "#bbf7d0";
export type SectionsInfo = { company: string; project: string; client: string; planName: string; drawingNo: string; rev: string; date: string };

const PW = 1191, PH = 842, M = 20, FOOT = 46, RAIL = 65;
const T = (x: number, y: number, s: string, size = 6.5, color = "#111") => <Text x={x} y={y} style={{ fontSize: size, fontFamily: "Carlito", color }}>{s}</Text>;
const FILL: Record<string, string> = { "Bottom strip": STRIP, "Wall panel": PANEL, "Top panel": TOP, "Soffit corner": SC, "Beam side": PANEL };

function Stack({ s, x, dir, Y, k, scW }: { s: SideSection; x: number; dir: 1 | -1; Y: (mm: number) => number; k: number; scW: number }) {
  let z = -(s.drop || 0);
  const rail = Math.max(4, RAIL * k), dimX = x + dir * (rail + 34);
  return (
    <G>
      {s.parts.map((p) => {
        const z0 = z, z1 = z + p.mm; z = z1;
        const mid = (Y(z0) + Y(z1)) / 2 + 2, small = p.mm * k < 7;
        const label = `${p.name} ${p.mm}`;
        return (
          <G key={p.name}>
            {p.name !== "Slab" ? <Rect x={dir > 0 ? x : x - rail} y={Y(z1)} width={rail} height={p.mm * k} fill={FILL[p.name] ?? PANEL} stroke="#1f2937" strokeWidth={0.5} /> : null}
            {p.name === "Soffit corner" && s.deck ? <Rect x={dir > 0 ? x : x - scW * k} y={Y(z1)} width={scW * k} height={3} fill={SC} stroke="#1f2937" strokeWidth={0.4} /> : null}
            <Line x1={dimX - 3} y1={Y(z0)} x2={dimX + 3} y2={Y(z0)} stroke="#111" strokeWidth={0.4} />
            <Line x1={dimX - 3} y1={Y(z1)} x2={dimX + 3} y2={Y(z1)} stroke="#111" strokeWidth={0.4} />
            <Line x1={dimX} y1={Y(z0)} x2={dimX} y2={Y(z1)} stroke="#111" strokeWidth={0.4} />
            {T(dir > 0 ? dimX + 5 : dimX - 5 - label.length * 3.05, small ? mid + 1 : mid, label)}
          </G>
        );
      })}
    </G>
  );
}

const CW = Math.floor((PW - 2 * M - 24) / 3), CH = Math.floor((PH - 2 * M - FOOT - 24) / 2) - 16;
const Card = ({ title, sub, ok, sum, children }: { title: string; sub: string; ok: boolean; sum: string; children: React.ReactNode }) => (
  <View style={{ width: CW, height: CH, borderWidth: 0.5, borderColor: "#bbb", padding: 5, marginRight: 8, marginBottom: 8 }} wrap={false}>
    <Text style={{ fontSize: 10, fontWeight: "bold" }}>{title}</Text>
    <Text style={{ fontSize: 7, color: GRAY }}>{sub}</Text>
    {children}
    <Text style={{ position: "absolute", left: 5, bottom: 4, fontSize: 7, color: ok ? "#15803d" : RED }}>{sum}</Text>
  </View>
);

function WallCard({ w, floorMm, slabMm, scW }: { w: WallSection; floorMm: number; slabMm: number; scW: number }) {
  const h = CH - 52, drop = Math.max(w.left.drop, w.right?.drop ?? 0), k = (h - 34) / (floorMm + slabMm + drop);
  const width = CW - 12, thk = w.thk || 150, t = Math.max(8, thk * k), x0 = width / 2 - t / 2, base = h - 22 - (slabMm + drop) * k;
  const Y = (mm: number) => base - mm * k;
  const slabW = 34;
  // the slab over a room whose floor and slab both drop sits lower by the drop
  const low = (s: SideSection | null) => (s ? Math.max(0, floorMm - (s.sum - (s.drop || 0))) : 0);
  const Slab = ({ s, dir }: { s: SideSection | null; dir: 1 | -1 }) => s?.deck ? (
    <G>
      <Rect x={dir > 0 ? x0 + t : x0 - slabW} y={Y(floorMm - low(s))} width={slabW} height={slabMm * k} fill={CONC} stroke={EDGE} strokeWidth={0.5} />
      <Rect x={dir > 0 ? x0 + t : x0 - slabW} y={Y(-(s.drop || 0))} width={slabW} height={slabMm * k} fill={CONC} stroke={EDGE} strokeWidth={0.5} />
      {s.drop ? T(dir > 0 ? x0 + t + 6 : x0 - 34, Y(-s.drop) - 2, `floor −${s.drop}`, 5.5, RED) : null}
    </G>
  ) : null;
  const bad = !w.left.ok || (w.right != null && !w.right.ok);
  return (
    <Card title={`${w.mark}  Wall ${w.thk ? `${w.thk} mm` : "(other side not read)"}`} sub={`${w.left.what}${w.right ? `  |  ${w.right.what}` : ""} · ${w.n} place${w.n > 1 ? "s" : ""}, ${(w.length / 1000).toFixed(1)} m · faces ${w.faces.slice(0, 5).join(", ")}${w.faces.length > 5 ? " …" : ""}`}
      ok={!bad} sum={`Left ${w.left.parts.map((p) => p.mm).join(" + ")} = ${w.left.sum}${w.left.ok ? "" : ` (should be ${w.left.should})`}${w.right ? `   ·   Right ${w.right.parts.map((p) => p.mm).join(" + ")} = ${w.right.sum}${w.right.ok ? "" : ` (should be ${w.right.should})`}` : ""}`}>
      <Svg width={width} height={h}>
        <Slab s={w.left} dir={-1} /><Slab s={w.right} dir={1} />
        <Rect x={x0} y={Y(floorMm)} width={t} height={(floorMm + slabMm + drop) * k} fill={CONC} stroke={EDGE} strokeWidth={0.7} />
        <Stack s={w.left} x={x0} dir={-1} Y={Y} k={k} scW={scW} />
        {w.right ? <Stack s={w.right} x={x0 + t} dir={1} Y={Y} k={k} scW={scW} /> : null}
        {w.thk ? T(x0 + t / 2 - 7, Y(floorMm) - 4, String(w.thk), 7) : null}
      </Svg>
    </Card>
  );
}

function BeamCard({ b, slabMm, scW }: { b: BeamSection; slabMm: number; scW: number }) {
  const h = CH - 52, width = CW - 12, k = Math.min((h - 78) / b.d, 90 / Math.max(b.b, 100));
  const t = b.b * k, x0 = width / 2 - t / 2, y0 = 18, rail = Math.max(4, RAIL * k), slabW = 36;
  const Yd = (mm: number) => y0 + mm * k;                    // mm below the slab top
  const bottom = Yd(b.d);
  const Side = ({ dir, outer }: { dir: 1 | -1; outer: boolean }) => {
    const parts = outer ? [{ name: "Beam side", mm: b.d }] : [...b.parts].reverse();
    let z = 0; const x = dir > 0 ? x0 + t : x0, dimX = x + dir * (rail + 40);
    return <G>{parts.map((p) => {
      const z0 = z, z1 = z + p.mm; z = z1; const label = `${outer ? "Outer side" : p.name} ${p.mm}`;
      return <G key={p.name}>
        {p.name !== "Slab" ? <Rect x={dir > 0 ? x : x - rail} y={Yd(z0)} width={rail} height={p.mm * k} fill={FILL[p.name] ?? PANEL} stroke="#1f2937" strokeWidth={0.5} /> : <Rect x={dir > 0 ? x : x - slabW} y={Yd(0)} width={slabW} height={slabMm * k} fill={CONC} stroke={EDGE} strokeWidth={0.5} />}
        {p.name === "Soffit corner" ? <Rect x={dir > 0 ? x : x - scW * k} y={Yd(z0)} width={scW * k} height={3} fill={SC} stroke="#1f2937" strokeWidth={0.4} /> : null}
        <Line x1={dimX} y1={Yd(z0)} x2={dimX} y2={Yd(z1)} stroke="#111" strokeWidth={0.4} />
        <Line x1={dimX - 3} y1={Yd(z0)} x2={dimX + 3} y2={Yd(z0)} stroke="#111" strokeWidth={0.4} />
        <Line x1={dimX - 3} y1={Yd(z1)} x2={dimX + 3} y2={Yd(z1)} stroke="#111" strokeWidth={0.4} />
        {T(dir > 0 ? dimX + 5 : dimX - 5 - label.length * 3.05, (Yd(z0) + Yd(z1)) / 2 + 2, label)}
      </G>;
    })}</G>;
  };
  return (
    <Card title={`${b.mark}  Beam ${b.b} × ${b.d}`} sub={`${b.n} run${b.n > 1 ? "s" : ""}, ${(b.length / 1000).toFixed(1)} m · ${b.codes.slice(0, 10).join(", ")}${b.codes.length > 10 ? " …" : ""}`} ok={b.ok}
      sum={`${b.inner ? b.parts.map((p) => p.mm).join(" + ") + ` = ${b.parts.reduce((a, p) => a + p.mm, 0)}` : `outer side ${b.d}`}${b.ok ? "" : ` (should be ${b.d})`}${b.bottom ? ` · bottom ${b.b}` : ""}`}>
      <Svg width={width} height={h}>
        <Rect x={x0} y={y0} width={t} height={b.d * k} fill={CONC} stroke={EDGE} strokeWidth={0.7} />
        <Side dir={-1} outer={!b.inner} /><Side dir={1} outer={b.outer} />
        {b.bottom ? <Rect x={x0 - rail} y={bottom} width={t + 2 * rail} height={rail} fill={TOP} stroke="#1f2937" strokeWidth={0.5} /> : null}
        {b.bottom ? T(x0 + t / 2 - 18, bottom + rail + 9, `Bottom ${b.b}`) : null}
      </Svg>
    </Card>
  );
}

const chunk = <X,>(a: X[], n: number) => { const out: X[][] = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; };
export function SectionsDocument({ walls, beams, floorMm, slabMm, scW, info, note }: { walls: WallSection[]; beams: BeamSection[]; floorMm: number; slabMm: number; scW: number; info: SectionsInfo; note?: string }) {
  const pages = [...chunk(walls, 6).map((l) => ({ t: "WALL SECTIONS", w: l, b: [] as BeamSection[] })), ...chunk(beams, 6).map((l) => ({ t: "BEAM SECTIONS", w: [] as WallSection[], b: l }))];
  return (
    <Document title={`Sections — ${info.planName}`} author={info.company}>
      {pages.map((p, i) => (
        <Page key={i} size="A3" orientation="landscape" style={{ fontFamily: "Carlito", fontSize: 8, padding: M, paddingBottom: M + FOOT }}>
          <Text style={{ fontSize: 12, fontWeight: "bold" }}>{p.t} <Text style={{ fontSize: 7.5, fontWeight: "normal", color: GRAY }}>floor to floor {floorMm} · slab {slabMm} · every line is panel + pieces up to the slab top; red = does not add up{note ? ` · ${note}` : ""}</Text></Text>
          <View style={{ flexDirection: "row", flexWrap: "wrap", marginTop: 5, marginRight: -8 }}>
            {p.w.map((w) => <WallCard key={w.mark} w={w} floorMm={floorMm} slabMm={slabMm} scW={scW} />)}
            {p.b.map((b) => <BeamCard key={b.mark} b={b} slabMm={slabMm} scW={scW} />)}
          </View>
          <View fixed style={{ position: "absolute", left: M, right: M, bottom: M, height: FOOT - 6, borderTopWidth: 1.2, borderColor: ORANGE, flexDirection: "row", alignItems: "center", paddingTop: 4, fontSize: 7.5 }}>
            <Image src={LOGO} style={{ width: 70, height: 22, objectFit: "contain" }} />
            <View style={{ marginLeft: 10, flexGrow: 1 }}><Text style={{ fontWeight: "bold", fontSize: 9 }}>FORMWORK SECTIONS — {info.planName}</Text><Text style={{ color: GRAY }}>{info.project} · {info.client}</Text></View>
            <View style={{ width: 230, alignItems: "flex-end" }}><Text>{info.company}</Text><Text style={{ color: GRAY }}>Dwg {info.drawingNo} · Rev {info.rev} · {info.date} · Sheet {i + 1}/{pages.length}</Text></View>
          </View>
        </Page>
      ))}
    </Document>
  );
}
