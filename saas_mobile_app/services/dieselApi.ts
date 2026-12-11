// @ts-nocheck
/**
 * High-Performance Diesel API
 *
 * Features:
 * - Parallel fetching (all data loads simultaneously)
 * - Prefetching for instant display from cache
 * - Carry-forward logic with efficient latest-reading lookup
 * - Optimized averaging with single query for all periods
 */

import { serverApi } from '@/lib/serverApi';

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

/** First day of the calendar month `offset` months from the month of `ymd`. */
export function monthStartYmd(ymd: string, offset = 0): string {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + offset, 1)).toISOString().slice(0, 10);
}

/** Last day of the calendar month `offset` months from the month of `ymd`. */
export function monthEndYmd(ymd: string, offset = 0): string {
  const [y, m] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m + offset, 0)).toISOString().slice(0, 10);
}

/**
 * Active DG tariff per generator on `date` (same rule as web pickActiveTariffs /
 * get_active_dg_tariff: effective_from <= date and effective_to null or >= date).
 */
export function pickActiveTariffs(allTariffs: DGTariff[] | unknown, date: string): Record<string, DGTariff> {
  const active: Record<string, DGTariff> = {};
  if (!Array.isArray(allTariffs)) return active;
  const sorted = [...allTariffs].sort((a, b) => String(b?.effective_from ?? '').localeCompare(String(a?.effective_from ?? '')));
  for (const t of sorted) {
    if (!t?.generator_id || !t.id || active[t.generator_id]) continue;
    const from = String(t.effective_from ?? '').slice(0, 10);
    const to = t.effective_to == null ? null : String(t.effective_to).slice(0, 10);
    if (from && from <= date && (to === null || to >= date)) active[t.generator_id] = t;
  }
  return active;
}

/** Web DieselStaffDashboard: 'warning' when litres exceed 1.25x the 30-day average. */
export function computeDieselAlertStatus(litres: number, average: number | null | undefined): 'normal' | 'warning' {
  return average && litres && litres > average * 1.25 ? 'warning' : 'normal';
}

/** Consumed litres like web: (opening + added) - closing, never below 0. */
export function computeConsumedLitres(opening: number, added: number, closing: number): number {
  return Math.max(0, (Number(opening) || 0) + (Number(added) || 0) - (Number(closing) || 0));
}

/** Property-scoped readings via the mobile server (no row cap of 100). */
async function fetchReadingsRange(
  propertyId: string,
  opts: { fromDate?: string; toDate?: string; generatorId?: string } = {}
): Promise<DieselReading[]> {
  const query: Record<string, string> = { propertyId };
  if (opts.fromDate) query.fromDate = opts.fromDate;
  if (opts.toDate) query.toDate = opts.toDate;
  if (opts.generatorId) query.generatorId = opts.generatorId;
  const res = await serverApi.get<{ readings: DieselReading[] }>('/api/diesel/readings', query);
  if (res.error) throw new Error(res.error.message);
  return res.data?.readings ?? [];
}

/** All DG tariffs of the property's generators via the scoped server route. */
async function fetchPropertyTariffs(propertyId: string): Promise<DGTariff[]> {
  const res = await serverApi.get<{ tariffs: DGTariff[] }>('/api/diesel/tariffs', { propertyId });
  if (res.error) return [];
  return res.data?.tariffs ?? [];
}

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface Generator {
  id: string;
  property_id: string;
  name: string;
  make?: string | null;
  capacity_kva?: number | null;
  tank_capacity_litres?: number | null;
  status: string;
  initial_run_hours?: number | null;
  initial_kwh_reading?: number | null;
  initial_diesel_level?: number | null;
  effective_from_date?: string | null;
  created_at?: string;
}

export interface DieselReading {
  id: string;
  property_id: string;
  generator_id: string;
  reading_date: string;
  opening_hours: number;
  closing_hours: number;
  opening_kwh?: number | null;
  closing_kwh?: number | null;
  opening_diesel_level: number;
  closing_diesel_level: number;
  diesel_added_litres: number;
  computed_consumed_litres?: number | null;
  computed_run_hours?: number | null;
  computed_cost?: number | null;
  tariff_id?: string | null;
  tariff_rate_used?: number | null;
  notes?: string | null;
  alert_status?: string | null;
  created_by?: string | null;
  created_at?: string;
}

export interface DGTariff {
  id: string;
  generator_id: string;
  cost_per_litre: number;
  effective_from: string;
  effective_to?: string | null;
  created_by?: string | null;
  created_at?: string;
}

export interface ReadingPayload {
  property_id: string;
  generator_id: string;
  reading_date: string;
  opening_hours: number;
  closing_hours: number;
  opening_kwh?: number;
  closing_kwh?: number;
  opening_diesel_level: number;
  closing_diesel_level: number;
  diesel_added_litres: number;
  notes?: string | null;
}

export interface DieselDashboardData {
  generators: Generator[];
  readings: DieselReading[];
  previousClosings: Record<string, { hours: number; kwh: number; diesel: number }>;
  averages: Record<string, number>;
  activeTariffs: Record<string, DGTariff>;
  tariffs: DGTariff[];
}

export interface PrefetchResult {
  success: boolean;
  data: DieselDashboardData | null;
  error?: string;
}

// ---------------------------------------------------------------------------
// Fast Diesel API — Parallel + Prefetch
// ---------------------------------------------------------------------------

export const dieselApi = {
  /**
   * Fetch ALL diesel data in PARALLEL for maximum speed.
   * This replaces the sequential fetches in the web app.
   */
  async fetchAll(propertyId: string): Promise<PrefetchResult> {
    try {
      // Launch all fetches in parallel
      const [genRes, readings, tariffs] = await Promise.all([
        // 1. Fetch all generators for this property
        serverApi.query<Generator[]>({
          table: 'generators',
          action: 'select',
          select: '*',
          filters: [{ op: 'eq', column: 'property_id', value: propertyId }],
        }),

        // 2. The property's full reading list (web loads the full list too), so
        //    period totals are not limited to the latest 100 rows.
        fetchReadingsRange(propertyId),

        // 3. Every tariff version of the property's generators (scoped server route;
        //    dg_tariffs has no property_id column)
        fetchPropertyTariffs(propertyId),
      ]);

      if (genRes.error) throw new Error(genRes.error.message);

      const generators: Generator[] = genRes.data ?? [];
      const today = istToday();

      // Process carry-forward: get latest closing for each generator
      const previousClosings = processPreviousClosings(generators, readings);

      // 30-day average consumption per generator (web DieselStaffDashboard)
      const monthAgo = addDaysYmd(today, -30);
      const averages = processAverages(readings.filter((r) => (r.reading_date || '') >= monthAgo));

      // Active tariff per generator for today (IST)
      const activeTariffs = pickActiveTariffs(tariffs, today);

      return {
        success: true,
        data: {
          generators,
          readings,
          previousClosings,
          averages,
          activeTariffs,
          tariffs,
        },
      };
    } catch (err: any) {
      console.error('[dieselApi.fetchAll] Error:', err);
      return { success: false, data: null, error: err.message };
    }
  },

  /**
   * Prefetch for dashboard: loads data ahead of user navigation
   * Uses stale-while-revalidate pattern
   */
  async prefetch(propertyId: string): Promise<PrefetchResult> {
    return this.fetchAll(propertyId);
  },

  /**
   * Fetch just generators (lightweight, fast)
   */
  async fetchGenerators(propertyId: string): Promise<{ success: boolean; data: Generator[]; error?: string }> {
    try {
      const res = await serverApi.query<Generator[]>({
        table: 'generators',
        action: 'select',
        select: '*',
        filters: [{ op: 'eq', column: 'property_id', value: propertyId }],
      });
      if (res.error) throw new Error(res.error.message);
      return { success: true, data: res.data ?? [] };
    } catch (err: any) {
      return { success: false, data: [], error: err.message };
    }
  },

  /**
   * Create a new generator (POST /api/diesel/generators — also records the initial setup reading)
   */
  async createGenerator(payload: Partial<Generator>): Promise<{ success: boolean; data: Generator | null; error?: string }> {
    try {
      const res = await serverApi.post<{ generator: Generator }>('/api/diesel/generators', payload);
      if (res.error) throw new Error(res.error.message);
      return { success: true, data: res.data?.generator ?? null };
    } catch (err: any) {
      return { success: false, data: null, error: err.message };
    }
  },

  /**
   * Update a generator
   */
  async updateGenerator(generatorId: string, payload: Partial<Generator>): Promise<{ success: boolean; data: Generator | null; error?: string }> {
    try {
      const res = await serverApi.patch<{ generator: Generator }>(`/api/diesel/generators/${generatorId}`, payload);
      if (res.error) throw new Error(res.error.message);
      return { success: true, data: res.data?.generator ?? null };
    } catch (err: any) {
      return { success: false, data: null, error: err.message };
    }
  },

  /**
   * Delete a generator
   */
  async deleteGenerator(generatorId: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await serverApi.delete(`/api/diesel/generators/${generatorId}`);
      if (res.error) throw new Error(res.error.message);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  /**
   * Submit a reading. The server computes consumed litres, tariff and cost (same as web),
   * and updates the existing reading if one exists for that generator and date.
   */
  async submitReading(payload: ReadingPayload): Promise<{ success: boolean; data: DieselReading | null; error?: string }> {
    try {
      const res = await serverApi.post<{ reading: DieselReading }>('/api/diesel/readings', {
        property_id: payload.property_id,
        generator_id: payload.generator_id,
        reading_date: payload.reading_date,
        opening_hours: payload.opening_hours,
        closing_hours: payload.closing_hours,
        opening_kwh: payload.opening_kwh ?? null,
        closing_kwh: payload.closing_kwh ?? null,
        opening_diesel_level: payload.opening_diesel_level,
        closing_diesel_level: payload.closing_diesel_level,
        diesel_added_litres: payload.diesel_added_litres,
        notes: payload.notes ?? null,
      });
      if (res.error) throw new Error(res.error.message);
      return { success: true, data: res.data?.reading ?? null };
    } catch (err: any) {
      console.error('[dieselApi.submitReading] Error:', err);
      return { success: false, data: null, error: err.message };
    }
  },

  /**
   * Delete a reading
   */
  async deleteReading(readingId: string, propertyId: string): Promise<{ success: boolean; error?: string }> {
    try {
      const res = await serverApi.delete(`/api/diesel/readings/${readingId}?propertyId=${propertyId}`);
      if (res.error) throw new Error(res.error.message);
      return { success: true };
    } catch (err: any) {
      return { success: false, error: err.message };
    }
  },

  /**
   * Fetch tariffs for a generator
   */
  async fetchTariffs(generatorId: string): Promise<{ success: boolean; data: DGTariff[]; error?: string }> {
    try {
      // Scoped server route (the generator's property is access-checked there)
      const res = await serverApi.get<{ tariffs: DGTariff[] }>('/api/diesel/tariffs', { generatorId });
      if (res.error) throw new Error(res.error.message);
      return { success: true, data: res.data?.tariffs ?? [] };
    } catch (err: any) {
      return { success: false, data: [], error: err.message };
    }
  },

  /**
   * Create a tariff version (the server closes the previous active tariff)
   */
  async createTariff(payload: Partial<DGTariff>): Promise<{ success: boolean; data: DGTariff | null; error?: string }> {
    try {
      const res = await serverApi.post<{ tariff: DGTariff }>('/api/diesel/tariffs', payload);
      if (res.error) throw new Error(res.error.message);
      return { success: true, data: res.data?.tariff ?? null };
    } catch (err: any) {
      return { success: false, data: null, error: err.message };
    }
  },

  /**
   * Analytics data (web DieselAnalyticsDashboard): today, this calendar month,
   * previous calendar month, last 30 days, optional custom range — all IST dates —
   * plus the property's tariffs so the active rate can be picked per generator.
   */
  async fetchAnalytics(
    propertyId: string,
    opts: { generatorId?: string; dateFrom?: string; dateTo?: string } = {}
  ): Promise<{
    success: boolean;
    data: {
      today: DieselReading[];
      month: DieselReading[];
      previousMonth: DieselReading[];
      trend: DieselReading[];
      custom: DieselReading[];
      activeTariffs: Record<string, DGTariff>;
      summary: {
        totalConsumption: number;
        totalCost: number;
        avgConsumption: number;
        avgCost: number;
      };
    };
    error?: string;
  }> {
    try {
      const today = istToday();
      const monthStart = monthStartYmd(today, 0);
      const prevMonthStart = monthStartYmd(today, -1);
      const prevMonthEnd = monthEndYmd(today, -1);
      const thirtyDaysAgo = addDaysYmd(today, -30);
      const recentStart = [monthStart, thirtyDaysAgo, today].sort()[0];
      const generatorId = opts.generatorId;
      const wantsCustom = !!(opts.dateFrom && opts.dateTo);

      const [recent, previousMonth, custom, tariffs] = await Promise.all([
        fetchReadingsRange(propertyId, { fromDate: recentStart, generatorId }),
        fetchReadingsRange(propertyId, { fromDate: prevMonthStart, toDate: prevMonthEnd, generatorId }),
        wantsCustom
          ? fetchReadingsRange(propertyId, { fromDate: opts.dateFrom, toDate: opts.dateTo, generatorId })
          : Promise.resolve([] as DieselReading[]),
        fetchPropertyTariffs(propertyId),
      ]);

      const todayRows = recent.filter((r) => r.reading_date === today);
      const monthRows = recent.filter((r) => r.reading_date >= monthStart);
      const trendRows = recent.filter((r) => r.reading_date >= thirtyDaysAgo);

      const computeSummary = (readings: DieselReading[]) => {
        const total = readings.reduce((sum, r) => sum + (r.computed_consumed_litres ?? 0), 0);
        const cost = readings.reduce((sum, r) => sum + (r.computed_cost ?? 0), 0);
        return {
          totalConsumption: total,
          totalCost: cost,
          avgConsumption: readings.length > 0 ? total / readings.length : 0,
          avgCost: readings.length > 0 ? cost / readings.length : 0,
        };
      };

      return {
        success: true,
        data: {
          today: todayRows,
          month: monthRows,
          previousMonth,
          trend: trendRows,
          custom,
          activeTariffs: pickActiveTariffs(tariffs, today),
          summary: computeSummary(trendRows),
        },
      };
    } catch (err: any) {
      return { success: false, data: null as any, error: err.message };
    }
  },
};

// ---------------------------------------------------------------------------
// Helper Functions
// ---------------------------------------------------------------------------

/**
 * Process carry-forward values: get the latest closing reading for each generator
 * Uses initial values from generator setup as fallback
 */
function processPreviousClosings(
  generators: Generator[],
  readings: DieselReading[]
): Record<string, { hours: number; kwh: number; diesel: number }> {
  const result: Record<string, { hours: number; kwh: number; diesel: number }> = {};

  // Initialize from generator initial values (starting truth)
  generators.forEach((gen) => {
    result[gen.id] = {
      hours: gen.initial_run_hours ?? 0,
      kwh: gen.initial_kwh_reading ?? 0,
      diesel: gen.initial_diesel_level ?? 0,
    };
  });

  // Sort readings by date (newest first), then by created_at for same-day
  const sortedReadings = [...readings].sort((a, b) => {
    const dateDiff = new Date(b.reading_date).getTime() - new Date(a.reading_date).getTime();
    if (dateDiff !== 0) return dateDiff;
    return new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime();
  });

  // Override with latest actual reading for each generator
  sortedReadings.forEach((r) => {
    if (!result[r.generator_id]) return;
    result[r.generator_id] = {
      hours: r.closing_hours ?? result[r.generator_id].hours,
      kwh: r.closing_kwh ?? result[r.generator_id].kwh,
      diesel: r.closing_diesel_level ?? result[r.generator_id].diesel,
    };
  });

  return result;
}

/**
 * Process monthly averages: compute average consumption per generator
 */
function processAverages(readings: DieselReading[]): Record<string, number> {
  const result: Record<string, number[]> = {};

  // Group by generator and collect consumption values
  readings.forEach((r) => {
    if (!r.computed_consumed_litres || r.computed_consumed_litres <= 0) return;
    if (!result[r.generator_id]) result[r.generator_id] = [];
    result[r.generator_id].push(r.computed_consumed_litres);
  });

  // Calculate averages
  const averages: Record<string, number> = {};
  Object.entries(result).forEach(([genId, values]) => {
    if (values.length > 0) {
      averages[genId] = Math.round(values.reduce((a, b) => a + b, 0) / values.length);
    }
  });

  return averages;
}
