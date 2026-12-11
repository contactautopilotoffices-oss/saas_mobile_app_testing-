import type { UserMembership } from '@/types/membership';
import { ELECTRICITY_ROLES } from '@/services/electricityTrackerService';

/**
 * Web ElectricityAnalyticsDashboard canSeeBills: an org to bill against, and master admin or an
 * org role in ELECTRICITY_ROLES. Courtesy only — GET /api/electricity/tracker enforces it.
 * (Mobile membership carries the primary org role only; web also reads all_org_memberships.)
 */
export function canSeeElectricityBills(membership: UserMembership | null | undefined): boolean {
  if (!membership?.org_id) return false;
  if (membership.is_master_admin) return true;
  return ELECTRICITY_ROLES.includes(String(membership.org_role || '').toLowerCase());
}
