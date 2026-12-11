import type { NextRequest } from 'next/server';

/**
 * Port of the two helpers of web backend/lib/aop/access.ts that the ported electricity payment-run
 * libs/routes use (re-exported by lib/electricity/access.ts). The AOP access guard itself is not
 * ported: no mobile route uses it.
 */

export function readOrgId(request: NextRequest, body?: any): string | null {
    const sp = new URL(request.url).searchParams;
    return (
        sp.get('org_id') || sp.get('organization_id') || sp.get('orgId') ||
        body?.organization_id || body?.org_id || null
    );
}

/** Table/view missing = migration not applied yet. Report as unprovisioned, not a 500. */
export function isMissingRelation(error: { code?: string } | null): boolean {
    return error?.code === '42P01' || error?.code === 'PGRST205';
}
