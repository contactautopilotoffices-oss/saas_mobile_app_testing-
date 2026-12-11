import { NextResponse } from 'next/server';
import { fetchWithKeys, hasProviderKey } from '@/lib/llm/providerKeys';

const GROQ_TRANSCRIBE_URL = 'https://api.groq.com/openai/v1/audio/transcriptions';

export async function POST(request: Request) {
  try {
    const formData = await request.formData();
    const file = formData.get('file') as Blob;
    const model = formData.get('model') || 'whisper-large-v3';
    const language = formData.get('language') || 'en';

    if (!file) {
      return NextResponse.json({ error: 'Missing file' }, { status: 400 });
    }

    // Owner 2026-11-15 (web c9b88976): the shared Groq keys GROQ_API_KEY → _2 → _3, in turn (lib/llm/providerKeys.ts).
    if (!hasProviderKey('groq')) {
      return NextResponse.json({ error: 'GROQ_API_KEY not configured' }, { status: 500 });
    }

    // A fresh form per attempt, so a body is never reused when the next key is tried.
    const res = await fetchWithKeys('groq', GROQ_TRANSCRIBE_URL, (key) => {
      const groqFormData = new FormData();
      groqFormData.append('file', file);
      groqFormData.append('model', model as string);
      groqFormData.append('language', language as string);
      return {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
        },
        body: groqFormData,
      };
    });

    if (!res.ok) {
      const errText = await res.text();
      console.error('[Groq] Transcription failed:', res.status, errText);
      return NextResponse.json({ error: 'Groq API error', details: errText }, { status: res.status });
    }

    const data = await res.json();
    return NextResponse.json(data);
  } catch (error: any) {
    console.error('[API] /api/ai/transcribe-voice error:', error);
    return NextResponse.json({ error: 'Internal Server Error' }, { status: 500 });
  }
}
