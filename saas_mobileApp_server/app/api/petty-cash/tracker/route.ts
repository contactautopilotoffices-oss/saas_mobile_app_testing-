import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolvePettyCashAccess, isPettyCashAccessError, readOrgId } from '@/lib/pettyCash/access';
import { pcError } from '@/lib/pettyCash/api';

// Port of web app/api/petty-cash/tracker/route.ts — pc_report rows, with missing allocator/approver names filled in.
interface ReportRow {
  assigned_allocator_id?: string;
  assigned_approver_id?: string;
  assigned_allocator_name?: string;
  assigned_approver_name?: string;
}

export async function GET(request: NextRequest) {
  const access = await resolvePettyCashAccess(request, readOrgId(request));
  if (isPettyCashAccessError(access)) return access;
  const admin = createAdminClient();
  const { data, error } = await admin.rpc('pc_report', { actor: access.user.id, org: access.organizationId });
  if (error) return pcError(error);
  const rows: ReportRow[] = Array.isArray(data?.rows) ? data.rows : [];
  const actorIds = [
    ...new Set<string>(
      rows
        .flatMap((row) => [
          !row.assigned_allocator_name && row.assigned_allocator_id,
          !row.assigned_approver_name && row.assigned_approver_id,
        ])
        .filter((id: unknown): id is string => typeof id === 'string' && !!id)
    ),
  ];
  const names = new Map<string, string>();
  for (let offset = 0; offset < actorIds.length; offset += 200) {
    const { data: users, error: userError } = await admin
      .from('users')
      .select('id,full_name')
      .in('id', actorIds.slice(offset, offset + 200));
    if (userError) return pcError(userError);
    for (const user of users || []) names.set(user.id, user.full_name || 'Unnamed user');
  }
  return NextResponse.json({
    ...data,
    rows: rows.map((row) => ({
      ...row,
      assigned_allocator_name:
        row.assigned_allocator_name || (row.assigned_allocator_id ? names.get(row.assigned_allocator_id) : null),
      assigned_approver_name:
        row.assigned_approver_name || (row.assigned_approver_id ? names.get(row.assigned_approver_id) : null),
    })),
  });
}
