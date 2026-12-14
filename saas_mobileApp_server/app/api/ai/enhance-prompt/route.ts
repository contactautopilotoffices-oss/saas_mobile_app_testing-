import { NextResponse } from 'next/server';
import { fetchWithKeys, hasProviderKey } from '@/lib/llm/providerKeys';

const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
// llama-3.3-70b-versatile was retired by Groq (404), so Fix grammar always failed.
const GROQ_MODEL = 'openai/gpt-oss-120b';

export async function POST(request: Request) {
  try {
    const { text } = await request.json();

    if (!text || text.trim().length < 3) {
      return NextResponse.json({ error: 'Text too short' }, { status: 400 });
    }

    if (!hasProviderKey('groq')) {
      return NextResponse.json({ error: 'GROQ_API_KEY not configured' }, { status: 500 });
    }

    const res = await fetchWithKeys('groq', GROQ_API_URL, (key) => ({
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${key}`,
      },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [
          {
            role: 'system',
            // Owner 2026-12-11: "Cleaning js required" only got a capital letter. These are office facility requests
            // typed fast on a phone, so typos are fixed by context (js → is, lite → light) and the result reads as a
            // proper sentence, still without inventing details.
            content: [
              'You correct maintenance / facility requests that office tenants type quickly on a phone.',
              'Rewrite the text as clear, correct English: fix spelling, typos and grammar, and make it a complete sentence.',
              'Read typos in the context of an office building: e.g. "js" means "is", "lite" means "light", "ac" means "AC", "pls" means "please", "wrking" means "working".',
              'Do not treat short words as technology names unless the text is clearly about IT.',
              'Keep the meaning and every fact (room, floor, numbers, names, @mentions) exactly; do not add details, causes or urgency that are not there.',
              'Keep it about the same length; no bullet points, no greeting, no sign-off.',
              'If the text is in Hindi or Hinglish, keep the language but fix the spelling.',
              'Return ONLY the corrected text, with no quotes or explanation.',
            ].join(' '),
          },
          { role: 'user', content: text },
        ],
        temperature: 0.1,
        reasoning_effort: 'low',
        max_tokens: 800,
      }),
    }));

    if (!res.ok) {
      const errText = await res.text();
      console.error('[Groq] Prompt enhancement failed:', res.status, errText);
      return NextResponse.json({ error: 'Groq API error' }, { status: res.status });
    }

    const data = await res.json();
    const content = data.choices?.[0]?.message?.content;
    
    if (!content) {
      return NextResponse.json({ error: 'No content from Groq' }, { status: 500 });
    }

    // Clean up any surrounding quotes the model might add
    const cleanedContent = content.replace(/^["']|["']$/g, '').trim();

    return NextResponse.json({ text: cleanedContent });
  } catch (error: any) {
    console.error('[API] /api/ai/enhance-prompt error:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
