/**
 * Shared bits for the diesel logbook (DieselHistoryModal) and register (DieselRegisterView):
 * month window, web's inline-edit validation, the re-POST payload and bulk delete.
 */
import { Alert } from 'react-native';
import { toast } from '@/lib/toast';
import {
  dieselService,
  istToday,
  monthStartYmd,
  monthEndYmd,
  computeConsumedLitres,
  computeDieselAlertStatus,
  type DieselReading,
  type Generator,
} from '@/services/dieselService';

export type ReadingWithGenerator = DieselReading & {
  generator?: { name?: string; make?: string | null; tank_capacity_litres?: number | null } | null;
  user?: { full_name?: string | null } | null;
};

export interface EditValues {
  closing_hours: string;
  closing_kwh: string;
  closing_diesel_level: string;
  diesel_added_litres: string;
  notes: string;
}

/** YYYY-MM of today (IST) shifted by `offset` months. */
export function monthKey(offset = 0): string {
  return monthStartYmd(istToday(), offset).slice(0, 7);
}

export function monthRange(key: string): { start: string; end: string } {
  const first = `${key}-01`;
  return { start: first, end: monthEndYmd(first) };
}

export function shiftMonth(key: string, delta: number): string {
  return monthStartYmd(`${key}-01`, delta).slice(0, 7);
}

export function formatMonthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

export function formatDayLabel(ymd: string): string {
  return new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
}

/** Web only lets today's entries be edited inline (DieselHistoryModal isToday / DieselRegisterView canEdit). */
export const isEditableDate = (ymd?: string | null) => !!ymd && ymd === istToday();

export function startEditValues(r: DieselReading): EditValues {
  return {
    closing_hours: r.closing_hours != null ? String(r.closing_hours) : '',
    closing_kwh: String(r.closing_kwh ?? 0),
    closing_diesel_level: String(r.closing_diesel_level ?? 0),
    diesel_added_litres: String(r.diesel_added_litres ?? 0),
    notes: r.notes || '',
  };
}

const n = (s: string, fallback: number) => (s.trim() === '' ? fallback : Number(s));

/**
 * Validate an inline edit like web saveEdit and save it through the same create/update POST
 * (one reading per generator per day), so cost and tariff are recomputed server-side.
 */
export async function saveReadingEdit(
  original: ReadingWithGenerator,
  values: EditValues,
  opts: { tankCapacity?: number | null; average?: number | null },
): Promise<boolean> {
  const closingHours = n(values.closing_hours, original.closing_hours);
  const closingKwh = n(values.closing_kwh, original.closing_kwh ?? 0);
  const closingLevel = n(values.closing_diesel_level, original.closing_diesel_level ?? 0);
  const added = n(values.diesel_added_litres, original.diesel_added_litres ?? 0);
  const openingLevel = original.opening_diesel_level || 0;

  let message: string | null = null;
  if ([closingHours, closingKwh, closingLevel, added].some((v) => !Number.isFinite(v))) message = 'Enter valid numbers';
  else if (closingHours < original.opening_hours) message = 'Closing hours cannot be less than opening hours';
  else if (original.opening_kwh != null && closingKwh < original.opening_kwh) message = 'Closing kWh cannot be less than opening kWh';
  else if (added < 0) message = 'Added litres cannot be negative';
  else if (closingLevel < 0) message = 'Closing level cannot be negative';
  // Owner decision 2026-11-20 (web parity): over tank capacity and closing above opening + added only warn.
  const warning =
    opts.tankCapacity && closingLevel > opts.tankCapacity
      ? `Closing level is above tank capacity (${opts.tankCapacity} L)`
      : closingLevel > openingLevel + added
        ? `Closing level is above opening + added (${openingLevel + added} L)`
        : null;
  if (message) {
    toast.warning("Can't save", message);
    return false;
  }

  const litres = computeConsumedLitres(openingLevel, added, closingLevel);
  const res = await dieselService.submitReading({
    property_id: original.property_id,
    generator_id: original.generator_id,
    reading_date: original.reading_date,
    opening_hours: original.opening_hours,
    closing_hours: closingHours,
    opening_kwh: original.opening_kwh || 0,
    closing_kwh: closingKwh,
    opening_diesel_level: openingLevel,
    closing_diesel_level: closingLevel,
    diesel_added_litres: added,
    // The field starts with the saved notes (startEditValues), so a blank value means the user
    // cleared it: send null like web saves the empty value (server stores `notes ?? null`).
    notes: values.notes.trim() || null,
    alert_status: computeDieselAlertStatus(litres, opts.average),
  });
  if (!res.success) {
    toast.fromError(res.error, "Couldn't update the reading.");
    return false;
  }
  if (warning) toast.warning('Saved with a warning', warning);
  return true;
}

/** Confirm + bulk delete; resolves true when something was deleted. */
export function confirmBulkDelete(propertyId: string, ids: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    if (ids.length === 0) return resolve(false);
    Alert.alert('Delete readings', `Delete ${ids.length} selected reading(s)? This cannot be undone.`, [
      { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const res = await dieselService.bulkDeleteReadings(propertyId, ids);
          if (!res.success) {
            toast.fromError(res.error, "Couldn't delete the readings.");
            return resolve(false);
          }
          const { deleted, failed } = res.data;
          if (failed > 0) toast.warning(`Deleted ${deleted} reading(s)`, `${failed} failed.`);
          else toast.success(`Deleted ${deleted} reading(s)`);
          resolve(deleted > 0);
        },
      },
    ]);
  });
}

export function generatorName(generators: Generator[], r: ReadingWithGenerator): string {
  return r.generator?.name || generators.find((g) => g.id === r.generator_id)?.name || 'DG';
}
