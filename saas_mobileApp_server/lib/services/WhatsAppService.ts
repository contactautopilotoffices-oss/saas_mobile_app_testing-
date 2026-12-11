import { supabaseAdmin } from '@/lib/supabase/lazyAdmin';
import { AiSensyService, providerIds } from './AiSensyService';

/**
 * Port of the part of web backend/services/WhatsAppService.ts that lib/accounts/sheetNotify uses
 * (sendToUser). Same routing as web: a template when one is named, otherwise an AiSensy project-API
 * session reply (web lib/whatsapp/interpreter/delivery.mjs sendSessionReply, same env var names).
 */
export interface WhatsAppOptions {
    message: string;
    deepLink?: string;
    mediaUrl?: string;
    mediaType?: 'image' | 'video';
    moduleName?: 'ticketing' | 'meeting_room' | 'ppm' | 'procurement' | 'crm';
    templateName?: string;
    templateParams?: string[];
}

async function sendSessionReply(
    phone: string,
    text: string,
    lastInboundAt: string,
): Promise<{ success: boolean; error?: string; retryable?: boolean; messageIds?: string[] }> {
    const env = process.env;
    const now = Date.now(), stamp = Date.parse(lastInboundAt);
    if (!Number.isFinite(stamp) || stamp > now + 60000 || now - stamp >= 24 * 60 * 60 * 1000) return { success: false, error: 'SESSION_WINDOW_CLOSED', retryable: false };
    if (!env.AISENSY_PROJECT_ID || !env.AISENSY_PROJECT_API_KEY) return { success: false, error: 'PROJECT_API_NOT_CONFIGURED', retryable: false };
    if (!/^\d{11,15}$/.test(phone) || !text || text.length > 4096) return { success: false, error: 'INVALID_REPLY', retryable: false };
    try {
        const result = await fetch(`https://apis.aisensy.com/project-apis/v1/project/${encodeURIComponent(env.AISENSY_PROJECT_ID)}/messages`, {
            method: 'POST',
            headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-AiSensy-Project-API-Pwd': env.AISENSY_PROJECT_API_KEY },
            body: JSON.stringify({ to: phone, type: 'text', recipient_type: 'individual', text: { body: text } }),
            signal: AbortSignal.timeout(15000),
        });
        if (!result.ok) return { success: false, error: `PROJECT_API_HTTP_${result.status}`, retryable: result.status >= 500 || [408, 409, 425, 429].includes(result.status) };
        let body: any;
        try { body = await result.json(); } catch { return { success: true, messageIds: [] }; }
        if (body?.success === false || body?.error) return { success: false, error: 'PROJECT_API_REJECTED', retryable: false };
        return { success: true, messageIds: providerIds(body) };
    } catch {
        return { success: false, error: 'PROJECT_API_UNAVAILABLE', retryable: true };
    }
}

export class WhatsAppService {
    private static async getPhone(userId: string): Promise<string | null> {
        const { data } = await supabaseAdmin.from('users').select('phone').eq('id', userId).single();
        return (data as { phone?: string | null } | null)?.phone || null;
    }

    private static formatPhone(phone: string): string {
        const digits = phone.replace(/\D/g, '');
        if (digits.length === 10) return '91' + digits;
        return digits;
    }

    private static async _send(phone: string, options: WhatsAppOptions): Promise<boolean> {
        const formattedPhone = this.formatPhone(phone);
        if (!formattedPhone || formattedPhone.length < 11) return false;
        const campaignName = options.templateName;
        if (!campaignName) {
            if (options.message) {
                const sessionRes = await sendSessionReply(formattedPhone, options.message, new Date().toISOString());
                if (sessionRes.success) return true;
            }
            return false;
        }
        const res = await AiSensyService.sendTemplate({
            phone: formattedPhone, campaignName, templateParams: options.templateParams || ['User', 'AutoPilot Site'], mediaUrl: options.mediaUrl,
        });
        if (!res.success) console.error('[WhatsAppService] AiSensy send failed:', res.error);
        return res.success;
    }

    /** web WhatsAppService.sendAsync — used by the queue's immediate dispatch (lib/electricity/whatsappQueue). */
    static async sendAsync(phone: string, options: WhatsAppOptions): Promise<boolean> {
        return WhatsAppService._send(phone, options);
    }

    static async sendToUser(userId: string, options: WhatsAppOptions): Promise<'SENT' | 'SKIPPED' | 'FAILED'> {
        const phone = await this.getPhone(userId);
        if (!phone) return 'SKIPPED';
        try {
            return (await WhatsAppService._send(phone, options)) ? 'SENT' : 'FAILED';
        } catch (err) {
            console.error('[WhatsAppService] Send error:', err);
            return 'FAILED';
        }
    }
}
