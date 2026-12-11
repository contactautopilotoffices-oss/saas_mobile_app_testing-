/**
 * Ticket sorting rules: the rules in use. READ-ONLY port of web saas_one backend/lib/ticketing/sortRulesStore.ts
 * (10c73d4f): only `activeRulesText` (and `forgetRules`), verbatim apart from the admin client import.
 *
 * Web drafts, tests and approves the rules (Brain → Review → Tickets, the daily job); a person approves every version
 * there. The mobile server only reads the organisation's approved version so a ticket raised from the phone is sorted
 * with the same prompt as one raised on web. Table: ticket_sort_rule_versions (migration 20261119000002). Until it is
 * applied, or when it is slow or unreadable, no rules are used (exactly the prompt as before).
 * Not ported, on purpose: startRulesRun / continueRulesRun / applyRulesVersion / rejectRulesVersion / stopRules /
 * dailyRulesStep / rulesView (all writers or web screens).
 */
import type { SupabaseClient } from '@supabase/supabase-js';

type Row = Record<string, unknown>;
const str = (x: unknown): string | null => (typeof x === 'string' && x.trim() ? x : null);

/** Error codes that mean "that table or column is not there yet" (web sortLearningStore.ts isMissing). */
const MISSING = new Set(['42P01', 'PGRST205', 'PGRST202', '42703', 'PGRST204', '42883']);
export const isMissing = (e: { code?: string } | null | undefined) => !!e && MISSING.has(String(e.code ?? ''));

async function adminOf(admin?: SupabaseClient): Promise<SupabaseClient> {
    if (admin) return admin;
    const { createAdminClient } = await import('@/lib/supabase/admin');
    return createAdminClient() as unknown as SupabaseClient;
}

// ── the rules in use ────────────────────────────────────────────────────────────────────────────────────────────────

const activeCache = new Map<string, { at: number; text: string | null }>();
const ACTIVE_MS = 60_000;
const ACTIVE_READ_MS = 1_500;

/** The approved rules of the organisation (null: none). Read at most once a minute; slow or unreadable = none. */
export async function activeRulesText(orgId: string | null | undefined, admin?: SupabaseClient): Promise<string | null> {
    if (!orgId) return null;
    const hit = activeCache.get(orgId);
    if (hit && Date.now() - hit.at < ACTIVE_MS) return hit.text;
    let text: string | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const read = (async () => {
            const db = await adminOf(admin);
            const { data, error } = await db.from('ticket_sort_rule_versions').select('rules_text').eq('organization_id', orgId).eq('status', 'active').limit(1).maybeSingle();
            if (error) { if (!isMissing(error)) console.warn('[TicketRules] rules unreadable, none used:', error.message); return null; }
            return str((data as Row | null)?.rules_text);
        })();
        text = await Promise.race([read, new Promise<null>(ok => { timer = setTimeout(() => ok(null), ACTIVE_READ_MS); })]);
    } catch (err) {
        console.warn('[TicketRules] rules unreadable, none used:', err instanceof Error ? err.message : err);
    } finally { if (timer) clearTimeout(timer); }
    activeCache.set(orgId, { at: Date.now(), text });
    return text;
}
export const forgetRules = (orgId: string) => { activeCache.delete(orgId); };
