/**
 * Minimal .xlsx reader for the PPM 52-week import.
 *
 * The web app parses the upload with SheetJS:
 *   XLSX.read(buffer, { cellDates: false })
 *   XLSX.utils.sheet_to_json(firstSheet, { header: 1, defval: null, raw: true })
 * The mobile server has no `xlsx` dependency, so this reads the same thing
 * straight from the OOXML zip with Node's zlib: the FIRST sheet (workbook
 * order) as an array of rows, each row an array of raw cell values
 * (numbers stay numbers, so dates stay Excel serials; empty cells are null;
 * blank rows inside the used range are kept, like header:1 does).
 *
 * Only what the importer needs is supported: shared / inline / formula
 * strings, numbers, booleans. No styles, no formulas evaluation, no ZIP64.
 *
 * `_lib` is a private folder, so nothing here is routed.
 */

import { inflateRawSync } from "zlib";

export type CellValue = string | number | boolean | null;

interface ZipEntry {
  method: number;
  compSize: number;
  localOffset: number;
}

function readZipEntries(buf: Buffer): Map<string, ZipEntry> {
  // End of central directory record: last 22 bytes + up to 64 KiB comment.
  let eocd = -1;
  const stop = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= stop; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error("Not a valid .xlsx file");

  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = new Map<string, ZipEntry>();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) {
      throw new Error("Corrupt .xlsx file (zip directory)");
    }
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOffset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen).replace(/^\/+/, "");
    entries.set(name.toLowerCase(), { method, compSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readEntry(buf: Buffer, entries: Map<string, ZipEntry>, name: string): string | null {
  const e = entries.get(name.replace(/^\/+/, "").toLowerCase());
  if (!e) return null;
  const lh = e.localOffset;
  if (buf.readUInt32LE(lh) !== 0x04034b50) throw new Error("Corrupt .xlsx file (zip entry)");
  const nameLen = buf.readUInt16LE(lh + 26);
  const extraLen = buf.readUInt16LE(lh + 28);
  const start = lh + 30 + nameLen + extraLen;
  const data = buf.subarray(start, start + e.compSize);
  if (e.method === 0) return data.toString("utf8");
  if (e.method === 8) return inflateRawSync(data).toString("utf8");
  throw new Error(`Unsupported .xlsx compression (method ${e.method})`);
}

function unescapeXml(s: string): string {
  return s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    // OOXML escapes control characters as _xHHHH_ (SheetJS decodes these too).
    .replace(/_x([0-9a-fA-F]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

function attr(attrs: string, name: string): string | null {
  const m = attrs.match(new RegExp(`(?:^|\\s)${name}\\s*=\\s*"([^"]*)"`));
  return m ? m[1] : null;
}

/** Concatenate the <t> runs of a string item, skipping phonetic (<rPh>) runs. */
function textOf(xml: string): string {
  const cleaned = xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, "");
  let out = "";
  const re = /<(?:\w+:)?t\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?t>)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(cleaned))) out += m[1] ?? "";
  return unescapeXml(out);
}

/** "AB12" -> { r: 11, c: 27 } (0-based). */
function decodeRef(ref: string): { r: number; c: number } | null {
  const m = ref.match(/^\$?([A-Z]+)\$?(\d+)$/i);
  if (!m) return null;
  let c = 0;
  for (const ch of m[1].toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64);
  return { r: parseInt(m[2], 10) - 1, c: c - 1 };
}

function resolveTarget(target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  // Relative to xl/
  const parts = ("xl/" + target).split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

function firstSheetPath(buf: Buffer, entries: Map<string, ZipEntry>): string {
  const workbook = readEntry(buf, entries, "xl/workbook.xml");
  const rels = readEntry(buf, entries, "xl/_rels/workbook.xml.rels");
  if (workbook && rels) {
    const sheet = workbook.match(/<(?:\w+:)?sheet\b([^>]*)\/?>/);
    const rid = sheet ? sheet[1].match(/\s\w+:id\s*=\s*"([^"]+)"/)?.[1] : null;
    if (rid) {
      const relRe = /<(?:\w+:)?Relationship\b([^>]*)\/?>/g;
      let m: RegExpExecArray | null;
      while ((m = relRe.exec(rels))) {
        if (attr(m[1], "Id") === rid) {
          const target = attr(m[1], "Target");
          if (target) return resolveTarget(target);
        }
      }
    }
  }
  // Fallback: the lowest-numbered worksheet part.
  const sheets = Array.from(entries.keys())
    .filter((n) => /^xl\/worksheets\/[^/]+\.xml$/.test(n))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (sheets.length === 0) throw new Error("The workbook has no worksheets");
  return sheets[0];
}

/**
 * Read the first worksheet of an .xlsx file as rows of raw values, with the
 * same shape SheetJS sheet_to_json({ header: 1, defval: null, raw: true })
 * gives (row/column 0 = top-left of the sheet's used range).
 */
export function readFirstSheetRows(buf: Buffer): CellValue[][] {
  const entries = readZipEntries(buf);

  const sharedXml = readEntry(buf, entries, "xl/sharedStrings.xml");
  const shared: string[] = [];
  if (sharedXml) {
    const siRe = /<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g;
    let m: RegExpExecArray | null;
    while ((m = siRe.exec(sharedXml))) shared.push(textOf(m[1] ?? ""));
  }

  const sheetXml = readEntry(buf, entries, firstSheetPath(buf, entries));
  if (!sheetXml) throw new Error("Could not read the first worksheet");

  const cells: Array<{ r: number; c: number; v: CellValue }> = [];
  let minR = Infinity;
  let minC = Infinity;
  let maxR = -1;

  const rowRe = /<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g;
  const cellRe = /<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g;
  let rowMatch: RegExpExecArray | null;
  let rowIdx = -1;
  while ((rowMatch = rowRe.exec(sheetXml))) {
    const rAttr = attr(rowMatch[1], "r");
    rowIdx = rAttr ? parseInt(rAttr, 10) - 1 : rowIdx + 1;
    const body = rowMatch[2];
    if (!body) continue;
    let colIdx = -1;
    let cellMatch: RegExpExecArray | null;
    cellRe.lastIndex = 0;
    while ((cellMatch = cellRe.exec(body))) {
      const attrs = cellMatch[1];
      const inner = cellMatch[2] ?? "";
      const ref = attr(attrs, "r");
      const pos = ref ? decodeRef(ref) : null;
      const r = pos ? pos.r : rowIdx;
      colIdx = pos ? pos.c : colIdx + 1;

      const t = attr(attrs, "t") || "n";
      const vMatch = inner.match(/<(?:\w+:)?v\b[^>]*>([\s\S]*?)<\/(?:\w+:)?v>/);
      const raw = vMatch ? unescapeXml(vMatch[1]) : null;

      let v: CellValue = null;
      if (t === "inlineStr") {
        const is = inner.match(/<(?:\w+:)?is\b[^>]*>([\s\S]*?)<\/(?:\w+:)?is>/);
        if (!is) continue;
        v = textOf(is[1]);
      } else if (raw === null) {
        continue; // styled-only cell: SheetJS creates no cell, defval applies
      } else if (t === "s") {
        v = shared[parseInt(raw, 10)] ?? "";
      } else if (t === "str" || t === "d") {
        v = raw;
      } else if (t === "b") {
        v = raw === "1" || raw.toLowerCase() === "true";
      } else if (t === "e") {
        v = null;
      } else {
        if (raw.trim() === "") continue; // e.g. formula without a cached value
        const n = Number(raw);
        v = Number.isFinite(n) ? n : raw;
      }

      cells.push({ r, c: colIdx, v });
      if (r < minR) minR = r;
      if (colIdx < minC) minC = colIdx;
      if (r > maxR) maxR = r;
    }
  }

  // SheetJS indexes rows/columns from the start of the sheet's !ref range.
  const dim = sheetXml.match(/<(?:\w+:)?dimension\b[^>]*\sref\s*=\s*"([^"]+)"/);
  const dimStart = dim ? decodeRef(dim[1].split(":")[0]) : null;
  const startR = dimStart ? Math.min(dimStart.r, minR) : minR;
  const startC = dimStart ? Math.min(dimStart.c, minC) : minC;

  if (cells.length === 0 || !Number.isFinite(startR)) return [];

  const rows: CellValue[][] = Array.from({ length: maxR - startR + 1 }, () => []);
  for (const cell of cells) {
    const row = rows[cell.r - startR];
    const c = cell.c - startC;
    while (row.length < c) row.push(null);
    row[c] = cell.v;
  }
  return rows;
}

/**
 * Excel serial -> { y, m, d }, the same arithmetic as SheetJS
 * SSF.parse_date_code (1900 date system, including Excel's fake 1900-02-29).
 * Pure UTC arithmetic: no timezone shifts.
 */
export function parseExcelSerial(serial: number): { y: number; m: number; d: number } | null {
  if (!Number.isFinite(serial) || serial < 0 || serial > 2958465) return null;
  let date = Math.floor(serial);
  if (date === 60) return { y: 1900, m: 2, d: 29 };
  if (date === 0) return { y: 1900, m: 1, d: 0 };
  if (date > 60) date -= 1;
  const dt = new Date(Date.UTC(1900, 0, 1) + (date - 1) * 86400000);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}
