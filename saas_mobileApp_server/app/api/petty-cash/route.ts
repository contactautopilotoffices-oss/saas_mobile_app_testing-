import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolvePettyCashAccess, isPettyCashAccessError, readOrgId } from '@/lib/pettyCash/access';
import { PC_SELECT, pcError, isUuid } from '@/lib/pettyCash/api';

export async function GET(request: NextRequest) {
  const access = await resolvePettyCashAccess(request, readOrgId(request));
  if (isPettyCashAccessError(access)) return access;

  const admin = createAdminClient();
  const q = request.nextUrl.searchParams;
  const page = Math.max(1, Number(q.get('page')) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(q.get('page_size')) || 50));

  let query = admin
    .rpc('pc_requests', { actor: access.user.id, org: access.organizationId }, { count: 'exact' })
    .select(PC_SELECT);

  const tab = q.get('tab');
  switch (tab) {
    case 'allocations':
      query = query.eq('assigned_allocator_id', access.user.id).eq('status', 'submitted');
      break;
    case 'approvals':
      query = query.eq('assigned_approver_id', access.user.id).eq('workflow_version', 2).eq('status', 'pending_approval');
      break;
    case 'disbursements':
      if (!access.canDisburse) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      query = query.eq('status', 'approved');
      break;
    case 'reconciliation':
      if (!access.canDisburse) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
      query = query.in('status', ['paid', 'settlement_submitted']);
      break;
    case 'assigned':
      query = query.or(
        `assigned_allocator_id.eq.${access.user.id},assigned_approver_id.eq.${access.user.id}`
      );
      break;
    case 'all':
      break;
    default:
      query = query.eq('requester_id', access.user.id);
  }

  const property = q.get('property_id');
  if (property) {
    if (!isUuid(property)) {
      return NextResponse.json({ error: 'Invalid property' }, { status: 400 });
    }
    query = query.eq('property_id', property);
  }

  const status = q.get('status');
  if (status) query = query.eq('status', status);

  const search = (q.get('search') || '').replace(/[^a-zA-Z0-9 @._-]/g, '').slice(0, 100);
  if (search) query = query.ilike('purpose', `%${search}%`);

  const { data, error, count } = await query
    .order('created_at', { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1);

  if (error) return pcError(error);

  return NextResponse.json({
    requests: data || [],
    pagination: {
      page,
      page_size: pageSize,
      total: count || 0,
      total_pages: Math.ceil((count || 0) / pageSize),
    },
  });
}

export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => null);
  if (!body || Array.isArray(body) || typeof body !== 'object') {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }

  const access = await resolvePettyCashAccess(request, readOrgId(request, body));
  if (isPettyCashAccessError(access)) return access;

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('pc_create_request', {
    actor: access.user.id,
    org: access.organizationId,
    body,
  });

  if (error) return pcError(error);
  return NextResponse.json({ request: data }, { status: 201 });
}
