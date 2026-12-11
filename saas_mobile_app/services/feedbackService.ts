/**
 * Feedback / bug reports — mobile port of web saas_one/frontend/components/ui/FeedbackModal.tsx.
 *
 * Screenshots: web uploads each one to the `feedback-attachments` storage bucket and, when that fails,
 * attaches the image as a base64 data URL instead so the report never fails on an upload. Same here, through
 * the mobile server's POST /api/upload. The report itself goes to POST /api/feedback (same body as web).
 */
import { serverApi } from '@/lib/serverApi';

export const FEEDBACK_BUCKET = 'feedback-attachments';

/** Web BUG_CATEGORIES ids (feedback_tickets.error_category check constraint). */
export type FeedbackCategory =
  | 'ui_broken'
  | 'data_not_loading'
  | 'wrong_data'
  | 'upload_failed'
  | 'permission_error'
  | 'performance'
  | 'other';

export interface FeedbackImage {
  /** Compressed local JPEG. */
  uri: string;
  /** Same image as base64 (no data: prefix), kept for the web's base64 fallback. */
  base64?: string | null;
}

export interface BugReportPayload {
  organization_id: string | null;
  property_id: string | null;
  error_text: string;
  error_category: FeedbackCategory;
  error_page_url: string | null;
  attachments: string[];
}

async function uploadOne(img: FeedbackImage): Promise<string | null> {
  try {
    const formData = new FormData();
    const path = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    formData.append('file', { uri: img.uri, name: `${path}.jpg`, type: 'image/jpeg' } as any);
    formData.append('bucket', FEEDBACK_BUCKET);
    formData.append('path', path);
    const res = await serverApi.upload<{ success: boolean; data?: { url: string } }>('/api/upload', formData);
    const url = (res.data as any)?.data?.url ?? (res.data as any)?.url;
    if (!res.error && url) return url;
  } catch (e) {
    console.warn('[feedback] upload failed, using base64 fallback', e);
  }
  return img.base64 ? `data:image/jpeg;base64,${img.base64}` : null;
}

/** Uploads screenshots (with web's base64 fallback), reporting progress as "done of total". */
export async function uploadFeedbackImages(images: FeedbackImage[], onProgress?: (done: number, total: number) => void): Promise<string[]> {
  const urls: string[] = [];
  for (let i = 0; i < images.length; i++) {
    onProgress?.(i, images.length);
    const url = await uploadOne(images[i]);
    if (url) urls.push(url);
  }
  onProgress?.(images.length, images.length);
  return urls;
}

export async function submitBugReport(payload: BugReportPayload): Promise<{ id?: string; warning?: string }> {
  const res = await serverApi.post<{ id?: string }>('/api/feedback', {
    type: 'bug',
    // Web FeedbackModal has no severity picker and always sends its default.
    severity: 'medium',
    ...payload,
  });
  if (res.error) throw new Error(res.error.message || 'Failed to submit feedback');
  return res.data ?? {};
}
