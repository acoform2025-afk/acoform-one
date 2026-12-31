/**
 * The finished panel layout of a plan, kept in storage beside the drawing (gzip JSON), so a big drawing is worked out
 * once and then opens quickly — also after the server has slept or restarted. One file per plan and option set; it holds
 * the key it was made for (plan version, rules, catalogue, project facts, program version) and is only used when that
 * key is still the same. Reading and writing go through the user's own access rights; a failure only means "work it out".
 */
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import type { createClient } from "@/lib/supabase/server";

type Supa = Awaited<ReturnType<typeof createClient>>;
type P2 = [number, number];
const FORMAT = 1, MAX_BYTES = 200_000_000;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export const runKeyHash = (key: string) => sha(`${FORMAT}|${process.env.ENGINE_STAMP ?? ""}|${key}`);
/** Same folder rule as the drawings (tenant first). The test site keeps its own files. */
export function savedRunPath(tenantId: string, planId: string, q: { h?: string; kg?: string; prop?: string }): string {
  const site = (process.env.RENDER_SERVICE_NAME ?? "local").replace(/[^\w-]/g, "").slice(0, 40) || "local";
  return `${tenantId}/results/${site}/${planId}-${sha(JSON.stringify([q.h ?? "", q.kg ?? "", q.prop ?? ""])).slice(0, 10)}.json.gz`;
}

/** toMm is a scale and a shift per axis: kept as four numbers. */
const lineOf = (f: (p: P2) => P2) => { const [x0, y0] = f([0, 0]), [x1, y1] = f([1000, 1000]); return [x0, (x1 - x0) / 1000, y0, (y1 - y0) / 1000]; };
const fromLine = ([x0, kx, y0, ky]: number[]) => (p: P2): P2 => [x0 + p[0] * kx, y0 + p[1] * ky];

type Run = { shell: { toMm: (p: P2) => P2 }; inp: { shell: unknown; readFrame?: unknown } };

export function packRun(hash: string, run: Run): Buffer {
  const { shell, inp, ...rest } = run as Run & Record<string, unknown>;
  // the shell is held once (inp.shell is the same object); the reader's own frame is only for the training record, which reads the drawing itself
  return gzipSync(JSON.stringify({ f: FORMAT, hash, mm: lineOf(shell.toMm), shell, inp: { ...inp, shell: undefined, readFrame: undefined }, rest }), { level: 5 });
}
export function unpackRun<T>(hash: string, buf: Uint8Array): T | null {
  const d = JSON.parse(gunzipSync(buf, { maxOutputLength: MAX_BYTES }).toString("utf8")) as { f?: number; hash?: string; mm?: number[]; shell?: object; inp?: object; rest?: object };
  if (d.f !== FORMAT || d.hash !== hash || !d.shell || !d.inp || !d.rest || !Array.isArray(d.mm) || d.mm.length !== 4 || !d.mm.every(Number.isFinite)) return null;
  const shell = { ...d.shell, toMm: fromLine(d.mm) };
  return { ...d.rest, shell, inp: { ...d.inp, shell, readFrame: null } } as T;
}

export async function loadSavedRun<T>(supabase: Supa, path: string, hash: string): Promise<T | null> {
  try {
    const { data } = await supabase.storage.from("floor-plans").download(path);
    return data ? unpackRun<T>(hash, new Uint8Array(await data.arrayBuffer())) : null;
  } catch { return null; }
}
export async function saveRun(supabase: Supa, path: string, hash: string, run: Run): Promise<void> {
  try { await supabase.storage.from("floor-plans").upload(path, packRun(hash, run), { contentType: "application/gzip", upsert: true }); } catch { /* a view-only user, or no space: worked out again next time */ }
}
