/**
 * Asset QR label sheet — port of web AssetQRLabelsModal (jsPDF) as HTML for
 * react-native-html-to-pdf (shared through shareStockHtmlAsPdf).
 *
 * Same A4 layout as web: 3 columns x 6 rows (18 labels per page), each card with
 * the QR, the asset name in a pink pill and the asset code underneath. The QR
 * holds the same URL web prints, `${web origin}/a/${qr_token}`, so labels printed
 * from web and from the app open the same public asset page and scan the same way
 * in the app scanner.
 *
 * Difference from web: web draws the Autopilot "A" on a white plate in the middle
 * of the QR (error correction H). The app's encoder (components/checklist/qrEncoder)
 * supports level M only, so the labels are plain QR codes without the logo plate.
 */

import { encodeQR } from '@/components/checklist/qrEncoder';
import { PDF_PAGE_WIDTH, PDF_PAGE_HEIGHT } from '@/components/stock/stockFiles';
import { assetScanUrl, type LabelAsset } from '@/services/assetService';

export const LABEL_COLS = 3;
export const LABEL_ROWS = 6;
const PAGE_W = 210;
const MARGIN = 8;
const CELL_W = (PAGE_W - MARGIN * 2) / LABEL_COLS;
const CELL_H = (297 - MARGIN * 2) / LABEL_ROWS;
const CARD_PAD = 1.5;
const QR_SIZE_MM = 30;
const QR_TOP_PAD = 1.5;
const PILL_GAP = 1.5;
const PILL_H = 6.5;
const QUIET = 4;

const MM = PDF_PAGE_WIDTH / PAGE_W;
const px = (mm: number) => `${(mm * MM).toFixed(2)}px`;

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** QR modules as one SVG path (with a 4-module quiet zone), or null if the value cannot be encoded. */
export function qrPath(value: string): { d: string; dim: number } | null {
  let matrix: boolean[][];
  try {
    matrix = encodeQR(value);
  } catch {
    return null;
  }
  let d = '';
  matrix.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) d += `M${x + QUIET} ${y + QUIET}h1v1h-1z`;
    })
  );
  return { d, dim: matrix.length + QUIET * 2 };
}

function qrSvg(value: string, sizeMm: number): string {
  const qr = qrPath(value);
  if (!qr) return '';
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${px(sizeMm)}" height="${px(sizeMm)}" viewBox="0 0 ${qr.dim} ${qr.dim}" shape-rendering="crispEdges"><rect width="${qr.dim}" height="${qr.dim}" fill="#ffffff"/><path d="${qr.d}" fill="#000000"/></svg>`;
}

export function buildAssetLabelsHtml(assets: LabelAsset[]): string {
  const perPage = LABEL_COLS * LABEL_ROWS;
  const pages: string[] = [];
  for (let start = 0; start < assets.length; start += perPage) {
    const cells = assets.slice(start, start + perPage).map((asset, i) => {
      const col = i % LABEL_COLS;
      const row = Math.floor(i / LABEL_COLS);
      const x = MARGIN + col * CELL_W;
      const y = MARGIN + row * CELL_H;
      const cardW = CELL_W - CARD_PAD * 2;
      const pillW = cardW - 3;
      return (
        `<div class="card" style="left:${px(x + CARD_PAD)};top:${px(y + CARD_PAD)};width:${px(cardW)};height:${px(CELL_H - CARD_PAD * 2)}">` +
        `<div class="qr" style="margin-top:${px(QR_TOP_PAD)}">${qrSvg(assetScanUrl(asset.qr_token), QR_SIZE_MM)}</div>` +
        `<div class="pill" style="margin-top:${px(PILL_GAP)};width:${px(pillW)};height:${px(PILL_H)};border-radius:${px(PILL_H / 2)}">${esc(asset.name)}</div>` +
        `<div class="code">${esc(asset.asset_code)}</div></div>`
      );
    });
    pages.push(`<div class="page">${cells.join('')}</div>`);
  }

  return `<!DOCTYPE html><html><head><meta charset="utf-8"/><style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    @page { size: A4; margin: 0; }
    body { font-family: Helvetica, Arial, sans-serif; color: #141418; }
    .page { position: relative; width: ${PDF_PAGE_WIDTH}px; height: ${PDF_PAGE_HEIGHT - 1}px; overflow: hidden; page-break-after: always; }
    .page:last-child { page-break-after: auto; }
    .card { position: absolute; border: 0.7px solid #e6e6eb; border-radius: ${px(2.5)}; display: flex; flex-direction: column; align-items: center; }
    .qr { line-height: 0; }
    .pill { background: #FDEAF1; border: 0.85px solid #EC4899; display: flex; align-items: center; justify-content: center; padding: 0 ${px(2)}; font-size: 8pt; font-weight: bold; color: #141418; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .code { margin-top: ${px(0.8)}; font-size: 6pt; color: #8c8c94; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 95%; }
  </style></head><body>${pages.join('')}</body></html>`;
}

/** Web file name: asset_qr_labels_<property>.pdf */
export function assetLabelsFileName(propertyName?: string): string {
  return `asset_qr_labels_${(propertyName || 'property').replace(/\s+/g, '_')}.pdf`;
}
