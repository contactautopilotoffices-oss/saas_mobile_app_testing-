/**
 * File transfer helpers for the water and cafeteria screens:
 *  - downloadServerFile: GET a binary/CSV file from the mobile server with the
 *    bearer token and open the share sheet (web: blob + <a download>).
 *  - pickSpreadsheet: system file picker (expo-file-system File.pickFileAsync),
 *    restricted to the given extensions.
 *  - uploadServerFile: multipart POST to the mobile server.
 *  - shareTextFile: write a client-built CSV to the cache and share it.
 */

import { Alert } from 'react-native';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { getSupabaseToken } from '@/utils/supabase/mobile-auth';

const MOBILE_SERVER_URL = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL ?? 'http://192.168.31.236:3000';

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const XLSX_UTI = 'org.openxmlformats.spreadsheetml.sheet';
const CSV_UTI = 'public.comma-separated-values-text';

const EXT_TO_MIME: Record<string, string> = {
  csv: 'text/csv',
  xlsx: XLSX_MIME,
  xls: 'application/vnd.ms-excel',
};

function errorFromBody(text: string, fallback: string): string {
  if (!text) return fallback;
  try {
    const parsed = JSON.parse(text);
    return parsed?.error || parsed?.message || fallback;
  } catch {
    return text.length < 200 ? text : fallback;
  }
}

/** "Server error 403: {"error":"..."}" (serverApi) -> "...". */
export function cleanServerError(message?: string | null): string {
  const raw = message || 'Request failed';
  const m = raw.match(/^Server error \d+:\s*([\s\S]*)$/);
  return m ? errorFromBody(m[1], raw) : raw;
}

async function authorizedFetch(endpoint: string, init: { method: string; body?: any }): Promise<Response> {
  const send = async (forceRefresh: boolean) => {
    const token = await getSupabaseToken(forceRefresh);
    return fetch(`${MOBILE_SERVER_URL}${endpoint}`, {
      method: init.method,
      body: init.body,
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  };
  let res = await send(false);
  if (res.status === 401) res = await send(true);
  return res;
}

async function shareFile(file: File, filename: string, mimeType: string) {
  const uti = mimeType === 'text/csv' ? CSV_UTI : mimeType === XLSX_MIME ? XLSX_UTI : undefined;
  if (await Sharing.isAvailableAsync()) {
    await Sharing.shareAsync(file.uri, { mimeType, dialogTitle: filename, UTI: uti });
  } else {
    Alert.alert('Export Saved', `Saved as ${filename}`);
  }
}

/**
 * Download a file from the mobile server and open the share sheet.
 * Throws with the server's error message when the request fails.
 */
export async function downloadServerFile(endpoint: string, filename: string, mimeType: string): Promise<void> {
  const res = await authorizedFetch(endpoint, { method: 'GET' });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(errorFromBody(text, `Download failed (${res.status})`));
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  const safeName = filename.replace(/[\\/:*?"<>|]/g, '_');
  const file = new File(Paths.cache, safeName);
  if (file.exists) file.delete();
  file.create();
  file.write(bytes);
  await shareFile(file, safeName, mimeType);
}

/** Write a CSV string to the cache folder and open the share sheet. */
export async function shareTextFile(content: string, filename: string, mimeType = 'text/csv'): Promise<void> {
  const safeName = filename.replace(/[\\/:*?"<>|]/g, '_');
  const file = new File(Paths.cache, safeName);
  if (file.exists) file.delete();
  file.create();
  file.write(content);
  await shareFile(file, safeName, mimeType);
}

export interface PickedSpreadsheet {
  uri: string;
  name: string;
  mimeType: string;
  size: number;
}

/**
 * Let the user pick one file with one of the given extensions.
 * Resolves null when cancelled; throws with a readable message otherwise.
 */
export async function pickSpreadsheet(options: { extensions: string[]; maxBytes?: number }): Promise<PickedSpreadsheet | null> {
  // expo-file-system 58: pickFileAsync() resolves { result, canceled } (a
  // cancel resolves { result: null, canceled: true } instead of throwing).
  let file: File | undefined;
  try {
    const r = await File.pickFileAsync();
    if (r.canceled || !r.result) return null;
    const picked = r.result as File | File[];
    file = Array.isArray(picked) ? picked[0] : picked;
  } catch (err: any) {
    const msg = String(err?.message || err?.code || err || '').toLowerCase();
    if (msg.includes('cancel')) return null;
    throw new Error(err?.message || 'Could not open the file picker');
  }
  if (!file) return null;

  let name = '';
  let type = '';
  let size = 0;
  try { name = decodeURIComponent(file.name || ''); } catch { name = file.name || ''; }
  try { type = (file.type || '').toLowerCase(); } catch { type = ''; }
  try { size = file.size || 0; } catch { size = 0; }

  const allowed = options.extensions.map((e) => e.toLowerCase().replace(/^\./, ''));
  const nameExt = (name.includes('.') ? name.split('.').pop() : '')?.toLowerCase() || '';
  const mimeExt = Object.keys(EXT_TO_MIME).find((k) => EXT_TO_MIME[k] === type) || '';
  const ext = allowed.includes(nameExt) ? nameExt : allowed.includes(mimeExt) ? mimeExt : nameExt;

  if (!allowed.includes(ext)) {
    throw new Error(`Please choose a ${allowed.map((e) => '.' + e).join(', ')} file`);
  }
  if (options.maxBytes && size > options.maxBytes) {
    throw new Error(`File is too large (max ${Math.round(options.maxBytes / (1024 * 1024))} MB)`);
  }

  // The server picks the parser by extension, so the upload name must carry it.
  const baseName = name && nameExt === ext ? name : `${(name || 'upload').replace(/\.[^.]*$/, '')}.${ext}`;
  return { uri: file.uri, name: baseName.replace(/[\\/:]/g, '_'), mimeType: EXT_TO_MIME[ext] || type || 'application/octet-stream', size };
}

/** Multipart POST of one file (+ text fields) to the mobile server. Returns the parsed JSON. */
export async function uploadServerFile(
  endpoint: string,
  file: PickedSpreadsheet,
  fields: Record<string, string> = {}
): Promise<any> {
  const form = new FormData();
  Object.entries(fields).forEach(([k, v]) => form.append(k, v));
  form.append('file', { uri: file.uri, name: file.name, type: file.mimeType } as any);
  const res = await authorizedFetch(endpoint, { method: 'POST', body: form });
  const text = await res.text().catch(() => '');
  if (!res.ok) throw new Error(errorFromBody(text, `Upload failed (${res.status})`));
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}
