import { GoogleGenerativeAI, type GenerationConfig } from '@google/generative-ai';
import { geminiKeys, withProviderKeys } from '@/lib/llm/providerKeys';
import type { BrainLlm, LlmRequest, LlmResponse } from './llm';

/**
 * Port of web task-manager/brain/geminiLlm.ts (c9b88976): Google Gemini behind the brain's BrainLlm interface. On mobile it
 * is only reached when a Gemini model is chosen for a job in Brain → AI models (e.g. "Sorting new tickets").
 *
 * Keys: the shared Gemini keys GEMINI_API_KEY → _2 → _3 (then the older GOOGLE_AI_API_KEY), used in turn
 * (lib/llm/providerKeys.ts). Keys are never logged or printed.
 */

export function geminiKey(): string | null {
    return geminiKeys()[0] ?? null;
}

/** null when no key is configured (the caller then moves on to its next model). */
export function geminiLlm(key: string | null = geminiKey(), timeoutMs = 45_000): BrainLlm | null {
    if (!key) return null;
    // The shared keys in turn; a key passed in that is not one of them (a test) is used on its own.
    const shared = geminiKeys().includes(key);
    const clients = new Map<string, GoogleGenerativeAI>();
    const clientFor = (k: string) => { let c = clients.get(k); if (!c) clients.set(k, (c = new GoogleGenerativeAI(k))); return c; };
    return {
        async complete(req: LlmRequest): Promise<LlmResponse> {
            // gemini-2.5-flash thinks by default and that counts against maxOutputTokens: JSON replies were cut off mid-string.
            // thinkingConfig is a REST field this SDK version has no type for; the SDK passes it through as-is.
            const thinkingOff = /^gemini-2\.5-flash/.test(req.model) ? { thinkingConfig: { thinkingBudget: 0 } } : {};
            const modelFor = (k: string) => clientFor(k).getGenerativeModel(
                { model: req.model, systemInstruction: req.system, generationConfig: { maxOutputTokens: req.maxTokens ?? 1200, ...(req.json ? { responseMimeType: 'application/json' } : {}), ...thinkingOff } as GenerationConfig },
                { timeout: timeoutMs },
            );
            const res = shared ? await withProviderKeys('gemini', k => modelFor(k).generateContent(req.user)) : await modelFor(key).generateContent(req.user);
            const text = res.response.text();
            if (!text || !text.trim()) throw new Error(`${req.model}: empty reply`);
            const u = res.response.usageMetadata;
            return { text, tokensIn: u?.promptTokenCount ?? 0, tokensOut: u?.candidatesTokenCount ?? 0, finishReason: res.response.candidates?.[0]?.finishReason };
        },
    };
}
