import { serverApi } from '@/lib/serverApi';
import { getSupabaseToken } from '@/utils/supabase/mobile-auth';

const MOBILE_SERVER_URL = process.env.EXPO_PUBLIC_MOBILE_SERVER_URL ?? 'http://192.168.31.236:3000';

// ---------------------------------------------------------------------------
// Types (aligned with saas_one schema)
// ---------------------------------------------------------------------------

export interface ElectricityMeter {
  id: string;
  property_id: string;
  name: string;
  meter_number?: string | null;
  meter_type: 'main' | 'generator' | 'solar' | 'sub';
  max_load_kw?: number | null;
  status?: string | null;
  last_reading?: number | null;
  created_at?: string;
  updated_at?: string;
}

export interface ElectricityReading {
  id: string;
  property_id: string;
  meter_id: string;
  reading_date: string;
  opening_reading: number;
  closing_reading: number;
  computed_units?: number | null;
  final_units?: number | null;
  computed_cost?: number | null;
  multiplier_id?: string | null;
  multiplier_value_used?: number | null;
  tariff_id?: string | null;
  tariff_rate_used?: number | null;
  peak_load_kw?: number | null;
  notes?: string | null;
  alert_status?: string | null;
  photo_url?: string | null;
  ocr_reading?: number | null;
  ocr_confidence?: number | null;
  ocr_status?: string | null;
  created_by?: string | null;
  created_at?: string;
  meter?: ElectricityMeter;
}

export interface GridTariff {
  id: string;
  property_id: string;
  utility_provider?: string | null;
  rate_per_unit: number;
  unit_type?: string | null;
  effective_from: string;
  effective_to?: string | null;
  created_by?: string | null;
  created_at?: string;
}

export interface MeterMultiplier {
  id: string;
  meter_id: string;
  ct_ratio_primary?: number | null;
  ct_ratio_secondary?: number | null;
  pt_ratio_primary?: number | null;
  pt_ratio_secondary?: number | null;
  meter_constant?: number | null;
  multiplier_value?: number | null;
  effective_from: string;
  effective_to?: string | null;
  reason?: string | null;
  created_by?: string | null;
  created_at?: string;
}

export interface ReadingPayload {
  meter_id: string;
  reading_date: string;
  opening_reading: number;
  closing_reading: number;
  notes?: string | null;
  photo_url?: string | null;
  created_by?: string | null;
  /** The multiplier version the user logged against (web sends the selected one). */
  multiplier_id?: string | null;
  multiplier_value_used?: number | null;
  /** 'warning' when units exceed 1.25x the 30-day average (web ElectricityStaffDashboard). */
  alert_status?: 'normal' | 'warning' | 'critical';
  /** Photo + AI OCR check (web ElectricityLoggerCard). */
  ocr_reading?: number | null;
  ocr_confidence?: number | null;
  ocr_status?: OcrStatus | null;
}

export type OcrStatus = 'verified' | 'mismatch' | 'review' | 'retake' | 'pending';

/** What POST /api/electricity/ocr returns (web /api/ocr/meter content + the uploaded photo). */
export interface MeterOcrResult {
  reading: number | null;
  confidence: number;
  unit?: 'kWh' | 'kVAh' | 'unknown';
  is_blurry?: boolean;
  digits_found?: string[];
  conversion_applied?: boolean;
  pf_used?: number;
  photo_url: string;
}

/**
 * Web ElectricityLoggerCard status rule for a reading checked against its photo:
 * verified (>= 92% and equal), retake (< 75% or blurry), review / mismatch otherwise.
 */
export function ocrStatusFor(manual: number, ocr: { reading: number | null; confidence: number; is_blurry?: boolean }): OcrStatus {
  const isMatch = ocr.reading != null && Math.abs(manual - ocr.reading) < 0.01;
  if (ocr.confidence >= 92 && isMatch) return 'verified';
  if (ocr.confidence < 75 || ocr.is_blurry) return 'retake';
  if (!isMatch) return ocr.confidence >= 75 ? 'review' : 'mismatch';
  return 'pending';
}

export interface ParsedImportRow {
  rowNum: number;
  date: string;
  openingReading: number;
  closingReading: number;
  notes: string;
  error?: string;
}

export interface FacilityHierarchySheet {
  sheetName: string;
  groups: { locationName: string; meters: { name: string; unit: string; meterConstant: number }[] }[];
}

export interface OrgElectricityData {
  properties: { id: string; name: string; code?: string | null }[];
  meters: ElectricityMeter[];
  readings: (ElectricityReading & { property?: { id: string; name: string } | null })[];
}

function errorFromBody(text: string, fallback: string): string {
  try {
    const parsed = JSON.parse(text);
    return parsed?.error || parsed?.message || fallback;
  } catch {
    return text && text.length < 200 ? text : fallback;
  }
}

export interface MultiplierSavePayload {
  meter_id: string;
  property_id?: string;
  ct_ratio_primary: number;
  ct_ratio_secondary: number;
  pt_ratio_primary: number;
  pt_ratio_secondary: number;
  meter_constant: number;
  effective_from: string;
  effective_to?: string | null;
  reason?: string | null;
  /** When set, that version is edited in place (web behaviour). */
  updateExistingId?: string | null;
  retroactivelyUpdate?: boolean;
}

export interface FacilityLayout {
  categories: any[];
  groups: any[];
  meters: any[];
}

// ---------------------------------------------------------------------------
// Business-date helpers (IST). Never toISOString() a local-midnight Date.
// ---------------------------------------------------------------------------

const IST_OFFSET_MS = 5.5 * 3600 * 1000;

/** Today in IST as YYYY-MM-DD. */
export function istToday(): string {
  return new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
}

/** Add whole days to a YYYY-MM-DD string (pure calendar arithmetic). */
export function addDaysYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** First day of the month `offset` months from the month of `ymd`. */
export function monthStartYmd(ymd: string, offset = 0): string {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 10);
}

/** Last day of the month `offset` months from the month of `ymd`. */
export function monthEndYmd(ymd: string, offset = 0): string {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m + offset, 0)).toISOString().slice(0, 10);
}

/** YYYY-MM-DD of a Date using its local calendar fields (for picker Dates). */
export function ymdFromLocalDate(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Local-midnight Date for a YYYY-MM-DD string (round-trips with ymdFromLocalDate). */
export function localDateFromYmd(ymd: string): Date {
  return new Date(`${ymd}T00:00:00`);
}

/** Web rule: 'warning' when units exceed 1.25x the meter's 30-day average. */
export function computeAlertStatus(units: number, average: number | null | undefined): 'normal' | 'warning' {
  return average && units && units > average * 1.25 ? 'warning' : 'normal';
}

// ---------------------------------------------------------------------------
// Electricity Service — all operations go through the mobile server API client
// ---------------------------------------------------------------------------

export const electricityService = {
  // ── Fetch Meters ──────────────────────────────────────────────────────────
  async fetchMeters(propertyId: string) {
    const res = await serverApi.get<{ meters: ElectricityMeter[] }>('/api/electricity/meters', { propertyId });
    return { success: !res.error, data: res.data?.meters || [], error: res.error };
  },

  // ── Create Meter ──────────────────────────────────────────────────────────
  async createMeter(payload: Partial<ElectricityMeter> & { initial_multiplier?: Partial<MeterMultiplier> }) {
    const res = await serverApi.post<{ meter: ElectricityMeter }>('/api/electricity/meters', payload);
    return { success: !res.error, data: res.data?.meter ?? null, error: res.error };
  },

  // ── Delete Meter ──────────────────────────────────────────────────────────
  async deleteMeter(meterId: string) {
    const res = await serverApi.delete(`/api/electricity/meters/${meterId}`);
    return { success: !res.error, data: null, error: res.error };
  },

  // ── Update Meter ──────────────────────────────────────────────────────────
  async updateMeter(meterId: string, payload: Partial<ElectricityMeter>) {
    const res = await serverApi.patch<{ meter: ElectricityMeter }>(`/api/electricity/meters/${meterId}`, payload);
    return { success: !res.error, data: res.data?.meter ?? null, error: res.error };
  },

  // ── Fetch Readings ────────────────────────────────────────────────────────
  async fetchReadings(propertyId: string, filters?: { meterId?: string; fromDate?: string; toDate?: string }) {
    const query: Record<string, string> = { propertyId };
    if (filters?.meterId) query.meterId = filters.meterId;
    if (filters?.fromDate) query.fromDate = filters.fromDate;
    if (filters?.toDate) query.toDate = filters.toDate;

    const res = await serverApi.get<{ readings: ElectricityReading[] }>('/api/electricity/readings', query);
    return { success: !res.error, data: res.data?.readings || [], error: res.error };
  },

  // ── Submit Reading ────────────────────────────────────────────────────────
  async submitReading(propertyId: string, payload: ReadingPayload) {
    const res = await serverApi.post<{ reading: ElectricityReading }>('/api/electricity/readings', {
      ...payload,
      property_id: propertyId
    });
    return { success: !res.error, data: res.data?.reading ?? null, error: res.error };
  },

  // ── Batch submit ("Submit all meters" / CSV import, web batch POST) ──────
  async submitReadingsBatch(propertyId: string, readings: ReadingPayload[]) {
    const res = await serverApi.post<{ count: number; created: number; updated: number }>('/api/electricity/readings', {
      property_id: propertyId,
      readings,
    });
    return { success: !res.error, data: res.data ?? null, error: res.error };
  },

  // ── Verify / retake / manual override (web PATCH) ─────────────────────────
  async updateReading(propertyId: string, readingId: string, updates: Partial<ReadingPayload>) {
    const res = await serverApi.patch<{ reading: ElectricityReading }>('/api/electricity/readings', {
      ...updates,
      id: readingId,
      propertyId,
    });
    return { success: !res.error, data: res.data?.reading ?? null, error: res.error };
  },

  // ── Meter photo upload + AI OCR (web storage upload + /api/ocr/meter) ────
  async uploadMeterPhotoForOcr(
    propertyId: string,
    meterId: string,
    photo: { uri: string; name: string; mimeType: string }
  ): Promise<{ result?: MeterOcrResult; photoUrl?: string; error?: string }> {
    const send = async (forceRefresh: boolean) => {
      const form = new FormData();
      form.append('propertyId', propertyId);
      form.append('meterId', meterId);
      form.append('photo', { uri: photo.uri, name: photo.name, type: photo.mimeType } as any);
      const token = await getSupabaseToken(forceRefresh);
      return fetch(`${MOBILE_SERVER_URL}/api/electricity/ocr`, {
        method: 'POST',
        body: form,
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
    };
    try {
      let res = await send(false);
      if (res.status === 401) res = await send(true);
      const text = await res.text().catch(() => '');
      let body: any = {};
      try { body = text ? JSON.parse(text) : {}; } catch { body = {}; }
      if (!res.ok) return { error: errorFromBody(text, `OCR failed (${res.status})`), photoUrl: body?.photo_url };
      return { result: body as MeterOcrResult, photoUrl: body?.photo_url };
    } catch (err: any) {
      return { error: err?.message || 'Upload failed' };
    }
  },

  // ── Facility spreadsheet config import (web facility-meters/bulk-config) ──
  async saveFacilityConfig(propertyId: string, hierarchy: FacilityHierarchySheet[]) {
    const res = await serverApi.post<{ message: string; count: number }>('/api/electricity/facility-config', { propertyId, hierarchy });
    return { success: !res.error, data: res.data ?? null, error: res.error };
  },

  // ── Org-wide main-meter readings (web organizations/[orgId]/electricity-readings) ─
  async fetchOrgElectricity(orgId: string, filters?: { startDate?: string; endDate?: string }) {
    const query: Record<string, string> = {};
    if (filters?.startDate) query.startDate = filters.startDate;
    if (filters?.endDate) query.endDate = filters.endDate;
    const res = await serverApi.get<OrgElectricityData>(`/api/organizations/${orgId}/electricity/readings`, query);
    return {
      success: !res.error,
      data: {
        properties: res.data?.properties ?? [],
        meters: res.data?.meters ?? [],
        readings: res.data?.readings ?? [],
      } as OrgElectricityData,
      error: res.error,
    };
  },

  // ── Delete Reading ────────────────────────────────────────────────────────
  async deleteReading(readingId: string, _meterId: string, propertyId: string) {
    const res = await serverApi.delete(`/api/electricity/readings/${readingId}?propertyId=${propertyId}`);
    return { success: !res.error, data: null, error: res.error };
  },

  // ── Fetch Grid Tariffs ────────────────────────────────────────────────────
  async fetchTariffs(propertyId: string) {
    const res = await serverApi.get<{ tariffs: GridTariff[] }>('/api/electricity/tariffs', { propertyId });
    return { success: !res.error, data: res.data?.tariffs ?? [], error: res.error };
  },

  // ── Create Tariff (closes previous active) ────────────────────────────────
  async createTariff(payload: Partial<GridTariff>) {
    const res = await serverApi.post<{ tariff: GridTariff }>('/api/electricity/tariffs', payload);
    return { success: !res.error, data: res.data?.tariff ?? null, error: res.error };
  },

  // ── Delete Tariff ─────────────────────────────────────────────────────────
  async deleteTariff(tariffId: string, propertyId: string) {
    const res = await serverApi.delete(`/api/electricity/tariffs/${tariffId}`);
    return { success: !res.error, data: null, error: res.error };
  },

  // ── Fetch Meter Multipliers ───────────────────────────────────────────────
  async fetchMultipliers(meterId: string) {
    // serverApi unwraps a top-level `data` key, so res.data is the array itself
    const res = await serverApi.get<MeterMultiplier[]>('/api/electricity/meter-multipliers', { meterId });
    return { success: !res.error, data: Array.isArray(res.data) ? res.data : [], error: res.error };
  },

  // ── Fetch all multipliers for the property's meters (scoped server route) ─
  async fetchPropertyMultipliers(propertyId: string) {
    const res = await serverApi.get<MeterMultiplier[]>('/api/electricity/meter-multipliers', { propertyId });
    return { success: !res.error, data: Array.isArray(res.data) ? res.data : [], error: res.error };
  },

  // ── Facility spreadsheet layout (scoped server route) ─────────────────────
  async fetchFacilityLayout(propertyId: string) {
    const res = await serverApi.get<FacilityLayout>('/api/electricity/facility-meters', { propertyId });
    return {
      success: !res.error,
      data: {
        categories: res.data?.categories ?? [],
        groups: res.data?.groups ?? [],
        meters: res.data?.meters ?? [],
      } as FacilityLayout,
      error: res.error,
    };
  },

  // ── Spreadsheet logger readings (web properties/[id]/facility-readings) ──
  /** The month's rows for one sheet plus the latest pre-month row per meter (carry-forward seed). */
  async fetchFacilityReadings(propertyId: string, month: string, categoryId: string) {
    const res = await serverApi.get<{ readings: any[] }>('/api/electricity/facility-readings', { propertyId, month, categoryId });
    return { success: !res.error, data: Array.isArray(res.data?.readings) ? res.data!.readings : [], error: res.error };
  },

  /** Web handleSave: bulk upsert on (meter_id, reading_date) + the legacy electricity_readings dual-write. */
  async saveFacilityReadings(propertyId: string, readings: any[]) {
    const res = await serverApi.post<{ success: boolean; count: number }>('/api/electricity/facility-readings', { propertyId, readings });
    return { success: !res.error, data: res.data ?? null, error: res.error };
  },

  // ── Spreadsheet layout management (web facility-meters POST / PUT / DELETE) ──
  /** add_sheet { sheetName } · add_location { categoryId, locationName } · add_meter { groupId, meterName, meterConstant } */
  async addFacilityEntity(propertyId: string, body: Record<string, unknown>) {
    try {
      const data = await serverApi.request('/api/electricity/facility-meters', 'POST', { propertyId, ...body });
      return { success: true, data, error: null as null | { message: string } };
    } catch (err: any) {
      return { success: false, data: null, error: { message: err?.message || 'Request failed' } };
    }
  },

  /** rename_sheet / rename_group / rename_meter { targetId, newName }, or { meterId, meterConstant }. */
  async updateFacilityEntity(propertyId: string, body: Record<string, unknown>) {
    try {
      const data = await serverApi.request('/api/electricity/facility-meters', 'PUT', { propertyId, ...body });
      return { success: true, data, error: null as null | { message: string } };
    } catch (err: any) {
      return { success: false, data: null, error: { message: err?.message || 'Request failed' } };
    }
  },

  /** delete_sheet / delete_location / delete_meter (web DELETE ?action=&id=). */
  async deleteFacilityEntity(propertyId: string, action: 'delete_sheet' | 'delete_location' | 'delete_meter', id: string) {
    const q = `propertyId=${encodeURIComponent(propertyId)}&action=${action}&id=${encodeURIComponent(id)}`;
    const res = await serverApi.delete(`/api/electricity/facility-meters?${q}`);
    return { success: !res.error, data: null, error: res.error };
  },

  /** Web empty-state "Migrate Old Data" (facility-meters/migrate-legacy). */
  async migrateLegacyMeters(propertyId: string) {
    const res = await serverApi.post<{ success: boolean; count?: number; readingCount?: number; message?: string }>(
      '/api/electricity/facility-meters/migrate-legacy', { propertyId });
    return { success: !res.error, data: res.data ?? null, error: res.error };
  },

  // ── Save Multiplier (edit in place via updateExistingId, else new version) ─
  async createMultiplier(payload: MultiplierSavePayload) {
    const res = await serverApi.post<MeterMultiplier>('/api/electricity/meter-multipliers', payload);
    return { success: !res.error, data: res.data ?? null, error: res.error };
  },
};
