import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedUser } from '@/lib/auth';
import { normalizeText, CANONICAL_PROPERTY_ALIASES } from '../_lib/catalogAliases';
import { isProcurementUser, isValidUuid } from '../_lib/catalogAccess';

/**
 * /api/procurement/aliases — port of web app/api/procurement/aliases/route.ts
 * (property alias table used by the site-pricing / PI tools).
 *
 * Web has no auth on either method. Mobile requires login plus the catalog role gate
 * (org role procurement / org_super_admin / master_admin) for the organization, and on
 * POST the property must belong to that organization.
 */

export async function GET(request: NextRequest) {
    try {
        const auth = await getAuthenticatedUser(request);
        if (auth.response || !auth.user) return auth.response ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

        const organizationId = request.nextUrl.searchParams.get('organization_id');

        if (!organizationId) {
            return NextResponse.json({ error: 'organization_id is required' }, { status: 400 });
        }
        if (!isValidUuid(organizationId) || !(await isProcurementUser(auth.user.id, organizationId))) {
            return NextResponse.json({ error: 'Forbidden: procurement role required' }, { status: 403 });
        }

        const adminSupabase = createAdminClient();

        // 1. DB aliases
        const { data: dbAliases } = await adminSupabase
            .from('property_aliases')
            .select(`
                id,
                alias_name,
                normalized_alias,
                floor_tag,
                source,
                is_active,
                property_id,
                property:properties(id, name)
            `)
            .eq('organization_id', organizationId)
            .order('alias_name');

        // 2. Canonical properties for mapping helpers
        const { data: properties } = await adminSupabase
            .from('properties')
            .select('id, name')
            .eq('organization_id', organizationId);

        return NextResponse.json({
            aliases: dbAliases || [],
            canonical_defaults: CANONICAL_PROPERTY_ALIASES,
            properties: properties || [],
        });
    } catch (err: any) {
        console.error('[Aliases GET Error]:', err);
        return NextResponse.json({ error: 'Internal server error', details: err?.message }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    try {
        const auth = await getAuthenticatedUser(request);
        if (auth.response || !auth.user) return auth.response ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

        const body = await request.json();
        const { organization_id, property_id, alias_name, floor_tag, source } = body ?? {};

        if (!organization_id || !property_id || !alias_name || typeof alias_name !== 'string') {
            return NextResponse.json({ error: 'Missing required fields: organization_id, property_id, alias_name' }, { status: 400 });
        }
        if (!isValidUuid(organization_id) || !(await isProcurementUser(auth.user.id, organization_id))) {
            return NextResponse.json({ error: 'Forbidden: procurement role required' }, { status: 403 });
        }

        const adminSupabase = createAdminClient();

        const { data: property } = await adminSupabase
            .from('properties')
            .select('id')
            .eq('id', property_id)
            .eq('organization_id', organization_id)
            .maybeSingle();
        if (!property) {
            return NextResponse.json({ error: 'Property does not belong to this organization' }, { status: 400 });
        }

        const normalizedAlias = normalizeText(alias_name);

        const { data, error } = await adminSupabase
            .from('property_aliases')
            .upsert(
                {
                    organization_id,
                    property_id,
                    alias_name: alias_name.trim(),
                    normalized_alias: normalizedAlias,
                    floor_tag: floor_tag || 'All Floors',
                    source: source || 'MANUAL',
                    is_active: true,
                },
                { onConflict: 'organization_id,normalized_alias' }
            )
            .select(`
                *,
                property:properties(id, name)
            `)
            .single();

        if (error) {
            return NextResponse.json({ error: 'Failed to save alias', details: error.message }, { status: 500 });
        }

        return NextResponse.json({ success: true, alias: data });
    } catch (err: any) {
        console.error('[Aliases POST Server Error]:', err);
        return NextResponse.json({ error: 'Internal server error', details: err?.message }, { status: 500 });
    }
}
