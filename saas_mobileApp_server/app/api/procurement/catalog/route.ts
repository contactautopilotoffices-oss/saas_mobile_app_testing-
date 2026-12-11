import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedUser } from '@/lib/auth';
import { canUserSeePrices } from '@/lib/procurement';
import {
    isProcurementUser,
    resolveOrganizationId,
    hasOrganizationReadAccess,
    isMissingSchemaError,
    MISSING_SCHEMA_MESSAGE,
    CATALOG_PHOTO_BUCKET,
} from '../_lib/catalogAccess';

/**
 * /api/procurement/catalog — port of web app/api/procurement/catalog/route.ts.
 * Same bodies, responses (GET is a bare array), price masking and role gate
 * (writes: org role procurement / org_super_admin / master_admin). Mobile adds an
 * organization read check on GET (web only requires login).
 */

const CATALOG_LIFECYCLES = ['standard', 'legacy', 'retired'];

async function uploadCatalogPhoto(
    adminSupabase: ReturnType<typeof createAdminClient>,
    organizationId: string,
    name: string | undefined,
    photoBase64: string
): Promise<string | undefined> {
    const fileName = `${organizationId}/${Date.now()}-${(name || 'item').replace(/\s+/g, '-').toLowerCase()}.webp`;
    const base64Data = photoBase64.split(',')[1];
    const buffer = Buffer.from(base64Data, 'base64');

    const { error: uploadError } = await adminSupabase.storage
        .from(CATALOG_PHOTO_BUCKET)
        .upload(fileName, buffer, { contentType: 'image/webp', upsert: true });

    if (uploadError) {
        console.error('[Catalog] Storage upload error:', uploadError);
        return undefined;
    }
    const { data: { publicUrl } } = adminSupabase.storage.from(CATALOG_PHOTO_BUCKET).getPublicUrl(fileName);
    return publicUrl;
}

function cleanPropertyIds(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v.trim() !== '') : [];
}

// GET — list catalog items. Same fields, masking and order as web GET /api/procurement/catalog.
export async function GET(request: NextRequest) {
    try {
        const auth = await getAuthenticatedUser(request);
        if (auth.response || !auth.user) return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const searchParams = request.nextUrl.searchParams;
        const providedOrgId = searchParams.get('organizationId');
        const providedPropId = searchParams.get('propertyId');
        const search = searchParams.get("search");
        const category = searchParams.get("category");

        const organizationId = await resolveOrganizationId(auth.user.id, providedOrgId);

        if (!organizationId) {
            return NextResponse.json({ error: 'Valid Organization ID is required' }, { status: 400 });
        }

        if (!(await hasOrganizationReadAccess(auth.user.id, organizationId))) {
            return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
        }

        const adminSupabase = createAdminClient();
        const canSeePrice = await canUserSeePrices(auth.user.id, organizationId, providedPropId || undefined);

        // select('*') like web: item_code / brand / unit_price / sort_order / lifecycle only
        // exist once the standard-items migrations have run, and naming a missing column
        // here would 500 the whole catalog.
        let query = adminSupabase
            .from('procurement_catalog')
            .select('*')
            .eq('organization_id', organizationId)
            .eq('is_active', true)
            .order('name');

        // Optional mobile filters (web has none). Strip PostgREST filter syntax from free text.
        const safeSearch = (search || '').replace(/[,()*%\\]/g, ' ').trim();
        if (safeSearch) {
            query = query.or(`name.ilike.%${safeSearch}%,description.ilike.%${safeSearch}%`);
        }
        if (category && category !== "all") {
            query = query.eq("category", category);
        }

        const { data: catalog, error } = await query;

        if (error) {
            console.error('[Catalog GET] Error:', error);
            return NextResponse.json({ error: 'Database error' }, { status: 500 });
        }

        // Mask price for users who may not see prices
        const result = (catalog || []).map((item: any) => ({
            id: item.id,
            name: item.name,
            description: item.description,
            photo_url: item.photo_url,
            category: item.category,
            unit: item.unit,
            estimated_price: canSeePrice ? item.estimated_price : null,
            item_code: item.item_code ?? null,
            brand: item.brand ?? null,
            color_size_details: item.color_size_details ?? null,
            unit_price: canSeePrice ? (item.unit_price ?? item.estimated_price ?? 0) : null,
            sort_order: Number(item.sort_order) || 0,
            lifecycle: item.lifecycle || 'standard',
            assigned_property_ids: item.assigned_property_ids || [],
        }));

        // Sr. No. order, unnumbered items last (sorted here because sort_order may not exist yet).
        result.sort((a, b) => {
            const aOrder = a.sort_order > 0 ? a.sort_order : Number.MAX_SAFE_INTEGER;
            const bOrder = b.sort_order > 0 ? b.sort_order : Number.MAX_SAFE_INTEGER;
            if (aOrder !== bOrder) return aOrder - bOrder;
            return String(a.name).localeCompare(String(b.name));
        });

        // Bare array, like web
        return NextResponse.json(result);
    } catch (error) {
        console.error('[Catalog GET] API Error:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

export async function POST(request: NextRequest) {
    try {
        const auth = await getAuthenticatedUser(request);
        if (auth.response || !auth.user) return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const body = await request.json();
        const {
            name, description, category, estimated_price, unit,
            brand, color_size_details, unit_price, sort_order,
            organization_id: providedOrgId, photo_base64, photo_url: existingPhotoUrl,
            assigned_property_ids,
        } = body;

        const organization_id = await resolveOrganizationId(auth.user.id, providedOrgId);

        if (!organization_id || !name) {
            return NextResponse.json({ error: 'Valid Organization ID and Name are required' }, { status: 400 });
        }

        const adminSupabase = createAdminClient();

        if (!(await isProcurementUser(auth.user.id, organization_id))) {
            return NextResponse.json({ error: 'Forbidden: procurement role required' }, { status: 403 });
        }

        // Check for duplicates
        const { data: existing } = await adminSupabase
            .from('procurement_catalog')
            .select('id')
            .eq('organization_id', organization_id)
            .ilike('name', name)
            .eq('is_active', true)
            .maybeSingle();

        if (existing) {
            return NextResponse.json({ error: `An item named "${name}" already exists in the catalog.` }, { status: 409 });
        }

        let finalPhotoUrl = existingPhotoUrl;
        if (photo_base64 && typeof photo_base64 === 'string' && photo_base64.startsWith('data:image')) {
            try {
                finalPhotoUrl = (await uploadCatalogPhoto(adminSupabase, organization_id, name, photo_base64)) ?? finalPhotoUrl;
            } catch (uploadErr) {
                console.error('[Catalog POST] Upload error:', uploadErr);
            }
        }

        // Price: unit_price is what the template writes, estimated_price is what older
        // screens still read. Keep them in step (web).
        const price = parseFloat(String(unit_price ?? estimated_price ?? '')) || 0;
        const parsedSort = parseInt(String(sort_order ?? ''), 10);

        const { data, error } = await adminSupabase
            .from('procurement_catalog')
            .insert({
                organization_id,
                name,
                description: description || null,
                category: category || null,
                unit: unit || 'pcs',
                estimated_price: price,
                unit_price: price,
                brand: brand || null,
                color_size_details: color_size_details || null,
                sort_order: Number.isFinite(parsedSort) ? parsedSort : 0,
                lifecycle: 'standard',
                photo_url: finalPhotoUrl,
                assigned_property_ids: cleanPropertyIds(assigned_property_ids),
                is_active: true,
            })
            .select()
            .single();

        if (error) {
            console.error('[Catalog POST] DB error:', error);
            if (isMissingSchemaError(error)) {
                return NextResponse.json({ error: MISSING_SCHEMA_MESSAGE }, { status: 503 });
            }
            return NextResponse.json({ error: 'Database error', details: error.message }, { status: 500 });
        }

        return NextResponse.json(data);
    } catch (error) {
        console.error('[Catalog POST] API Error:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

// PATCH — like web: only fields that were sent change; price keeps unit_price and estimated_price in step.
export async function PATCH(request: NextRequest) {
    try {
        const auth = await getAuthenticatedUser(request);
        if (auth.response || !auth.user) return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const body = await request.json();
        const { id, item_ids, name, organization_id: providedOrgId, photo_base64, photo_url: existingPhotoUrl } = body;

        const organization_id = await resolveOrganizationId(auth.user.id, providedOrgId);

        if ((!id && (!Array.isArray(item_ids) || item_ids.length === 0)) || !organization_id) {
            return NextResponse.json({ error: 'Item ID (or item_ids array) and Valid Organization ID are required' }, { status: 400 });
        }

        const adminSupabase = createAdminClient();

        if (!(await isProcurementUser(auth.user.id, organization_id))) {
            return NextResponse.json({ error: 'Forbidden: procurement role required' }, { status: 403 });
        }

        // Duplicate check, only when a single item is renamed
        if (id && typeof name === 'string' && name.trim()) {
            const { data: existing } = await adminSupabase
                .from('procurement_catalog')
                .select('id')
                .eq('organization_id', organization_id)
                .ilike('name', name.trim())
                .eq('is_active', true)
                .neq('id', id)
                .maybeSingle();

            if (existing) {
                return NextResponse.json({ error: `Another item named "${name.trim()}" already exists.` }, { status: 409 });
            }
        }

        let finalPhotoUrl = existingPhotoUrl;
        if (photo_base64 && typeof photo_base64 === 'string' && photo_base64.startsWith('data:image')) {
            finalPhotoUrl = (await uploadCatalogPhoto(adminSupabase, organization_id, name, photo_base64)) ?? finalPhotoUrl;
        }

        const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
        if (typeof name === 'string' && name.trim()) patch.name = name.trim();
        if ('description' in body) patch.description = body.description || null;
        if ('category' in body) patch.category = body.category || null;
        if ('unit' in body) patch.unit = body.unit || 'pcs';
        if ('brand' in body) patch.brand = body.brand || null;
        if ('color_size_details' in body) patch.color_size_details = body.color_size_details || null;
        if ('lifecycle' in body && CATALOG_LIFECYCLES.includes(body.lifecycle)) patch.lifecycle = body.lifecycle;
        if ('assigned_property_ids' in body && Array.isArray(body.assigned_property_ids)) {
            patch.assigned_property_ids = cleanPropertyIds(body.assigned_property_ids);
        }
        if ('sort_order' in body) {
            const parsed = parseInt(String(body.sort_order ?? ''), 10);
            patch.sort_order = Number.isFinite(parsed) ? parsed : 0;
        }

        const rawPrice = 'unit_price' in body ? body.unit_price
            : ('estimated_price' in body ? body.estimated_price : undefined);
        if (rawPrice !== undefined) {
            const parsed = parseFloat(String(rawPrice ?? ''));
            const price = Number.isFinite(parsed) ? parsed : 0;
            patch.unit_price = price;
            patch.estimated_price = price;
        }

        if (finalPhotoUrl !== undefined) patch.photo_url = finalPhotoUrl;

        // Bulk update for multiple item IDs
        if (Array.isArray(item_ids) && item_ids.length > 0) {
            const { data: bulkData, error: bulkError } = await adminSupabase
                .from('procurement_catalog')
                .update(patch)
                .in('id', item_ids)
                .eq('organization_id', organization_id)
                .select();

            if (bulkError) {
                console.error('[Catalog PATCH Bulk] DB error:', bulkError);
                return NextResponse.json({ error: 'Database error', details: bulkError.message }, { status: 500 });
            }
            return NextResponse.json({ success: true, count: bulkData?.length || 0, items: bulkData });
        }

        const { data, error } = await adminSupabase
            .from('procurement_catalog')
            .update(patch)
            .eq('id', id)
            .eq('organization_id', organization_id)
            .select()
            .single();

        if (error) {
            console.error('[Catalog PATCH] DB error:', error);
            if (isMissingSchemaError(error)) {
                return NextResponse.json({ error: MISSING_SCHEMA_MESSAGE }, { status: 503 });
            }
            return NextResponse.json({ error: 'Database error', details: error.message }, { status: 500 });
        }

        return NextResponse.json(data);
    } catch (error) {
        console.error('[Catalog PATCH] API Error:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}

// DELETE — soft delete (is_active=false), like web.
export async function DELETE(request: NextRequest) {
    try {
        const auth = await getAuthenticatedUser(request);
        if (auth.response || !auth.user) return auth.response ?? NextResponse.json({ error: "Unauthorized" }, { status: 401 });

        const body = await request.json();
        const { id, organization_id: providedOrgId } = body;

        const organization_id = await resolveOrganizationId(auth.user.id, providedOrgId);

        if (!id || !organization_id) {
            return NextResponse.json({ error: 'Item ID and Valid Organization ID are required' }, { status: 400 });
        }

        const adminSupabase = createAdminClient();

        if (!(await isProcurementUser(auth.user.id, organization_id))) {
            return NextResponse.json({ error: 'Forbidden: procurement role required' }, { status: 403 });
        }

        const { error } = await adminSupabase
            .from('procurement_catalog')
            .update({ is_active: false, updated_at: new Date().toISOString() })
            .eq('id', id)
            .eq('organization_id', organization_id);

        if (error) {
            console.error('[Catalog DELETE] DB error:', error);
            return NextResponse.json({ error: 'Database error' }, { status: 500 });
        }

        return NextResponse.json({ success: true });
    } catch (error) {
        console.error('[Catalog DELETE] API Error:', error);
        return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
    }
}
