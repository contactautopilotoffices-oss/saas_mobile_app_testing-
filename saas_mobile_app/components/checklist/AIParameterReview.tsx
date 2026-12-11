import React, { useRef, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, ActivityIndicator } from 'react-native';
import { AlertCircle, Check, Crosshair, Eye, GraduationCap, ThumbsDown, ThumbsUp } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { toast } from '@/lib/toast';
import { checklistService, type AIParameterScore, type AIParamStatus, type DefectBox } from '@/services/checklistService';
import { parseParamScores } from '@/components/checklist/AIScoreCard';
import DefectMarksSheet from '@/components/checklist/DefectMarksSheet';

/**
 * Per-parameter AI verdicts for one checklist step, with checker correction controls and
 * on-demand defect marks. Port of web SOPAIParameterReview (web 7708bdb2 + 0a686970).
 * Corrections go to /api/checklist/completions/[id]/ai-feedback and are fed back to the AI as
 * standing rules for this step and for same-named parameters across the organization.
 *
 * Usage:
 *   <AIParameterReview item={compItem} completionId={c.id} canReview={canReview && completed}
 *     onPreviewImage={(url) => open(url)} onUpdated={(id, params, needsReview) => patch(...)} />
 */

const STATUS_META: Record<AIParamStatus, { label: string; dot: string; pillBg: string; pillFg: string; pillBorder?: string }> = {
  pass: { label: 'Pass', dot: '#10B981', pillBg: '#D1FAE5', pillFg: '#065F46' },
  needs_attention: { label: 'Needs Attention', dot: '#F59E0B', pillBg: '#FEF3C7', pillFg: '#92400E' },
  fail: { label: 'Fail', dot: '#F43F5E', pillBg: '#FFE4E6', pillFg: '#9F1239' },
  not_visible: { label: 'Not visible · Flagged', dot: '#F43F5E', pillBg: '#FFF1F2', pillFg: '#BE123C', pillBorder: '#FDA4AF' },
};

const CORRECTION_OPTIONS: Array<{ value: AIParamStatus; label: string }> = [
  { value: 'pass', label: 'Pass' },
  { value: 'needs_attention', label: 'Needs Attention' },
  { value: 'fail', label: 'Fail' },
  { value: 'not_visible', label: 'Not visible' },
];

function normalizeStatus(param: any): AIParamStatus {
  const s = String(param?.status || '').toLowerCase();
  if (s === 'pass' || s === 'needs_attention' || s === 'fail') return s;
  if (s === 'warning') return 'needs_attention';
  return 'not_visible'; // not_visible, not_in_frame, unassessable
}

interface ReviewItem {
  id: string;
  ai_parameter_scores?: unknown;
  ai_needs_review?: boolean | null;
  photos?: unknown;
  photo_url?: string | null;
}

interface Props {
  item: ReviewItem;
  completionId: string;
  /** Step title, for the marks sheet header */
  stepTitle?: string;
  canReview: boolean;
  onPreviewImage?: (url: string) => void;
  onUpdated: (itemId: string, parameters: AIParameterScore[], needsReview: boolean) => void;
}

function firstPhotoUrl(item: ReviewItem): string | null {
  const photos = Array.isArray(item.photos) ? (item.photos as any[]) : [];
  const first = photos[0];
  if (typeof first === 'string') return first;
  if (first?.url) return first.url;
  return item.photo_url || null;
}

export default function AIParameterReview({ item, completionId, stepTitle, canReview, onPreviewImage, onUpdated }: Props) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const [openEditor, setOpenEditor] = useState<string | null>(null);
  const [draftStatus, setDraftStatus] = useState<AIParamStatus | null>(null);
  const [draftNote, setDraftNote] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const savingRef = useRef(false);

  const [marksUrl, setMarksUrl] = useState<string | null>(null);
  const [marksTitle, setMarksTitle] = useState('');
  const [marksLabel, setMarksLabel] = useState<string | undefined>(undefined);
  const [marksBoxes, setMarksBoxes] = useState<DefectBox[]>([]);
  const [marksLoading, setMarksLoading] = useState(false);
  const marksCache = useRef<Record<string, DefectBox[]>>({});

  const paramScores = parseParamScores(item.ai_parameter_scores);
  if (paramScores.length === 0) return null;

  const flaggedCount = paramScores.filter((p) => !p.system && normalizeStatus(p) === 'not_visible' && !p.reviewer_status).length;
  const hasAnyPhoto = !!firstPhotoUrl(item);

  const submit = async (param: AIParameterScore, verdict: 'correct' | 'incorrect', correctedStatus: AIParamStatus | null, note: string) => {
    if (verdict === 'incorrect' && !correctedStatus) return;
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(param.name);
    try {
      const data = await checklistService.submitAiFeedback(completionId, {
        completionItemId: item.id,
        parameterName: param.name,
        verdict,
        correctedStatus: verdict === 'incorrect' ? correctedStatus : null,
        guidance: note.trim() || undefined,
      });
      onUpdated(item.id, data.parameters || paramScores, Boolean(data.needs_review));
      toast.success(verdict === 'correct' ? 'Marked AI as correct' : 'Correction saved', verdict === 'correct' ? undefined : 'The AI will use it next time.');
      setOpenEditor(null);
      setDraftStatus(null);
      setDraftNote('');
    } catch (err: any) {
      toast.fromError(err, "Couldn't save the correction.");
    } finally {
      savingRef.current = false;
      setSaving(null);
    }
  };

  const handleLocateDefect = async (param: AIParameterScore) => {
    const rawPhoto = param.found_in_photo_url || firstPhotoUrl(item);
    if (!rawPhoto) {
      toast.error('No photo available for this parameter');
      return;
    }
    setMarksUrl(rawPhoto);
    setMarksTitle(`${stepTitle || 'Checklist Step'} — ${param.name}`);
    setMarksLabel(`${param.name} (${normalizeStatus(param).toUpperCase()})`);

    const cacheKey = `${rawPhoto}:${param.name}`;
    const cached = marksCache.current[cacheKey];
    if (cached) {
      setMarksBoxes(cached);
      setMarksLoading(false);
      return;
    }
    setMarksBoxes([]);
    setMarksLoading(true);
    try {
      const data = await checklistService.locateDefect(completionId, {
        imageUrl: rawPhoto,
        parameterName: param.name,
        defectDescription: param.reason || param.name,
      });
      const boxes = Array.isArray(data?.boxes) ? data.boxes : [];
      marksCache.current[cacheKey] = boxes;
      setMarksBoxes(boxes);
    } catch (err: any) {
      console.warn('[Locate Defect] Failed:', err?.message || err);
    } finally {
      setMarksLoading(false);
    }
  };

  return (
    <View style={{ borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, padding: 10, gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase', letterSpacing: 0.8 }}>
          Parameter Inspection Breakdown ({paramScores.length})
        </Text>
        {item.ai_needs_review ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: '#FFE4E6' }}>
            <AlertCircle size={10} color="#BE123C" />
            <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#BE123C', textTransform: 'uppercase', letterSpacing: 0.5 }}>
              Needs checker review{flaggedCount > 0 ? ` · ${flaggedCount} not verified` : ''}
            </Text>
          </View>
        ) : (
          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-SemiBold', color: colors.textTertiary }}>ai vision verified</Text>
        )}
      </View>

      {paramScores.map((param, pIdx) => {
        const status = normalizeStatus(param);
        const meta = STATUS_META[status];
        const reviewed = Boolean(param.reviewer_status);
        const reviewedMeta = reviewed ? STATUS_META[normalizeStatus({ status: param.reviewer_status })] : null;
        const editorKey = `${item.id}:${param.name}`;
        const isEditing = openEditor === editorKey;
        const isSaving = saving === param.name;
        const flaggedOpen = param.flagged && !reviewed;

        return (
          <View
            key={pIdx}
            style={{
              padding: 8,
              borderRadius: 8,
              borderWidth: 1,
              borderColor: flaggedOpen ? '#FECDD3' : colors.border,
              backgroundColor: flaggedOpen ? '#FFF1F2' : colors.surface,
              gap: 5,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: meta.dot }} />
              <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: flaggedOpen ? '#881337' : colors.text, flexShrink: 1 }}>{param.name}</Text>
              <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: meta.pillBg, borderWidth: meta.pillBorder ? 1 : 0, borderColor: meta.pillBorder }}>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: meta.pillFg, textTransform: 'uppercase' }}>{meta.label}</Text>
              </View>
              {status !== 'not_visible' && typeof param.score === 'number' && (
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary }}>{param.score}/100</Text>
              )}
            </View>
            {!!param.reason && (
              <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: flaggedOpen ? '#9F1239' : colors.textSecondary, lineHeight: 15 }}>
                {param.reason}
              </Text>
            )}

            {(!!param.expected_angle || !!param.found_in_photo_url || hasAnyPhoto) && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                {!!param.expected_angle && (
                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-SemiBold', color: colors.textSecondary }}>
                    Expected angle: <Text style={{ color: colors.text }}>{param.expected_angle}</Text>
                  </Text>
                )}
                {!!param.found_in_photo_url && (
                  <TouchableOpacity
                    onPress={() => onPreviewImage?.(param.found_in_photo_url as string)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}
                    hitSlop={6}
                  >
                    <Eye size={11} color={colors.primary} />
                    <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.primary }}>Seen in photo</Text>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  onPress={() => handleLocateDefect(param)}
                  accessibilityLabel={`Show AI marks for ${param.name}`}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 4,
                    borderRadius: 6,
                    borderWidth: 1,
                    borderColor: status !== 'pass' ? '#FECDD3' : colors.border,
                    backgroundColor: status !== 'pass' ? '#FFF1F2' : colors.card,
                  }}
                >
                  <Crosshair size={11} color={status !== 'pass' ? '#F43F5E' : colors.textSecondary} />
                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: status !== 'pass' ? '#BE123C' : colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                    Show Marks
                  </Text>
                </TouchableOpacity>
              </View>
            )}

            {reviewed && reviewedMeta && (
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
                <GraduationCap size={12} color={colors.primary} style={{ marginTop: 1 }} />
                <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: colors.text, flex: 1 }}>
                  <Text style={{ fontFamily: 'Urbanist-Bold' }}>Checker: </Text>
                  {param.reviewer_verdict === 'correct' ? 'AI was right' : `should be ${reviewedMeta.label}`}
                  {param.reviewer_note ? ` · ${param.reviewer_note}` : ''}
                </Text>
              </View>
            )}

            {canReview && !param.system && !isEditing && (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <TouchableOpacity
                  disabled={isSaving}
                  onPress={() => submit(param, 'correct', null, '')}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 6, borderWidth: 1, borderColor: '#A7F3D0', backgroundColor: '#ECFDF5', opacity: isSaving ? 0.5 : 1 }}
                >
                  {isSaving ? <ActivityIndicator size="small" color="#047857" /> : <ThumbsUp size={11} color="#047857" />}
                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#047857', textTransform: 'uppercase', letterSpacing: 0.5 }}>AI is right</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={isSaving}
                  onPress={() => {
                    setOpenEditor(editorKey);
                    setDraftStatus(null);
                    setDraftNote(param.reviewer_note || '');
                  }}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 5, borderRadius: 6, borderWidth: 1, borderColor: '#FECDD3', backgroundColor: '#FFF1F2', opacity: isSaving ? 0.5 : 1 }}
                >
                  <ThumbsDown size={11} color="#BE123C" />
                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#BE123C', textTransform: 'uppercase', letterSpacing: 0.5 }}>AI is wrong</Text>
                </TouchableOpacity>
              </View>
            )}

            {canReview && isEditing && (
              <View style={{ padding: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, gap: 8 }}>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5 }}>
                  This should be classified as
                </Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                  {CORRECTION_OPTIONS.filter((o) => o.value !== status).map((o) => {
                    const active = draftStatus === o.value;
                    return (
                      <TouchableOpacity
                        key={o.value}
                        onPress={() => setDraftStatus(o.value)}
                        style={{ paddingHorizontal: 8, paddingVertical: 5, borderRadius: 6, borderWidth: 1, borderColor: active ? colors.primaryFill : colors.border, backgroundColor: active ? colors.primaryFill : colors.surface }}
                      >
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: active ? '#FFFFFF' : colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5 }}>{o.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
                <TextInput
                  value={draftNote}
                  onChangeText={(t) => setDraftNote(t.slice(0, 500))}
                  multiline
                  placeholder='Tell the AI how to judge this next time, e.g. "Water marks on the tap count as Fail"'
                  placeholderTextColor={colors.textTertiary}
                  style={{ minHeight: 56, borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.text, backgroundColor: colors.surface, textAlignVertical: 'top' }}
                />
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <TouchableOpacity
                    disabled={!draftStatus || isSaving}
                    onPress={() => submit(param, 'incorrect', draftStatus, draftNote)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8, backgroundColor: colors.primaryFill, opacity: !draftStatus || isSaving ? 0.45 : 1 }}
                  >
                    {isSaving ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Check size={11} color="#FFFFFF" />}
                    <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#FFFFFF', textTransform: 'uppercase', letterSpacing: 0.5 }}>Save correction</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => {
                      setOpenEditor(null);
                      setDraftStatus(null);
                      setDraftNote('');
                    }}
                    style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 8 }}
                  >
                    <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.5 }}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        );
      })}

      <DefectMarksSheet
        visible={!!marksUrl}
        imageUrl={marksUrl}
        title={marksTitle}
        boxes={marksBoxes}
        isLoading={marksLoading}
        activeLabel={marksLabel}
        onClose={() => {
          setMarksUrl(null);
          setMarksBoxes([]);
          setMarksLoading(false);
          setMarksLabel(undefined);
        }}
      />
    </View>
  );
}
