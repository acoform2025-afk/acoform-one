"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { hasPermission } from "@/lib/auth/permissions";
import type { Json } from "@/lib/types/database";
import { cleanDetails, type DetailMark } from "@/lib/design-engine/details";
import { cleanFlats } from "@/lib/floor-plans/flats";

/** Formwork system for one floor plan ("" = company setting). */
export async function setPlanSystem(formData: FormData) {
  if (!(await hasPermission("quotations", "create"))) return;
  const id = String(formData.get("plan") ?? ""), sys = String(formData.get("system") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id) || !["", "tierod", "flattie", "acoform"].includes(sys)) return;
  const supabase = await createClient();
  const { data: plan } = await supabase.from("floor_plans").select("takeoff").eq("id", id).maybeSingle();
  if (!plan?.takeoff || typeof plan.takeoff !== "object") return;
  const t = { ...(plan.takeoff as Record<string, unknown>) };
  if (sys) t.system = sys; else delete t.system;
  await supabase.from("floor_plans").update({ takeoff: t as unknown as Json }).eq("id", id);
  revalidatePath(`/floor-plans/${id}`, "layout");
}

/** Column sets bought for this project, % of all column faces (blank / 100 = one set per column). */
export async function setPlanColumnSets(formData: FormData) {
  if (!(await hasPermission("quotations", "create"))) return;
  const id = String(formData.get("plan") ?? ""); const v = Number(formData.get("pct"));
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  const supabase = await createClient();
  const { data: plan } = await supabase.from("floor_plans").select("takeoff").eq("id", id).maybeSingle();
  if (!plan?.takeoff || typeof plan.takeoff !== "object") return;
  const t = { ...(plan.takeoff as Record<string, unknown>) };
  const o = { ...((t.ruleOverrides as Record<string, unknown>) ?? {}) };
  if (Number.isFinite(v) && v >= 10 && v < 100) o.columnSetPct = Math.round(v); else delete o.columnSetPct;
  if (Object.keys(o).length) t.ruleOverrides = o; else delete t.ruleOverrides;
  await supabase.from("floor_plans").update({ takeoff: t as unknown as Json }).eq("id", id);
  revalidatePath(`/floor-plans/${id}`, "layout");
}

/** Sunk rooms of this plan: the drop where the drawing does not state it, and whether the slab over them drops too or stays level. */
export async function setPlanSunk(formData: FormData) {
  if (!(await hasPermission("quotations", "create"))) return;
  const id = String(formData.get("plan") ?? ""), mm = Math.round(Number(formData.get("depth"))), flat = formData.get("soffit") === "flat";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  const supabase = await createClient();
  const { data: plan } = await supabase.from("floor_plans").select("takeoff").eq("id", id).maybeSingle();
  if (!plan?.takeoff || typeof plan.takeoff !== "object") return;
  const t = { ...(plan.takeoff as Record<string, unknown>) };
  const p = { ...((t.params as Record<string, unknown>) ?? {}) };
  if (mm >= 25 && mm <= 1000) p.sunkDepthMm = mm; else delete p.sunkDepthMm;
  if (flat) p.sunkSoffit = "flat"; else delete p.sunkSoffit;
  t.params = p;
  await supabase.from("floor_plans").update({ takeoff: t as unknown as Json }).eq("id", id);
  revalidatePath(`/floor-plans/${id}`, "layout");
}

/** Flats of the floor, left to right ("101, 102, 103, 104"), and rooms moved to another flat ("M12 = 102"). */
export async function setPlanFlats(formData: FormData) {
  if (!(await hasPermission("quotations", "create"))) return;
  const id = String(formData.get("plan") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(id)) return;
  const supabase = await createClient();
  const { data: plan } = await supabase.from("floor_plans").select("takeoff").eq("id", id).maybeSingle();
  if (!plan?.takeoff || typeof plan.takeoff !== "object") return;
  const t = { ...(plan.takeoff as Record<string, unknown>) };
  const f = cleanFlats(String(formData.get("names") ?? ""), String(formData.get("moves") ?? ""));
  if (f) t.flats = f; else delete t.flats;
  await supabase.from("floor_plans").update({ takeoff: t as unknown as Json }).eq("id", id);
  revalidatePath(`/floor-plans/${id}`, "layout");
}

/** Sleeves, chamfers and drip grooves of this plan (the whole list is saved). */
export async function savePlanDetails(planId: string, marks: DetailMark[]): Promise<{ ok?: boolean; error?: string }> {
  if (!(await hasPermission("quotations", "create"))) return { error: "You do not have permission to change this layout." };
  if (!/^[0-9a-f-]{36}$/i.test(planId)) return { error: "Invalid floor plan." };
  const clean = cleanDetails(marks);
  const supabase = await createClient();
  const { data: plan } = await supabase.from("floor_plans").select("takeoff").eq("id", planId).maybeSingle();
  if (!plan?.takeoff || typeof plan.takeoff !== "object") return { error: "Floor plan not found." };
  const t = { ...(plan.takeoff as Record<string, unknown>) };
  if (clean.length) t.details = clean; else delete t.details;
  const { error } = await supabase.from("floor_plans").update({ takeoff: t as unknown as Json }).eq("id", planId);
  if (error) return { error: "Could not save: " + error.message };
  revalidatePath(`/floor-plans/${planId}`, "layout");
  return { ok: true };
}
