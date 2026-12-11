import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { resolvePettyCashAccess, isPettyCashAccessError, readOrgId } from '@/lib/pettyCash/access';
import { pcError } from '@/lib/pettyCash/api';

export async function GET(request: NextRequest) {
  const access = await resolvePettyCashAccess(request, readOrgId(request));
  if (isPettyCashAccessError(access)) return access;

  const admin = createAdminClient();
  const { data, error } = await admin.rpc('pc_wallet', {
    actor: access.user.id,
    org: access.organizationId,
  });

  return error ? pcError(error) : NextResponse.json({ wallet: data });
}
