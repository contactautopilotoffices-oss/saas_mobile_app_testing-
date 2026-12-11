import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { ASSET_SELECT, enrichAssets, AssetRow } from '@/lib/assets/enrich';

interface LinkedTicket {
  id: string;
  ticket_number: string;
  title: string;
  status: string;
  priority: string;
  created_at: string;
  resolved_at: string | null;
}

/**
 * GET /api/assets/scan/[token] — asset profile for a scanned QR token.
 *
 * Same rule as web app/api/assets/scan/[token]: the asset is resolved ONLY by
 * its qr_token (the random capability secret printed on the label). The old
 * mobile fallback to assets.asset_code was removed: asset codes are short,
 * sequential and printed in plain text (e.g. PROP-HVAC-00001), so anyone could
 * enumerate them and read any organisation's asset profile without a login.
 * Lookups by asset code now go through the authenticated, property-scoped
 * GET /api/assets?search= instead.
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  const { token } = await params;
  const admin = createAdminClient();

  const { data: asset, error } = await admin
    .from('assets')
    .select(ASSET_SELECT)
    .eq('qr_token', token)
    .is('deleted_at', null)
    .maybeSingle();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!asset) return NextResponse.json({ error: 'This QR code does not match any asset' }, { status: 404 });

  const typedAsset = asset as unknown as AssetRow;
  const [enriched] = await enrichAssets([typedAsset]);
  const assetId = typedAsset.id;

  const [{ data: events }, { data: ppmRows }, { data: ticketLinks }] = await Promise.all([
    admin
      .from('asset_events')
      .select(`
        id, event_type, title, description, amount, cost_head, occurred_at,
        ticket:tickets(id, ticket_number, title, status),
        created_by_user:users!asset_events_created_by_fkey(id, full_name)
      `)
      .eq('asset_id', assetId)
      .order('occurred_at', { ascending: false })
      .limit(50),
    admin
      .from('ppm_schedules')
      .select(`
        id, planned_date, completion_date, status, frequency, scope,
        vendor:maintenance_vendors(id, company_name, contact_person, phone)
      `)
      .eq('asset_id', assetId)
      .order('planned_date', { ascending: false })
      .limit(50),
    admin
      .from('asset_events')
      .select(`
        ticket_id,
        ticket:tickets(id, ticket_number, title, status, priority, created_at, resolved_at)
      `)
      .eq('asset_id', assetId)
      .not('ticket_id', 'is', null)
      .order('occurred_at', { ascending: false })
      .limit(200),
  ]);

  // Distinct tickets ordered newest first (web).
  const seen = new Set<string>();
  const tickets = (ticketLinks || [])
    .map((row: unknown) => {
      const r = row as { ticket_id: string; ticket: LinkedTicket | LinkedTicket[] | null };
      return Array.isArray(r.ticket) ? r.ticket[0] : r.ticket;
    })
    .filter((t): t is LinkedTicket => {
      if (!t) return false;
      if (seen.has(t.id)) return false;
      seen.add(t.id);
      return true;
    });

  // Web logs every scan on the asset's ledger.
  await admin.from('asset_events').insert({
    asset_id: assetId,
    organization_id: typedAsset.organization_id,
    property_id: typedAsset.property_id,
    event_type: 'scan',
    title: 'QR scanned',
    metadata: { via: 'qr', anonymous: true },
  });

  return NextResponse.json({
    asset: enriched,
    events: events || [],
    // web key + the key the mobile app already reads
    ppm_schedules: ppmRows || [],
    ppmSchedules: ppmRows || [],
    tickets,
    can_log_work: false,
  });
}
