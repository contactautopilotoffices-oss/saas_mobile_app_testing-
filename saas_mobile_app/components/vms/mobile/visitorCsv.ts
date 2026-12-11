import { toast } from '@/lib/toast';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import type { VisitorLog } from '@/services/vmsService';
import { toISTDateString } from '@/services/vmsService';

/**
 * CSV export of the loaded visitor list — port of web handleExport
 * (VMSAdminDashboard.tsx:195-220; org variant VMSOrgVisitorDashboard.tsx:181-200).
 * Same columns and file names; web builds it in the browser from the rows on screen,
 * so does this. Times are written in IST (web uses the browser locale), and every
 * cell is quoted (web's org export quotes; the property export does not, which breaks
 * on names with commas).
 */

const pad = (n: number) => String(n).padStart(2, '0');

/** dd/mm/yyyy, hh:mm:ss am — IST, independent of the device time zone. */
function formatIST(iso: string | null | undefined): string {
  if (!iso) return '-';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '-';
  const ist = new Date(d.getTime() + 5.5 * 3600 * 1000);
  const h24 = ist.getUTCHours();
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${pad(ist.getUTCDate())}/${pad(ist.getUTCMonth() + 1)}/${ist.getUTCFullYear()}, ${pad(h12)}:${pad(ist.getUTCMinutes())}:${pad(ist.getUTCSeconds())} ${h24 < 12 ? 'am' : 'pm'}`;
}

const cell = (value: unknown) => `"${String(value ?? '').replace(/"/g, '""')}"`;

export function buildVisitorsCsv(visitors: VisitorLog[], opts?: { includeProperty?: boolean }): string {
  const includeProperty = !!opts?.includeProperty;
  const headers = includeProperty
    ? ['Visitor ID', 'Name', 'Category', 'Mobile', 'Property', 'Coming From', 'Whom to Meet', 'Check-in', 'Check-out', 'Status']
    : ['Visitor ID', 'Name', 'Category', 'Mobile', 'Coming From', 'Whom to Meet', 'Check-in', 'Check-out', 'Status'];

  const rows = visitors.map((v) => {
    const base = [v.visitor_id, v.name, v.category, v.mobile || '-'];
    if (includeProperty) base.push(v.properties?.name || v.property_id);
    base.push(v.coming_from || '-', v.whom_to_meet, formatIST(v.checkin_time), formatIST(v.checkout_time), v.status);
    return base;
  });

  return [headers, ...rows].map((r) => r.map(cell).join(',')).join('\n');
}

/** Write the CSV to the cache folder and open the share sheet (save / send). */
export async function shareVisitorsCsv(
  visitors: VisitorLog[],
  opts?: { includeProperty?: boolean; filePrefix?: string }
): Promise<void> {
  if (!visitors.length) {
    toast.info('Nothing to export', 'There are no visitors in the current list.');
    return;
  }
  const filename = `${opts?.filePrefix || 'visitors'}_${toISTDateString()}.csv`;
  try {
    const csv = buildVisitorsCsv(visitors, opts);
    const file = new File(Paths.cache, filename);
    if (file.exists) file.delete();
    file.create();
    file.write(csv);
    if (await Sharing.isAvailableAsync()) {
      await Sharing.shareAsync(file.uri, { mimeType: 'text/csv', dialogTitle: filename, UTI: 'public.comma-separated-values-text' });
    } else {
      toast.success('Export saved', `Saved as ${filename}`);
    }
  } catch (err: any) {
    toast.fromError(err, "Couldn't create the CSV file.");
  }
}
