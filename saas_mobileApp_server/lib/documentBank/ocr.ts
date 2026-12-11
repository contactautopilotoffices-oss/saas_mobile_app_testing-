/**
 * Partial port of web saas_one/backend/lib/documentBank/ocr.ts: ONLY extractPdfText (the pdfjs
 * text-layer reader), which lib/invoices/extract.ts imports exactly as web does. The rest of the
 * web module (the Document Bank upload parse) has no mobile caller and is not ported.
 * Code below is unchanged from web; only import paths differ.
 */
import { ocrTimed } from '@/lib/ocr/activity';
import { loadPdfjs } from '@/lib/ocr/pdfjs';

const MAX_PAGES = 3;
const TEXT_CHAR_LIMIT = 12_000;

export function extractPdfText(pdfBytes: Buffer): Promise<string> {
    return ocrTimed('pdf_text_layer', () => extractPdfTextImpl(pdfBytes), (t) => `${t.length} characters`);
}

async function extractPdfTextImpl(pdfBytes: Buffer): Promise<string> {
    const pdfjs = await loadPdfjs();
    const doc = await pdfjs.getDocument({
        data: new Uint8Array(pdfBytes),
        useWorkerFetch: false,
        isEvalSupported: false,
        disableFontFace: true,
    } as any).promise;

    const pages = Math.min(doc.numPages, MAX_PAGES);
    let out = '';
    for (let p = 1; p <= pages; p++) {
        const page = await doc.getPage(p);
        const tc = await page.getTextContent();
        out += (tc.items as any[]).map(i => String(i?.str || '')).join(' ') + '\n';
    }
    await doc.destroy();
    return out.trim().slice(0, TEXT_CHAR_LIMIT);
}
