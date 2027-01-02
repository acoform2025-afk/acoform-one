import { applyDetails, cleanDetails, type DetailResult } from "@/lib/design-engine/details";
import type { createClient } from "@/lib/supabase/server";
import { dxfTextFromBlob } from "@/lib/floor-plans/dxf-text";
import { drawingParts, drawingSection, dxfFrame, readDxf, type DxfModel } from "./dxf";
import { readBuilding } from "./building";
import { loadProjectFacts } from "./project-load";
import { UNIT_TO_M } from "./calc";
import { panelInputs, readAutoOf } from "./panel-input";
import type { MeasureRules } from "./rules";
import { loadRules } from "./rules";
import type { Takeoff } from "./calc";
import { layoutFloor, type CatPanel, type PanelOptions } from "@/lib/design-engine/floor-panels";
import { deckZones, layoutZone, type Zone } from "./zones";
import { loadLayoutRules, rulesForPlan, DEFAULT_LAYOUT_RULES, type LayoutRules } from "@/lib/design-engine/layout-rules";

import { loadSavedRun, runKeyHash, savedRunPath, saveRun } from "./saved-run";

type Supa = Awaited<ReturnType<typeof createClient>>;
export type PanelQuery = { h?: string; kg?: string; prop?: string };

export function readOptions(q: PanelQuery, rules: LayoutRules = DEFAULT_LAYOUT_RULES) {
  const num = (v: string | undefined, d: number, lo: number, hi: number) => { const n = Number(v); return v != null && v !== "" && Number.isFinite(n) && n >= lo && n <= hi ? n : d; };
  return { stdHeight: num(q.h, rules.stdHeight, 1200, 3600), kgPerM2: num(q.kg, 20, 5, 60), propSpacing: num(q.prop, rules.propSpacing, 0.6, 2.4) };
}

// Small in-memory caches (the free server is slow): the parsed drawing per file, and the last layouts. A layout is
// reused only for the same plan version (updated_at), options, rules and catalogue — and only after the plan row was
// read with the user's own access rights above, so nothing crosses accounts.
const modelCache = new Map<string, DxfModel | null>();
const runCache = new Map<string, unknown>();
const remember = <T,>(m: Map<string, T>, k: string, v: T, max: number) => { m.delete(k); m.set(k, v); while (m.size > max) m.delete(m.keys().next().value as string); return v; };

/** The structural layout linked to a plan (t.structural): that plan's own automatic reading, for the merge.
 *  Null when there is no link, the plan is gone, or its drawing cannot be read. */
export async function structuralOf(supabase: Supa, t: Takeoff, rules: MeasureRules, projectBeams?: Record<string, { b: number; d: number }>): Promise<{ auto: ReturnType<typeof readAutoOf> & object; unitToM: number; name: string } | null> {
  const id = t.structural?.planId; if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data: sp } = await supabase.from("floor_plans").select("id, name, source_kind, file_path, takeoff, tenant_id, updated_at").eq("id", id).maybeSingle();
  if (!sp) return null;
  const ts = sp.takeoff as unknown as Takeoff; if (!ts?.dxf) return null;
  const model = await loadModel(supabase, sp); if (!model) return null;
  const auto = readAutoOf(ts, model, rules, projectBeams); if (!auto) return null;
  return { auto, unitToM: UNIT_TO_M[ts.dxf.units], name: sp.name };
}

/** The server answers other requests (and Render's health check, which restarts a server that stays silent for a minute) between the heavy steps. */
const breathe = () => new Promise<void>((r) => setImmediate(r));

/** One heavy layout at a time: two big drawings worked out together do not fit in the small server's memory. */
let line: Promise<unknown> = Promise.resolve();
function inLine<T>(job: () => Promise<T>): Promise<T> { const r = line.then(job, job); line = r.catch(() => undefined); return r; }

/** Loads a floor plan and runs the panel layout (or takes the saved result, when nothing has changed since). Returns
 *  null when the plan is missing or not measured. fresh: work it out from the drawing (the training record needs the reader's own frame). */
export async function runPanels(supabase: Supa, id: string, q: PanelQuery, how: { fresh?: boolean } = {}) {
  const { data: plan } = await supabase.from("floor_plans")
    .select("id, name, source_kind, file_path, takeoff, tenant_id, lead_id, updated_at, leads ( lead_code, project_name, customer_name, company_name )")
    .eq("id", id).maybeSingle();
  if (!plan) return null;
  const t = plan.takeoff as unknown as Takeoff;
  if (!t || !Array.isArray(t.shapes)) return { plan, error: "Measure and save this floor plan first." as const, opt: undefined };
  const { data: catalog } = await supabase.from("panel_master")
    .select("id, panel_code, panel_category, width_mm, height_mm, weight_kg, area_sqm").eq("is_active", true);
  const { data: eng } = await supabase.from("engineering_parameters").select("tie_spacing_h_mm, tie_spacing_v_mm").maybeSingle();
  const companyRules = await loadLayoutRules(supabase);
  const layoutRules = rulesForPlan(companyRules, t.system, t.ruleOverrides);
  const opt = readOptions(q, layoutRules);
  // full-height system: one panel to the clear height less the bottom strip (unless a height was typed in)
  if (layoutRules.fullHeight && !q.h) opt.stdHeight = Math.max(1200, Math.round(((t.params.floorHeight - t.params.slabMm / 1000) * 1000 - layoutRules.bottomStrip) / 5) * 5);
  // a standard wall-panel height set for this plan (project rule) wins over the company rule
  if (Number(t.params.stdHeightMm) >= 1200 && Number(t.params.stdHeightMm) <= 3600 && !q.h) opt.stdHeight = Number(t.params.stdHeightMm);
  const rules = await loadRules(supabase);
  // what the project's other drawings state (sections, level list, beam schedule) — used where this drawing says nothing
  const project = await loadProjectFacts(supabase, plan).catch(() => null);
  const key = JSON.stringify([id, plan.updated_at, t.panelEdits ?? null, t.details ?? null, t.params, plan.file_path, project, await structuralStamp(supabase, t), q.h ?? "", q.kg ?? "", q.prop ?? "", layoutRules, rules, eng, (catalog ?? []).map((c) => `${c.panel_code}:${c.width_mm}:${c.height_mm}:${c.weight_kg}`).join("|")]);
  const lead = Array.isArray(plan.leads) ? plan.leads[0] : plan.leads;
  const cached = () => { const c = runCache.get(key) as Computed | undefined; return c && (!how.fresh || c.inp.readFrame) ? { ...c, plan, lead } : null; };
  const now = cached(); if (now) return now;
  return inLine(async () => {
  const mine = cached(); if (mine) return mine;                  // worked out while this page waited in line
  const hash = runKeyHash(key), path = plan.tenant_id && plan.source_kind === "dxf" ? savedRunPath(plan.tenant_id, id, q) : null;   // picture / hand-measured plans are quick anyway
  const saved = path && !how.fresh ? await loadSavedRun<Computed>(supabase, path, hash) : null;
  if (saved) { remember(runCache, key, saved, 3); return { ...saved, plan, lead }; }
  const model = await loadModel(supabase, plan);
  // a plan measured before the whole-building list existed (or never saved since): its levels are read here, unsaved
  if (!t.building && model && t.dxf) {
    try {
      const u = UNIT_TO_M[t.dxf.units], parts = drawingParts(model, u, t.dxf.layerRoles), reg = t.dxf.region, f = dxfFrame(model, 2400);
      const area = (b: number[]) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
      const typ = reg ? parts.find((p) => { const a = f.toPx([p.box[0], p.box[1]]), b = f.toPx([p.box[2], p.box[3]]); const px = [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]; const i = area([Math.max(px[0], reg[0]), Math.max(px[1], reg[1]), Math.min(px[2], reg[2]), Math.min(px[3], reg[3])]); return i > 0.85 * area(px) && i > 0.6 * area(reg); }) : undefined;
      t.building = readBuilding({ texts: model.texts ?? [], unitToM: u, parts, section: drawingSection(model), said: { floors: t.params.floors, floorMm: Math.round((t.params.floorHeight || 3) * 1000), slabMm: t.params.slabMm }, planName: plan.name, typicalPartN: typ?.n, project: project ? { section: project.section, levels: project.levels, from: project.levelsFrom ?? project.sectionFrom } : undefined });
    } catch { /* no levels */ }
  }
  const structural = t.structural ? await structuralOf(supabase, t, rules, project?.beams) : null;
  await breathe();
  const inp = panelInputs(t, model, rules, { projectBeams: project?.beams, ...(structural ? { structural: { auto: structural.auto, unitToM: structural.unitToM } } : {}) });
  const o: PanelOptions = { ...opt, clearH: Math.round((t.params.floorHeight - t.params.slabMm / 1000) * 1000), sunkFlat: t.params.sunkSoffit === "flat", faceEdits: t.panelEdits, extCorners: inp.extCorners, upstands: inp.upstands, chajjas: inp.chajjas, sunk: inp.sunk, rules: layoutRules, tieH: Number(eng?.tie_spacing_h_mm) || 800, tieV: Number(eng?.tie_spacing_v_mm) || 800, deckLen: 1200, soffitArea: inp.totals.slab_soffit, slabMm: t.params.slabMm, openings: inp.openings, columns: inp.columns, stairSets: inp.stairSets, stairs: inp.stairs };
  await breathe();
  const zones = buildZones(inp, (catalog ?? []) as unknown as CatPanel[], layoutRules);
  o.zoneDeck = zones.length ? { panels: zones.flatMap((z) => z.panels.map((p) => ({ code: p.code, w: p.w, L: p.L, custom: p.custom }))), specialArea: zones.reduce((a, z) => a + z.specialArea, 0), area: zones.reduce((a, z) => a + z.area, 0), zones: zones.length } : undefined;
  await breathe();
  const plain = layoutFloor(inp.faces, inp.decks, inp.beams, inp.corners, (catalog ?? []).map((c) => ({ ...c, width_mm: Number(c.width_mm), height_mm: Number(c.height_mm), weight_kg: Number(c.weight_kg), area_sqm: Number(c.area_sqm) })) as CatPanel[], o);
  const { result, done: details } = applyDetails(plain, cleanDetails(t.details));   // sleeves, chamfers, drip grooves
  const computed: Computed = { t, opt, totals: inp.totals, result, details, shell: inp.shell, error: null, inp, catalog: (catalog ?? []) as unknown as CatPanel[], layoutRules, companySystem: companyRules.system, zones };
  remember(runCache, key, computed, 3);
  if (path && model) { if (!how.fresh) modelCache.clear(); await saveRun(supabase, path, hash, computed); }   // the drawing itself is not needed any more: give its memory back
  return { ...computed, plan, lead };
  });
}
/** The linked structural layout as it stands (its version): a change there makes a saved result out of date. */
async function structuralStamp(supabase: Supa, t: Takeoff): Promise<string | null> {
  const id = t.structural?.planId; if (!id || !/^[0-9a-f-]{36}$/i.test(id)) return null;
  const { data } = await supabase.from("floor_plans").select("updated_at, file_path").eq("id", id).maybeSingle();
  return data ? `${id}:${data.updated_at}:${data.file_path}` : null;
}

/** The plan's DXF model (cached by path and save time; null for a PDF / picture plan or an unreadable file). */
export async function loadModel(supabase: Supa, plan: { source_kind: string | null; file_path: string | null; tenant_id: string | null; updated_at: string | null }): Promise<DxfModel | null> {
  if (plan.source_kind !== "dxf" || !plan.file_path) return null;
  const mk = `${plan.tenant_id}/${plan.file_path}/${plan.updated_at}`;   // a re-read drawing (same path) is read again
  if (modelCache.has(mk)) return modelCache.get(mk)!;
  // several pages of one plan opened together read the drawing once, not each on its own
  const busy = modelBusy.get(mk); if (busy) return busy;
  const job = fetchModel(supabase, plan.file_path, mk).finally(() => modelBusy.delete(mk));
  modelBusy.set(mk, job);
  return job;
}
const modelBusy = new Map<string, Promise<DxfModel | null>>();
async function fetchModel(supabase: Supa, path: string, mk: string): Promise<DxfModel | null> {
  let model: DxfModel | null = null;
  const { data: blob } = await supabase.storage.from("floor-plans").download(path);
  await breathe();
  if (blob) { try { model = readDxf(await dxfTextFromBlob(blob)); } catch { model = null; } }
  if (model) remember(modelCache, mk, model, 2);
  return model;
}
type Computed = { t: Takeoff; opt: ReturnType<typeof readOptions>; totals: ReturnType<typeof panelInputs>["totals"]; result: ReturnType<typeof layoutFloor>; details: DetailResult["done"]; shell: ReturnType<typeof panelInputs>["shell"]; error: null; inp: ReturnType<typeof panelInputs>; catalog: CatPanel[]; layoutRules: LayoutRules; companySystem: LayoutRules["system"]; zones: Zone[] };

/** Numbered deck zones (M1, M2 …) with every deck panel placed — for the installation drawing and numbering list. */
export function buildZones(inp: ReturnType<typeof panelInputs>, catalog: CatPanel[], rules?: LayoutRules): Zone[] {
  const sys = rules && rules.system !== "acoform" ? rules : null;
  const pk = rules?.pk?.enabled ? rules.pk : null;               // detailed slab rules (priority lists), when switched on
  const lens = pk ? pk.slabPanelLens : sys?.deckLengths.length ? sys.deckLengths : [1200];
  const deck = catalog.filter((c) => c.panel_category === "deck_panel");
  const deckW = pk ? [...new Set(pk.slabPanelWidths)].sort((a, b) => b - a) : sys?.deckWidths.length ? sys.deckWidths : deck.filter((c) => Number(c.height_mm) === 1200).map((c) => Number(c.width_mm));
  const codeFor = (w: number, L: number) => deck.find((c) => Number(c.width_mm) === w && Number(c.height_mm) === L)?.panel_code ?? `DP-${w}-${L}`;
  return deckZones(inp.decks, inp.zoneWalls, inp.zoneGaps, 0.25, inp.zoneBeams).map((z, i) => layoutZone(`M${i + 1}`, z, deckW.length ? deckW : [600, 500, 450, 400, 300], lens, codeFor, sys?.midBeam ?? 100, 25, pk ? pk.slabCornerWidth : (rules?.soffitCornerW ?? 0), pk?.slabStrip ?? "end", pk?.slabRefill ?? true, pk?.slabMinStrip ?? 100));
}
