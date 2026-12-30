import { renderToBuffer } from "@react-pdf/renderer";
import { createClient } from "@/lib/supabase/server";
import { runPanels } from "@/lib/floor-plans/run-panels";
import { sectionTypes } from "@/lib/design-engine/sections";
import { SectionsDocument } from "@/lib/pdf/sections-document";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const safe = (s: string) => s.replace(/[^\w.\- ]+/g, "_").slice(0, 80);

/** Section sheets: every kind of wall and every beam size of the floor (A3 PDF). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Not found", { status: 404 });
  const url = new URL(req.url), g = (k: string) => url.searchParams.get(k) ?? undefined;
  const supabase = await createClient();
  const r = await runPanels(supabase, id, { h: g("h"), kg: g("kg"), prop: g("prop") });
  if (!r) return new Response("Floor plan not found", { status: 404 });
  if (r.error || !r.result) return new Response(r.error ?? "Measure and save this plan first.", { status: 400 });
  const floorMm = Math.round((Number(r.t.params.floorHeight) || 3) * 1000), slabMm = Number(r.t.params.slabMm) || 150;
  const s = sectionTypes({ faces: r.result.faces, beams: r.result.beams, floorMm, slabMm });
  if (!s.walls.length && !s.beams.length) return new Response("No walls or beams in this layout.", { status: 400 });
  const drawingNo = `SC-${r.lead?.lead_code?.split("/").pop() ?? "01"}`, rev = r.t.shell?.rev?.trim() || "R0";
  const { data: company } = await supabase.from("tenants").select("company_name").eq("id", r.plan.tenant_id).maybeSingle();
  const buf = await renderToBuffer(<SectionsDocument walls={s.walls} beams={s.beams} floorMm={floorMm} slabMm={slabMm} scW={r.layoutRules?.soffitCornerW || 100} info={{
    company: company?.company_name ?? "Aco Form Work Pvt Ltd", planName: r.plan.name,
    project: r.lead?.project_name ?? r.plan.name, client: r.lead?.company_name ?? r.lead?.customer_name ?? "—",
    drawingNo, rev, date: new Date().toLocaleDateString("en-GB"),
  }} note={r.layoutRules && !r.layoutRules.soffitCornerLeg ? "soffit corner leg not set" : undefined} />);
  return new Response(new Uint8Array(buf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${safe(`${drawingNo}_${rev}_Sections_${r.plan.name}`)}.pdf"`, "Cache-Control": "no-store" } });
}
