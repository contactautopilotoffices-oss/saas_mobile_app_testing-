/**
 * Document picker for PPM uploads (completion certificate / invoice, AMC
 * contract documents, 52-week Excel import).
 *
 * expo-document-picker is not a dependency of this app, so this uses the
 * native system file picker that ships with expo-file-system 19 (already
 * installed): File.pickFileAsync() — Android ACTION_OPEN_DOCUMENT, iOS
 * UIDocumentPickerViewController (returns a temporary copy).
 *
 * The picker opens unfiltered and the chosen file is checked against the
 * allowed extensions here (mime filters are unreliable across providers).
 */

import { File } from 'expo-file-system';
import type { UploadableFile } from '@/services/ppmService';
import { resolveStorageUrl } from '@/lib/storageUrl';

const EXT_TO_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
};

const MIME_TO_EXT: Record<string, string> = Object.entries(EXT_TO_MIME).reduce(
  (acc, [ext, mime]) => {
    if (!acc[mime]) acc[mime] = ext;
    return acc;
  },
  {} as Record<string, string>,
);

export interface PickedDocument extends UploadableFile {
  size: number;
}

function isCancel(err: unknown): boolean {
  const msg = String((err as any)?.message || (err as any)?.code || err || '').toLowerCase();
  return msg.includes('cancel');
}

/**
 * Let the user pick one file. Resolves null when the picker is cancelled;
 * throws with a readable message when the file type or size is not allowed.
 */
export async function pickDocument(options: {
  extensions: string[];
  maxBytes?: number;
}): Promise<PickedDocument | null> {
  // expo-file-system 58: pickFileAsync() resolves { result, canceled } (a
  // cancel resolves { result: null, canceled: true } instead of throwing).
  let file: File | undefined;
  try {
    const r = await File.pickFileAsync();
    if (r.canceled || !r.result) return null;
    const picked = r.result as File | File[];
    file = Array.isArray(picked) ? picked[0] : picked;
  } catch (err) {
    if (isCancel(err)) return null;
    throw new Error((err as any)?.message || 'Could not open the file picker');
  }
  if (!file) return null;

  let name = '';
  let type = '';
  let size = 0;
  try {
    name = decodeURIComponent(file.name || '');
  } catch {
    name = file.name || '';
  }
  try {
    type = file.type || '';
  } catch {
    type = '';
  }
  try {
    size = file.size || 0;
  } catch {
    size = 0;
  }

  const allowed = options.extensions.map((e) => e.toLowerCase().replace(/^\./, ''));
  const nameExt = (name.includes('.') ? name.split('.').pop() : '')?.toLowerCase() || '';
  const ext = allowed.includes(nameExt) ? nameExt : MIME_TO_EXT[type.toLowerCase()] || nameExt;

  if (!allowed.includes(ext)) {
    throw new Error(`Please choose a ${allowed.map((e) => '.' + e).join(', ')} file`);
  }
  if (options.maxBytes && size > options.maxBytes) {
    throw new Error(`File is too large (max ${Math.round(options.maxBytes / (1024 * 1024))} MB)`);
  }

  // Content URIs often have no usable file name; give the upload one.
  const baseName = name && nameExt === ext ? name : `${(name || 'document').replace(/\.[^.]*$/, '')}.${ext}`;

  return {
    uri: file.uri,
    name: baseName.replace(/[\\/:]/g, '_'),
    mimeType: EXT_TO_MIME[ext] || type || 'application/octet-stream',
    size,
  };
}

/** Open a stored document / photo URL in the in-app browser. */
export async function openDocumentUrl(rawUrl: string): Promise<void> {
  // Web uploads are stored as relative `/api/storage/...` links; map them to the public object URL.
  const url = resolveStorageUrl(rawUrl);
  try {
    const WebBrowser = require('expo-web-browser');
    await WebBrowser.openBrowserAsync(url);
  } catch {
    const { Linking } = require('react-native');
    Linking.openURL(url);
  }
}
