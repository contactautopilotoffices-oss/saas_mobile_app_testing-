/**
 * Trimmed port of web task-manager/ai/aiCatalog.ts (origin/main, as of c9b88976 / 87576aa6; model list as of web HEAD 2026-11-24).
 * Pure data and pure decisions (no database, no network, no key values). A model id carries its provider the way the
 * transports read it (lib/task-manager/brain/llm.ts):
 *   'anthropic:…'  Claude (CLAUDE_API_KEY)          'groq:…'   Groq (the shared GROQ_API_KEY → _2 → _3)
 *   'gemini-…'     Google Gemini                     plain id   the council provider (Engy: COUNCIL_PROVIDER=custom)
 *
 * Mobile difference, on purpose: only the job the mobile server runs with a model chain from Brain → AI models is
 * ported — 'ticket_classify' ("Sorting new tickets"). The model list is web's, unchanged, so a model saved on web is
 * judged exactly as web judges it. The Brain → AI models screen itself (saving a chain) stays on web.
 */

export type AiJob = 'ticket_classify';

export type Capability = 'chat' | 'vision' | 'speech';
export type Provider = 'anthropic' | 'engy' | 'groq' | 'gemini' | 'groq_speech' | 'openai' | 'sarvam';

export interface ModelInfo { id: string; label: string; provider: Provider; can: readonly Capability[]; note?: string }

/** Every model offered in web's dropdowns (web AI_MODELS, unchanged). */
export const AI_MODELS: readonly ModelInfo[] = [
    { id: 'anthropic:claude-haiku-5-5', label: 'Claude Haiku 5.5', provider: 'anthropic', can: ['chat', 'vision'], note: 'fast' },
    { id: 'anthropic:claude-sonnet-5-5', label: 'Claude Sonnet 5.5', provider: 'anthropic', can: ['chat', 'vision'] },
    { id: 'anthropic:claude-opus-5-5', label: 'Claude Opus 5.5', provider: 'anthropic', can: ['chat', 'vision'], note: 'strongest, slowest, dearest' },
    { id: 'anthropic:claude-fable-5-1', label: 'Claude Fable 5.1', provider: 'anthropic', can: ['chat', 'vision'] },
    { id: 'glm-5.3-flash', label: 'GLM 5.3 Flash (Engy)', provider: 'engy', can: ['chat', 'vision'] },
    { id: 'qwen3.8-27b', label: 'Qwen 3.8 27B (Engy)', provider: 'engy', can: ['chat', 'vision'] },
    { id: 'qwen3.6-35b-a3b', label: 'Qwen 3.6 35B A3B (Engy)', provider: 'engy', can: ['chat'] },
    { id: 'deepseek-v4.1-flash', label: 'DeepSeek V4.1 Flash (Engy)', provider: 'engy', can: ['chat', 'vision'] },
    { id: 'deepseek-v4-flash-0731', label: 'DeepSeek V4 Flash (Engy)', provider: 'engy', can: ['chat'] },
    { id: 'glm-5.2', label: 'GLM 5.2 (Engy)', provider: 'engy', can: ['chat'] },
    { id: 'glm-5.3', label: 'GLM 5.3 (Engy)', provider: 'engy', can: ['chat'] },
    { id: 'kimi-k3', label: 'Kimi K3 (Engy)', provider: 'engy', can: ['chat'] },
    // 2026-11-15 (owner): on the Engy key. Text only until it has read a picture here.
    { id: 'kimi-k3.1-pro', label: 'Kimi K3.1 Pro (Engy)', provider: 'engy', can: ['chat'] },
    { id: 'groq:openai/gpt-oss-120b', label: 'GPT-OSS 120B (Groq)', provider: 'groq', can: ['chat'], note: 'very fast' },
    { id: 'groq:openai/gpt-oss-20b', label: 'GPT-OSS 20B (Groq)', provider: 'groq', can: ['chat'], note: 'very fast' },
    { id: 'groq:llama-3.3-70b-versatile', label: 'Llama 3.3 70B (Groq)', provider: 'groq', can: ['chat'], note: 'very fast' },
    // 2026-11-15: the two Groq models this repo already reads pictures with (document, bill, meter and SOP reading).
    // Vision only, so they are never offered to a job that writes text.
    { id: 'groq:qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (Groq)', provider: 'groq', can: ['vision'] },
    { id: 'groq:qwen/qwen3.6-27b', label: 'Qwen 3.6 27B (Groq)', provider: 'groq', can: ['vision'] },
    // 2026-11-15: the OpenAI chat models this repo already calls (backend/lib/council/llm.ts names all three).
    { id: 'openai:gpt-5.6-luna', label: 'GPT 5.6 Luna (OpenAI)', provider: 'openai', can: ['chat'] },
    { id: 'openai:gpt-5.6-terra', label: 'GPT 5.6 Terra (OpenAI)', provider: 'openai', can: ['chat'] },
    { id: 'openai:gpt-5.6-sol', label: 'GPT 5.6 Sol (OpenAI)', provider: 'openai', can: ['chat'] },
    { id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', provider: 'gemini', can: ['chat', 'vision'] },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', provider: 'gemini', can: ['chat', 'vision'] },
    // 2026-11-15 (owner): the other Gemini models on the key. Text only until each has read a picture here.
    { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite', provider: 'gemini', can: ['chat'] },
    { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview', provider: 'gemini', can: ['chat'] },
    { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', provider: 'gemini', can: ['chat'] },
    { id: 'gemini-2.5-flash-lite', label: 'Gemini 2.5 Flash-Lite', provider: 'gemini', can: ['chat'] },
    // 2026-11-15 (owner: "sarvam goes first"): built for Indian languages. Voice notes up to 30 s; longer ones go to Whisper.
    // 2026-11-17 (owner): also the recruitment calls' default, through Sarvam's batch job (any length).
    { id: 'sarvam:saaras:v4', label: 'Sarvam Saaras v4', provider: 'sarvam', can: ['speech'], note: 'Indian languages; voice notes up to 30 s, calls any length' },
    { id: 'whisper-large-v3', label: 'Whisper Large v3 (Groq)', provider: 'groq_speech', can: ['speech'], note: 'better on Hindi / Hinglish' },
    { id: 'whisper-large-v3-turbo', label: 'Whisper Large v3 Turbo (Groq)', provider: 'groq_speech', can: ['speech'], note: 'faster' },
];

export interface JobInfo {
    key: AiJob;
    label: string;
    hint: string;
    group: 'Tickets';
    needs: Capability;
    /** Providers this job's code can actually call (a model of another provider "cannot do this job"). */
    providers: readonly Provider[];
    /** Today's chain, exactly as the code had it before this setting existed. Always the last resort. */
    defaults: readonly string[];
    defaultEnv?: string;
    defaultPrefix?: 'groq:' | 'openai:';
}

const CHAT_PROVIDERS: readonly Provider[] = ['anthropic', 'engy', 'groq', 'gemini'];

export const AI_JOBS: readonly JobInfo[] = [
    { key: 'ticket_classify', label: 'Sorting new tickets', hint: 'Sorts every new ticket: picks the category from your category list, the team, the priority (it can only raise a category\'s usual priority) and a safety risk. The first model that answers is used; the rest are backups. If all fail, the old keyword rules decide', group: 'Tickets', needs: 'chat', providers: CHAT_PROVIDERS, defaults: ['anthropic:claude-haiku-5-5', 'glm-5.3-flash'] },
];

/** A catalog id as the provider's own API expects it: 'groq:llama-3.3-70b-versatile' → 'llama-3.3-70b-versatile'. */
export const rawModelId = (id: string): string => id.replace(/^(?:groq|openai|anthropic):/, '');

export const jobInfo = (job: AiJob): JobInfo | undefined => AI_JOBS.find(j => j.key === job);
export const modelInfo = (id: string): ModelInfo | undefined => AI_MODELS.find(m => m.id === id);

/** Main + backups, at most this many. */
export const MAX_CHAIN = 4;

export type ModelStatus = 'ready' | 'no_key' | 'cannot';

/** Why a model can or cannot be used for a job, given which providers have their key. Never throws. */
export function modelStatus(job: AiJob, id: string, keyReady: (provider: Provider, job: AiJob) => boolean): { status: ModelStatus; reason: string } {
    const j = jobInfo(job);
    const m = modelInfo(id);
    if (!j) return { status: 'cannot', reason: 'Unknown job' };
    if (!m) return { status: 'cannot', reason: 'Unknown model' };
    if (!m.can.includes(j.needs)) {
        const what = j.needs === 'vision' ? 'read images' : j.needs === 'speech' ? 'turn speech into text' : 'write text';
        return { status: 'cannot', reason: `${m.label} cannot ${what}` };
    }
    if (!j.providers.includes(m.provider)) return { status: 'cannot', reason: `This job cannot call ${m.label} yet` };
    if (!keyReady(m.provider, job)) return { status: 'no_key', reason: 'API key missing' };
    return { status: 'ready', reason: 'Ready' };
}

/**
 * The chain a job runs with: the saved main + backups that are usable right now, then today's defaults (never
 * repeated) as the last resort. A bad, unknown or keyless saved model is skipped, so a setting can never stop a job.
 */
export function effectiveChain(job: AiJob, saved: readonly string[] | null | undefined, keyReady: (provider: Provider, job: AiJob) => boolean, defaults?: readonly string[]): string[] {
    const base = [...(defaults ?? jobInfo(job)?.defaults ?? [])];
    const chosen = (saved ?? []).filter(id => modelStatus(job, id, keyReady).status === 'ready');
    const out: string[] = [];
    for (const id of [...chosen, ...base]) if (!out.includes(id)) out.push(id);
    // 2026-12-14 (mobile server): only call models whose key this server has. The defaults are web's (Claude, Engy glm);
    // this server has only Groq, so every ticket tried two models that could never answer (no Claude key; glm sent to
    // Groq → HTTP 404) and fell back to the keyword rules. Keep the models that can run, else use Groq's chat models.
    const ready = out.filter(id => modelStatus(job, id, keyReady).status === 'ready');
    if (ready.length) return ready;
    const groqBackup = GROQ_BACKUP.filter(id => modelStatus(job, id, keyReady).status === 'ready');
    return groqBackup.length ? groqBackup : out;
}

/** Last-resort chat models when none of a job's models has a key here (fast Groq models; the shared Groq keys). */
const GROQ_BACKUP: readonly string[] = ['groq:openai/gpt-oss-120b', 'groq:llama-3.3-70b-versatile'];
