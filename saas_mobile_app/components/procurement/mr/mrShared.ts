/**
 * Shared bits for the Material requests screens (Figma pending/12).
 * Status → step mapping follows web (ticket page Material Timeline / ProcurementRequestList):
 * pending_quotation · negotiating → Raised, pending_approval · quoted → Quoted, approved → Approved,
 * ordered → Ordered, delivered → Delivered; rejected / cancelled are off the track.
 */
import { useQuery } from '@tanstack/react-query';
import { listMaterialRequests, type MaterialRequest } from '@/utils/api/mobileApi';

export const MR_STEPS = ['Raised', 'Quoted', 'Approved', 'Ordered', 'Delivered'] as const;

const STEP: Record<string, number> = {
  pending_quotation: 0,
  negotiating: 0,
  pending_approval: 1,
  quoted: 1,
  approved: 2,
  ordered: 3,
  delivered: 4,
  rejected: -1,
  cancelled: -1,
};
export const mrStep = (status?: string | null) => STEP[String(status ?? '')] ?? 0;
export const mrActive = (r: MaterialRequest) => mrStep(r.status) >= 0 && r.status !== 'delivered';

/** No request number column in material_requests: same short id the web shows ("Order #ABCD1234"). */
export const mrNumber = (r: { id: string }) => `MR-${String(r.id).slice(0, 6).toUpperCase()}`;

export function mrStatusLabel(status?: string | null) {
  switch (status) {
    case 'pending_quotation':
      return 'Waiting for quotes';
    case 'negotiating':
      return 'Negotiating';
    case 'pending_approval':
    case 'quoted':
      return 'Quoted';
    case 'approved':
      return 'Approved';
    case 'ordered':
      return 'Ordered';
    case 'delivered':
      return 'Delivered';
    case 'rejected':
      return 'Rejected';
    case 'cancelled':
      return 'Cancelled';
    default:
      return String(status ?? '').replace(/_/g, ' ');
  }
}

export function daysSince(iso?: string | null) {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (isNaN(t)) return null;
  return Math.max(0, Math.floor((Date.now() - t) / 86_400_000));
}
const days = (n: number) => (n === 0 ? 'today' : n === 1 ? '1 day' : `${n} days`);

/** The right-hand line on a card: how long it has sat at its current step. */
export function mrWaitLine(r: MaterialRequest): string {
  const comps = r.comparatives ?? [];
  if (r.status === 'delivered') {
    const d = r.delivered_at ? new Date(r.delivered_at) : null;
    return d ? `Delivered ${d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : 'Delivered';
  }
  if (r.status === 'ordered') {
    const n = daysSince(r.ordered_at);
    return n == null ? 'Ordered' : n === 0 ? 'Ordered today' : `Ordered ${days(n)} ago`;
  }
  if (r.status === 'approved') {
    const at = comps.find((c) => c.status === 'approved')?.action_at;
    const n = daysSince(at ?? r.updated_at);
    return n == null ? 'Waiting to be ordered' : `To order · ${days(n)}`;
  }
  if (r.status === 'pending_approval' || r.status === 'quoted') {
    const last = comps.map((c) => c.created_at).filter(Boolean).sort().pop();
    const n = daysSince(last ?? r.updated_at);
    return n == null ? 'Waiting for a decision' : `Waiting ${days(n)}`;
  }
  if (r.status === 'rejected' || r.status === 'cancelled') return mrStatusLabel(r.status);
  const n = daysSince(r.created_at);
  return n == null ? 'Waiting for quotes' : `Waiting ${days(n)}`;
}

/** Card title: the first item, plus "+N more". */
export function mrTitle(r: MaterialRequest) {
  const items: any[] = Array.isArray(r.items) ? r.items : [];
  const first = items[0]?.name || items[0]?.item_name || (r as any).service_description || 'Material request';
  return items.length > 1 ? `${first} +${items.length - 1} more` : first;
}

export function mrItemCount(r: MaterialRequest) {
  return Array.isArray(r.items) ? r.items.length : 0;
}

/** null / 0 (nothing priced yet, or prices hidden for this role) shows no amount instead of "₹0". */
export const inr = (n?: number | null) => (n == null || Number(n) === 0 ? null : `₹${Number(n).toLocaleString('en-IN')}`);

/** This month's pipeline (Figma 12-01 stat strip): requests raised this month and how far each got. */
export function mrMonthStats(list: MaterialRequest[]) {
  const now = new Date();
  const month = list.filter((r) => {
    const d = new Date(r.created_at as any);
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  });
  const reached = (n: number) => month.filter((r) => mrStep(r.status) >= n).length;
  // Avg request → delivery over the last 90 days (real deliveries only).
  const since = Date.now() - 90 * 86_400_000;
  const durations = list
    .filter((r) => r.status === 'delivered' && r.delivered_at && new Date(r.delivered_at).getTime() >= since)
    .map((r) => (new Date(r.delivered_at as any).getTime() - new Date(r.created_at as any).getTime()) / 86_400_000)
    .filter((d) => d >= 0);
  const avg = durations.length ? durations.reduce((a, b) => a + b, 0) / durations.length : null;
  return {
    raised: month.length,
    quoted: reached(1),
    approved: reached(2),
    ordered: reached(3),
    delivered: reached(4),
    avgDays: avg,
    avgBasis: durations.length,
  };
}

/** What needs the viewer most: a quote they may decide on, else the request waiting longest. */
export function mrAlert(list: MaterialRequest[]): { req: MaterialRequest; text: string; action: string } | null {
  const decide = list
    .filter((r) => (r.comparatives ?? []).some((c) => c.can_act))
    .sort((a, b) => new Date(a.created_at as any).getTime() - new Date(b.created_at as any).getTime())[0];
  if (decide) {
    const n = daysSince((decide.comparatives ?? []).map((c) => c.created_at).filter(Boolean).sort().pop() ?? decide.created_at);
    return { req: decide, text: `${mrNumber(decide)} waiting ${n ? days(n) : 'today'} for your decision`, action: 'Decide' };
  }
  const stuck = list
    .filter((r) => mrActive(r))
    .sort((a, b) => new Date(a.created_at as any).getTime() - new Date(b.created_at as any).getTime())[0];
  const n = stuck ? daysSince(stuck.created_at) : null;
  if (stuck && n != null && n >= 3) return { req: stuck, text: `${mrNumber(stuck)} open for ${days(n)} · ${mrStatusLabel(stuck.status).toLowerCase()}`, action: 'View' };
  return null;
}

/** One cached list per property, shared by the list and detail screens. */
export function useMaterialRequests(propertyId?: string) {
  return useQuery({
    queryKey: ['procurement', propertyId ?? '', 'mr-list'],
    enabled: !!propertyId && propertyId !== 'undefined',
    staleTime: 60_000,
    retry: 2,
    queryFn: () => listMaterialRequests({ propertyId }),
  });
}
