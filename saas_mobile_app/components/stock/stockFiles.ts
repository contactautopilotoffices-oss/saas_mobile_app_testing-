/**
 * File output for the stock screens:
 *  - downloadStockFile: GET a binary file (the Excel report) from the mobile server
 *    with the bearer token, save it to the cache folder and open the share sheet
 *    (web: Blob + <a download>).
 *  - shareStockHtmlAsPdf: render HTML to an A4 PDF with react-native-html-to-pdf and
 *    share it (web: jsPDF doc.save()). Without the native module (Expo Go) the HTML
 *    itself is shared so it can still be printed from a browser.
 */

import { NativeModules, Platform } from 'react-native';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { getSupabaseToken } from '@/utils/supabase/mobile-auth';

const MOBILE_SERVER_URL = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL ?? 'http://192.168.31.236:3000';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const XLSX_UTI = 'org.openxmlformats.spreadsheetml.sheet';

function errorFromBody(text: string, fallback: string): string {
  if (!text) return fallback;
  try {
    const parsed = JSON.parse(text);
    return parsed?.error || parsed?.message || fallback;
  } catch {
    return text.length < 200 ? text : fallback;
  }
}

function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, '_');
}

/** Filename from Content-Disposition / X-Filename, else the fallback. */
function filenameFrom(res: Response, fallback: string): string {
  const header = res.headers.get('X-Filename') || '';
  if (header) return header;
  const disposition = res.headers.get('Content-Disposition') || '';
  const m = disposition.match(/filename="?([^";]+)"?/i);
  return m?.[1] || fallback;
}

/**
 * Download a file from the mobile server and open the share sheet.
 * Throws with the server's error message when the request fails.
 */
export async function downloadStockFile(endpoint: string, fallbackName: string, mimeType = XLSX_MIME): Promise<void> {
  const send = async (forceRefresh: boolean) => {
    const token = await getSupabaseToken(forceRefresh);
    return fetch(`${MOBILE_SERVER_URL}${endpoint}`, {
      method: 'GET',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  };
  let res = await send(false);
  if (res.status === 401) res = await send(true);
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(errorFromBody(text, `Download failed (${res.status})`));
  }

  const name = safeFileName(filenameFrom(res, fallbackName));
  const bytes = new Uint8Array(await res.arrayBuffer());
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);

  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  await Sharing.shareAsync(file.uri, {
    mimeType,
    dialogTitle: name,
    UTI: mimeType === XLSX_MIME ? XLSX_UTI : undefined,
  });
}

const RNHTMLtoPDF: { convert?: (o: Record<string, unknown>) => Promise<{ filePath?: string }> } | undefined =
  (NativeModules as any).RNHTMLtoPDF;

/** A4 at 72 dpi: the page size react-native-html-to-pdf renders at. */
export const PDF_PAGE_WIDTH = 595;
export const PDF_PAGE_HEIGHT = 842;

export async function shareStockHtmlAsPdf(html: string, fileName: string): Promise<'pdf' | 'html'> {
  const base = fileName.replace(/\.pdf$/i, '').replace(/[^\w.-]+/g, '_');
  if (RNHTMLtoPDF?.convert) {
    const res = await RNHTMLtoPDF.convert({
      html,
      fileName: base,
      directory: Platform.OS === 'ios' ? 'Documents' : undefined,
      base64: false,
      width: PDF_PAGE_WIDTH,
      height: PDF_PAGE_HEIGHT,
      padding: 0,
    });
    if (!res?.filePath) throw new Error('Could not create the PDF');
    const uri = res.filePath.startsWith('file://') ? res.filePath : `file://${res.filePath}`;
    if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
    await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `${base}.pdf`, UTI: 'com.adobe.pdf' });
    return 'pdf';
  }
  const file = new File(Paths.cache, `${base}.html`);
  if (file.exists) file.delete();
  file.create();
  file.write(html);
  if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this device');
  await Sharing.shareAsync(file.uri, { mimeType: 'text/html', dialogTitle: `${base}.html`, UTI: 'public.html' });
  return 'html';
}
