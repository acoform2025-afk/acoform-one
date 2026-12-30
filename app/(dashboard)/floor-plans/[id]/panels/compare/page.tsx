import Link from "next/link";
import { notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { runPanels, type PanelQuery } from "@/lib/floor-plans/run-panels";
import { CompareTool } from "./compare-tool";

export const metadata = { title: "Compare a drawing with the panel list" };
export const dynamic = "force-dynamic";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<PanelQuery> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const q = await searchParams;
  const r = await runPanels(await createClient(), id, q);
  if (!r) notFound();
  const back = <Link href={`/floor-plans/${id}/panels?${new URLSearchParams(q as Record<string, string>).toString()}`} className="text-xs text-graphite-500 hover:text-graphite-300">← Panel layout &amp; BOM</Link>;
  if (r.error || !r.result) return <div className="fade-in">{back}<p className="mt-4 text-sm text-signal-amber">{r.error ?? "Measure and save this plan first."}</p></div>;
  const list = r.result.bom.filter((b) => b.group !== "accessory" && b.qty > 0 && !(b.unit === "set")).map((b) => ({ code: b.code, w: b.w, h: b.h, qty: b.qty, group: b.group as string, custom: b.custom }));
  return (
    <div className="fade-in max-w-5xl">
      {back}
      <h1 className="mt-2 text-xl font-semibold text-graphite-50">Compare a drawing with the panel list</h1>
      <p className="mb-4 mt-1 max-w-3xl text-sm text-graphite-400">
        Choose the production drawing (DXF) or a panel list (Excel saved as CSV). Every panel code on it is counted and set beside this layout of <b>{r.plan.name}</b>. Blue = same, red = different. The file stays on your computer.
      </p>
      <CompareTool list={list} planName={r.plan.name} />
    </div>
  );
}
