import { supabaseAdmin } from './supabaseAdmin';
import { botSwitchOn } from './BotSwitches';

/**
 * The send-side hooks of web's WhatsApp bot ledgers, copied from web task-manager/InboundLedger.ts (phoneKey,
 * openChatWindows, markReplied), ConversationMemory.ts (appendTurn) and BotLearningService.ts (clearAnsweredObservations).
 * Each is OFF unless its bot switch is ON (TEST_CONFIG row, or the same env names web reads), and none ever throws.
 * The bot itself (inbound webhook, brain, learning) stays on web.
 */

const LEDGER_TABLE = 'whatsapp_inbound_ledger';
const REVIEW = 'whatsapp_bot_review_items';
const CHAT_WINDOW_MS = 23 * 3600_000;

const warn = (what: string, err: unknown) =>
    console.warn(`[TaskBotLedger] ${what} skipped:`, err instanceof Error ? err.message : (err as { message?: string })?.message || err);

/** Last 10 digits, so "+91 98765 43210", "919876543210" and "9876543210" are the same person. */
export const phoneKey = (phone: string) => String(phone || '').replace(/\D/g, '').slice(-10);

/** Phone keys whose 24-hour WhatsApp window is open (read-only). Any doubt counts as closed. */
export async function openChatWindows(phones: Array<string | null | undefined>, now = new Date()): Promise<Set<string>> {
    const keys = [...new Set(phones.map(p => phoneKey(p || '')).filter(k => k.length === 10))];
    const open = new Set<string>();
    if (!keys.length) return open;
    try {
        const since = new Date(now.getTime() - CHAT_WINDOW_MS).toISOString();
        for (let i = 0; i < keys.length; i += 200) {
            const { data, error } = await supabaseAdmin.from(LEDGER_TABLE).select('phone_key').in('phone_key', keys.slice(i, i + 200)).gte('received_at', since);
            if (error) { warn('chat window check', error); return new Set(); }
            for (const r of (data || []) as Array<{ phone_key: string }>) open.add(r.phone_key);
        }
        return open;
    } catch (err) { warn('chat window check', err); return new Set(); }
}

/** "Never silent": a message to this phone counts as the answer to anything they sent in the last hour. */
export async function markReplied(phone: string | null | undefined): Promise<void> {
    if (!phone || !(await botSwitchOn('neverSilent'))) return;
    const key = phoneKey(phone);
    if (key.length < 10) return;
    try {
        const now = new Date();
        const { error } = await supabaseAdmin.from(LEDGER_TABLE).update({ replied_at: now.toISOString() })
            .eq('phone_key', key).is('replied_at', null)
            .lte('received_at', now.toISOString()).gte('received_at', new Date(now.getTime() - 60 * 60_000).toISOString());
        if (error) warn('reply stamp', error);
    } catch (err) { warn('reply stamp', err); }
}

/** Conversation memory: add the bot's message to the person's last-20 thread. */
export async function appendTurn(phone: string | null | undefined, who: 'person' | 'bot', text: string | null | undefined, at: string = new Date().toISOString()): Promise<void> {
    if (!phone || !(await botSwitchOn('conversationMemory'))) return;
    const key = phoneKey(phone);
    const clean = String(text ?? '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (key.length < 10 || !clean) return;
    try {
        const { error } = await supabaseAdmin.rpc('whatsapp_memory_append', { p_phone_key: key, p_turn: { who, text: clean, at }, p_keep: 20 });
        if (error) warn('append', error);
    } catch (err) { warn('append', err); }
}

/** Learning loop: an answered person's provisional observations are cleared. */
export async function clearAnsweredObservations(phone: string | null | undefined): Promise<void> {
    if (!phone || !(await botSwitchOn('learningLoop'))) return;
    try {
        const { error } = await supabaseAdmin.from(REVIEW).delete().eq('phone_key', phoneKey(phone)).eq('status', 'provisional');
        if (error) warn('answered cleanup', error);
    } catch (e) { warn('answered cleanup', e); }
}
