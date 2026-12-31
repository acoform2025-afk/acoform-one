import Link from "next/link";
import type { BeamLayout, FaceLayout } from "@/lib/design-engine/floor-panels";
import { heightMakeup } from "@/lib/design-engine/height-makeup";
import { offGridPanels } from "@/lib/design-engine/hole-match";
import { sectionTypes } from "@/lib/design-engine/sections";

/** The checks of the layout at a glance, on top of the page: green = fine, red / amber = open it and look. */
export function CheckCards({ id, qs, faces, beams, floorMm, slabMm, stdHeight, legSet, sunk, details, flats }: { id: string; qs: string; faces: FaceLayout[]; beams: BeamLayout[]; floorMm: number; slabMm: number; stdHeight: number; legSet: boolean; sunk: { areas: number; open: number }; details: number; flats: string[] }) {
  const P = `/floor-plans/${id}/panels`;
  const laid = faces.filter((f) => !f.end && f.panels.length);
  const rows = heightMakeup({ faces, beams, floorMm, slabMm, stdHeight, capLeg: 0 }), bad = rows.filter((r) => !r.ok).reduce((s, r) => s + r.n, 0);
  const off = faces.map(offGridPanels).filter((x) => x.length), offN = off.reduce((s, x) => s + x.length, 0);
  const pairs = laid.filter((f) => f.opposed).length;
  const sec = sectionTypes({ faces, beams, floorMm, slabMm });
  type C = { t: string; v: string; d: string; s: "ok" | "warn" | "bad" | "info"; href: string; go: string; file?: boolean };
  const cards: C[] = [
    !laid.length ? { t: "Height check", v: "No wall panels", d: "no standard panel fits this wall height — check the standard panel height below", s: "bad", href: "#layout-options", go: "Panel height" }
      : { t: "Height check", v: bad ? `${bad} do not add up` : "All add up", d: `pieces = ${floorMm} mm floor to floor${legSet ? "" : " · soffit corner size not set yet"}`, s: bad ? "bad" : legSet ? "ok" : "warn", href: "#height-check", go: "See the sums" },
    { t: "Two faces of a wall", v: `${pairs} of ${laid.length} faces matched`, d: "same joints on both sides, ties at the joints", s: laid.length && pairs < laid.length * 0.5 ? "warn" : "ok", href: `${P}/modulation?${qs}`, go: "Wall drawings", file: true },
    { t: "Pin holes", v: offN ? `${offN} panels off the grid` : "All meet", d: "wall panels against the soffit corner (50 mm)", s: offN ? "warn" : "ok", href: `${P}/check?${qs}`, go: "Design check" },
    { t: "Sections", v: `${sec.walls.length} wall · ${sec.beams.length} beam types`, d: "one drawing for every type", s: "info", href: `${P}/sections?${qs}`, go: "Open PDF", file: true },
    ...(sunk.areas ? [{ t: "Sunk rooms", v: sunk.open ? `${sunk.open} without a drop` : `${sunk.areas} read`, d: "bottom strip = drop", s: sunk.open ? "bad" as const : "ok" as const, href: "#sunk-rooms", go: "Enter the drop" }] : []),
    { t: "Sleeves, chamfers, grooves", v: details ? `${details} marked` : "None marked", d: "mark once, the panels change", s: "info", href: `${P}/details?${qs}`, go: "Mark" },
    { t: "Flats", v: flats.length ? flats.join(", ") : "Not named", d: "panel numbers and labels by flat", s: "info", href: `${P}/package?${qs}`, go: flats.length ? "Lists by flat" : "Name the flats" },
    { t: "Drawing against list", v: "Compare", d: "production drawing (DXF / CSV) with this list", s: "info", href: `${P}/compare?${qs}`, go: "Choose a file" },
  ];
  const tone = { ok: "border-signal-green", warn: "border-signal-amber", bad: "border-signal-red", info: "border-graphite-700" }, ink = { ok: "text-signal-green", warn: "text-signal-amber", bad: "text-signal-red", info: "text-graphite-100" };
  return (
    <section className="mt-4" aria-label="Checks of this layout">
      <h2 className="mb-2 text-sm font-semibold text-graphite-100">Checks and details of this layout</h2>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {cards.map((c) => {
          const body = <><span className="block text-[11px] uppercase tracking-wide text-graphite-500">{c.t}</span><b className={`mt-0.5 block text-sm ${ink[c.s]}`}>{c.v}</b><span className="block text-xs text-graphite-400">{c.d}</span><span className="mt-1 block text-xs font-medium text-brand-orange">{c.go} →</span></>;
          const cls = `block rounded-lg border-l-4 bg-graphite-900 p-3 hover:bg-graphite-800 ${tone[c.s]}`;
          return c.file || c.href.startsWith("#") ? <a key={c.t} href={c.href} {...(c.file ? { target: "_blank", rel: "noreferrer" } : {})} className={cls}>{body}</a> : <Link key={c.t} href={c.href} prefetch={false} className={cls}>{body}</Link>;
        })}
      </div>
    </section>
  );
}
