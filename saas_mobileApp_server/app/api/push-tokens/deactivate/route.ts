/**
 * POST /api/push-tokens/deactivate
 * Deactivate one of the caller's push tokens (logout, or off-shift staff).
 *
 * Body: { token: string }
 */

import { NextRequest, NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase/admin';

export async function POST(request: NextRequest) {
  try {
    const auth = await getAuthenticatedUser(request);
    if (auth.response || !auth.user) {
      return auth.response ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const body = await request.json();
    const { token } = body;

    if (!token) {
      return NextResponse.json({ error: 'token is required' }, { status: 400 });
    }

    // Scoped to the authenticated user so one user cannot silence another user's device.
    const { data, error } = await createAdminClient()
      .from('push_tokens')
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .eq('token', token)
      .eq('user_id', auth.user.id)
      .select('id');

    if (error) {
      console.error('[PushTokens] Deactivate error:', error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, deactivated: data?.length ?? 0 });
  } catch (err: any) {
    console.error('[PushTokens] Deactivate exception:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
