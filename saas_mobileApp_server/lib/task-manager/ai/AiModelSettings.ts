import { createAdminClient } from '@/lib/supabase/admin';
import { PROVIDER_KEY_NAMES, hasProviderKey } from '@/lib/llm/providerKeys';
import { resolveProvider } from '../brain/llm';
import { AiJob, MAX_CHAIN, Provider, effectiveChain, jobInfo } from './aiCatalog';

/**
 * Trimmed port of web task-manager/ai/AiModelSettings.ts (c9b88976): which models a job runs with, as chosen on web in
 * Brain → AI models. READ ONLY here: the chain is saved per job in task_manager_ai_models by the web screen (migrations
 * 20261028140001 / 20261115000001). Until that table is applied, or whenever it cannot be read, the job runs with
 * today's chain. `chainFor` never throws: a saved model that is unknown, cannot do the job or has no key is skipped, and
 * today's chain always follows as the last resort.
 * API keys are only checked for PRESENCE, by name. Their values are never returned, logged or stored here.
 *
 * Mobile difference, on purpose: no saveChain / testModel / overview (the screen is web only).
 */

type Env = Record<string, string | undefined>;
const has = (env: Env, name: string) => !!String(env[name] ?? '').trim();

/**
 * The key names a provider is read from. Owner 2026-11-15: ONE shared set per provider, nothing dedicated to any job:
 * Groq GROQ_API_KEY → _2 → _3, Gemini GEMINI_API_KEY → _2 → _3 (then the older GOOGLE_AI_API_KEY).
 */
export function keyNames(provider: Provider): string[] {
    if (provider === 'openai') return ['OPENAI_API_KEY'];
    if (provider === 'sarvam') return ['SARVAM_API_KEY'];
    if (provider === 'anthropic') return ['CLAUDE_API_KEY'];
    if (provider === 'engy') return ['COUNCIL_API_KEY', 'COUNCIL_BASE_URL'];
    if (provider === 'gemini') return [...PROVIDER_KEY_NAMES.gemini];
    return [...PROVIDER_KEY_NAMES.groq];   // groq and groq_speech
}

/** Can this provider be called for this job right now (its key is set)? */
export function keyReady(provider: Provider, _job: AiJob, env: Env = process.env): boolean {
    if (provider === 'engy') {
        // The plain model ids go to the council provider; they only work when it is the Engy-style "custom" provider.
        const r = resolveProvider(env as NodeJS.ProcessEnv);
        return r.provider === 'custom' && !!r.apiKey;
    }
    if (provider === 'gemini') return hasProviderKey('gemini', env);
    if (provider === 'groq' || provider === 'groq_speech') return hasProviderKey('groq', env);
    return keyNames(provider).some(n => has(env, n));
}

/** Today's chain for a job (an environment variable named by the job could already change it). */
export function defaultsFor(job: AiJob, env: Env = process.env): string[] {
    const j = jobInfo(job);
    const own = j?.defaultEnv ? String(env[j.defaultEnv] || '').trim() : '';
    if (own) return [`${j?.defaultPrefix ?? ''}${own}`];
    return [...(j?.defaults ?? [])];
}

// ── saved settings, read at most once a minute per server instance ──────────────────────────────────────────────────
const MISSING = new Set(['42P01', 'PGRST205', '42703', 'PGRST204']);
let cache: { at: number; byJob: Map<AiJob, string[]>; tableMissing: boolean } | null = null;
const CACHE_MS = 60_000;

export async function savedChains(fresh = false): Promise<{ byJob: Map<AiJob, string[]>; tableMissing: boolean }> {
    if (!fresh && cache && Date.now() - cache.at < CACHE_MS) return cache;
    const byJob = new Map<AiJob, string[]>();
    let tableMissing = false;
    try {
        const { data, error } = await createAdminClient().from('task_manager_ai_models').select('job, models');
        if (error) {
            tableMissing = MISSING.has(String(error.code ?? ''));
            if (!tableMissing) console.error('[AiModelSettings] could not read the model settings; using today\'s models:', error.message);
        } else {
            for (const r of data || []) {
                const job = r.job as AiJob;
                if (jobInfo(job) && Array.isArray(r.models)) byJob.set(job, (r.models as unknown[]).filter((x): x is string => typeof x === 'string').slice(0, MAX_CHAIN));
            }
        }
    } catch (err) {
        console.error('[AiModelSettings] could not read the model settings; using today\'s models:', err instanceof Error ? err.message : err);
    }
    cache = { at: Date.now(), byJob, tableMissing };
    return cache;
}

/** The models a job runs with right now, in order. Never throws; never empty while the job has a default. */
export async function chainFor(job: AiJob, env: Env = process.env): Promise<string[]> {
    const defaults = defaultsFor(job, env);
    try {
        const { byJob } = await savedChains();
        return effectiveChain(job, byJob.get(job), (p, j) => keyReady(p, j, env), defaults);
    } catch {
        return defaults;
    }
}
