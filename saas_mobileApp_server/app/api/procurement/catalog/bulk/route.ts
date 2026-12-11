import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAuthenticatedUser } from '@/lib/auth';
import { readFirstSheetRows, type CellValue } from '@/app/api/ppm/_lib/xlsxReader';
import { isProcurementUser, isValidUuid } from '../../_lib/catalogAccess';

/**
 * POST /api/procurement/catalog/bulk — port of web app/api/procurement/catalog/bulk/route.ts.
 *
 * JSON body { organization_id, items: [{ name, category, brand?, color_size_details?, unit,
 * estimated_price, unit_price }] } or multipart { organization_id, file (.xlsx) }.
 * Duplicates (normalised name, against the live catalog and within the payload) are skipped.
 *
 * Web has no auth check on this route; mobile requires login plus the catalog role gate
 * (org role procurement / org_super_admin / master_admin) for the organization.
 * Web reads the sheet with SheetJS sheet_to_json; mobile uses the shared .xlsx reader and
 * treats the first row as headers the same way.
 */

function normalizeItemKey(str: string): string {
    return (str || '')
        .toLowerCase()
        .replace(/[\-_,\.\(\)\[\]\/\|"']/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
}

type IncomingItem = {
    name: string;
    category: string;
    brand?: string;
    color_size_details?: string;
    unit: string;
    estimated_price: number;
    unit_price: number;
    hsn_code?: string;
};

/** First sheet as objects keyed by the header row (SheetJS sheet_to_json default). */
function sheetToObjects(rows: CellValue[][]): Record<string, CellValue>[] {
    if (rows.length === 0) return [];
    const headers = (rows[0] || []).map(h => (h === null || h === undefined ? '' : String(h).trim()));
    const out: Record<string, CellValue>[] = [];
    for (let r = 1; r < rows.length; r++) {
        const row = rows[r] || [];
        if (row.every(c => c === null || c === undefined || String(c).trim() === '')) continue;
        const obj: Record<string, CellValue> = {};
        headers.forEach((h, idx) => {
            if (h && row[idx] !== null && row[idx] !== undefined) obj[h] = row[idx];
        });
        out.push(obj);
    }
    return out;
}

export async function POST(request: NextRequest) {
    try {
        const auth = await getAuthenticatedUser(request);
        if (auth.response || !auth.user) return auth.response ?? NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

        const contentType = request.headers.get('content-type') || '';
        const adminSupabase = createAdminClient();

        let organizationId = '';
        let itemsToInsert: IncomingItem[] = [];

        if (contentType.includes('multipart/form-data')) {
            const formData = await request.formData();
            organizationId = String(formData.get('organization_id') || '');
            const file = formData.get('file') as File | null;

            if (!file || !organizationId) {
                return NextResponse.json({ error: 'Missing file or organization_id' }, { status: 400 });
            }
            if (!isValidUuid(organizationId) || !(await isProcurementUser(auth.user.id, organizationId))) {
                return NextResponse.json({ error: 'Forbidden: procurement role required' }, { status: 403 });
            }

            let rows: CellValue[][];
            try {
                rows = readFirstSheetRows(Buffer.from(await file.arrayBuffer()));
            } catch (e: any) {
                return NextResponse.json({ error: e?.message || 'Could not read this file as an Excel workbook' }, { status: 400 });
            }

            const str = (v: CellValue | undefined) => (v === null || v === undefined ? '' : String(v));
            itemsToInsert = sheetToObjects(rows).map((r) => {
                const name = str(r['Item Name'] || r['Item'] || r['name'] || r['Product Name']).trim();
                const price = parseFloat(str(r['Base Price'] || r['Price'] || r['price'] || r['Rate'] || r['estimated_price'] || '0'));
                const category = str(r['Category'] || r['category'] || 'HK').trim();
                const brand = str(r['Brand'] || r['brand'] || 'NA').trim();
                const details = str(r['Details'] || r['Color / Size'] || r['details']).trim();
                const unit = str(r['Unit'] || r['UOM'] || r['unit'] || 'pcs').trim();
                const hsn = str(r['HSN'] || r['HSN Code'] || r['hsn_code']).trim();

                return {
                    name,
                    category,
                    brand,
                    color_size_details: details,
                    unit,
                    estimated_price: Number.isFinite(price) ? price : 0,
                    unit_price: Number.isFinite(price) ? price : 0,
                    hsn_code: hsn,
                };
            }).filter(i => i.name.length > 0);
        } else {
            const body = await request.json();
            organizationId = String(body.organization_id || '');
            itemsToInsert = Array.isArray(body.items) ? body.items : [];
        }

        if (!organizationId) {
            return NextResponse.json({ error: 'organization_id is required' }, { status: 400 });
        }
        if (!isValidUuid(organizationId) || !(await isProcurementUser(auth.user.id, organizationId))) {
            return NextResponse.json({ error: 'Forbidden: procurement role required' }, { status: 403 });
        }

        if (itemsToInsert.length === 0) {
            return NextResponse.json({ error: 'No valid items found to insert' }, { status: 400 });
        }

        // 1. Fetch all existing active catalog items for this org
        const { data: existing } = await adminSupabase
            .from('procurement_catalog')
            .select('id, name')
            .eq('organization_id', organizationId)
            .eq('is_active', true);

        const existingNormalizedMap = new Map<string, string>();
        (existing || []).forEach((e: any) => {
            existingNormalizedMap.set(normalizeItemKey(e.name), e.id);
        });

        // 2. Filter out duplicates from existing DB + duplicates within the incoming payload itself
        const seenInPayload = new Set<string>();
        const newItemsToInsert: Record<string, unknown>[] = [];
        let duplicateCount = 0;

        for (const item of itemsToInsert) {
            const itemName = typeof item?.name === 'string' ? item.name : '';
            const normKey = normalizeItemKey(itemName);
            if (!normKey) continue;

            if (existingNormalizedMap.has(normKey) || seenInPayload.has(normKey)) {
                duplicateCount++;
                continue;
            }

            seenInPayload.add(normKey);
            const estimated = Number(item.estimated_price) || 0;
            newItemsToInsert.push({
                organization_id: organizationId,
                name: itemName.trim(),
                category: item.category || 'HK',
                brand: item.brand || 'NA',
                color_size_details: item.color_size_details || '',
                unit: item.unit || 'pcs',
                estimated_price: estimated,
                unit_price: Number(item.unit_price) || estimated || 0,
                is_active: true,
            });
        }

        if (newItemsToInsert.length === 0) {
            return NextResponse.json({
                success: true,
                message: `All ${itemsToInsert.length} items already exist in the catalog (0 duplicates created).`,
                inserted_count: 0,
                skipped_count: duplicateCount,
            });
        }

        // 3. Insert unique items
        const { data: inserted, error: insertError } = await adminSupabase
            .from('procurement_catalog')
            .insert(newItemsToInsert)
            .select();

        if (insertError) {
            console.error('[Bulk Catalog Insert Error]:', insertError);
            return NextResponse.json({ error: 'Database insert error', details: insertError.message }, { status: 500 });
        }

        return NextResponse.json({
            success: true,
            message: `Successfully added ${inserted?.length || 0} new items. Skipped ${duplicateCount} duplicate items.`,
            inserted_count: inserted?.length || 0,
            skipped_count: duplicateCount,
        });
    } catch (err: any) {
        console.error('[Bulk Catalog API Error]:', err);
        return NextResponse.json({ error: 'Internal server error', details: err?.message }, { status: 500 });
    }
}
