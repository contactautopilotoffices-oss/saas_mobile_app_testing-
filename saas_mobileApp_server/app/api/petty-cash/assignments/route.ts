import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolvePettyCashAccess, isPettyCashAccessError, readOrgId } from '@/lib/pettyCash/access';
import { pcError, isUuid } from '@/lib/pettyCash/api';

// Port of web app/api/petty-cash/assignments/route.ts (routing is configured by org/ops super admins).
export async function GET(request: NextRequest) {
  const access = await resolvePettyCashAccess(request, readOrgId(request));
  if (isPettyCashAccessError(access)) return access;
  if (!access.canManageRouting) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  const admin = createAdminClient();
  const { data, error } = await admin
    .from('petty_cash_property_assignments')
    .select('*,user:users!user_id(id,full_name,email),property:properties(name,petty_cash_proof_threshold)')
    .eq('organization_id', access.organizationId)
    .eq('is_active', true)
    .order('updated_at');
  return error ? pcError(error) : NextResponse.json({ assignments: data });
}

export async function PUT(request: NextRequest) {
  const body = await request.json().catch(() => null);
  const access = await resolvePettyCashAccess(request, readOrgId(request, body));
  if (isPettyCashAccessError(access)) return access;
  if (!access.canManageRouting || !body || ![body.property_id, body.allocator_id, body.approver_id].every(isUuid)) {
    return NextResponse.json({ error: 'Forbidden or invalid routing' }, { status: 403 });
  }
  const admin = createAdminClient();
  const { data: property } = await admin
    .from('properties')
    .select('id')
    .eq('id', body.property_id)
    .eq('organization_id', access.organizationId)
    .maybeSingle();
  if (!property) return NextResponse.json({ error: 'Forbidden property' }, { status: 403 });
  const allocatorBackups = body.allocator_backups ?? [];
  const approverBackups = body.approver_backups ?? [];
  if (
    ![allocatorBackups, approverBackups].every(
      (ids) => Array.isArray(ids) && ids.length <= 25 && ids.every(isUuid) && new Set(ids).size === ids.length
    )
  ) {
    return NextResponse.json({ error: 'Select up to 25 distinct eligible backups per stage' }, { status: 400 });
  }
  const proofThreshold =
    body.proof_threshold !== undefined && body.proof_threshold !== '' && body.proof_threshold !== null
      ? Math.max(0, Number(body.proof_threshold))
      : null;
  const { data, error } = await admin.rpc('pc_set_routing', {
    actor: access.user.id,
    prop: body.property_id,
    allocator: body.allocator_id,
    approver: body.approver_id,
    allocator_backups: allocatorBackups,
    approver_backups: approverBackups,
    proof_threshold: proofThreshold,
  });
  return error ? pcError(error) : NextResponse.json({ routing: data });
}
