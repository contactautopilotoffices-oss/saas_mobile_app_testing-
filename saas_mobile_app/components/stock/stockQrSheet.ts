/**
 * QR sheet PDF of stock items, port of web StockQRSheetModal (jsPDF) as HTML for
 * react-native-html-to-pdf. Same A4 layout: grouped by category (alphabetical,
 * 'Other' last, items by name), a heading per category, 4 QR codes per row with the
 * item name (max 2 lines) and code under each, "(continued)" headings on new pages,
 * and a "title | date | Page x of y" header on every page.
 *
 * The QR holds the same value the stock scanner already looks up (barcode, else the
 * item code), so codes printed from web and from here scan the same way.
 */

import { encodeQR } from '@/components/checklist/qrEncoder';
import { PDF_PAGE_HEIGHT, PDF_PAGE_WIDTH } from './stockFiles';

export interface QRSheetItem {
  id: string;
  name: string;
  item_code: string;
  barcode?: string | null;
  category?: string | null;
}

export const QR_SHEET_COLS = 4;
const NO_CATEGORY = 'Other';

// Web layout in millimetres, drawn here in PDF points (A4 = 595 x 842).
const MM = PDF_PAGE_WIDTH / 210;
const PAGE_H = 297;
const MARGIN = 8;
const HEADER_H = 8;
const SECTION_H = 9;
const CELL_W = (210 - MARGIN * 2) / QR_SHEET_COLS;
const CELL_H = 50;
const QR_SIZE_MM = 34;
const QUIET = 4;

/** What the stock scanner reads: the item's barcode, or its code if it has none. */
export const qrValue = (item: QRSheetItem) => item.barcode || item.item_code;

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const px = (mm: number) => `${(mm * MM).toFixed(2)}px`;

function qrSvg(value: string, sizeMm: number): string {
  let matrix: boolean[][];
  try {
    matrix = encodeQR(value);
  } catch {
    return '';
  }
  const dim = matrix.length + QUIET * 2;
  let d = '';
  matrix.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) d += `M${x + QUIET} ${y + QUIET}h1v1h-1z`;
    })
  );
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px(sizeMm)}" height="${px(sizeMm)}" viewBox="0 0 ${dim} ${dim}" shape-rendering="crispEdges"><rect width="${dim}" height="${dim}" fill="#ffffff"/><path d="${d}" fill="#000000"/></svg>`;
}

/** Categories in alphabetical order ('Other' last), items by name inside each (web groups). */
export function groupQrItems(items: QRSheetItem[]): [string, QRSheetItem[]][] {
  const byCategory = new Map<string, QRSheetItem[]>();
  for (const item of items) {
    const key = item.category || NO_CATEGORY;
    if (!byCategory.has(key)) byCategory.set(key, []);
    byCategory.get(key)!.push(item);
  }
  return [...byCategory.entries()]
    .sort(([a], [b]) => (a === NO_CATEGORY ? 1 : b === NO_CATEGORY ? -1 : a.localeCompare(b)))
    .map(([name, rows]) => [name, [...rows].sort((a, b) => a.name.localeCompare(b.name))]);
}

export function buildQrSheetHtml(items: QRSheetItem[], propertyName: string | undefined, category: string): string {
  const groups = groupQrItems(items);
  const title = `${propertyName || 'Property'} - Stock QR Codes${category ? ` (${category})` : ''}`;
  const dateText = new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  const top = MARGIN + HEADER_H;
  const bottom = PAGE_H - MARGIN;

  const pages: string[][] = [[]];
  let y = top;
  const current = () => pages[pages.length - 1];
  const newPage = () => {
    pages.push([]);
    y = top;
  };

  const drawSection = (name: string, count: number, continued: boolean) => {
    current().push(
      `<div class="sec" style="left:${px(MARGIN + 1)};top:${px(y + 1)};width:${px(210 - MARGIN * 2 - 2)};height:${px(SECTION_H - 2)}">` +
        `<span class="sec-name">${esc(name)}${continued ? ' (continued)' : ''}</span>` +
        `<span class="sec-count">${count} item${count === 1 ? '' : 's'}</span></div>`
    );
    y += SECTION_H;
  };

  for (const [name, rows] of groups) {
    // Never leave a heading alone at the bottom of a page.
    if (y + SECTION_H + CELL_H > bottom) newPage();
    drawSection(name, rows.length, false);

    for (let i = 0; i < rows.length; i++) {
      const col = i % QR_SHEET_COLS;
      if (col === 0 && i > 0) y += CELL_H;
      if (col === 0 && y + CELL_H > bottom) {
        newPage();
        drawSection(name, rows.length, true);
      }
      const item = rows[i];
      const x = MARGIN + col * CELL_W;
      current().push(
        `<div class="cell" style="left:${px(x + 1)};top:${px(y + 1)};width:${px(CELL_W - 2)};height:${px(CELL_H - 2)}">` +
          `<div class="qr" style="margin-top:${px(1.5)}">${qrSvg(qrValue(item), QR_SIZE_MM)}</div>` +
          `<div class="name" style="width:${px(CELL_W - 6)}">${esc(item.name)}</div>` +
          `<div class="code">${esc(item.item_code)}</div></div>`
      );
    }
    y += CELL_H;
  }

  const total = pages.length;
  const body = pages
    .map(
      (els, idx) =>
        `<div class="page">` +
        `<div class="hdr-title" style="left:${px(MARGIN)};top:${px(MARGIN)}">${esc(title)}</div>` +
        `<div class="hdr-meta" style="right:${px(MARGIN)};top:${px(MARGIN + 0.5)}">${esc(dateText)}&nbsp;&nbsp;|&nbsp;&nbsp;Page ${idx + 1} of ${total}</div>` +
        els.join('') +
        `</div>`
    )
    .join('');

  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    @page { size: A4; margin: 0; }
    body { font-family: Helvetica, Arial, sans-serif; color: #141418; }
    .page { position: relative; width: ${PDF_PAGE_WIDTH}px; height: ${PDF_PAGE_HEIGHT - 1}px; overflow: hidden; page-break-after: always; }
    .page:last-child { page-break-after: auto; }
    .hdr-title { position: absolute; font-size: 10pt; font-weight: bold; color: #141418; }
    .hdr-meta { position: absolute; font-size: 8pt; color: #82828a; }
    .sec { position: absolute; background: #f1f5f9; border-radius: 4px; display: flex; align-items: center; justify-content: space-between; padding: 0 ${px(3)}; }
    .sec-name { font-size: 9pt; font-weight: bold; color: #141418; }
    .sec-count { font-size: 7.5pt; color: #82828a; }
    .cell { position: absolute; border: 0.7px solid #e1e1e6; border-radius: 6px; display: flex; flex-direction: column; align-items: center; }
    .qr { line-height: 0; }
    .name { margin-top: 2px; font-size: 8pt; font-weight: bold; text-align: center; line-height: 1.15; overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
    .code { position: absolute; bottom: ${px(1.5)}; left: 0; right: 0; font-size: 6pt; color: #82828a; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding: 0 4px; }
  </style></head><body>${body}</body></html>`;
}

export function qrSheetFileName(propertyName: string | undefined, category: string): string {
  const safe = (propertyName || 'property').replace(/[^a-zA-Z0-9]+/g, '_');
  return `stock_qr_codes_${safe}${category ? `_${category.replace(/[^a-zA-Z0-9]+/g, '_')}` : ''}.pdf`;
}

/**
 * One item's QR label (web StockItemList "Download QR"): the same QR value and renderer
 * as the sheet, large and centred on one A4 page with the item name and code below.
 */
export function buildItemQrHtml(item: QRSheetItem, propertyName?: string): string {
  const QR_MM = 90;
  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    @page { size: A4; margin: 0; }
    body { font-family: Helvetica, Arial, sans-serif; color: #141418; }
    .page { width: ${PDF_PAGE_WIDTH}px; height: ${PDF_PAGE_HEIGHT - 1}px; display: flex; flex-direction: column; align-items: center; padding-top: ${px(40)}; }
    .qr { line-height: 0; border: 0.7px solid #e1e1e6; border-radius: 8px; padding: ${px(4)}; }
    .name { margin-top: ${px(8)}; font-size: 18pt; font-weight: bold; text-align: center; max-width: ${px(170)}; }
    .code { margin-top: ${px(3)}; font-size: 11pt; color: #55555c; text-align: center; }
    .prop { margin-top: ${px(2)}; font-size: 9pt; color: #82828a; text-align: center; }
  </style></head><body><div class="page">` +
    `<div class="qr">${qrSvg(qrValue(item), QR_MM)}</div>` +
    `<div class="name">${esc(item.name)}</div>` +
    `<div class="code">${esc(item.item_code)}${item.category ? ` &middot; ${esc(item.category)}` : ''}</div>` +
    (propertyName ? `<div class="prop">${esc(propertyName)}</div>` : '') +
    `</div></body></html>`;
}

/** Web file name: qr-<name>-<code> (here .pdf). */
export function itemQrFileName(item: QRSheetItem): string {
  return `qr-${item.name.replace(/\s+/g, '_')}-${item.item_code || 'item'}.pdf`;
}
