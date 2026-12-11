import { supabaseAdmin } from './supabaseAdmin';

/**
 * Port of the pieces of web backend/services/AiSensyService.ts (sendTemplate), backend/lib/whatsapp/sanitize.ts,
 * backend/lib/whatsapp/interpreter/delivery.mjs (providerIds) and interpreter/context.ts (recordOutgoingContext) that
 * TaskMessagingService uses. Same env names as web: AISENSY_API_KEY, AISENSY_API_URL, AISENSY_PROJECT_ID,
 * WHATSAPP_LLM_INTERPRETER_ENABLED.
 *
 * NOTHING outside TaskMessagingService may import this file: every send must pass the kill switches and Pretend Mode there.
 */

const AISENSY_API_URL = 'https://backend.aisensy.com/campaign/t1/api/v2';

export interface AiSensySendResult {
    success: boolean;
    error?: string;
    ambiguous?: boolean;
    providerReference?: string;
    retryable?: boolean;
    messageIds?: string[];
}

/** web sanitizeWhatsAppParam (without the ticket-only `priority` key handling). */
export function sanitizeWhatsAppParam(param: unknown): string {
    if (param === null || param === undefined) return 'N/A';
    let str = String(param);
    str = str.replace(/[\r\n\t]+/g, ' ');
    str = str.replace(/\s{2,}/g, ' ');
    str = str.trim();
    if (str.length === 0) return 'N/A';
    if (str.length > 1000) str = str.slice(0, 997) + '...';
    return str;
}

/** web providerIds: the provider message ids in an AiSensy response body. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function providerIds(body: any): string[] {
    const nodes = [body, body?.data, body?.message, body?.data?.message,
        ...(Array.isArray(body?.messages) ? body.messages : []), ...(Array.isArray(body?.data?.messages) ? body.data.messages : [])];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ids = nodes.flatMap((node: any, index: number) => node && typeof node === 'object'
        ? [...(index >= 2 ? [node.id] : []), node.messageId, node.message_id, node.submitted_message_id, node.wamid]
        : []);
    return [...new Set(ids.filter((id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 512))];
}

/** web recordOutgoingContext: lets the web WhatsApp bot relate a reply to this message. No-op unless the interpreter is ON. */
export async function recordOutgoingContext(phone: string, aliases: string[], context: { workflow: string; conversationId: string; revision?: number }): Promise<void> {
    if (!aliases.length || !process.env.AISENSY_PROJECT_ID || process.env.WHATSAPP_LLM_INTERPRETER_ENABLED !== 'true') return;
    const { error } = await supabaseAdmin.from('whatsapp_outgoing_context').upsert(aliases.map(alias => ({
        project_id: process.env.AISENSY_PROJECT_ID, phone, message_alias: alias, workflow: context.workflow,
        conversation_id: context.conversationId, revision: context.revision || 0,
    })), { onConflict: 'project_id,phone,message_alias', ignoreDuplicates: true });
    if (error) throw error;
}

/** AISENSY_ENABLED=false (the mobile server's existing switch) stops every Task Manager WhatsApp send from this server. */
export const aiSensyEnabled = () => process.env.AISENSY_ENABLED !== 'false';

function formatPhone(phone: string): string {
    const digits = phone.replace(/\D/g, '');
    if (digits.length === 10) return '91' + digits;
    return digits;
}

/** web AiSensyService.sendTemplate. Never throws. */
export async function sendTemplate(options: { phone: string; campaignName: string; templateParams: string[]; userName?: string }): Promise<AiSensySendResult> {
    // Mobile server's own extra off switch (already read by lib/whatsapp/aiSensyService.ts). Only ever stricter than web.
    if (!aiSensyEnabled()) return { success: false, error: 'AiSensy WhatsApp disabled', retryable: false };
    const apiKey = process.env.AISENSY_API_KEY;
    const apiUrl = process.env.AISENSY_API_URL || AISENSY_API_URL;
    if (!apiKey) return { success: false, error: 'AISENSY_API_KEY not configured', retryable: false };

    const destination = formatPhone(options.phone);
    if (!destination || destination.length < 11) return { success: false, error: 'Invalid phone number', retryable: false };

    try {
        const bodyPayload = {
            apiKey,
            campaignName: options.campaignName,
            destination,
            userName: sanitizeWhatsAppParam(options.userName ?? 'User'),
            templateParams: (options.templateParams || []).map(p => sanitizeWhatsAppParam(p)),
            source: 'autopilot-fms',
        };
        console.info('[AiSensy] Sending campaign', { campaignName: options.campaignName, paramCount: options.templateParams.length });
        const res = await fetch(apiUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(bodyPayload),
            signal: AbortSignal.timeout(15_000),
        });
        const responseText = await res.text();
        if (!res.ok) {
            console.error(`[AiSensy] Campaign "${options.campaignName}" failed — Status: ${res.status}`);
            return {
                success: false, ambiguous: res.status >= 500, error: `AiSensy HTTP ${res.status}`,
                retryable: !(res.status >= 400 && res.status < 500 && ![408, 409, 425, 429].includes(res.status)),
            };
        }
        let messageIds: string[] = [];
        try {
            const parsed = JSON.parse(responseText);
            messageIds = providerIds(parsed);
            if (parsed.success === false) {
                const error = typeof parsed.message === 'string' ? parsed.message : 'AiSensy API returned failure';
                console.error(`[AiSensy] Campaign "${options.campaignName}" API error:`, error);
                const permanent = /campaign.*(inactive|not active|not found|does not exist|invalid)|invalid.*campaign|template.*(not found|not approved|does not exist)/i.test(error);
                return { success: false, error, retryable: !permanent };
            }
        } catch {
            // Non-JSON response — treat as success if HTTP was ok (same as web)
        }
        return { success: true, ...(messageIds.length ? { messageIds, providerReference: messageIds[0] } : {}) };
    } catch (err: unknown) {
        console.error('[AiSensy] Network error:', err instanceof Error ? err.message : err);
        return { success: false, ambiguous: true, error: err instanceof Error ? err.message : 'Network error' };
    }
}
