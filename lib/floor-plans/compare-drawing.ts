/**
 * Production drawings / vendor lists against the panel list: every panel code (or size) written in a DXF or CSV is counted
 * and set beside the design's own quantity. Same = blue, different = red (as SpeedPlot does it).
 */
import { parseCsv } from "./table-styles";

export type Found = { code: string; qty: number; w?: number; h?: number };
export type CompareRow = { code: string; w: number; h: number; list: number; drawing: number; status: "same" | "different" | "not on the drawing" | "not in the list"; as?: string };

/** One way of writing a code: capitals, "x" / "×" and spaces between the sizes become "-". */
export const normCode = (s: string) => s.toUpperCase().replace(/[×*]/g, "X").replace(/\s+/g, " ").trim()
  .replace(/^([A-Z]{1,5})[ _-]*(?=\d)/, "$1-").replace(/(\d)\s*X\s*(?=\d)/g, "$1-").replace(/(\d)\s*[_-]\s*(?=\d)/g, "$1-");
const CODE = /(?:^|[^A-Z0-9])([A-Z]{1,5}[ _-]*\d{2,4}\s*[-_X×*]\s*\d{2,4}(?:[-_]\d{2,4})?(?:\/[A-Z0-9@.+]+)?)(?![0-9])/g;
const QTY = [/(?:QTY|QUANTITY|NOS?)\s*[.:=-]*\s*(\d{1,5})\b/, /\b(\d{1,5})\s*(?:NOS?|PCS?|SETS?)\b/, /(?:^|\s)[X×]\s*(\d{1,5})\s*$/];

const qtyIn = (s: string) => { for (const q of QTY) { const m = s.match(q); if (m) return Number(m[1]); } return null; };
const sizeOf = (code: string) => { const m = code.split("/")[0].match(/(\d{2,4})-(\d{2,4})(?:-(\d{2,4}))?$/); return m ? (m[3] ? { w: Number(m[1]), h: Number(m[3]) } : { w: Number(m[1]), h: Number(m[2]) }) : {}; };

/** Texts of a drawing. A quantity beside the code ("× 12 nos", or its own text on the same line) is taken; otherwise every writing of the code is one panel. */
export function codesInTexts(texts: { text: string; x: number; y: number; h?: number }[], known: string[] = []): Found[] {
  // codes that are not written letters-size-size (stair panels such as "300+160 SPTR 1495"): looked for as they stand
  const odd = known.map((k) => k.toUpperCase()).filter((k) => { CODE.lastIndex = 0; const m = CODE.exec(k); CODE.lastIndex = 0; return k.length >= 5 && (!m || normCode(m[1]) !== normCode(k)); }).sort((a, b) => b.length - a.length);
  const got = new Map<string, number>();
  const qtyOnly = texts.flatMap((t) => { const s = t.text.toUpperCase().trim(), q = qtyIn(s); CODE.lastIndex = 0; return q != null && !CODE.test(s) ? [{ ...t, q }] : []; });
  for (const t of texts) {
    const s = t.text.toUpperCase(); CODE.lastIndex = 0;
    const o = odd.find((k) => s.includes(k));
    if (o) { const k = normCode(o); got.set(k, (got.get(k) ?? 0) + (qtyIn(s.slice(s.indexOf(o) + o.length)) ?? 1)); continue; }
    const ms = [...s.matchAll(CODE)]; if (!ms.length) continue;
    ms.forEach((m, i) => {
      const tail = s.slice(m.index! + m[0].length, ms[i + 1]?.index ?? s.length);
      let q = qtyIn(tail);
      if (q == null && ms.length === 1 && qtyOnly.length) {
        const h = t.h || 1; let best: { q: number; d: number } | null = null;
        for (const o of qtyOnly) { const dy = Math.abs(o.y - t.y), dx = o.x - t.x; if (dy > 2.5 * h || dx < -h || dx > 60 * h) continue; const d = dx + dy * 4; if (!best || d < best.d) best = { q: o.q, d }; }
        q = best?.q ?? null;
      }
      const code = normCode(m[1]), z = code.split("/")[0].match(/\d+/g)!.map(Number);
      if (Math.min(...z) < 25 || Math.max(...z) < 100) return;                    // panel numbers (F12-03), dates
      got.set(code, (got.get(code) ?? 0) + (q ?? 1));
    });
  }
  return [...got].map(([code, qty]) => ({ code, qty, ...sizeOf(code) }));
}

/** A list saved from Excel: the columns are found by their headings (code / panel / mark, qty / nos / quantity, width, height / length). */
export function codesInCsv(text: string): Found[] {
  const first = text.slice(0, 4000), semi = (first.match(/;/g) ?? []).length > (first.match(/,/g) ?? []).length;
  const rows = parseCsv(semi && !first.includes('"') ? text.replace(/,/g, ".").replace(/;/g, ",") : text);
  const got = new Map<string, Found>();
  let c = -1, q = -1, w = -1, h = -1;
  for (const r of rows) {
    const low = r.map((x) => x.toLowerCase().trim());
    const ci = low.findIndex((x) => /^(panel )?(code|panel|item code|item|panel name)$/.test(x)), qi = low.findIndex((x) => /^(total )?(qty|quantity|nos\.?|pcs|total qty|total nos)\.?$/.test(x));
    if (ci >= 0) { c = ci; const t = low.findIndex((x) => /^total (qty|nos|quantity)/.test(x)); q = t >= 0 ? t : qi; w = low.findIndex((x) => /^width/.test(x)); h = low.findIndex((x) => /^(height|length)/.test(x)); continue; }
    if (c < 0 || !r[c]?.trim() || !/\d/.test(r[c])) continue;
    const code = normCode(r[c]), n = q >= 0 ? Number(String(r[q] ?? "").replace(/[, ]/g, "")) : 1;
    if (!(n > 0)) continue;
    const e = got.get(code);
    if (e) e.qty += n; else got.set(code, { code, qty: n, ...sizeOf(code), ...(w >= 0 && Number(r[w]) > 0 ? { w: Number(r[w]) } : {}), ...(h >= 0 && Number(r[h]) > 0 ? { h: Number(r[h]) } : {}) });
  }
  return [...got.values()];
}

export function compareLists(list: { code: string; w: number; h: number; qty: number }[], found: Found[]): { rows: CompareRow[]; same: number; bad: number } {
  const mine = new Map<string, { code: string; w: number; h: number; qty: number }>();
  for (const r of list) { const k = normCode(r.code), e = mine.get(k); if (e) e.qty += r.qty; else mine.set(k, { ...r }); }
  const theirs = new Map(found.map((f) => [f.code, { ...f }]));
  const rows: CompareRow[] = [];
  const push = (m: { code: string; w: number; h: number; qty: number }, q: number, as?: string) => rows.push({ code: m.code, w: m.w, h: m.h, list: Math.round(m.qty), drawing: q, status: Math.round(m.qty) === q ? "same" : q ? "different" : "not on the drawing", ...(as ? { as } : {}) });
  const open: typeof list = [];
  for (const [k, m] of mine) { const f = theirs.get(k); if (f) { push(m, f.qty); theirs.delete(k); } else open.push(m); }
  // other names for the same panel ("W 600 x 2400" for WP-600-2400): same letter and same size, and no second candidate on either side
  const like = (a: { code: string; w?: number; h?: number }, m: { code: string; w: number; h: number }) => a.w != null && a.code[0] === m.code[0].toUpperCase() && !m.code.includes("/") && ((a.w === m.w && a.h === m.h) || (a.w === m.h && a.h === m.w));
  for (const m of open) {
    const c = [...theirs.values()].filter((f) => like(f, m));
    if (c.length === 1 && open.filter((x) => like(c[0], x)).length === 1) { push(m, c[0].qty, c[0].code); theirs.delete(c[0].code); } else push(m, 0);
  }
  for (const f of theirs.values()) rows.push({ code: f.code, w: f.w ?? 0, h: f.h ?? 0, list: 0, drawing: f.qty, status: "not in the list" });
  const order = { different: 0, "not on the drawing": 1, "not in the list": 2, same: 3 };
  rows.sort((a, b) => order[a.status] - order[b.status] || Math.max(b.list, b.drawing) - Math.max(a.list, a.drawing));
  const same = rows.filter((r) => r.status === "same").length;
  return { rows, same, bad: rows.length - same };
}
