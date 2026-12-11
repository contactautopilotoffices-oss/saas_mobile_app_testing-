import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, TextInput, ActivityIndicator, Switch } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { AlertTriangle, Brain, Check, Eye, Gauge, GraduationCap, Info, Play, RefreshCw, Search, ShieldCheck, Sparkles, X } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';
import AppSheet from '@/components/ui/AppSheet';
import { ErrorState } from '@/components/ui/StateViews';
import { resolveStorageUrl } from '@/lib/storageUrl';
import {
  checklistService,
  type AIParamStatus,
  type LearnedRule,
  type LearningOverview,
  type LearningQueueItem,
} from '@/services/checklistService';

/**
 * Checklist AI Learning Loop console. Port of web SOPAiLearningLoop (web eb57a9c9):
 * overview tiles (human agreement, active rules, needs review, rules learned), learned rules with the
 * compiled standing prompt line, rule on/off, "Simulate with AI", and the 30-day review queue where a
 * checker marks the AI right or wrong (wrong = a new standing rule).
 * Data: GET/POST /api/checklist/ai-learning-loop (admins; this property only).
 *
 * Usage: <AILearningLoopPanel propertyId={propertyId} />
 */

const STATUS_BADGE: Record<string, { label: string; bg: string; fg: string }> = {
  pass: { label: 'PASS', bg: '#D1FAE5', fg: '#065F46' },
  needs_attention: { label: 'NEEDS ATTENTION', bg: '#FEF3C7', fg: '#92400E' },
  fail: { label: 'FAIL', bg: '#FFE4E6', fg: '#9F1239' },
  not_visible: { label: 'NOT VISIBLE', bg: '#F1F5F9', fg: '#334155' },
};

const CORRECT_OPTIONS: Array<{ value: AIParamStatus; label: string }> = [
  { value: 'pass', label: 'Pass' },
  { value: 'needs_attention', label: 'Needs Attention' },
  { value: 'fail', label: 'Fail' },
  { value: 'not_visible', label: 'Not visible' },
];

function StatusBadge({ status }: { status: string | null }) {
  const s = (status || '').toLowerCase();
  const meta = STATUS_BADGE[s] || { label: (status || 'UNKNOWN').toUpperCase(), bg: '#F1F5F9', fg: '#475569' };
  return (
    <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: meta.bg }}>
      <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: meta.fg }}>{meta.label}</Text>
    </View>
  );
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  if (isNaN(date.getTime())) return iso;
  const diffHours = Math.floor((Date.now() - date.getTime()) / (1000 * 60 * 60));
  if (diffHours < 1) return 'Just now';
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${Math.floor(diffHours / 24)}d ago`;
}

function queueThumb(item: LearningQueueItem): string | null {
  if (item.photo_url) return item.photo_url;
  const first = item.photos?.[0];
  if (!first) return null;
  return typeof first === 'string' ? first : first.url;
}

export default function AILearningLoopPanel({ propertyId }: { propertyId: string }) {
  const { theme } = useTheme();
  const colors = Colors[theme];

  const [tab, setTab] = useState<'rules' | 'queue'>('rules');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<unknown>(null);
  const [overview, setOverview] = useState<LearningOverview | null>(null);
  const [rules, setRules] = useState<LearnedRule[]>([]);
  const [queue, setQueue] = useState<LearningQueueItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [togglingRuleId, setTogglingRuleId] = useState<string | null>(null);

  const [simulatingRule, setSimulatingRule] = useState<LearnedRule | null>(null);
  const [simLoading, setSimLoading] = useState(false);
  const [simResult, setSimResult] = useState<any>(null);

  const [judgingItemId, setJudgingItemId] = useState<string | null>(null);
  const [judgingParamName, setJudgingParamName] = useState('');
  const [judgingCorrectedStatus, setJudgingCorrectedStatus] = useState<AIParamStatus>('pass');
  const [judgingGuidance, setJudgingGuidance] = useState('');
  const [judgingBusy, setJudgingBusy] = useState(false);
  const busyRef = useRef(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await checklistService.getLearningLoop(propertyId);
      setOverview(data.overview);
      setRules(data.rules || []);
      setQueue(data.queue || []);
    } catch (err) {
      setError(err);
    } finally {
      setLoading(false);
    }
  }, [propertyId]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleToggleRule = async (rule: LearnedRule) => {
    setTogglingRuleId(rule.id);
    const nextState = !rule.is_active;
    try {
      await checklistService.learningLoopAction({ action: 'toggle_rule', ruleId: rule.id, isActive: nextState });
      haptics.select();
      setRules((prev) => prev.map((r) => (r.id === rule.id ? { ...r, is_active: nextState } : r)));
      setOverview((prev) =>
        prev ? { ...prev, active_rules: nextState ? prev.active_rules + 1 : Math.max(0, prev.active_rules - 1) } : prev,
      );
    } catch (err) {
      toast.fromError(err, "Couldn't update the rule.");
    } finally {
      setTogglingRuleId(null);
    }
  };

  const handleRunSimulation = async (rule: LearnedRule) => {
    setSimulatingRule(rule);
    setSimLoading(true);
    setSimResult(null);
    try {
      const data = await checklistService.learningLoopAction({
        action: 'simulate',
        ruleId: rule.id,
        stepTitle: rule.step_title,
        parameterName: rule.parameter_name,
        aiStatus: rule.ai_status,
        correctedStatus: rule.corrected_status || 'pass',
        guidance: rule.guidance || '',
      });
      setSimResult(data);
    } catch (err: any) {
      setSimResult({ error: "The simulation couldn't run. Please try again." });
    } finally {
      setSimLoading(false);
    }
  };

  const judge = async (payload: Record<string, unknown>) => {
    if (busyRef.current) return false;
    busyRef.current = true;
    setJudgingBusy(true);
    try {
      await checklistService.learningLoopAction({ action: 'judge', ...payload });
      return true;
    } catch (err) {
      toast.fromError(err, "Couldn't save the verdict.");
      return false;
    } finally {
      busyRef.current = false;
      setJudgingBusy(false);
    }
  };

  const handleJudgeQueueItem = async (item: LearningQueueItem, verdict: 'right' | 'wrong') => {
    if (verdict === 'wrong') {
      setJudgingItemId(item.id);
      const firstParam = item.ai_parameter_scores.find((p) => p.status !== 'pass') || item.ai_parameter_scores[0];
      setJudgingParamName(firstParam?.name || '');
      setJudgingCorrectedStatus('pass');
      setJudgingGuidance('');
      return;
    }
    // Quick "AI was right" (web: first parameter of the step)
    const paramName = item.ai_parameter_scores[0]?.name || 'Inspection Quality';
    const ok = await judge({ completionId: item.completion_id, completionItemId: item.id, parameterName: paramName, verdict: 'correct' });
    if (ok) {
      toast.success('Marked AI as correct');
      fetchData();
    }
  };

  const handleSaveCorrection = async (item: LearningQueueItem) => {
    if (!judgingParamName) return;
    const ok = await judge({
      completionId: item.completion_id,
      completionItemId: item.id,
      parameterName: judgingParamName,
      verdict: 'incorrect',
      correctedStatus: judgingCorrectedStatus,
      guidance: judgingGuidance,
    });
    if (ok) {
      toast.success('Correction saved', 'The AI will use it next time.');
      setJudgingItemId(null);
      fetchData();
    }
  };

  const q = searchQuery.toLowerCase();
  const filteredRules = rules.filter(
    (r) =>
      !q ||
      r.parameter_name.toLowerCase().includes(q) ||
      r.step_title.toLowerCase().includes(q) ||
      r.property_name.toLowerCase().includes(q) ||
      (r.guidance || '').toLowerCase().includes(q),
  );

  const card = { borderRadius: 16, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, padding: 14 } as const;
  const tileStyle = { flexBasis: '47%' as const, flexGrow: 1, borderRadius: 14, borderWidth: 1, padding: 12, gap: 4 };

  return (
    <View style={{ gap: 14 }}>
      {/* Header */}
      <View style={[card, { gap: 12 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
          <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: '#7C3AED', justifyContent: 'center', alignItems: 'center' }}>
            <Brain size={20} color="#FFFFFF" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 16, fontFamily: 'Urbanist-Bold', color: colors.text }}>Checklist AI Learning Loop</Text>
            <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, marginTop: 4, lineHeight: 17 }}>
              When a checker marks an AI verdict right or wrong, or adds a note, it becomes a standing rule. The vision model follows these rules on every future photo audit.
            </Text>
          </View>
          <TouchableOpacity onPress={fetchData} disabled={loading} accessibilityLabel="Refresh learning memory" hitSlop={8} style={{ padding: 6 }}>
            {loading ? <ActivityIndicator size="small" color={colors.textSecondary} /> : <RefreshCw size={16} color={colors.textSecondary} />}
          </TouchableOpacity>
        </View>

        {overview && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <View style={[tileStyle, { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#065F46', textTransform: 'uppercase' }}>Human Agreement</Text>
                <Gauge size={14} color="#059669" />
              </View>
              <Text style={{ fontSize: 22, fontFamily: 'Urbanist-Bold', color: '#022C22' }}>{overview.agreement_rate}%</Text>
              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: '#047857' }}>
                {overview.judged_right} confirmed / {overview.judged_right + overview.judged_wrong} checks
              </Text>
            </View>
            <View style={[tileStyle, { backgroundColor: '#F5F3FF', borderColor: '#DDD6FE' }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#4C1D95', textTransform: 'uppercase' }}>Active Rules</Text>
                <Sparkles size={14} color="#7C3AED" />
              </View>
              <Text style={{ fontSize: 22, fontFamily: 'Urbanist-Bold', color: '#2E1065' }}>{overview.active_rules}</Text>
              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: '#6D28D9' }}>Added to vision prompts</Text>
            </View>
            <View style={[tileStyle, { backgroundColor: '#FFFBEB', borderColor: '#FDE68A' }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#78350F', textTransform: 'uppercase' }}>Needs Review</Text>
                <AlertTriangle size={14} color="#D97706" />
              </View>
              <Text style={{ fontSize: 22, fontFamily: 'Urbanist-Bold', color: '#451A03' }}>{overview.pending_queue_count}</Text>
              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: '#B45309' }}>Score below 75 or unverified</Text>
            </View>
            <View style={[tileStyle, { backgroundColor: '#EFF6FF', borderColor: '#BFDBFE' }]}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#1E3A8A', textTransform: 'uppercase' }}>Rules Learned</Text>
                <GraduationCap size={14} color="#2563EB" />
              </View>
              <Text style={{ fontSize: 22, fontFamily: 'Urbanist-Bold', color: '#172554' }}>{overview.total_rules}</Text>
              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: '#1D4ED8' }}>Corrections for this property</Text>
            </View>
          </View>
        )}
      </View>

      {/* Tabs */}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {(['rules', 'queue'] as const).map((t) => {
          const active = tab === t;
          const count = t === 'rules' ? rules.length : overview?.pending_queue_count || 0;
          return (
            <TouchableOpacity
              key={t}
              onPress={() => {
                haptics.select();
                setTab(t);
              }}
              style={{ flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderColor: active ? '#7C3AED' : colors.border, backgroundColor: active ? '#7C3AED' : colors.card }}
            >
              {t === 'rules' ? <Sparkles size={13} color={active ? '#FFFFFF' : colors.textSecondary} /> : <Eye size={13} color={active ? '#FFFFFF' : colors.textSecondary} />}
              <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: active ? '#FFFFFF' : colors.text, textTransform: 'uppercase' }}>
                {t === 'rules' ? 'Learned Rules' : 'Review Queue'}
              </Text>
              {count > 0 && (
                <View style={{ paddingHorizontal: 6, borderRadius: 999, backgroundColor: active ? 'rgba(255,255,255,0.25)' : '#FEF3C7' }}>
                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: active ? '#FFFFFF' : '#92400E' }}>{count}</Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </View>

      {tab === 'rules' && (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, backgroundColor: colors.card }}>
          <Search size={14} color={colors.textTertiary} />
          <TextInput
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder="Filter rules, parameters, notes..."
            placeholderTextColor={colors.textTertiary}
            style={{ flex: 1, paddingVertical: 10, fontSize: 13, fontFamily: 'Urbanist-Medium', color: colors.text }}
          />
        </View>
      )}

      {loading && !overview ? (
        <View style={[card, { alignItems: 'center', paddingVertical: 36, gap: 8 }]}>
          <ActivityIndicator color="#7C3AED" />
          <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: colors.textSecondary }}>Loading AI Learning Loop...</Text>
        </View>
      ) : error && !overview ? (
        <ErrorState error={error} onRetry={fetchData} />
      ) : tab === 'rules' ? (
        filteredRules.length === 0 ? (
          <View style={[card, { alignItems: 'center', paddingVertical: 32, gap: 6 }]}>
            <ShieldCheck size={32} color="#10B981" />
            <Text style={{ fontSize: 14, fontFamily: 'Urbanist-Bold', color: colors.text }}>No learned rules yet</Text>
            <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, textAlign: 'center' }}>
              When checkers correct AI verdicts or add notes, they appear here as standing rules.
            </Text>
          </View>
        ) : (
          filteredRules.map((rule) => (
            <View key={rule.id} style={[card, { gap: 10, opacity: rule.is_active ? 1 : 0.6 }]}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                <View style={{ flex: 1, gap: 4 }}>
                  <Text style={{ fontSize: 14, fontFamily: 'Urbanist-Bold', color: colors.text }}>{rule.parameter_name}</Text>
                  <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: '#6D28D9' }}>Step: {rule.step_title}</Text>
                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: colors.textTertiary }}>
                    By {rule.author} · {formatRelativeTime(rule.created_at)}
                  </Text>
                </View>
                <Switch
                  value={rule.is_active}
                  disabled={togglingRuleId === rule.id}
                  onValueChange={() => handleToggleRule(rule)}
                  trackColor={{ true: '#7C3AED', false: colors.border }}
                  accessibilityLabel={rule.is_active ? 'Turn rule off' : 'Turn rule on'}
                />
              </View>

              <View style={{ padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 6 }}>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, textTransform: 'uppercase' }}>What the checker added</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: colors.textTertiary }}>AI:</Text>
                  <StatusBadge status={rule.ai_status} />
                  <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: colors.textTertiary }}>→</Text>
                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: colors.textTertiary }}>Human:</Text>
                  <StatusBadge status={rule.corrected_status || (rule.verdict === 'correct' ? rule.ai_status : 'pass')} />
                </View>
                {rule.guidance ? (
                  <Text style={{ fontSize: 12, fontFamily: 'Urbanist-SemiBold', color: colors.text, fontStyle: 'italic' }}>“{rule.guidance}”</Text>
                ) : (
                  <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: colors.textTertiary, fontStyle: 'italic' }}>
                    Confirmed the verdict with no written note.
                  </Text>
                )}
              </View>

              <View style={{ padding: 10, borderRadius: 12, backgroundColor: '#1D4E56', gap: 4 }}>
                <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#C4B5FD' }}>Standing rule added to the vision prompt</Text>
                <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: '#6EE7B7', lineHeight: 16 }}>{rule.compiled_prompt_rule}</Text>
              </View>

              <TouchableOpacity
                onPress={() => handleRunSimulation(rule)}
                style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 9, borderRadius: 10, backgroundColor: '#7C3AED' }}
              >
                <Play size={11} color="#FFFFFF" fill="#FFFFFF" />
                <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: '#FFFFFF', textTransform: 'uppercase' }}>Simulate with AI</Text>
              </TouchableOpacity>
            </View>
          ))
        )
      ) : (
        <View style={{ gap: 12 }}>
          <View style={{ flexDirection: 'row', gap: 8, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: '#FDE68A', backgroundColor: '#FFFBEB' }}>
            <Info size={15} color="#B45309" style={{ marginTop: 1 }} />
            <Text style={{ flex: 1, fontSize: 12, fontFamily: 'Urbanist-Medium', color: '#78350F', lineHeight: 17 }}>
              Steps from the last 30 days where the AI was unsure (score below 75 or parameters it could not see). Mark each right or wrong; wrong teaches the AI a standing rule.
            </Text>
          </View>

          {queue.length === 0 ? (
            <View style={[card, { alignItems: 'center', paddingVertical: 32, gap: 6 }]}>
              <ShieldCheck size={32} color="#10B981" />
              <Text style={{ fontSize: 14, fontFamily: 'Urbanist-Bold', color: colors.text }}>Queue is clear</Text>
              <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, textAlign: 'center' }}>
                No checklist steps need a human review right now.
              </Text>
            </View>
          ) : (
            queue.map((item) => {
              const thumb = queueThumb(item);
              const isJudging = judgingItemId === item.id;
              return (
                <View key={item.id} style={[card, { gap: 10 }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 14, fontFamily: 'Urbanist-Bold', color: colors.text }}>{item.step_title}</Text>
                      <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, marginTop: 2 }}>
                        {item.template_title} · {formatRelativeTime(item.checked_at)}
                      </Text>
                    </View>
                    {item.is_judged && (
                      <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999, backgroundColor: '#D1FAE5' }}>
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#065F46' }}>JUDGED</Text>
                      </View>
                    )}
                  </View>

                  <View style={{ flexDirection: 'row', gap: 10 }}>
                    {thumb ? (
                      <ExpoImage
                        source={{ uri: resolveStorageUrl(thumb) }}
                        style={{ width: 88, height: 88, borderRadius: 12, backgroundColor: colors.surface }}
                        contentFit="cover"
                        cachePolicy="memory-disk"
                        transition={150}
                      />
                    ) : (
                      <View style={{ width: 88, height: 88, borderRadius: 12, backgroundColor: colors.surface, justifyContent: 'center', alignItems: 'center' }}>
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textAlign: 'center' }}>No photo</Text>
                      </View>
                    )}
                    <View style={{ flex: 1, gap: 6 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary }}>AI SCORE</Text>
                        <View style={{ paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, backgroundColor: item.ai_cleanliness_score !== null && item.ai_cleanliness_score >= 75 ? '#D1FAE5' : '#FEF3C7' }}>
                          <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: item.ai_cleanliness_score !== null && item.ai_cleanliness_score >= 75 ? '#064E3B' : '#78350F' }}>
                            {item.ai_cleanliness_score ?? 'N/A'}/100
                          </Text>
                        </View>
                        {!!item.ai_needs_review && (
                          <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4, backgroundColor: '#FFE4E6' }}>
                            <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#9F1239' }}>NEEDS REVIEW</Text>
                          </View>
                        )}
                      </View>
                      {!!item.ai_cleanliness_reason && (
                        <Text numberOfLines={4} style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.text, lineHeight: 16 }}>
                          {item.ai_cleanliness_reason}
                        </Text>
                      )}
                    </View>
                  </View>

                  {item.ai_parameter_scores.length > 0 && (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {item.ai_parameter_scores.map((p, i) => (
                        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
                          <Text style={{ fontSize: 11, fontFamily: 'Urbanist-SemiBold', color: colors.text }}>{p.name}:</Text>
                          <StatusBadge status={p.status || null} />
                        </View>
                      ))}
                    </View>
                  )}

                  {isJudging ? (
                    <View style={{ padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                        <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: colors.text, textTransform: 'uppercase' }}>Teach AI: what was wrong?</Text>
                        <TouchableOpacity onPress={() => setJudgingItemId(null)} hitSlop={8} accessibilityLabel="Cancel">
                          <X size={16} color={colors.textSecondary} />
                        </TouchableOpacity>
                      </View>
                      <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary }}>Parameter</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {item.ai_parameter_scores.map((p, i) => {
                          const active = judgingParamName === p.name;
                          return (
                            <TouchableOpacity
                              key={i}
                              onPress={() => setJudgingParamName(p.name)}
                              style={{ paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8, borderWidth: 1, borderColor: active ? '#7C3AED' : colors.border, backgroundColor: active ? '#7C3AED' : colors.card }}
                            >
                              <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: active ? '#FFFFFF' : colors.text }}>
                                {p.name} ({p.status || 'unknown'})
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                      <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary }}>Correct status</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {CORRECT_OPTIONS.map((o) => {
                          const active = judgingCorrectedStatus === o.value;
                          return (
                            <TouchableOpacity
                              key={o.value}
                              onPress={() => setJudgingCorrectedStatus(o.value)}
                              style={{ paddingHorizontal: 8, paddingVertical: 5, borderRadius: 8, borderWidth: 1, borderColor: active ? '#7C3AED' : colors.border, backgroundColor: active ? '#7C3AED' : colors.card }}
                            >
                              <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: active ? '#FFFFFF' : colors.text }}>{o.label}</Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                      <TextInput
                        value={judgingGuidance}
                        onChangeText={(t) => setJudgingGuidance(t.slice(0, 500))}
                        placeholder="Note for the AI, e.g. the sofa is visible in angle 2"
                        placeholderTextColor={colors.textTertiary}
                        style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 9, fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.text, backgroundColor: colors.card }}
                      />
                      <TouchableOpacity
                        onPress={() => handleSaveCorrection(item)}
                        disabled={judgingBusy || !judgingParamName}
                        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, borderRadius: 10, backgroundColor: '#7C3AED', opacity: judgingBusy || !judgingParamName ? 0.5 : 1 }}
                      >
                        {judgingBusy ? <ActivityIndicator size="small" color="#FFFFFF" /> : <GraduationCap size={13} color="#FFFFFF" />}
                        <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: '#FFFFFF', textTransform: 'uppercase' }}>Save & teach AI</Text>
                      </TouchableOpacity>
                    </View>
                  ) : (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.border }}>
                      <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, flex: 1 }}>Was the AI correct?</Text>
                      <TouchableOpacity
                        onPress={() => handleJudgeQueueItem(item, 'right')}
                        disabled={judgingBusy}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: '#A7F3D0', backgroundColor: '#ECFDF5', opacity: judgingBusy ? 0.5 : 1 }}
                      >
                        <Check size={13} color="#047857" />
                        <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: '#065F46' }}>Right</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        onPress={() => handleJudgeQueueItem(item, 'wrong')}
                        disabled={judgingBusy}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 7, borderRadius: 10, borderWidth: 1, borderColor: '#FECDD3', backgroundColor: '#FFF1F2', opacity: judgingBusy ? 0.5 : 1 }}
                      >
                        <X size={13} color="#BE123C" />
                        <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: '#9F1239' }}>Wrong</Text>
                      </TouchableOpacity>
                    </View>
                  )}
                </View>
              );
            })
          )}
        </View>
      )}

      {/* Live simulation (web "Live AI Vision Simulation & Proof") */}
      <AppSheet
        visible={!!simulatingRule}
        onClose={() => setSimulatingRule(null)}
        title="Simulate with AI"
        subtitle="How the model reads and applies this checker rule"
      >
        {simulatingRule && (
          <View style={{ gap: 12, paddingBottom: 8 }}>
            <View style={{ padding: 10, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 4 }}>
              <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: colors.text }}>Parameter: {simulatingRule.parameter_name}</Text>
              <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: colors.textSecondary }}>
                Checker correction: {simulatingRule.corrected_status || 'pass'}
                {simulatingRule.guidance ? ` · Note: "${simulatingRule.guidance}"` : ''}
              </Text>
            </View>
            {simLoading ? (
              <View style={{ alignItems: 'center', paddingVertical: 28, gap: 8 }}>
                <ActivityIndicator color="#7C3AED" />
                <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: colors.textSecondary }}>Asking the AI with the rule added...</Text>
              </View>
            ) : simResult?.error ? (
              <View style={{ padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#FECDD3', backgroundColor: '#FFF1F2' }}>
                <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: '#9F1239' }}>{simResult.error}</Text>
              </View>
            ) : simResult ? (
              <>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#A7F3D0', backgroundColor: '#ECFDF5' }}>
                  <ShieldCheck size={18} color="#059669" />
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: '#022C22' }}>Rule followed</Text>
                    <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: '#047857' }}>Model: {simResult.model_used}</Text>
                  </View>
                  <View style={{ paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: '#059669' }}>
                    <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: '#FFFFFF' }}>
                      {simResult.result?.score ?? 90}/100 ({String(simResult.result?.status ?? 'pass').toUpperCase()})
                    </Text>
                  </View>
                </View>
                {!!simResult.result?.reasoning && (
                  <View style={{ padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, gap: 4 }}>
                    <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#6D28D9', textTransform: 'uppercase' }}>AI explanation</Text>
                    <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.text, lineHeight: 17 }}>{simResult.result.reasoning}</Text>
                  </View>
                )}
                <View style={{ padding: 12, borderRadius: 12, backgroundColor: '#1D4E56', gap: 4 }}>
                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#94A3B8', textTransform: 'uppercase' }}>Rule added to the prompt</Text>
                  <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: '#6EE7B7', lineHeight: 16 }}>
                    {simResult.feedback_block || simulatingRule.compiled_prompt_rule}
                  </Text>
                </View>
              </>
            ) : null}
          </View>
        )}
      </AppSheet>
    </View>
  );
}
