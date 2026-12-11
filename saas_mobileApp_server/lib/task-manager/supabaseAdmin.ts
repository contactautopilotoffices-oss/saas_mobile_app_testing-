import { createAdminClient } from '@/lib/supabase/admin';

/**
 * The service-role client the ported Task Manager services use (web: `@/backend/lib/supabase/admin`).
 * Created on first use so importing a service never needs the env at build time.
 * Every caller MUST check permissions itself: this client bypasses RLS.
 */
type AdminClient = ReturnType<typeof createAdminClient>;
let client: AdminClient | null = null;
const get = (): AdminClient => (client ??= createAdminClient());

export const supabaseAdmin: AdminClient = new Proxy({} as AdminClient, {
    get(_target, prop) {
        const c = get() as unknown as Record<string | symbol, unknown>;
        const value = c[prop];
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(c) : value;
    },
});
