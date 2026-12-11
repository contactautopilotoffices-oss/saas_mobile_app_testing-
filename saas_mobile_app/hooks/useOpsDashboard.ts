/**
 * Data for the Ops Super Admin home (components/ops). One call to GET /api/dashboard/ops-home
 * returns every widget for "All properties" or one property; missing sections come back
 * `available: false` and render as "—" instead of fake numbers.
 */
import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { serverApi } from '@/lib/serverApi';
import { useAuth } from '@/hooks/useAuth';
import type { OpsDashboardData, OpsProperty, Period } from '@/components/ops/types';
import type { UserMembership } from '@/types/membership';

export const EMPTY_OPS_DATA: OpsDashboardData = {
  tickets: { raised: 0, resolved: 0, open: 0, critical: 0, inProgress: 0, review: 0, resolvedPct: 0, avgResolveHours: null, byProperty: [], topOpen: [] },
  electricity: { available: false, total: 0, lastMonth: null, saving: null, alerts: 0, rows: [], footnote: null },
  diesel: { available: false, total: 0, lastMonth: null, saving: null, alerts: 0, rows: [], footnote: null },
  water: { available: false, total: 0, lastMonth: null, saving: null, alerts: 0, rows: [], footnote: null },
  purchases: { available: false, totalValue: 0, poCount: 0, completedValue: 0, awaitingUtr: 0, billsAtRiskValue: 0, waitingApproval: 0, rows: [] },
  checklists: { available: false, done: 0, total: 0, pending: 0, missed: 0, byTeam: [] },
  pettyCash: { available: false, balance: 0, wallets: 0, toApprove: 0, toApproveAmount: 0 },
  ppm: { available: false, dueToday: 0, compliancePct: 0, overdue: 0, next7: 0 },
  attendance: { available: false, present: 0, total: 0, late: 0, absent: 0 },
  material: { available: false, waiting: 0, needQuote: 0, oldestDays: null },
  visitors: { available: false, checkedIn: 0, onSite: 0, checkedOut: 0 },
};

export const EMPTY_VENDOR = { available: false, revenue: 0, commission: 0, vendors: 0, pending: 0, pendingCount: 0, rows: [] };
export const EMPTY_STOCK = { available: false, low: 0, out: 0, tracked: 0, requests: 0, oldestDays: null };
export const EMPTY_ROOMS = { available: false, rooms: 0, bookedToday: 0, occupiedNow: 0 };

export const OPS_HOME_ROLES = ['org_super_admin', 'ops_super_admin'];
/** Property-level admin roles that get the Ops shell scoped to their properties (server: lib/ops/access). */
export const PROPERTY_ADMIN_HOME_ROLES = ['property_admin', 'admin', 'manager', 'property_manager', 'facility_manager'];

export function isOpsHomeRole(membership: UserMembership | null | undefined) {
  return OPS_HOME_ROLES.includes(String(membership?.org_role || '').toLowerCase());
}

/** A property admin (no org Ops role) on at least one property. */
export function isPropertyAdminHome(membership: UserMembership | null | undefined) {
  if (isOpsHomeRole(membership)) return false;
  return (membership?.properties ?? []).some((p) => PROPERTY_ADMIN_HOME_ROLES.includes(String(p.role || '').toLowerCase()));
}

export function roleLabel(membership: UserMembership | null | undefined) {
  const r = String(membership?.org_role || '').toLowerCase();
  if (r === 'ops_super_admin') return 'Ops Super Admin';
  if (r === 'org_super_admin') return 'Org Super Admin';
  const propRole = String(membership?.properties?.[0]?.role || '').toLowerCase();
  if (!r || r === 'member' || r === 'staff') {
    if (propRole) return propRole.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
  return r ? r.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : 'Admin';
}

function shortName(name: string) {
  // "Tower A, Andheri" → "Tower A"; "Lower Parel Hub" stays.
  const first = name.split(/[,·|–-]/)[0].trim();
  return first.length > 16 ? first.slice(0, 15) + '…' : first;
}

/** "TWA · Andheri East · 120 seats" — only fields the properties table really has. */
function details(p: BasicProperty) {
  const place = p.city || (p.address ? String(p.address).split(',').slice(-2, -1)[0]?.trim() || String(p.address).split(',')[0].trim() : null);
  const parts = [p.code, place, p.capacity ? `${p.capacity} seats` : null].filter((x) => x && String(x).trim());
  return parts.length ? parts.join(' · ') : null;
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter((w) => /[A-Za-z0-9]/.test(w[0] ?? ''))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');
}

export type OpsScopeKind = 'org' | 'property';
type BasicProperty = { id: string; name: string; code?: string | null; city?: string | null; address?: string | null; capacity?: number | null; image_url?: string | null };
type OpsBasics = { properties: BasicProperty[]; me: { designation: string | null }; scope: { kind: OpsScopeKind; role: string } | null };

/** Org properties + the caller's designation: one call, shared by useOpsProperties and useOpsMe. */
// Shared by the hooks and the start-up prefetch (services/prefetchService) so both use the same cache entry.
export const opsBasicsKey = (orgId: string) => ['ops', 'properties-v2', orgId] as const;
export const opsHomeKey = (orgId: string, propertyId: string | null, period: Period) => ['ops', 'home', orgId, propertyId ?? 'all', period] as const;

export async function fetchOpsBasics(orgId: string): Promise<OpsBasics> {
  const res = await serverApi.get<Partial<OpsBasics>>('/api/dashboard/ops-home', { orgId, section: 'properties' });
  if (res.error) throw new Error(res.error.message);
  return { properties: res.data?.properties ?? [], me: { designation: res.data?.me?.designation ?? null }, scope: (res.data as any)?.scope ?? null };
}

export async function fetchOpsHome(orgId: string, propertyId: string | null, period: Period): Promise<OpsDashboardData> {
  const res = await serverApi.get<OpsDashboardData>('/api/dashboard/ops-home', { orgId, propertyId: propertyId ?? undefined, period });
  if (res.error) throw new Error(res.error.message);
  return res.data ?? EMPTY_OPS_DATA;
}

const cleanName = (n: unknown) => String(n || '').replace(/[\s,]+$/, '') || 'Property';

/** The property a property admin's home opens on first (same order as useOpsProperties: by name). */
export function firstOpsPropertyId(list: { id: string; name?: string | null }[]): string | null {
  const sorted = [...list].sort((a, b) => cleanName(a.name).localeCompare(cleanName(b.name)));
  return sorted[0]?.id ?? null;
}

function useOpsBasics() {
  const { membership } = useAuth();
  const orgId = membership?.org_id ?? '';
  return useQuery({
    // v2: the cached value is { properties, me }; the old key held a plain array.
    queryKey: opsBasicsKey(orgId),
    enabled: !!orgId,
    staleTime: 5 * 60_000,
    queryFn: () => fetchOpsBasics(orgId),
  });
}

/** org = Ops / Org Super Admin (all properties); property = property admin (own properties, one at a time). */
export function useOpsScopeKind(): OpsScopeKind | null {
  return useOpsBasics().data?.scope?.kind ?? null;
}

/** Server-resolved scope role (e.g. 'org_super_admin' | 'ops_super_admin' | 'master_admin'). */
export function useOpsScopeRole(): string | null {
  return useOpsBasics().data?.scope?.role ?? null;
}

/** The signed-in person's job title (employee_profiles.designation), or null. */
export function useOpsMe() {
  return { designation: useOpsBasics().data?.me?.designation ?? null };
}

/** Properties of the org, from the server (falls back to the membership list while it loads). */
export function useOpsProperties(): OpsProperty[] {
  const { membership } = useAuth();
  const { data: basics } = useOpsBasics();
  const data = Array.isArray(basics?.properties) ? basics!.properties : undefined;
  return useMemo(() => {
    const memberProperties = membership?.properties ?? [];
    const memberImages = new Map(memberProperties.map((p) => [p.id, p.image_url]));
    const src = data ?? memberProperties;
    return [...src]
      .sort((a, b) => cleanName(a.name).localeCompare(cleanName(b.name)))
      .map((p: BasicProperty) => {
        // Some names carry a trailing " ," from data entry ("C Mafatlal Chambers ,").
        const name = String(p.name || '').replace(/[\s,]+$/, '') || 'Property';
        return {
          id: p.id,
          name,
          code: p.code ?? null,
          // Older cached lists omit image_url while a fresh null means there is no photo.
          imageUrl: p.image_url === undefined ? memberImages.get(p.id) ?? null : p.image_url,
          shortName: shortName(name),
          initials: initials(name) || '•',
          details: details(p),
        };
      });
  }, [data, membership?.properties]);
}

export interface OpsDashboardState {
  data: OpsDashboardData;
  isLoading: boolean;
  isRefetching: boolean;
  error: unknown;
  refetch: () => void;
}

export function useOpsDashboard({ propertyId, period, properties, waitForProperty = false }: { propertyId: string | null; period: Period; properties: OpsProperty[]; waitForProperty?: boolean }): OpsDashboardState {
  const { membership } = useAuth();
  const orgId = membership?.org_id ?? '';
  const q = useQuery({
    queryKey: opsHomeKey(orgId, propertyId, period),
    // Property mode: wait for the property, or the first render fetches the heavy all-properties
    // data and throws it away (start-up audit 2026-11-22).
    enabled: !!orgId && (!waitForProperty || !!propertyId),
    staleTime: 2 * 60_000,
    placeholderData: (prev) => prev,
    // Home is the first screen: try a little harder before showing "didn't load" (1.5s, 3s backoff).
    retry: 2,
    retryDelay: (n) => Math.min(1500 * 2 ** n, 6000),
    queryFn: () => fetchOpsHome(orgId, propertyId, period),
  });

  // Property names come from the shared list so chips, sheet and hero rows agree.
  const data = useMemo(() => {
    const d = q.data ?? EMPTY_OPS_DATA;
    const names = new Map(properties.map((p) => [p.id, p.shortName]));
    const rename = <T extends { propertyId: string; name: string }>(rows: T[]) => rows.map((r) => ({ ...r, name: names.get(r.propertyId) ?? r.name }));
    // A section that failed comes back { available: false } only: fill the rest with zeros so tiles never show "undefined".
    const fill = <T,>(empty: T, v: any): T => ({ ...empty, ...(v ?? {}) });
    return {
      ...EMPTY_OPS_DATA,
      ...d,
      checklists: fill(EMPTY_OPS_DATA.checklists, d.checklists),
      pettyCash: fill(EMPTY_OPS_DATA.pettyCash, d.pettyCash),
      ppm: fill(EMPTY_OPS_DATA.ppm, d.ppm),
      attendance: fill(EMPTY_OPS_DATA.attendance, d.attendance),
      material: fill(EMPTY_OPS_DATA.material, d.material),
      visitors: fill(EMPTY_OPS_DATA.visitors, d.visitors),
      vendor: d.vendor ? fill(EMPTY_VENDOR, d.vendor) : undefined,
      stock: d.stock ? fill(EMPTY_STOCK, d.stock) : undefined,
      rooms: d.rooms ? fill(EMPTY_ROOMS, d.rooms) : undefined,
      tickets: { ...EMPTY_OPS_DATA.tickets, ...d.tickets, byProperty: rename(d.tickets?.byProperty ?? []) },
      electricity: { ...EMPTY_OPS_DATA.electricity, ...d.electricity, rows: rename(d.electricity?.rows ?? []) },
      diesel: { ...EMPTY_OPS_DATA.diesel, ...d.diesel, rows: rename(d.diesel?.rows ?? []) },
      water: { ...EMPTY_OPS_DATA.water, ...d.water, rows: rename(d.water?.rows ?? []) },
      purchases: { ...EMPTY_OPS_DATA.purchases, ...d.purchases, rows: rename(d.purchases?.rows ?? []) },
    } as OpsDashboardData;
  }, [q.data, properties]);

  return {
    data,
    // "No data yet" (also while waiting for the property), so tiles show skeletons, never zeros.
    isLoading: q.data === undefined && !q.error,
    isRefetching: q.isRefetching && !q.isLoading,
    error: q.error,
    refetch: () => void q.refetch(),
  };
}
