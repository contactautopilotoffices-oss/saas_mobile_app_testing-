import { serverApi } from '@/lib/serverApi';
import { apiFetch, MOBILE_API_BASE } from '@/utils/api/mobileApi';
import { fetchWithRetry } from '@/utils/api/fetchWithRetry';
import { createClient } from '@/utils/supabase/client';
import { ApiResponse } from '@/types';
import { File as FSFile } from 'expo-file-system';
import * as ImageManipulator from 'expo-image-manipulator';

// ---------------------------------------------------------------------------
// Types (aligned with saas_one schema)
// ---------------------------------------------------------------------------

export interface SOPTemplate {
  id: string;
  property_id: string;
  organization_id: string;
  title: string;
  description?: string | null;
  category?: string | null;
  frequency: 'daily' | 'weekly' | 'monthly' | 'on_demand' | string;
  assigned_to?: string[] | null;
  is_active: boolean;
  is_running?: boolean;
  start_time?: string | null;
  end_time?: string | null;
  created_by?: string | null;
  created_at?: string;
  updated_at?: string;
  items?: SOPChecklistItem[];
}

export interface SOPChecklistItem {
  id: string;
  template_id: string;
  title: string;
  description?: string | null;
  order_index: number;
  requires_photo?: boolean;
  requires_comment?: boolean;
  is_mandatory?: boolean;
  type?: 'checkbox' | 'text' | 'number' | 'yes_no';
  is_optional?: boolean;
  start_time?: string | null;
  end_time?: string | null;
  created_at?: string;
}

export interface SOPCompletion {
  id: string;
  template_id: string;
  property_id: string;
  organization_id: string;
  completed_by?: string | null;
  completion_date?: string | null;
  status: 'pending' | 'in_progress' | 'completed' | 'partial' | 'missed';
  notes?: string | null;
  completed_at?: string | null;
  created_at?: string;
  updated_at?: string;
  due_at?: string | null;
  is_late?: boolean;
  slot_time?: string | null;
  started_at?: string | null;
  template?: SOPTemplate;
  items?: SOPCompletionItem[];
  completed_by_user?: { full_name: string; email: string } | null;
}

export interface SOPCompletionItem {
  id: string;
  completion_id: string;
  checklist_item_id: string;
  is_checked?: boolean;
  photo_url?: string | null;
  video_url?: string | null;
  comment?: string | null;
  checked_at?: string | null;
  value?: string | null;
  checked_by?: string | null;
  updated_at?: string | null;
  // AI cleanliness audit (written by /api/checklist/completions/[id]/score-photo, same columns as web)
  ai_cleanliness_score?: number | null;
  ai_cleanliness_reason?: string | null;
  ai_parameter_scores?: AIParameterScore[] | string | null;
  ai_reference_used?: 'cad' | 'uploaded' | null;
  ai_photo_matches?: any[] | string | null;
  ai_analyzed_at?: string | null;
  // Scorer verdicts (web 7708bdb2; null on rows scored before the columns existed)
  ai_pass?: boolean | null;
  ai_needs_review?: boolean | null;
}

/** One entry of sop_completion_items.ai_parameter_scores (web score-photo response "parameters") */
export interface AIParameterScore {
  name: string;
  is_assessable?: boolean;
  score?: number | null;
  status?: 'pass' | 'needs_attention' | 'fail' | 'not_visible' | 'not_in_frame' | string;
  reason?: string;
  // Strict review fields (web 7708bdb2)
  expected_angle?: string | null;
  found_in_photo_url?: string | null;
  flagged?: boolean;
  /** The scorer's own "Timestamp & Anti-Spoofing" row */
  system?: boolean;
  // Checker correction (web ai-feedback)
  reviewer_status?: 'pass' | 'needs_attention' | 'fail' | 'not_visible' | string | null;
  reviewer_verdict?: 'correct' | 'incorrect' | null;
  reviewer_note?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
}

/** Bounding box from locate-defect: [ymin, xmin, ymax, xmax], each 0-1000 */
export interface DefectBox {
  box_2d: [number, number, number, number];
  label?: string;
}

export type AIParamStatus = 'pass' | 'needs_attention' | 'fail' | 'not_visible';

/** Web SOPAiLearningLoop shapes (GET /api/checklist/ai-learning-loop) */
export interface LearnedRule {
  id: string;
  property_id: string;
  checklist_item_id: string;
  completion_id: string | null;
  completion_item_id: string | null;
  parameter_name: string;
  parameter_key: string;
  ai_status: string;
  verdict: 'correct' | 'incorrect';
  corrected_status: AIParamStatus | null;
  guidance: string | null;
  is_active: boolean;
  created_at: string;
  author: string;
  property_name: string;
  template_title: string;
  step_title: string;
  compiled_prompt_rule: string;
}

export interface LearningQueueItem {
  id: string;
  completion_id: string;
  checklist_item_id: string;
  step_title: string;
  property_id: string;
  property_name: string;
  template_title: string;
  ai_cleanliness_score: number | null;
  ai_cleanliness_reason: string | null;
  ai_parameter_scores: AIParameterScore[];
  ai_needs_review: boolean | null;
  ai_pass: boolean | null;
  photo_url: string | null;
  photos: Array<{ id?: string; url: string; captured_at?: string } | string>;
  checked_at: string;
  is_judged: boolean;
}

export interface LearningOverview {
  agreement_rate: number;
  total_rules: number;
  active_rules: number;
  judged_right: number;
  judged_wrong: number;
  pending_queue_count: number;
  days: number;
}

/** Response of score-photo (web shape) */
export interface AIScoreResult {
  success?: boolean;
  skipped?: boolean;
  already_evaluated?: boolean;
  reason?: string;
  score?: number;
  pass?: boolean;
  needs_review?: boolean;
  is_stale_image?: boolean;
  timestamp_detected?: string | null;
  parameters?: AIParameterScore[];
  parameterScores?: AIParameterScore[];
  matches?: any[];
  referenceUsed?: 'cad' | 'uploaded';
  modelUsed?: string;
  error?: string;
}

/** web analyze-layout suggestion shape */
export interface LayoutAreaSuggestion {
  area: string;
  floor: string;
  category: string;
  templates: {
    title: string;
    description: string;
    frequency: string;
    items: { title: string; type: string }[];
  }[];
}

export interface ReferencePhoto {
  id: string;
  label?: string;
  url: string;
  source?: string;
  created_at?: string;
}

/** checklist_property_settings row (web SOPChecklistSettingsSection) */
export interface ChecklistSettings {
  property_id: string;
  organization_id?: string | null;
  checklist_mode: 'basic' | 'advanced';
  reminder_enabled: boolean;
  reminder_lead_time_mins: number;
  reminder_channels: string[];
  approver_required: boolean;
  approver_user_id: string | null;
  ai_scoring_enabled: boolean;
  ai_scoring_threshold: number | null;
  cad_enabled: boolean;
  timezone?: string;
  approver?: { id: string; full_name: string; email?: string } | null;
}

export interface ChecklistFilters {
  propertyId: string;
  templateId?: string;
  completionDate?: string;
  userId?: string;
  limit?: number;
}

/**
 * AI routes (vision scoring, Vision Lab, layout analyzer) take 10-60s, far past apiFetch's 8s
 * timeout, and must not be replayed. Same auth header as apiFetch, one attempt, long timeout,
 * no slow-network toast.
 */
async function aiFetch<T>(endpoint: string, body: unknown, method: 'POST' | 'GET' = 'POST'): Promise<T> {
  const { data: sessionData } = await createClient().auth.getSession();
  const token = sessionData?.session?.access_token;
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers['Authorization'] = `Bearer ${token}`;
  const response = await fetchWithRetry(
    `${MOBILE_API_BASE}${endpoint}`,
    { method, headers, ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}) },
    { maxRetries: 1, timeoutMs: 90_000, silent: true },
  );
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error((json as any)?.error || `API ${response.status}`);
  return json as T;
}

/** Resize on the device (keeps request bodies well under the server's upload limit) and read as base64. */
async function imageToBase64(uri: string, width: number, compress: number): Promise<string> {
  let out = uri;
  try {
    const res = await ImageManipulator.manipulateAsync(uri, [{ resize: { width } }], {
      compress,
      format: ImageManipulator.SaveFormat.JPEG,
    });
    out = res.uri;
  } catch {
    // Keep the original file if resizing fails
  }
  return new FSFile(out).base64();
}

// ---------------------------------------------------------------------------
// Checklist Service — uses serverApi
// ---------------------------------------------------------------------------

export const checklistService = {
  // ── Fetch all checklist data for a property ───────────────────────────────
  async fetchChecklistData(propertyId: string) {
    try {
      // Use the dedicated /api/checklist endpoint which queries the correct
      // sop_templates / sop_completions tables with proper joins.
      const { data, error } = await serverApi.get<{
        templates: any[];
        propertyMembers: { id: string; full_name: string; role: string }[];
        organizationId: string | null;
      }>('/api/checklist', { propertyId });

      if (error) {
        return { templates: [], propertyMembers: [], organizationId: null, error: error.message };
      }

      return {
        templates: (data as any)?.templates ?? [],
        propertyMembers: (data as any)?.propertyMembers ?? [],
        organizationId: (data as any)?.organizationId ?? null,
        error: null,
      };
    } catch (err: any) {
      console.error('[checklistService] fetchChecklistData error:', err);
      return { templates: [], propertyMembers: [], organizationId: null, error: err.message };
    }
  },

  // ── Fetch template completions ────────────────────────────────────────────
  async fetchTemplateCompletions(propertyId: string, templateId: string, limit = 50) {
    const { data, error } = await serverApi.get<{ completions: any[] }>('/api/checklist/template-completions', {
      propertyId,
      templateId,
      limit: limit.toString(),
    });
    if (error) throw new Error(error.message);
    return { completions: (data as any)?.completions ?? [] };
  },

  // ── Create template ───────────────────────────────────────────────────────
  async createTemplate(payload: any) {
    // We can use apiFetch to POST to /api/checklist/templates
    // Note: The backend expects propertyId or property_id.
    const response = await apiFetch<any>('/api/checklist/templates', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (response.error) throw new Error(response.error);
    return { template: response.template };
  },

  // ── Update template ───────────────────────────────────────────────────────
  async updateTemplate(templateId: string, payload: any) {
    const response = await apiFetch<any>(`/api/checklist/templates/${templateId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (response.error) throw new Error(response.error);
    return { template: response.template ?? payload };
  },

  // ── Soft-delete template ──────────────────────────────────────────────────
  async deleteTemplate(templateId: string) {
    const response = await apiFetch<any>(`/api/checklist/templates/${templateId}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_active: false }),
    });
    if (response.error) throw new Error(response.error);
    return { template: response.template ?? { id: templateId, is_active: false } };
  },

  // ── Start completion ──────────────────────────────────────────────────────
  async startCompletion(payload: any) {
    const response = await apiFetch<any>('/api/checklist/completions', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (response.error) throw new Error(response.error);
    return { completion: response.completion };
  },

  // ── Update completion ─────────────────────────────────────────────────────
  async updateCompletion(completionId: string, payload: any) {
    const response = await apiFetch<any>(`/api/checklist/completions/${completionId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    if (response.error) throw new Error(response.error);
    return { completion: response.completion ?? payload };
  },

  // ── Upload media ──────────────────────────────────────────────────────────
  async uploadMedia(formData: FormData) {
    // Extract fields from FormData (React Native FormData has _parts)
    const file = (formData as any).get?.('file') ?? (formData as any)._parts?.[0]?.[1];
    const propertyId = (formData as any).get?.('propertyId') ?? (formData as any)._parts?.find((p: any) => p[0] === 'propertyId')?.[1] ?? '';
    const completionId = (formData as any).get?.('completionId') ?? (formData as any)._parts?.find((p: any) => p[0] === 'completionId')?.[1] ?? '';
    const itemId = (formData as any).get?.('itemId') ?? (formData as any)._parts?.find((p: any) => p[0] === 'itemId')?.[1] ?? '';
    const type = (formData as any).get?.('type') ?? (formData as any)._parts?.find((p: any) => p[0] === 'type')?.[1] ?? 'photo';

    if (!file) throw new Error('No file in FormData');

    // Convert file to base64 for JSON upload
    let fileBase64 = '';
    if (file.uri) {
      // React Native file object with uri
      const fsFile = new FSFile(file.uri);
      fileBase64 = await fsFile.base64();
    } else if (file instanceof Blob) {
      const reader = new FileReader();
      fileBase64 = await new Promise<string>((resolve, reject) => {
        reader.onload = () => {
          const result = reader.result as string;
          const base64 = result.includes(',') ? result.split(',')[1] : result;
          resolve(base64);
        };
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
    }

    // Call the dedicated checklist media endpoint on the mobile server
    const res = await apiFetch<any>('/api/checklist/media', {
      method: 'POST',
      body: JSON.stringify({
        fileBase64,
        propertyId,
        completionId,
        itemId,
        type,
        fileName: file.name,
        contentType: file.type,
      }),
    });

    if (res.error) throw new Error(res.error);
    return { url: res.url || '' };
  },

  // ── History for a date / all time (history date picker, "All time") ─────
  async fetchHistory(propertyId: string, opts: { date?: string; limit?: number }) {
    const params: Record<string, string> = { propertyId };
    if (opts.date) params.date = opts.date;
    if (opts.limit) params.limit = String(opts.limit);
    const { data, error } = await serverApi.get<{ completions: any[] }>('/api/checklist/history', params);
    if (error) throw new Error(error.message);
    return { completions: (data as any)?.completions ?? [] };
  },

  // ── Admin satisfaction rating 1-3 (web sop/completions/[id]/rate) ─────────
  async rateItem(completionId: string, completionItemId: string, rating: 1 | 2 | 3) {
    return apiFetch<{ success: boolean; item?: any }>(`/api/checklist/completions/${completionId}/rate`, {
      method: 'POST',
      body: JSON.stringify({ completionItemId, rating }),
    });
  },

  // ── Checker sign-off per step (web sop/completions/[id]/approve-step) ─────
  async approveStep(
    completionId: string,
    completionItemId: string,
    status: 'approved' | 'rejected' | 'pending',
    notes?: string,
  ) {
    return apiFetch<{ success: boolean; item: any; overallApprovalStatus: string; approved_at: string | null }>(
      `/api/checklist/completions/${completionId}/approve-step`,
      {
        method: 'POST',
        body: JSON.stringify({ completionItemId, step_approval_status: status, step_approval_notes: notes ?? '' }),
      },
    );
  },

  // ── Checklist property settings (web checklist-settings) ──────────────────
  async getSettings(propertyId: string) {
    const { data, error } = await serverApi.get<{ settings: ChecklistSettings }>('/api/checklist/settings', { propertyId });
    if (error) throw new Error(error.message);
    return { settings: ((data as any)?.settings ?? null) as ChecklistSettings | null };
  },

  async saveSettings(propertyId: string, payload: Partial<ChecklistSettings>) {
    const res = await apiFetch<{ success: boolean; settings: ChecklistSettings }>('/api/checklist/settings', {
      method: 'PUT',
      body: JSON.stringify({ ...payload, propertyId }),
    });
    return { settings: res.settings };
  },

  // ── Reference (clean standard) photos per step ────────────────────────────
  async uploadReferencePhoto(itemId: string, fileUri: string, opts: { label?: string; fileName?: string; contentType?: string } = {}) {
    // Web resizes reference photos to 1280px wide before storing; do the same on the device
    let uri = fileUri;
    let contentType = opts.contentType || 'image/jpeg';
    try {
      const out = await ImageManipulator.manipulateAsync(fileUri, [{ resize: { width: 1280 } }], {
        compress: 0.85,
        format: ImageManipulator.SaveFormat.JPEG,
      });
      uri = out.uri;
      contentType = 'image/jpeg';
    } catch {
      // Keep the original file if resizing fails
    }
    const fileBase64 = await new FSFile(uri).base64();
    return apiFetch<{ success: boolean; referencePhotoUrl: string; referencePhotos: ReferencePhoto[] }>(
      `/api/checklist/items/${itemId}/reference-photo`,
      {
        method: 'POST',
        body: JSON.stringify({
          fileBase64,
          fileName: opts.fileName,
          contentType,
          label: opts.label,
        }),
      },
    );
  },

  async deleteReferencePhoto(itemId: string, photoId: string) {
    return apiFetch<{ success: boolean; referencePhotos: ReferencePhoto[]; referencePhotoUrl: string | null }>(
      `/api/checklist/items/${itemId}/reference-photo?photoId=${encodeURIComponent(photoId)}`,
      { method: 'DELETE' },
    );
  },

  // ── CSV report (web sop/report) ───────────────────────────────────────────
  async fetchReport(propertyId: string, date: string, templateId?: string) {
    const params: Record<string, string> = { propertyId, date };
    if (templateId) params.templateId = templateId;
    const { data, error } = await serverApi.get<{ filename: string; csv: string }>('/api/checklist/report', params);
    if (error) throw new Error(error.message);
    return { filename: (data as any)?.filename as string, csv: (data as any)?.csv as string };
  },

  // ── AI cleanliness scoring (web sop/completions/[id]/score-photo) ──────────
  async scorePhoto(completionId: string, completionItemId: string, force = false) {
    return aiFetch<AIScoreResult>(`/api/checklist/completions/${completionId}/score-photo`, {
      completionItemId,
      ...(force ? { force: true } : {}),
    });
  },

  // ── Checker corrections on AI verdicts (web sop/completions/[id]/ai-feedback) ──
  async getAiFeedback(completionId: string) {
    return aiFetch<{ can_review: boolean; feedback: any[]; feedback_available: boolean }>(
      `/api/checklist/completions/${completionId}/ai-feedback`,
      undefined,
      'GET',
    );
  },

  async submitAiFeedback(
    completionId: string,
    payload: {
      completionItemId: string;
      parameterName: string;
      verdict: 'correct' | 'incorrect';
      correctedStatus?: AIParamStatus | null;
      guidance?: string;
    },
  ) {
    return aiFetch<{ success: boolean; parameters: AIParameterScore[]; needs_review: boolean }>(
      `/api/checklist/completions/${completionId}/ai-feedback`,
      payload,
    );
  },

  // ── Defect marks on a photo (web sop/completions/[id]/locate-defect) ──────
  async locateDefect(completionId: string, payload: { imageUrl: string; parameterName: string; defectDescription: string }) {
    return aiFetch<{ found: boolean; boxes: DefectBox[]; model_used?: string }>(
      `/api/checklist/completions/${completionId}/locate-defect`,
      payload,
    );
  },

  // ── AI Learning Loop console (web sop/ai-learning-loop) ───────────────────
  async getLearningLoop(propertyId: string) {
    return aiFetch<{ overview: LearningOverview; rules: LearnedRule[]; queue: LearningQueueItem[] }>(
      `/api/checklist/ai-learning-loop?propertyId=${encodeURIComponent(propertyId)}`,
      undefined,
      'GET',
    );
  },

  async learningLoopAction<T = any>(payload: Record<string, unknown>) {
    return aiFetch<T>('/api/checklist/ai-learning-loop', payload);
  },

  // ── AI Vision Lab (web sop/test-vision, org super admins only) ────────────
  async getVisionLabAccess() {
    const res = await aiFetch<{ allowed?: boolean }>('/api/checklist/test-vision', undefined, 'GET');
    return !!res.allowed;
  },

  async testVision(payload: {
    referenceUri: string;
    fieldUri: string;
    parameters: { name: string }[];
    stepTitle: string;
    expectedDate: string;
    fieldFileName?: string | null;
    fieldFileLastModified?: number | null;
  }) {
    const [ref64, field64] = await Promise.all([
      imageToBase64(payload.referenceUri, 1280, 0.8),
      imageToBase64(payload.fieldUri, 1280, 0.8),
    ]);
    return aiFetch<AIScoreResult & { expectedDateStr?: string }>('/api/checklist/test-vision', {
      referenceImage: `data:image/jpeg;base64,${ref64}`,
      fieldImage: `data:image/jpeg;base64,${field64}`,
      parameters: payload.parameters,
      stepTitle: payload.stepTitle,
      expectedDate: payload.expectedDate,
      fieldFileName: payload.fieldFileName ?? null,
      fieldFileLastModified: payload.fieldFileLastModified ?? null,
    });
  },

  // ── AI layout analyzer (web sop/analyze-layout) ───────────────────────────
  async analyzeLayout(propertyId: string, imageUri: string) {
    const imageBase64 = await imageToBase64(imageUri, 1600, 0.8);
    return aiFetch<{ success: boolean; suggestions: LayoutAreaSuggestion[]; total: number }>(
      '/api/checklist/analyze-layout',
      { propertyId, imageBase64, contentType: 'image/jpeg' },
    );
  },

  // ── Delete media ──────────────────────────────────────────────────────────
  async deleteMedia(type: string, url: string, _completionId?: string) {
    const res = await apiFetch<any>(`/api/checklist/media?url=${encodeURIComponent(url)}&type=${type}`, {
      method: 'DELETE',
    });
    if (res.error) throw new Error(res.error);
    return { success: true };
  },
};
