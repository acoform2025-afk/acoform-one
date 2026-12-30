import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { hasPermission } from "@/lib/auth/permissions";
import { runPanels, type PanelQuery } from "@/lib/floor-plans/run-panels";
import { beamKey, cleanDetails } from "@/lib/design-engine/details";
import { DetailsEditor } from "./details-editor";

export const metadata = { title: "Sleeves, chamfers, drip grooves" };
export const dynamic = "force-dynamic";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<PanelQuery> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const q = await searchParams;
  const r = await runPanels(await createClient(), id, q);
  if (!r) notFound();
  const back = <Link href={`/floor-plans/${id}/panels?${new URLSearchParams(q as Record<string, string>).toString()}`} className="text-xs text-graphite-500 hover:text-graphite-300">← Panel layout &amp; BOM</Link>;
  if (r.error || !r.result) return <div className="fade-in">{back}<p className="mt-4 text-sm text-signal-amber">{r.error ?? "Measure and save this plan first."}</p></div>;
  const faces = r.result.faces.filter((f) => !f.end && f.panels.length && !/-O\d+[HS]$/.test(f.code)).map((f) => {
    const flip = !!f.flip, all = [...f.panels, ...(f.filler ? [f.filler] : [])], ic = f.ic ?? [0, 0];
    return { code: f.code, full: f.full ?? f.length, height: f.height, top: f.top, sc: f.sc ?? 0, strip: f.drop?.strip ? f.drop.mm : 0, left: flip ? ic[1] : ic[0], panels: flip ? [...all].reverse() : all, other: (f.opp ?? []).map((o) => o.code) };
  });
  const beams = [...new Map(r.result.beams.filter((b) => b.bottom && b.b > 0).map((b) => [beamKey(b), b])).keys()].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
  const canEdit = await hasPermission("quotations", "create");
  return (
    <div className="fade-in max-w-6xl">
      {back}
      <h1 className="mt-2 text-xl font-semibold text-graphite-50">Sleeves, chamfers &amp; drip grooves</h1>
      <p className="mb-4 mt-1 max-w-3xl text-sm text-graphite-400">
        Mark a detail once; the panels change by themselves: own code, own line in the lists, and the hole or strip drawn on the production drawing. A sleeve also makes the hole in the panel on the other side of the wall.
        The wall is shown as you see it standing in the room in front of it.
      </p>
      <DetailsEditor planId={id} faces={faces} beams={beams} saved={cleanDetails(r.t.details)} done={r.details.map((d) => ({ id: d.mark.id, panels: d.panels, note: d.note }))} canEdit={canEdit} />
    </div>
  );
}
