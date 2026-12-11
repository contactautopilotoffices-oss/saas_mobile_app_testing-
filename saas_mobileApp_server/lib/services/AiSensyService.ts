/**
 * Port of web backend/services/AiSensyService.ts — only sendTemplate (and the two small helpers it
 * uses, inlined from web lib/whatsapp/sanitize.ts and interpreter/delivery.mjs). Same env var names
 * (AISENSY_API_KEY, AISENSY_API_URL), same payload. Used by lib/accounts/poApproval (approved-PO
 * WhatsApp) and lib/services/WhatsAppService.
 */
const AISENSY_API_URL = 'https://backend.aisensy.com/campaign/t1/api/v2';

export interface AiSensyTemplateOptions {
    phone: string;
    campaignName: string;
    templateParams: string[];
    userName?: string;
    mediaUrl?: string;
    mediaFilename?: string;
    copyCode?: string;
}

export interface AiSensySendResult {
    success: boolean;
    error?: string;
    ambiguous?: boolean;
    providerReference?: string;
    retryable?: boolean;
    messageIds?: string[];
}

/** web lib/whatsapp/sanitize.ts sanitizeWhatsAppParam (the key-specific branches are unused here). */
export function sanitizeWhatsAppParam(param: unknown): string {
    if (param === null || param === undefined) return 'N/A';
    let str = String(param).replace(/[\r\n\t]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
    if (str.length === 0) return 'N/A';
    if (str.length > 1000) str = str.slice(0, 997) + '...';
    return str;
}

/** web lib/whatsapp/interpreter/delivery.mjs providerIds */
export function providerIds(body: any): string[] {
    const nodes = [body, body?.data, body?.message, body?.data?.message,
        ...(Array.isArray(body?.messages) ? body.messages : []), ...(Array.isArray(body?.data?.messages) ? body.data.messages : [])];
    const ids = nodes.flatMap((node: any, index: number) => node && typeof node === 'object'
        ? [...(index >= 2 ? [node.id] : []), node.messageId, node.message_id, node.submitted_message_id, node.wamid]
        : []);
    return [...new Set(ids.filter((id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= 512))] as string[];
}

export class AiSensyService {
    private static formatPhone(phone: string): string {
        const digits = phone.replace(/\D/g, '');
        if (digits.length === 10) return '91' + digits;
        return digits;
    }

    /** Sends a pre-approved AiSensy template (campaign) message. Never throws. */
    static async sendTemplate(options: AiSensyTemplateOptions): Promise<AiSensySendResult> {
        const apiKey = process.env.AISENSY_API_KEY;
        const apiUrl = process.env.AISENSY_API_URL || AISENSY_API_URL;
        if (!apiKey) return { success: false, error: 'AISENSY_API_KEY not configured', retryable: false };

        const destination = this.formatPhone(options.phone);
        if (!destination || destination.length < 11) return { success: false, error: `Invalid phone number: ${options.phone}`, retryable: false };

        try {
            const bodyPayload: {
                apiKey: string; campaignName: string; destination: string; userName: string; templateParams: string[]; source: string;
                media?: { url: string; filename: string }; buttons?: unknown[];
            } = {
                apiKey,
                campaignName: options.campaignName,
                destination,
                userName: sanitizeWhatsAppParam(options.userName ?? 'User'),
                templateParams: (options.templateParams || []).map((p) => sanitizeWhatsAppParam(p)),
                source: 'autopilot-fms',
            };
            if (options.mediaUrl) bodyPayload.media = { url: options.mediaUrl, filename: options.mediaFilename || 'ticket_attachment.jpg' };
            if (options.copyCode) {
                bodyPayload.buttons = [{ type: 'button', sub_type: 'url', index: 0, parameters: [{ type: 'text', text: options.copyCode }] }];
            }
            const res = await fetch(apiUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(bodyPayload),
                signal: AbortSignal.timeout(15_000),
            });
            const responseText = await res.text();
            if (!res.ok) {
                console.error(`[AiSensy] Campaign "${options.campaignName}" failed, status ${res.status}`);
                return {
                    success: false, ambiguous: res.status >= 500, error: `AiSensy HTTP ${res.status}: ${responseText}`,
                    retryable: !(res.status >= 400 && res.status < 500 && ![408, 409, 425, 429].includes(res.status)),
                };
            }
            let messageIds: string[] = [];
            try {
                const parsed = JSON.parse(responseText);
                messageIds = providerIds(parsed);
                if (parsed.success === false) {
                    const error = typeof parsed.message === 'string' ? parsed.message : 'AiSensy API returned failure';
                    const permanent = /campaign.*(inactive|not active|not found|does not exist|invalid)|invalid.*campaign|template.*(not found|not approved|does not exist)/i.test(error);
                    return { success: false, error, retryable: !permanent };
                }
            } catch {
                // Non-JSON response: treat as success if HTTP was ok
            }
            return { success: true, ...(messageIds.length ? { messageIds, providerReference: messageIds[0] } : {}) };
        } catch (err: unknown) {
            return { success: false, ambiguous: true, error: err instanceof Error ? err.message : 'Network error' };
        }
    }
}
