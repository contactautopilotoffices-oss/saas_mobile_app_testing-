import React from 'react';
import { View, Text, TouchableOpacity, ActivityIndicator } from 'react-native';
import { RefreshCw, ShieldCheck, Sparkles } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import type { AIParameterScore } from '@/services/checklistService';

/**
 * AI cleanliness audit card for one checklist step.
 * - variant "runner": port of web SOPChecklistRunner "AI Cleanliness & Timestamp Audit Card"
 *   (pass / needs attention / fail, Retake shortcut when not passed, parameter chips).
 * - variant "detail": port of web SOPCompletionDetail "AI Cleanliness Score" row
 *   (80 / 50 colour bands, "Saved Audit", Evaluate Now, parameter breakdown).
 * Web's runner pass line is a fixed 70; here it is the property's ai_scoring_threshold (default 70).
 */

export function parseParamScores(raw: unknown): AIParameterScore[] {
  if (Array.isArray(raw)) return raw as AIParameterScore[];
  if (typeof raw === 'string') {
    try {
      const v = JSON.parse(raw);
      return Array.isArray(v) ? v : [];
    } catch {
      return [];
    }
  }
  return [];
}

const TONES = {
  pass: { bg: '#ECFDF5', border: '#A7F3D0', fg: '#047857', badge: '#10B981' },
  warn: { bg: '#FFFBEB', border: '#FDE68A', fg: '#B45309', badge: '#F59E0B' },
  fail: { bg: '#FFF1F2', border: '#FECDD3', fg: '#BE123C', badge: '#F43F5E' },
};

interface Props {
  variant: 'runner' | 'detail';
  score?: number | null;
  reason?: string | null;
  parameterScores?: unknown;
  referenceUsed?: 'cad' | 'uploaded' | string | null;
  isScoring?: boolean;
  /** Pass line for the runner card (property ai_scoring_threshold, default 70) */
  threshold?: number;
  onRetake?: () => void;
  /** Detail only: shown when AI is on and the step has no score yet */
  onEvaluateNow?: () => void;
  /** Detail only: replaces the read-only parameter list (web SOPAIParameterReview, 7708bdb2) */
  breakdown?: React.ReactNode;
}

export default function AIScoreCard({
  variant,
  score,
  reason,
  parameterScores,
  referenceUsed,
  isScoring,
  threshold = 70,
  onRetake,
  onEvaluateNow,
  breakdown,
}: Props) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const hasScore = typeof score === 'number';
  const params = parseParamScores(parameterScores);

  if (isScoring) {
    return (
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
        <ActivityIndicator size="small" color={colors.primary} />
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.text, textTransform: 'uppercase', letterSpacing: 0.8 }}>
            {variant === 'runner' ? 'AI verifying cleanliness & timestamp...' : 'AI analyzing cleanliness & parameters...'}
          </Text>
          {variant === 'runner' && (
            <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, marginTop: 2 }}>
              Checking clutter, surface hygiene, and live timestamp watermark
            </Text>
          )}
        </View>
      </View>
    );
  }

  if (!hasScore) {
    if (variant === 'detail' && onEvaluateNow) {
      return (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
            <Sparkles size={13} color={colors.primary} />
            <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.8 }}>
              Not evaluated by AI Vision yet
            </Text>
          </View>
          <TouchableOpacity
            onPress={onEvaluateNow}
            style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card }}
          >
            <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.text, textTransform: 'uppercase', letterSpacing: 0.8 }}>Evaluate Now</Text>
          </TouchableOpacity>
        </View>
      );
    }
    return null;
  }

  const s = score as number;

  if (variant === 'runner') {
    const isPass = s >= threshold;
    const isNeedsAttention = !isPass && s >= 40;
    const tone = isPass ? TONES.pass : isNeedsAttention ? TONES.warn : TONES.fail;
    const title = isPass
      ? 'Audit Passed · Cleanliness Verified'
      : isNeedsAttention
        ? 'Needs Attention · Minor Issues'
        : 'Action Required · Audit Failed';
    return (
      <View style={{ padding: 12, borderRadius: 14, borderWidth: 1, borderColor: tone.border, backgroundColor: tone.bg, gap: 10 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
          <View style={{ width: 34, height: 34, borderRadius: 10, backgroundColor: tone.badge, justifyContent: 'center', alignItems: 'center' }}>
            <Text style={{ color: '#FFF', fontSize: 13, fontFamily: 'Urbanist-Bold' }}>{s}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: tone.fg, textTransform: 'uppercase', letterSpacing: 0.6 }}>{title}</Text>
            <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: '#64748B', marginTop: 1 }}>
              {referenceUsed === 'cad' ? 'CAD Blueprint Match' : 'Reference Standard Match'} · Pass ≥ {threshold}
            </Text>
          </View>
          {!isPass && onRetake && (
            <TouchableOpacity
              onPress={onRetake}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: '#FECDD3', backgroundColor: '#FFFFFF' }}
            >
              <RefreshCw size={11} color="#E11D48" />
              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#E11D48', textTransform: 'uppercase', letterSpacing: 0.6 }}>Retake</Text>
            </TouchableOpacity>
          )}
        </View>
        {!!reason && (
          <View style={{ backgroundColor: 'rgba(255,255,255,0.85)', borderRadius: 10, padding: 10, borderWidth: 1, borderColor: 'rgba(148,163,184,0.3)' }}>
            <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: '#334155', lineHeight: 17 }}>{reason}</Text>
          </View>
        )}
        {params.length > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
            {params.map((p, idx) => {
              const pPass = p.status === 'pass';
              const pFail = p.status === 'fail';
              const c = pPass ? TONES.pass : pFail ? TONES.fail : { bg: '#F1F5F9', border: '#E2E8F0', fg: '#475569', badge: '#94A3B8' };
              return (
                <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, borderWidth: 1, borderColor: c.border, backgroundColor: c.bg }}>
                  <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: c.badge }} />
                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: c.fg }}>
                    {p.name}: {pPass ? 'OK' : pFail ? 'Issue' : 'N/A'}
                  </Text>
                </View>
              );
            })}
          </View>
        )}
      </View>
    );
  }

  // Detail variant (web SOPCompletionDetail colour bands: >= 80 green, >= 50 amber, else red)
  const tone = s >= 80 ? TONES.pass : s >= 50 ? TONES.warn : TONES.fail;
  return (
    <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12, borderWidth: 1, borderColor: tone.border, backgroundColor: tone.bg }}>
        <View style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: tone.badge, justifyContent: 'center', alignItems: 'center' }}>
          <Text style={{ color: '#FFF', fontSize: 12, fontFamily: 'Urbanist-Bold' }}>{s}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: tone.fg, textTransform: 'uppercase', letterSpacing: 0.8 }}>
            AI Cleanliness Score{referenceUsed === 'cad' ? ' · vs CAD' : referenceUsed === 'uploaded' ? ' · vs Reference' : ''}
          </Text>
          {!!reason && (
            <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: '#475569', marginTop: 2, lineHeight: 15 }}>{reason}</Text>
          )}
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, borderWidth: 1, borderColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
          <ShieldCheck size={11} color="#10B981" />
          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#64748B', textTransform: 'uppercase' }}>Saved Audit</Text>
        </View>
      </View>
      {breakdown ?? <AIParameterBreakdown params={params} />}
    </View>
  );
}

/** Web SOPCompletionDetail "Parameter Inspection Breakdown" (also used by the Vision Lab results). */
export function AIParameterBreakdown({ params }: { params: AIParameterScore[] }) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  if (!params.length) return null;
  return (
    <View style={{ borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, padding: 10, gap: 6 }}>
      <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase', letterSpacing: 0.8 }}>
        Parameter Inspection Breakdown ({params.length})
      </Text>
      {params.map((p, idx) => {
        const isPass = p.status === 'pass';
        const isFail = p.status === 'fail';
        const isNA = !p.is_assessable || p.status === 'unassessable';
        return (
          <View key={idx} style={{ padding: 8, borderRadius: 8, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: isPass ? '#10B981' : isFail ? '#F43F5E' : '#CBD5E1' }} />
              <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: colors.text, flexShrink: 1 }}>{p.name}</Text>
              <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: isPass ? '#D1FAE5' : isFail ? '#FFE4E6' : '#E2E8F0' }}>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: isPass ? '#065F46' : isFail ? '#9F1239' : '#475569', textTransform: 'uppercase' }}>
                  {isPass ? 'Pass' : isFail ? 'Needs Attention' : 'N/A · Not in frame'}
                </Text>
              </View>
              {!isNA && p.score !== null && p.score !== undefined && (
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary }}>{p.score}/100</Text>
              )}
            </View>
            {!!p.reason && <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: colors.textSecondary }}>{p.reason}</Text>}
          </View>
        );
      })}
    </View>
  );
}
