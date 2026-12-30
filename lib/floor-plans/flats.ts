/**
 * Flats of the floor: every room (deck zone) belongs to a flat, so each panel can be marked, packed and counted per flat.
 * The rooms are grouped by position (zoneAreas); the user names the flats from left to right and moves single rooms.
 */
import type { Zone } from "./zones";
import { csvRow, csvText, zoneAreas } from "./package";

export type FlatsSetting = { names: string[]; moves?: Record<string, string> };

export function cleanFlats(names: string, moves: string): FlatsSetting | null {
  const n = [...new Set(names.split(/[,;\n]/).map((x) => x.trim().replace(/[^\w .\-/]/g, "").slice(0, 16)).filter(Boolean))].slice(0, 12);
  if (!n.length) return null;
  const mv: Record<string, string> = {};
  for (const p of moves.split(/[,;\n]/)) {
    const m = p.trim().match(/^(M\d+(?:\s+M\d+)*)\s*[=:]\s*(.+)$/i); if (!m) continue;
    const to = n.find((x) => x.toLowerCase() === m[2].trim().toLowerCase()); if (!to) continue;
    for (const z of m[1].toUpperCase().split(/\s+/)) mv[z] = to;
  }
  return { names: n, ...(Object.keys(mv).length ? { moves: mv } : {}) };
}

/** Zone → flat name (or area A1, A2 … when no flats are named). */
export function flatOf(zones: Zone[], flats: FlatsSetting | undefined, areasK: number): Map<string, string> {
  if (!flats?.names?.length) return zoneAreas(zones, areasK);
  const a = zoneAreas(zones, flats.names.length), out = new Map<string, string>();
  for (const [z, k] of a) out.set(z, flats.moves?.[z] ?? flats.names[Number(k.slice(1)) - 1] ?? flats.names[0]);
  return out;
}

export type FlatPanel = { no: string; flat: string; zone: string; type: "Deck" | "Wall"; code: string; w: number; h: number; k: number; inFlat: number; onFloor: number };

/** Every numbered panel with its flat and how often the same panel comes again (in the flat and on the floor). */
export function panelsByFlat(o: { zones: Zone[]; wallPanels: { no: string; face: string; code: string; w: number; h: number }[]; zoneOfFace: (f: string) => string | undefined; flat: Map<string, string> }): FlatPanel[] {
  const rows: FlatPanel[] = [];
  const add = (r: Omit<FlatPanel, "k" | "inFlat" | "onFloor">) => rows.push({ ...r, k: 0, inFlat: 0, onFloor: 0 });
  for (const z of o.zones) for (const p of z.panels) add({ no: p.no, flat: o.flat.get(z.code) ?? "Common", zone: z.code, type: "Deck", code: p.code, w: p.w, h: p.L });
  for (const w of o.wallPanels) { const z = o.zoneOfFace(w.face); add({ no: w.no, flat: (z && o.flat.get(z)) || "Common", zone: z ?? "", type: "Wall", code: w.code, w: w.w, h: w.h }); }
  const nf = new Map<string, number>(), na = new Map<string, number>();
  for (const r of rows) { na.set(r.code, (na.get(r.code) ?? 0) + 1); const k = `${r.flat}|${r.code}`; nf.set(k, (nf.get(k) ?? 0) + 1); r.k = nf.get(k)!; }
  for (const r of rows) { r.inFlat = nf.get(`${r.flat}|${r.code}`)!; r.onFloor = na.get(r.code)!; }
  return rows;
}

export function flatsCsv(rows: FlatPanel[], title: string): string {
  const flats = [...new Set(rows.map((r) => r.flat))];
  const out = [csvRow([`PANELS BY FLAT — ${title}`]), csvRow(["Panel mark = flat / panel number. \"3 of 12\" = the 3rd of 12 equal panels in that flat."]), ""];
  // how often each panel is used in every flat
  out.push(csvRow(["Code", "Width mm", "Height / length mm", ...flats, "Whole floor"]));
  const codes = new Map<string, FlatPanel>(); for (const r of rows) if (!codes.has(r.code)) codes.set(r.code, r);
  const count = new Map<string, number>(); for (const r of rows) count.set(`${r.flat}|${r.code}`, r.inFlat);
  for (const r of [...codes.values()].sort((a, b) => a.type.localeCompare(b.type) || b.onFloor - a.onFloor)) out.push(csvRow([r.code, r.w, r.h, ...flats.map((f) => count.get(`${f}|${r.code}`) ?? ""), r.onFloor]));
  out.push(csvRow(["TOTAL", "", "", ...flats.map((f) => rows.filter((r) => r.flat === f).length), rows.length]), "");
  out.push(csvRow(["Flat", "Panel mark", "Room", "Type", "Code", "Width mm", "Height / length mm", "Repeat in the flat", "Same panel on the floor"]));
  for (const f of flats) for (const r of rows) if (r.flat === f) out.push(csvRow([f, `${f} / ${r.no}`, r.zone, r.type, r.code, r.w, r.h, `${r.k} of ${r.inFlat}`, r.onFloor]));
  return csvText(out);
}
