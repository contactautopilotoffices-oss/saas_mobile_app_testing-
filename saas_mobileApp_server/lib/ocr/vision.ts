/**
 * Vision extraction against an OpenAI-compatible endpoint — base64 only.
 * -----------------------------------------------------------------------------
 * ENGY's documentation is explicit that an image must arrive as a base64 `data:`
 * URI and that HTTP(S) URLs are rejected. The API says so too, verbatim:
 *
 *     "external image URLs are not fetched; inline the image as a base64 data: URI"
 *
 * That is a real behavioural difference from Groq, whose vision path this repo
 * feeds with a signed Supabase URL (documentBank/ocr.ts, ocr/meter/route.ts). So
 * the two are NOT interchangeable by swapping a model id, and this module exists
 * to make the difference impossible to get wrong: it accepts BUFFERS, never URLs,
 * and does the encoding itself.
 *
 * Model choice is the caller's, but it must advertise image input. ENGY exposes
 * `input_modalities` on GET /v1/models; as of 2026-09-05 the multimodal ones are
 * glm-5.3-flash, kimi-k3 and qwen3.8-27b.
 */

import { ocrStep } from './activity';
import { toDataUri, type RasterPage } from './rasterize';

/*
 * Mobile-server port notes:
 *  - web imports resolveProvider/priceOf from backend/lib/council/llm; the mobile server has no
 *    council module, so the provider resolution and the price table entries are copied below
 *    unchanged (same env vars, same order). toDataUri/RasterPage come from ./rasterize, as on web.
 */
export type { RasterPage };
type CouncilProvider = 'openai' | 'groq' | 'custom';
interface ProviderSpec { baseUrl: string; keyVar: string; defaultModel: string }
const PROVIDERS: Record<CouncilProvider, ProviderSpec> = {
    openai: { baseUrl: 'https://api.openai.com/v1', keyVar: 'OPENAI_API_KEY', defaultModel: 'gpt-5.6-luna' },
    groq: { baseUrl: 'https://api.groq.com/openai/v1', keyVar: 'GROQ_API_KEY', defaultModel: 'openai/gpt-oss-120b' },
    custom: { baseUrl: process.env.COUNCIL_BASE_URL || '', keyVar: 'COUNCIL_API_KEY', defaultModel: process.env.COUNCIL_MODEL || '' },
};
function resolveProvider(env: NodeJS.ProcessEnv = process.env): { provider: CouncilProvider; spec: ProviderSpec; apiKey: string | null } {
    const explicit = (env.COUNCIL_PROVIDER || '').trim().toLowerCase() as CouncilProvider;
    const order: CouncilProvider[] = explicit && explicit in PROVIDERS ? [explicit] : ['openai', 'groq', 'custom'];
    for (const p of order) {
        const spec = { ...PROVIDERS[p] };
        if (p === 'custom') spec.baseUrl = env.COUNCIL_BASE_URL || '';
        const key = env[spec.keyVar];
        if (typeof key === 'string' && key.trim() && (p !== 'custom' || spec.baseUrl)) return { provider: p, spec, apiKey: key.trim() };
    }
    const fallback = explicit && explicit in PROVIDERS ? explicit : 'openai';
    return { provider: fallback, spec: PROVIDERS[fallback], apiKey: null };
}
/** USD per million tokens (web council/llm MODEL_PRICING). */
const MODEL_PRICING: Record<string, { input: number; output: number }> = {
    'gpt-5.6-luna': { input: 0.20, output: 1.20 },
    'gpt-4o-mini': { input: 0.15, output: 0.60 },
    'deepseek-v4-flash-0731': { input: 0.045, output: 0.09 },
    'qwen3.6-35b-a3b': { input: 0.045, output: 0.3 },
    'qwen3.8-27b': { input: 0.045, output: 0.32 },
    'glm-5.3-flash': { input: 0.135, output: 0.45 },
    'glm-5.2': { input: 0.68, output: 1.5 },
    'glm-5.3': { input: 0.98, output: 3.08 },
    'kimi-k3': { input: 1.95, output: 9.75 },
};
const UNPRICED_MODEL = { input: 2.50, output: 10.00 };
function priceOf(model: string): { input: number; output: number } { return MODEL_PRICING[model] ?? UNPRICED_MODEL; }

/** Verified multimodal on ENGY. A model outside this set is allowed but warned about. */
export const ENGY_VISION_MODELS = ['glm-5.3-flash', 'kimi-k3', 'deepseek-v4.1-flash'] as const;

/** Default: best extraction quality per rupee in testing. */
export const DEFAULT_VISION_MODEL =
    process.env.OCR_VISION_MODEL || 'glm-5.3-flash';

const TIMEOUT_MS = Number(process.env.OCR_VISION_TIMEOUT_MS || 60_000);

export interface VisionExtractInput {
    /** Page images. Buffers only — a URL cannot be passed, by design. */
    pages: ReadonlyArray<Pick<RasterPage, 'buffer' | 'mime'>>;
    /** What to pull out. Say the shape you want; JSON mode enforces the envelope. */
    instruction: string;
    model?: string;
    maxTokens?: number;
    /** Engy only: skip the model's hidden reasoning. Right for plain reading; wrong for judgement. */
    thinkingOff?: boolean;
    /** When true, ask for response_format json_object. */
    json?: boolean;
}

export interface VisionExtractResult {
    ok: boolean;
    /** Parsed object when `json` was set and parsing succeeded. */
    data: Record<string, unknown> | null;
    /** Raw model text, always present on success — useful when parsing fails. */
    text: string | null;
    model: string;
    provider: string;
    usage: { prompt: number; completion: number; total: number } | null;
    error?: string;
}

/**
 * Send page images to a vision model and get text or structured JSON back.
 * Never throws: every failure comes back as { ok: false, error }, matching the
 * convention in documentBank/ocr.ts so a caller's control flow is unchanged.
 */
async function visionExtractRaw(input: VisionExtractInput): Promise<VisionExtractResult> {
    let model = input.model || DEFAULT_VISION_MODEL;
    // qwen3.8-27b on Engy is text-only; automatically switch to multimodal glm-5.3-flash
    if (model.includes('qwen3.8-27b')) {
        model = 'glm-5.3-flash';
    }

    // Prioritize Engy API key when configured in env (engy=sk-engy-... or ENGY_API_KEY)
    const engyKey = (process.env.ENGY_API_KEY || process.env.engy || '').trim();
    const resolved = resolveProvider();
    const apiKey = engyKey || resolved.apiKey;
    const baseUrl = engyKey ? (process.env.ENGY_BASE_URL || 'https://api.engy.ai/v1') : resolved.spec.baseUrl;
    const provider = engyKey ? 'engy' : resolved.provider;

    const base: Omit<VisionExtractResult, 'ok'> = {
        data: null, text: null, model, provider, usage: null,
    };

    if (!apiKey) {
        return { ...base, ok: false, error: 'No LLM key configured (ENGY_API_KEY / engy / COUNCIL_API_KEY / GROQ_API_KEY / OPENAI_API_KEY).' };
    }
    if (!input.pages.length) {
        return { ...base, ok: false, error: 'No page images supplied.' };
    }

    const content = [
        { type: 'text', text: input.instruction },
        // THE CORRECTION THAT MATTERS: a data: URI per page, never a signed URL.
        ...input.pages.map((p) => ({
            type: 'image_url',
            image_url: { url: toDataUri(p) },
        })),
    ];

    const body: Record<string, unknown> = {
        model,
        max_tokens: input.maxTokens ?? 1200,
        messages: [{ role: 'user', content }],
    };
    if (input.json) body.response_format = { type: 'json_object' };
    // Reading a page is not a puzzle: do not let the model spend its budget "thinking" (Engy only).
    if (input.thinkingOff && /engy\./i.test(baseUrl)) body.thinking = { type: 'disabled' };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

    try {
        const res = await fetch(`${baseUrl.replace(/\/+$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: controller.signal,
        });

        if (!res.ok) {
            const detail = (await res.text().catch(() => '')).slice(0, 400);
            if (/does not support image input/i.test(detail) && model !== 'glm-5.3-flash') {
                return visionExtractRaw({ ...input, model: 'glm-5.3-flash' });
            }
            return { ...base, ok: false, error: `${provider} ${res.status}: ${detail}` };
        }

        const json = (await res.json()) as {
            choices?: Array<{ message?: { content?: string } }>;
            usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
        };

        const text = json.choices?.[0]?.message?.content ?? null;
        const usage = json.usage
            ? {
                  prompt: json.usage.prompt_tokens ?? 0,
                  completion: json.usage.completion_tokens ?? 0,
                  total: json.usage.total_tokens ?? 0,
              }
            : null;

        if (!text) {
            return { ...base, ok: false, usage, error: 'Model returned no content.' };
        }

        let data: Record<string, unknown> | null = null;
        if (input.json) {
            // Tolerate a fenced or prose-wrapped envelope rather than failing the
            // whole extraction — same leniency as council/runner.ts parseFindings.
            const match = text.match(/\{[\s\S]*\}/);
            if (match) {
                try { data = JSON.parse(match[0]) as Record<string, unknown>; } catch { data = null; }
            }
        }

        return { ...base, ok: true, data, text, usage };
    } catch (e) {
        const aborted = e instanceof Error && e.name === 'AbortError';
        return {
            ...base,
            ok: false,
            error: aborted ? `vision call timed out after ${TIMEOUT_MS}ms` : (e as Error).message,
        };
    } finally {
        clearTimeout(timer);
    }
}

/** The public entry point: the read itself, plus one step in the OCR activity log (tokens and cost included). */
export async function visionExtract(input: VisionExtractInput): Promise<VisionExtractResult> {
    const t0 = Date.now();
    const r = await visionExtractRaw(input);
    const rate = priceOf(r.model);
    ocrStep({
        step: 'vision_model', ms: Date.now() - t0, ok: r.ok, model: r.model, provider: r.provider,
        tokens_in: r.usage?.prompt, tokens_out: r.usage?.completion,
        cost_usd: r.usage ? (r.usage.prompt * rate.input + r.usage.completion * rate.output) / 1e6 : undefined,
        note: `${input.pages.length} page image${input.pages.length === 1 ? '' : 's'}${r.ok ? '' : `: ${r.error ?? 'failed'}`}`,
    });
    return r;
}
