/**
 * Raise an HR ticket in the Ops design. Owner, 2026-11-19: Figma 10_26 (category + "stay anonymous" toggle,
 * "only HR can see this") is not how it works. Flow and rules are app/hr/create.tsx (web TicketCreateModal):
 *   - 4 request types, each with its routing note (grievance → reporting manager / HOD first, then HR;
 *     HR query → HR; confidential → directors only; anonymous → identity hidden);
 *   - categories filtered by type, auto-selected when only one fits;
 *   - subject + description required; attachments optional (anonymous types upload without names);
 *   - no priority picker (server stores medium).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, TextInput, Pressable, ActivityIndicator, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useQueryClient } from '@tanstack/react-query';
import { X, Users, CircleHelp, Lock, EyeOff, Tag, ChevronDown, Check, Info } from 'lucide-react-native';
import { useServerQuery } from '@/hooks/useServerQuery';
import { hrService, hrErrorMessage, HR_TYPE_META, type HRCategory, type HRTicketType } from '@/services/hrService';
import { useHrAttachments, HRAttachmentButtons, HRAttachmentList } from '@/components/hr/HRAttachments';
import { OpsSheet } from '@/components/ops/Sheets';
import { OC, OF, TINT, TintName, shadowCard } from '@/components/ops/theme';
import { toast } from '@/lib/toast';
import { useHrOrg } from '@/components/ops/hrDesk';

const TYPES: HRTicketType[] = ['grievance', 'hr_query', 'confidential_feedback', 'anonymous_feedback'];
const TYPE_LOOK: Record<HRTicketType, { Icon: any; tint: TintName }> = {
  grievance: { Icon: Users, tint: 'orange' },
  hr_query: { Icon: CircleHelp, tint: 'blue' },
  confidential_feedback: { Icon: Lock, tint: 'purple' },
  anonymous_feedback: { Icon: EyeOff, tint: 'slate' },
};
const EMPTY: HRCategory[] = [];

/** Web TicketCreateModal "Ticket Type Guide (i)" cards. SLA wording kept generic: TATs come from HR's escalation config. */
const GUIDE: Record<HRTicketType, { tagline: string; badge: string; points: string[] }> = {
  grievance: {
    tagline: 'Workplace issues, peer conflict, policy dissatisfaction',
    badge: 'Level 1 Manager',
    points: [
      'Routing: assigned to your Reporting Manager / HOD (Level 1).',
      'Resolution TAT: if it is not resolved in time it escalates to HR (Level 2) automatically.',
      'When to choose: workplace conduct, team conflicts, work conditions or managerial decisions.',
    ],
  },
  hr_query: {
    tagline: 'Payroll, leaves, benefits, letters, policies',
    badge: 'HR Operations',
    points: [
      'Routing: goes straight to the HR Operations department (Level 1).',
      'Scope: salary slips, attendance regularisation, leave quotas, PF/ESIC, health insurance, experience letters.',
      'When to choose: standard questions and routine administrative requests.',
    ],
  },
  confidential_feedback: {
    tagline: 'Sensitive ethics, leadership or whistleblowing',
    badge: 'Directors only',
    points: [
      'Confidentiality: your identity is recorded but visible only to authorised company Directors.',
      'No manager access: Reporting Managers, HODs and regular HR staff cannot see this ticket.',
      'When to choose: serious ethical concerns, whistleblowing, harassment, or issues involving department leadership.',
    ],
  },
  anonymous_feedback: {
    tagline: 'Identity fully masked',
    badge: 'Masked identity',
    points: [
      'Anonymity: your name, email, employee code and department are masked in the ticket.',
      'Two-way: you can still reply and get updates without revealing who you are.',
      'When to choose: honest suggestions, culture feedback or sensitive observations.',
    ],
  },
};

const label = (c: HRCategory) => (c.sub_category_name ? `${c.category_name} — ${c.sub_category_name}` : c.category_name);
function categoriesFor(type: HRTicketType, all: HRCategory[]) {
  return all.filter((c) => {
    if (type === 'confidential_feedback') return c.ticket_type === 'confidential_feedback' || Boolean(c.is_confidential);
    if (type === 'anonymous_feedback') return c.ticket_type === 'anonymous_feedback' || Boolean(c.is_anonymous);
    return c.ticket_type === type;
  });
}

export default function OpsRaiseHrTicket() {
  useHrOrg();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [type, setType] = useState<HRTicketType>('grievance');
  const [picked, setPicked] = useState('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [touched, setTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [catsOpen, setCatsOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const savingRef = useRef(false);
  const mounted = useRef(true);
  useEffect(() => () => void (mounted.current = false), []);

  const { data: categories = EMPTY, isLoading, error, refetch: refetchCats, isFetching: catsFetching } = useServerQuery(['hr', 'categories'], () => hrService.getCategories());
  const matched = useMemo(() => categoriesFor(type, categories), [type, categories]);
  const categoryId = matched.length === 1 ? matched[0].id : matched.some((c) => c.id === picked) ? picked : '';
  const selected = matched.find((c) => c.id === categoryId) || null;

  // Anonymous uploads for the anonymous type and any anonymous-flagged category (the server rejects named ones).
  const anonymousUpload = type === 'anonymous_feedback' || Boolean(selected?.is_anonymous);
  const att = useHrAttachments(anonymousUpload);
  const prevAnon = useRef(anonymousUpload);
  useEffect(() => {
    if (prevAnon.current === anonymousUpload) return;
    prevAnon.current = anonymousUpload;
    if (att.items.length) att.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anonymousUpload]);

  const pickType = (t: HRTicketType) => {
    if (t !== type && att.items.length) att.reset();
    setType(t);
    setPicked('');
  };

  const errors = { category: !categoryId, subject: !subject.trim(), description: !description.trim() };
  const valid = !errors.category && !errors.subject && !errors.description;

  const submit = async () => {
    if (savingRef.current) return;
    setTouched(true);
    if (!valid) return toast.warning('Please complete the required fields');
    if (att.uploading) return toast.info('Please wait for the attachments to finish uploading');
    savingRef.current = true;
    setSaving(true);
    try {
      const ticket = await hrService.createTicket({ ticket_type: type, category_id: categoryId, subject: subject.trim(), description: description.trim(), attachment_urls: att.urls });
      qc.invalidateQueries({ queryKey: ['hr', 'tickets'] });
      toast.success('Ticket raised', ticket?.ticket_number ? `#${ticket.ticket_number}` : undefined);
      if (!mounted.current) return;
      if (ticket?.id) router.replace(`/ops/hr/${ticket.id}` as any);
      else router.back();
    } catch (e) {
      toast.error(hrErrorMessage(e, 'Could not raise the ticket.'));
    } finally {
      savingRef.current = false;
      if (mounted.current) setSaving(false);
    }
  };

  const look = TYPE_LOOK[type];

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <LinearGradient colors={[OC.bgTop, OC.bg]} style={StyleSheet.absoluteFill} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: 24, gap: 16 }} keyboardShouldPersistTaps="handled">
          <View style={s.head}>
            <Pressable onPress={() => router.back()} style={s.round} accessibilityLabel="Close">
              <X size={20} color={OC.text} />
            </Pressable>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={s.title}>New HR request</Text>
              <Text style={s.subtitle} numberOfLines={1}>Grievance, HR query, confidential or anonymous</Text>
            </View>
          </View>

          <View>
            <View style={s.labelRow}>
              <Text style={[s.label, { marginBottom: 0 }]}>Request type</Text>
              <Pressable onPress={() => setGuideOpen(true)} style={s.guideBtn} accessibilityLabel="Open the ticket type guide">
                <Info size={13} color={OC.primaryDark} />
                <Text style={s.guideBtnText}>Type guide</Text>
              </Pressable>
            </View>
            <View style={s.grid}>
              {TYPES.map((t) => {
                const on = t === type;
                const L = TYPE_LOOK[t];
                return (
                  <Pressable key={t} onPress={() => pickType(t)} style={[s.tile, on && { borderColor: OC.navy, borderWidth: 2 }]} accessibilityRole="radio" accessibilityState={{ selected: on }}>
                    <View style={[s.tileIcon, { backgroundColor: TINT[L.tint].bg }]}>
                      <L.Icon size={18} color={TINT[L.tint].fg} />
                    </View>
                    <Text style={s.tileTitle} numberOfLines={2}>
                      {HR_TYPE_META[t].label}
                    </Text>
                    <Text style={s.tileSub} numberOfLines={1}>
                      {HR_TYPE_META[t].sub}
                    </Text>
                    {on ? (
                      <View style={s.tick}>
                        <Check size={12} color="#fff" />
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={[s.note, { backgroundColor: TINT[look.tint].bg }]}>
            <Info size={16} color={TINT[look.tint].fg} style={{ marginTop: 1 }} />
            <Text style={[s.noteText, { color: TINT[look.tint].fg }]}>{HR_TYPE_META[type].note}</Text>
          </View>

          <View>
            <View style={s.labelRow}>
              <Text style={[s.label, { marginBottom: 0 }]}>Category *</Text>
              {matched.length ? <Text style={s.labelHint}>{matched.length === 1 ? 'Default category' : `${matched.length} options`}</Text> : null}
            </View>
            {isLoading && !categories.length ? (
              <ActivityIndicator color={OC.primary} />
            ) : error && !categories.length ? (
              <Pressable onPress={() => refetchCats()} disabled={catsFetching} style={[s.field, { justifyContent: 'center' }]} accessibilityRole="button">
                {catsFetching ? <ActivityIndicator color={OC.primary} /> : <Text style={[s.fieldText, { flex: 0, color: OC.primaryDark }]}>Could not load categories — tap to retry</Text>}
              </Pressable>
            ) : matched.length === 0 ? (
              <Text style={s.hint}>No categories are set up for this type yet. Please ask HR to add one.</Text>
            ) : (
              <Pressable onPress={matched.length > 1 ? () => setCatsOpen(true) : undefined} style={[s.field, touched && errors.category && s.fieldErr]}>
                <Tag size={16} color={OC.textMuted} />
                <Text style={[s.fieldText, !selected && { color: OC.textSoft }]} numberOfLines={1}>
                  {selected ? label(selected) : 'Select a category'}
                </Text>
                {matched.length > 1 ? (
                  <ChevronDown size={16} color={OC.textMuted} />
                ) : (
                  <View style={s.selectedTag}>
                    <Text style={s.selectedTagText}>Selected</Text>
                  </View>
                )}
              </Pressable>
            )}
          </View>

          <View>
            <Text style={s.label}>Subject *</Text>
            <TextInput value={subject} onChangeText={setSubject} placeholder="Brief title of concern or query" placeholderTextColor={OC.textSoft} maxLength={200} style={[s.input, touched && errors.subject && s.fieldErr]} />
          </View>

          <View>
            <Text style={s.label}>Detailed description *</Text>
            <TextInput
              value={description}
              onChangeText={setDescription}
              placeholder="Full details, background, or what you need"
              placeholderTextColor={OC.textSoft}
              multiline
              maxLength={5000}
              textAlignVertical="top"
              style={[s.input, { minHeight: 130 }, touched && errors.description && s.fieldErr]}
            />
          </View>

          <View style={[s.card, { gap: 10 }]}>
            <Text style={[s.label, { marginBottom: 0 }]}>Attach documents / screenshots</Text>
            {type === 'anonymous_feedback' ? (
              <Text style={s.hint}>Files are stored under a random name. Photos and documents can still contain identifying details, so check them first.</Text>
            ) : null}
            <HRAttachmentButtons att={att} />
            <HRAttachmentList att={att} />
          </View>
        </ScrollView>

        <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
          <Pressable onPress={submit} disabled={saving || att.uploading} style={[s.primary, (saving || att.uploading) && { opacity: 0.55 }]}>
            {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>{att.uploading ? 'Uploading…' : 'Submit request'}</Text>}
          </Pressable>
        </View>
      </KeyboardAvoidingView>

      <OpsSheet visible={guideOpen} onClose={() => setGuideOpen(false)} title="Understanding request types">
        <ScrollView contentContainerStyle={{ gap: 10, paddingBottom: 8 }}>
          {TYPES.map((t) => {
            const L = TYPE_LOOK[t];
            const on = t === type;
            return (
              <Pressable
                key={t}
                onPress={() => {
                  pickType(t);
                  setGuideOpen(false);
                }}
                style={[s.guideCard, on && { borderColor: TINT[L.tint].fg, backgroundColor: TINT[L.tint].bg }]}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <View style={[s.tileIcon, { backgroundColor: TINT[L.tint].bg, marginBottom: 0 }]}>
                    <L.Icon size={17} color={TINT[L.tint].fg} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.tileTitle}>
                      {HR_TYPE_META[t].label}
                      {on ? <Text style={{ color: TINT[L.tint].fg }}> (selected)</Text> : null}
                    </Text>
                    <Text style={s.tileSub}>{GUIDE[t].tagline}</Text>
                  </View>
                  <View style={[s.selectedTag, { backgroundColor: '#fff' }]}>
                    <Text style={[s.selectedTagText, { color: TINT[L.tint].fg }]}>{GUIDE[t].badge}</Text>
                  </View>
                </View>
                <View style={{ gap: 4, marginTop: 10 }}>
                  {GUIDE[t].points.map((pt) => (
                    <Text key={pt} style={s.guidePoint}>
                      • {pt}
                    </Text>
                  ))}
                </View>
              </Pressable>
            );
          })}
        </ScrollView>
      </OpsSheet>

      <OpsSheet visible={catsOpen} onClose={() => setCatsOpen(false)} title="Choose a category">
        <ScrollView contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
          {matched.map((c) => {
            const on = c.id === categoryId;
            return (
              <Pressable
                key={c.id}
                onPress={() => {
                  setPicked(c.id);
                  setCatsOpen(false);
                }}
                style={[s.catRow, on && { borderColor: OC.primary, backgroundColor: '#F4F7F8' }]}
              >
                <Text style={[s.fieldText, { flex: 1 }]}>{label(c)}</Text>
                {on ? <Check size={18} color={OC.primaryDark} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </OpsSheet>
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center' },
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  title: { fontFamily: OF.display, fontSize: 22, color: OC.text, lineHeight: 27 },
  subtitle: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  label: { fontFamily: OF.display, fontSize: 14, color: OC.text, marginBottom: 10 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 },
  labelHint: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft },
  guideBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: '#E6EEF0' },
  guideBtnText: { fontFamily: OF.display, fontSize: 12, color: OC.primaryDark },
  selectedTag: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 3, backgroundColor: '#E6EEF0' },
  selectedTagText: { fontFamily: OF.display, fontSize: 11, color: OC.primaryDark },
  guideCard: { borderRadius: 18, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff', padding: 14 },
  guidePoint: { fontFamily: OF.body, fontSize: 12, lineHeight: 17, color: OC.textMuted },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '48.4%', backgroundColor: '#fff', borderRadius: 18, borderWidth: 1, borderColor: OC.hairline, padding: 14, minHeight: 112, ...shadowCard },
  tileIcon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', marginBottom: 10 },
  tileTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  tileSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  tick: { position: 'absolute', top: 10, right: 10, width: 20, height: 20, borderRadius: 10, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  note: { flexDirection: 'row', gap: 10, borderRadius: 16, padding: 14 },
  noteText: { flex: 1, fontFamily: OF.body, fontSize: 13, lineHeight: 18 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 50, borderRadius: 16, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff', paddingHorizontal: 14 },
  fieldText: { flex: 1, fontFamily: OF.body, fontSize: 14, color: OC.text },
  fieldErr: { borderColor: OC.error },
  input: { borderRadius: 16, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff', paddingHorizontal: 14, paddingVertical: 13, fontFamily: OF.body, fontSize: 15, color: OC.text },
  hint: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  card: { backgroundColor: '#fff', borderRadius: 22, padding: 14, ...shadowCard },
  catRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 14, borderWidth: 1, borderColor: OC.border, padding: 14, backgroundColor: '#fff' },
  footer: { paddingHorizontal: 20, paddingTop: 10, backgroundColor: 'rgba(243,246,247,0.96)', borderTopWidth: 1, borderTopColor: OC.hairline },
  primary: { height: 54, borderRadius: 18, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
});
