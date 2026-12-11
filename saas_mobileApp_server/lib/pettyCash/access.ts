import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedUser } from '@/lib/auth';

export const isInternalPettyCashRole = (role: string | null | undefined) =>
  Boolean(role && !/tenant|vendor/i.test(role));

export interface PettyCashAccess {
  user: { id: string; email?: string };
  isMasterAdmin: boolean;
  organizationId: string;
  isAdmin: boolean;
  canManageRouting: boolean;
  canAllocate: boolean;
  canApprove: boolean;
  canDisburse: boolean;
  propertyIds: string[];
  roles: string[];
}

export function isPettyCashAccessError(result: PettyCashAccess | NextResponse): result is NextResponse {
  return result instanceof NextResponse;
}

export function readOrgId(request: NextRequest, body?: Record<string, unknown>): string | null {
  const q = new URL(request.url).searchParams;
  return (
    q.get('org_id') ||
    q.get('organization_id') ||
    q.get('orgId') ||
    String(body?.organization_id || body?.org_id || '') ||
    null
  );
}

export async function resolvePettyCashAccess(
  request: NextRequest,
  org?: string | null
): Promise<PettyCashAccess | NextResponse> {
  const { user, response } = await getAuthenticatedUser(request);
  if (!user || response) {
    return response || NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  return resolvePettyCashAccessForUser({ id: user.id, email: user.email }, org);
}

export async function resolvePettyCashAccessForUser(
  user: { id: string; email?: string },
  org?: string | null
): Promise<PettyCashAccess | NextResponse> {
  const admin = createAdminClient();

  const [profile, pm, om] = await Promise.all([
    admin.from('users').select('is_master_admin').eq('id', user.id).maybeSingle(),
    admin
      .from('property_memberships')
      .select('organization_id,property_id,role')
      .eq('user_id', user.id)
      .eq('is_active', true),
    admin
      .from('organization_memberships')
      .select('organization_id,role')
      .eq('user_id', user.id)
      .eq('is_active', true),
  ]);

  if (profile.error || pm.error || om.error) {
    return NextResponse.json({ error: 'Could not verify petty cash access' }, { status: 503 });
  }

  const master = Boolean(profile.data?.is_master_admin);
  const memberships = [...(pm.data || []), ...(om.data || [])].filter((m) =>
    isInternalPettyCashRole(m.role)
  );
  const orgs = [...new Set(memberships.map((m) => m.organization_id).filter(Boolean))];
  // Same as web (saas_one backend/lib/pettyCash/access.ts): only infer the org when there is exactly one.
  const organizationId = org || (orgs.length === 1 ? orgs[0] : null);

  if (!organizationId) {
    return NextResponse.json({ error: 'organization_id is required' }, { status: 400 });
  }

  if (!master && !orgs.includes(organizationId)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  // Master admins acting on an organisation are audited (web: pc_audit_support).
  if (master) {
    const { error } = await admin.rpc('pc_audit_support', { actor: user.id, org: organizationId });
    if (error) {
      return NextResponse.json({ error: 'Could not verify and audit selected-organization support access' }, { status: 503 });
    }
  }

  const roles = [
    ...new Set(
      memberships.filter((m) => m.organization_id === organizationId).map((m) => m.role as string)
    ),
  ];

  const canManageRouting = roles.some((r) => r === 'org_super_admin' || r === 'ops_super_admin');
  const isAdmin = master || canManageRouting;

  // Web: admins see every active property of the organisation; others only their memberships.
  let propertyIds: string[];
  if (isAdmin) {
    const { data: allProps } = await admin
      .from('properties')
      .select('id')
      .eq('organization_id', organizationId)
      .is('deleted_at', null)
      .eq('is_active', true);
    propertyIds = (allProps || []).map((p: any) => p.id);
  } else {
    propertyIds = [
      ...new Set(
        (pm.data || [])
          .filter((m) => m.organization_id === organizationId && isInternalPettyCashRole(m.role))
          .map((m) => m.property_id)
      ),
    ];
  }

  const [assignments, assigned] = await Promise.all([
    admin
      .from('petty_cash_property_assignments')
      .select('kind')
      .eq('organization_id', organizationId)
      .eq('user_id', user.id)
      .eq('is_active', true),
    admin
      .from('petty_cash_requests')
      .select('assigned_allocator_id,assigned_approver_id')
      .eq('organization_id', organizationId)
      .or(`assigned_allocator_id.eq.${user.id},assigned_approver_id.eq.${user.id}`)
      .limit(1),
  ]);

  if (assignments.error || assigned.error) {
    return NextResponse.json({ error: 'Petty cash workflow migration must be applied before using this module' }, { status: 503 });
  }

  return {
    user,
    organizationId,
    roles,
    propertyIds,
    isMasterAdmin: master,
    isAdmin,
    canManageRouting,
    canAllocate: Boolean(
      assignments.data?.some((a) => a.kind === 'allocator') ||
        assigned.data?.some((a) => a.assigned_allocator_id === user.id)
    ),
    canApprove: Boolean(
      assignments.data?.some((a) => a.kind === 'approver') ||
        assigned.data?.some((a) => a.assigned_approver_id === user.id)
    ),
    // Only the `accounts` role (org or property membership) may pay out, matching
    // saas_one backend/lib/pettyCash/access.ts:75 and SQL pc_finance
    // (saas_one supabase/migrations/20261003000001_petty_cash_allocation_wallet.sql:103-105).
    canDisburse: roles.includes('accounts'),
  };
}
