import { supabaseAdmin } from '@/lib/supabase/lazyAdmin';
import { WhatsAppService } from '@/lib/services/WhatsAppService';
import { sendPushNotification } from '@/lib/notificationService';

/**
 * Port of web backend/services/WhatsAppQueueService.enqueue for the electricity module's
 * plain-message events (disputes.ts PROCUREMENT_ELECTRICITY_DISPUTE_OPENED). Same steps as web:
 *   1. module/global switches in system_config (event prefix → module, as web maps it);
 *   2. recipient phones from users; dedup on entity_id within 2 minutes when an entity is given;
 *   3. insert 'pending' rows into whatsapp_queue;
 *   4. immediate dispatch with web's atomic claim (processed_at), then status/sent_at/error update;
 *   5. push fallback for recipients without a phone.
 * Web's template branch (AiSensy campaigns + legacy name healing + ticket-reply memory) is not
 * ported: no electricity event sends a template.
 */

export interface ElectricityQueuePayload {
    userIds: string[];
    message: string;
    eventType: string;
    organizationId?: string;
    propertyId?: string;
    entityId?: string;
}

function moduleFor(eventType: string): string | null {
    if (eventType.startsWith('MATERIAL_') || eventType.startsWith('PROCUREMENT_') || eventType.startsWith('REQUISITION_')
        || eventType.startsWith('MONTHLY_') || eventType.startsWith('COMPARATIVE_') || eventType.startsWith('VENDOR_')) return 'procurement';
    if (eventType.startsWith('ELECTRICITY_')) return 'electricity';
    return null;
}

export async function enqueueElectricityWhatsApp(payload: ElectricityQueuePayload): Promise<void> {
    const moduleName = moduleFor(payload.eventType);
    const keys = ['whatsapp_notifications_enabled'];
    if (moduleName) keys.push(`whatsapp_${moduleName}_enabled`);

    const { data: configs } = await supabaseAdmin.from('system_config').select('key, value').in('key', keys);
    const configMap = ((configs || []) as { key: string; value: unknown }[])
        .reduce((acc, row) => ({ ...acc, [row.key]: row.value === true }), {} as Record<string, boolean>);
    if (configMap['whatsapp_notifications_enabled'] === false) return;
    if (moduleName && configMap[`whatsapp_${moduleName}_enabled`] === false) return;

    const recipients: { id: string; phone: string }[] = [];
    const usersWithoutPhone: string[] = [];
    if (payload.userIds.length > 0) {
        const { data: users } = await supabaseAdmin.from('users').select('id, phone').in('id', payload.userIds);
        for (const u of (users || []) as { id: string; phone: string | null }[]) {
            if (u.phone && String(u.phone).trim()) recipients.push({ id: u.id, phone: String(u.phone).trim() });
            else usersWithoutPhone.push(u.id);
        }
    }

    if (recipients.length > 0) {
        let eligible = recipients;
        if (payload.entityId) {
            try {
                const twoMinutesAgo = new Date(Date.now() - 2 * 60 * 1000).toISOString();
                const { data: recent } = await supabaseAdmin.from('whatsapp_queue')
                    .select('phone, template_name, event_type')
                    .eq('entity_id', String(payload.entityId))
                    .in('phone', recipients.map(r => r.phone))
                    .gte('created_at', twoMinutesAgo);
                if (recent && recent.length > 0) {
                    const seen = new Set((recent as any[]).map(r => `${r.phone}_${r.template_name || r.event_type}`));
                    eligible = recipients.filter(r => !seen.has(`${r.phone}_${payload.eventType}`));
                }
            } catch (e) {
                console.warn('[ElectricityWhatsApp] dedup check warning:', e);
            }
        }

        if (eligible.length > 0) {
            const rows = eligible.map(u => ({
                ticket_id: null,
                user_id: u.id,
                phone: u.phone,
                message: payload.message,
                media_url: null,
                media_type: null,
                event_type: payload.eventType,
                status: 'pending',
                organization_id: payload.organizationId ?? null,
                template_name: null,
                template_params: null,
                entity_id: payload.entityId ?? null,
            }));

            const { data: inserted, error } = await supabaseAdmin
                .from('whatsapp_queue')
                .insert(rows)
                .select('id, phone, message');

            if (error) {
                console.error('[ElectricityWhatsApp] Failed to insert queue rows:', error.message);
            } else if (inserted && inserted.length > 0) {
                await Promise.allSettled((inserted as { id: string; phone: string; message: string }[]).map(async (r) => {
                    try {
                        // Atomic claim, as web: only a still-pending, unclaimed row is sent here.
                        const { data: claimed } = await supabaseAdmin
                            .from('whatsapp_queue')
                            .update({ processed_at: new Date().toISOString() })
                            .eq('id', r.id)
                            .eq('status', 'pending')
                            .is('processed_at', null)
                            .select('id')
                            .maybeSingle();
                        if (!claimed) return;

                        const sent = await WhatsAppService.sendAsync(r.phone, { message: r.message });
                        await supabaseAdmin.from('whatsapp_queue').update({
                            status: sent ? 'sent' : 'failed',
                            sent_at: sent ? new Date().toISOString() : null,
                            error_message: null,
                            retry_count: sent ? 0 : 1,
                        }).eq('id', r.id);
                    } catch (err) {
                        console.error(`[ElectricityWhatsApp] dispatch error for row ${r.id}:`, err);
                    }
                }));
            }
        }
    }

    // Channel fallback (web): push only for users without a phone number.
    if (usersWithoutPhone.length > 0) {
        try {
            await sendPushNotification({
                userIds: usersWithoutPhone,
                propertyId: payload.propertyId,
                organizationId: payload.organizationId,
                type: payload.eventType,
                title: payload.eventType.replace(/_/g, ' '),
                message: payload.message,
                deepLink: '/dashboard',
                priority: 'HIGH',
            });
        } catch (e) {
            console.error('[ElectricityWhatsApp] push fallback failed:', e instanceof Error ? e.message : e);
        }
    }
}
