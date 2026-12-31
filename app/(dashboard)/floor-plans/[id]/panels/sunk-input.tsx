"use client";

import { setPlanSunk } from "./system-actions";

/** Sunk toilets / balconies: how deep (when the drawing does not say) and what the soffit does. */
export function SunkInput({ planId, areas, stated, depth, flat, canEdit }: { planId: string; areas: number; stated: number[]; depth?: number; flat: boolean; canEdit: boolean }) {
  const box = "rounded-md border border-graphite-700 bg-graphite-900 px-2 py-0.5 text-xs text-graphite-100 focus:border-signal-amber focus:outline-none";
  const open = areas - stated.length;
  return (
    <form id="sunk-rooms" action={setPlanSunk} className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-graphite-800 bg-graphite-900 p-3 text-xs text-graphite-300">
      <input type="hidden" name="plan" value={planId} />
      <b className="text-graphite-100">Sunk rooms: {areas}</b>
      <span>{stated.length ? `drop on the drawing: ${[...new Set(stated)].join(", ")} mm` : ""}{open > 0 ? `${stated.length ? " · " : ""}${open} without a written drop` : ""}</span>
      <label className="inline-flex items-center gap-1">Drop where not written (mm)
        <input name="depth" type="number" min={25} max={1000} step={5} defaultValue={depth || ""} disabled={!canEdit} className={`w-20 ${box}`} /></label>
      <label className="inline-flex items-center gap-1">Slab under the sunk room
        <select name="soffit" defaultValue={flat ? "flat" : "drops"} disabled={!canEdit} className={box}><option value="drops">drops too</option><option value="flat">stays level (only the floor is lower)</option></select></label>
      {canEdit ? <button className="rounded-md border border-graphite-700 px-2 py-0.5 text-graphite-200 hover:bg-graphite-800">Apply</button> : null}
    </form>
  );
}
