import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';

/**
 * POST /api/users/hard-delete — retired.
 * Web never deletes the auth user or the users row (web POST /api/users/delete is a soft delete
 * that keeps the user's data), and no app screen calls this route. Use DELETE /api/users/[id]
 * (master admin soft delete) instead.
 */
export async function POST(request: NextRequest) {
  const auth = await getAuthenticatedUser(request);
  if (auth.response || !auth.user) {
    return auth.response ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json(
    { error: 'Hard delete is not supported. Use DELETE /api/users/{id} (soft delete, master admins only).' },
    { status: 410 }
  );
}
