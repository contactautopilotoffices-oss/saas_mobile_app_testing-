import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolvePettyCashAccess, isPettyCashAccessError, readOrgId } from '@/lib/pettyCash/access';
import { pcError } from '@/lib/pettyCash/api';

// Port of web app/api/petty-cash/context/route.ts — properties, wallet, routing, pending counts and caps.
export async function GET(request: NextRequest) {
  const access = await resolvePettyCashAccess(request, readOrgId(request));
  if (isPettyCashAccessError(access)) return access;
  const admin = createAdminClient();
  let query = admin
    .from('properties')
    .select('id,name,code,petty_cash_proof_threshold')
    .eq('organization_id', access.organizationId)
    .is('deleted_at', null)
    .eq('is_active', true);
  if (access.propertyIds.length) query = query.in('id', access.propertyIds);
  else query = query.in('id', []);
  const [properties, wallet, routes, configurationProperties, counts] = await Promise.all([
    query.order('name'),
    access.isMasterAdmin && !access.roles.length
      ? Promise.resolve({ data: { balance: 0, received: 0, spent: 0, returned: 0, can_request: true, blocker: null }, error: null })
      : admin.rpc('pc_wallet', { actor: access.user.id, org: access.organizationId }),
    admin
      .from('petty_cash_property_assignments')
      .select('property_id,user_id,kind,user:users!user_id(id,full_name,email)')
      .eq('organization_id', access.organizationId)
      .eq('is_active', true)
      .eq('is_primary', true)
      .in('property_id', access.propertyIds),
    access.canManageRouting
      ? admin
          .from('properties')
          .select('id,name,code,petty_cash_proof_threshold')
          .eq('organization_id', access.organizationId)
          .is('deleted_at', null)
          .eq('is_active', true)
          .order('name')
      : Promise.resolve({ data: [], error: null }),
    Promise.resolve(admin.rpc('pc_pending_counts', { actor: access.user.id, org: access.organizationId })).catch(() => ({
      data: null,
      error: { message: 'Counts unavailable' },
    })),
  ]);
  const error = properties.error || wallet.error || routes.error || configurationProperties.error;
  if (error) return pcError(error);
  const ids = new Set((properties.data || []).map((p: { id: string }) => p.id));
  return NextResponse.json({
    organization_id: access.organizationId,
    user_id: access.user.id,
    properties: properties.data,
    configuration_properties: configurationProperties.data,
    wallet: wallet.data,
    counts: counts.error ? null : counts.data,
    counts_error: counts.error ? 'Pending counts are unavailable. Try Refresh.' : null,
    routes: (routes.data || []).filter((r: { property_id: string }) => ids.has(r.property_id)),
    caps: {
      isAdmin: access.isAdmin,
      canManageRouting: access.canManageRouting,
      canAllocate: access.canAllocate,
      canApprove: access.canApprove,
      canDisburse: access.canDisburse,
    },
  });
}
