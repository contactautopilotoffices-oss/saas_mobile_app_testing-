/**
 * Raise request, in the Ops design language (owner, 2026-11-19: "use the same UI as Ops Super Admin for
 * raise request, and make it as per the web app").
 *
 * Flow and rules are the web app's (saas_one TicketCreateModal) and the mobile port's
 * (components/tickets/TicketCreateModal), unchanged:
 *   - no category picker: the person describes the issue, the server's AI classifies it
 *     (a live preview comes from utils/ticketing/classifyTicket while typing);
 *   - property chooser when the caller can raise for several properties;
 *   - @mention of property staff tags (assigns) that person;
 *   - one before photo and one before video, uploaded after the ticket exists;
 *   - Internal switch unless the caller cannot create internal tickets (ticketAccess);
 *   - Mark Critical only for ops / org super admins (canMarkTicketCritical);
 *   - Fix grammar corrects wording; Voice records with expo-audio and is turned into text by the server.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { sounds } from '@/lib/sounds';
import { track as trackEvent } from '@/lib/analytics';
import { View, Text, TextInput, Pressable, ScrollView, Modal, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Image } from 'expo-image';
import type { AudioPlayer } from 'expo-audio';
import { requireOptionalNativeModule } from 'expo-modules-core';
import { X, ImagePlus, Sparkles, Mic, Square, EyeOff, TriangleAlert, AtSign, Brain, Check, Video, Building2, Search, ChevronDown, Send, CircleCheck } from 'lucide-react-native';
import Animated, { FadeIn, ZoomIn, withTiming, interpolateColor, ReduceMotion, useAnimatedStyle, useSharedValue, withSpring, type LayoutAnimation } from 'react-native-reanimated';
import { useAuth } from '@/context';
import { useRouter } from 'expo-router';
import { createTicket, fetchUsersList } from '@/utils/api/mobileApi';
import MediaCaptureModal, { MediaFile } from '@/components/shared/MediaCaptureModal';
import { cannotCreateInternalTicket, canMarkTicketCritical } from '@/components/tickets/ticketAccess';
import { enhancePrompt } from '@/utils/ai/promptEnhancer';
import { startRecording, stopRecording, transcribeAudio, VOICE_INPUT_AVAILABLE } from '@/utils/ai/voiceTranscription';
import { uploadBeforeMedia } from '@/utils/ticketing/beforeMedia';
import { ProgressEdge, Pulse, RotatingText, SweepLine, WaveDots } from '@/components/ui/motion';
import { classifyTicket, getSkillGroupDisplayName, getIssueCodeDisplayName, ClassificationResult } from '@/utils/ticketing/classifyTicket';
import { friendlyError } from '@/lib/errors';
import { resolveStorageUrl } from '@/lib/storageUrl';
import { queryClient } from '@/utils/queryClient';
import { queryKeys } from '@/utils/queryKeys';
import { OC, OF, OR, TINT, shadowCard } from './theme';
import { FilterChip } from './primitives';
import type { OpsProperty } from './types';
import Tap from '@/components/ui/Tap';

// Same staff the mobile/web form lets you tag.
// Owner 2026-12-14: soft service supervisors could not be @-tagged. Web (saas_one /api/tickets/mention-users)
// lists every property member and its assignment code treats soft_service_supervisor / _manager as assignable
// (backend/lib/ticketing/assignment.ts ASSIGNABLE_ROLES), so the soft service team, tech and ops super admins are
// listed too. Tenants, vendors and back-office roles stay out (owner 2026-12-11: never other tenants).
const MENTION_ROLES = [
  'property_admin', 'admin', 'manager', 'property_manager', 'facility_manager', 'spoc', 'administrator',
  'mst', 'staff', 'security', 'tech', 'org_super_admin', 'ops_super_admin',
  'soft_service_supervisor', 'soft_service_manager', 'soft_service_staff',
];

// Same quick-completion chips as the existing form.
function suggestionsFor(text: string): string[] {
  const t = text.toLowerCase();
  if (/\bac\s*$/.test(t)) return ['not cooling', 'water leakage', 'making noise'];
  if (/\bwater\s*$/.test(t)) return ['leaking', 'stagnation', 'pressure low'];
  if (/\blight\s*$/.test(t)) return ['not working', 'flickering', 'broken'];
  if (/\b(lift|elevator)\s*$/.test(t)) return ['stuck', 'not working', 'making noise'];
  if (/\bcleaning\s*$/.test(t)) return ['required', 'not done properly', 'schedule missed'];
  if (/\bdoor\s*$/.test(t)) return ['lock broken', 'making noise', 'access denied'];
  return [];
}

// Voice records with expo-audio (utils/ai/voiceTranscription); hidden only on a build without its native module.
const VOICE_AVAILABLE = VOICE_INPUT_AVAILABLE;
const INTERNAL_SWITCH_SOUND = require('../../assets/sounds/request-internal.wav');
const CRITICAL_SWITCH_SOUND = require('../../assets/sounds/request-critical.wav');
const SWITCH_OFF_COLOR = '#DCE3E8';

const MEDIA_LABEL = { image: 'photo', video: 'video' } as const;
type BeforeMedia = Partial<Record<MediaFile['type'], MediaFile>>;
type CreatedRequest = {
  id: string;
  number: string | null;
  propertyId: string;
  ticket: any;
  ai: ClassificationResult | null;
  priority: string | null;
  attachmentCount: number;
  failedMedia: MediaFile[];
  uploadingMedia: boolean;
};

/** Property names are stored with stray trailing commas ("D Mafatlal Chambers ,"). */
const cleanName = (n?: string | null) => String(n ?? '').replace(/[\s,]+$/, '');

/** The paper plane flies off up-right when sending starts. */
function PlaneOut(): LayoutAnimation {
  'worklet';
  return {
    initialValues: { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }, { rotate: '0deg' }] as any },
    animations: {
      opacity: withTiming(0, { duration: 260 }),
      transform: [{ translateX: withTiming(26, { duration: 260 }) }, { translateY: withTiming(-18, { duration: 260 }) }, { rotate: withTiming('-18deg', { duration: 260 }) }] as any,
    },
  };
}

export default function RaiseRequest({
  visible,
  onClose,
  organizationId,
  properties,
  initialPropertyId,
  onCreated,
}: {
  visible: boolean;
  onClose: () => void;
  organizationId: string;
  properties: Pick<OpsProperty, 'id' | 'name' | 'imageUrl'>[];
  initialPropertyId?: string | null;
  onCreated?: (ticket: any) => void;
}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { membership } = useAuth() as any;
  const [propertyId, setPropertyId] = useState<string>(initialPropertyId || (properties.length === 1 ? properties[0].id : ''));
  const [description, setDescription] = useState('');
  const [isInternal, setIsInternal] = useState(false);
  const [isCritical, setIsCritical] = useState(false);
  const [beforeMedia, setBeforeMedia] = useState<BeforeMedia>({});
  const [mediaPicker, setMediaPicker] = useState<MediaFile['type'] | null>(null);
  const [showPropPicker, setShowPropPicker] = useState(false);
  const [propQuery, setPropQuery] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submissionPhase, setSubmissionPhase] = useState<'request' | 'media' | null>(null);
  const submitting = submissionPhase !== null;
  const submittingRef = useRef(false);
  /** Figma 07: after a successful submit, show what was created (number + the AI's sorting) before closing. */
  const [created, setCreated] = useState<CreatedRequest | null>(null);

  const [classification, setClassification] = useState<ClassificationResult | null>(null);
  const [classifying, setClassifying] = useState(false);
  const classifyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [users, setUsers] = useState<{ id: string; full_name: string; role?: string }[]>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [tagged, setTagged] = useState<{ id: string; full_name: string } | null>(null);

  const [enhancing, setEnhancing] = useState(false);
  const [grammarNotice, setGrammarNotice] = useState<string | null>(null);
  const [wordingUndo, setWordingUndo] = useState<string | null>(null);
  const descriptionRevision = useRef(0);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const recTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (visible && initialPropertyId) setPropertyId(initialPropertyId);
  }, [visible, initialPropertyId]);
  useEffect(() => {
    if (visible) trackEvent('request_raise_opened');
  }, [visible]);

  const internalBlocked = cannotCreateInternalTicket(membership as any, propertyId);
  const showCritical = canMarkTicketCritical(membership as any);

  // Staff of the chosen property for @mentions.
  useEffect(() => {
    // Tenants / clients @mention too: the web tenant screen (saas_one TenantTicketingDashboard) offers it and both
    // servers take the tagged person as the assignee on create. Owner 2026-12-11: "@ to assigning ticket is not
    // working". Only staff roles are listed (MENTION_ROLES), never other tenants.
    if (!visible || !propertyId) {
      setUsers([]);
      return;
    }
    let cancelled = false;
    fetchUsersList(undefined, propertyId)
      .then((res: any) => {
        if (cancelled || !res?.users) return;
        setUsers(
          res.users
            .map((u: any) => ({ id: u.id, full_name: u.full_name || '', role: u.propertyRole }))
            .filter((u: any) => u.id && u.full_name && u.role && MENTION_ROLES.includes(String(u.role).toLowerCase())),
        );
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [visible, propertyId]);

  // Live AI preview of the category, as the user types (debounced like the existing form).
  useEffect(() => {
    if (description.trim().length < 5) {
      setClassification(null);
      setClassifying(false);
      return;
    }
    setClassifying(true);
    if (classifyTimer.current) clearTimeout(classifyTimer.current);
    classifyTimer.current = setTimeout(async () => {
      setClassification(await classifyTicket(description));
      setClassifying(false);
    }, 600);
    return () => {
      if (classifyTimer.current) clearTimeout(classifyTimer.current);
    };
  }, [description]);

  const suggestions = useMemo(() => suggestionsFor(description), [description]);
  const mentionMatches = useMemo(
    () => (mentionQuery == null ? [] : users.filter((u) => u.full_name.toLowerCase().includes(mentionQuery.toLowerCase())).slice(0, 5)),
    [users, mentionQuery],
  );

  const updateDescription = (text: React.SetStateAction<string>) => {
    descriptionRevision.current += 1;
    setDescription(text);
    setWordingUndo(null);
    setGrammarNotice(null);
  };

  const onText = (text: string) => {
    updateDescription(text);
    const at = text.lastIndexOf('@');
    const q = at >= 0 ? text.slice(at + 1) : null;
    setMentionQuery(q != null && !/[\s\n]/.test(q) ? q : null);
  };

  const pickMention = (u: { id: string; full_name: string }) => {
    const at = description.lastIndexOf('@');
    updateDescription(`${description.slice(0, at)}@${u.full_name} `);
    setTagged(u);
    setMentionQuery(null);
  };

  const reset = () => {
    updateDescription('');
    setIsInternal(false);
    setIsCritical(false);
    setBeforeMedia({});
    setMediaPicker(null);
    setClassification(null);
    setTagged(null);
    setMentionQuery(null);
    setError(null);
    setRecording(false);
    setTranscribing(false);
    setSeconds(0);
    if (recTimer.current) clearInterval(recTimer.current);
  };

  const close = () => {
    if (submittingRef.current) return;
    reset();
    setCreated(null);
    onClose();
  };
  const track = () => {
    const c = created;
    if (!c?.id) return;

    // Seed the detail cache before navigating. The ticket detail route can paint the
    // new ticket immediately, then refresh the complete timeline in the background.
    queryClient.setQueryData(queryKeys.property.ticketDetail(c.id), c.ticket ?? {
      id: c.id,
      ticket_number: c.number ?? '',
      property_id: c.propertyId,
    });
    void queryClient.invalidateQueries({ queryKey: queryKeys.property.ticketDetail(c.id), refetchType: 'none' });
    void queryClient.invalidateQueries({ queryKey: ['tickets'], refetchType: 'none' });
    setCreated(null);
    // Navigate first so closing the modal never exposes the dashboard for a frame.
    router.push(`/property/${c.propertyId}/tickets/${c.id}` as any);
    onClose();
  };

  const enhance = async () => {
    if (enhancing || description.trim().length < 3) return;
    const original = description;
    const revision = descriptionRevision.current;
    setGrammarNotice(null);
    setEnhancing(true);
    try {
      const better = await enhancePrompt(original);
      trackEvent('grammar_fix_used', { changed: !!better?.trim() && better.trim() !== original.trim() });
      if (descriptionRevision.current !== revision) return;
      if (!better?.trim()) {
        setGrammarNotice('Grammar correction is currently unavailable.');
      } else if (better.trim() === original.trim()) {
        setGrammarNotice('Wording already looks clear.');
      } else {
        updateDescription(better);
        setWordingUndo(original);
      }
    } finally {
      setEnhancing(false);
    }
  };

  const toggleVoice = async () => {
    if (recording) {
      setRecording(false);
      setTranscribing(true);
      if (recTimer.current) clearInterval(recTimer.current);
      const uri = await stopRecording();
      setSeconds(0);
      const text = uri ? await transcribeAudio(uri) : null;
      setTranscribing(false);
      trackEvent('voice_input_used', { understood: !!text });
      if (text) updateDescription((d) => (d ? `${d} ${text}` : text));
      else setError('Could not understand the recording.');
      return;
    }
    if (await startRecording()) {
      setRecording(true);
      setSeconds(0);
      recTimer.current = setInterval(() => setSeconds((x) => x + 1), 1000);
    } else setError('Microphone permission denied.');
  };

  const submit = async () => {
    if (submittingRef.current) return;
    if (!description.trim()) return setError('Describe the issue first.');
    if (!organizationId || !propertyId) return setError('Choose the property this is for.');
    submittingRef.current = true;
    sounds.tap();
    setSubmissionPhase('request');
    setError(null);
    try {
      const result = await createTicket({
        description: description.trim(),
        // The @tag assigns the ticket; it is not part of the title ("Cleaning is required.@Akshay").
        title: (tagged ? description.split(`@${tagged.full_name}`).join(' ') : description)
          .split('\n')[0]
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 80),
        propertyId,
        organizationId,
        isInternal: isInternal && !internalBlocked,
        // Only an explicit "critical" is sent; otherwise the server uses the AI/category priority (as web).
        priority: showCritical && isCritical ? 'critical' : undefined,
        assignedTo: tagged?.id,
      });
      if (result.error || !result.ticket) throw new Error(result.error || "Couldn't confirm the request.");
      const ticket = result.ticket;
      const attachments = [beforeMedia.image, beforeMedia.video].filter((file): file is MediaFile => !!file);
      sounds.success();
      trackEvent('request_raised', {
        photo: !!beforeMedia.image,
        video: !!beforeMedia.video,
        critical: showCritical && isCritical,
        tagged: !!tagged,
      });
      setCreated({
        id: ticket.id,
        number: ticket.ticket_number ?? null,
        propertyId,
        ticket,
        ai: classification,
        priority: ticket.priority ?? null,
        attachmentCount: attachments.length,
        failedMedia: [],
        uploadingMedia: attachments.length > 0,
      });
      reset();
      onCreated?.(ticket);

      // Ticket creation is the critical action. Attachments continue in the
      // background so the success card and Track request are instant.
      if (attachments.length) {
        void uploadBeforeMedia(ticket.id, attachments).then((failedMedia) => {
          void queryClient.invalidateQueries({ queryKey: queryKeys.property.ticketDetail(ticket.id) });
          // Only the ticket these files belong to (the user may have raised another one meanwhile).
          setCreated((current) => current && current.id === ticket.id ? { ...current, failedMedia, uploadingMedia: false } : current);
        });
      }
    } catch (e) {
      trackEvent('request_raise_failed');
      setError(friendlyError(e, "Couldn't raise the request. Please try again."));
    } finally {
      submittingRef.current = false;
      setSubmissionPhase(null);
    }
  };

  const retryAttachments = async () => {
    if (!created?.failedMedia.length || submittingRef.current) return;
    submittingRef.current = true;
    setSubmissionPhase('media');
    setCreated({ ...created, uploadingMedia: true });
    try {
      const failedMedia = await uploadBeforeMedia(created.id, created.failedMedia);
      void queryClient.invalidateQueries({ queryKey: queryKeys.property.ticketDetail(created.id) });
      const retriedId = created.id;
      setCreated((current) => current && current.id === retriedId ? { ...current, failedMedia, uploadingMedia: false } : current);
    } finally {
      submittingRef.current = false;
      setSubmissionPhase(null);
    }
  };

  const canSubmit = !!description.trim() && !!propertyId && !submitting && !enhancing;

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} statusBarTranslucent>
      <View style={{ flex: 1, backgroundColor: OC.bg }}>
        <LinearGradient colors={[OC.bgTop, OC.bg]} style={StyleSheet.absoluteFill} />
        {created ? (
          <ScrollView contentContainerStyle={[ok.wrap, { paddingTop: insets.top + 40, paddingBottom: insets.bottom + 20 }]} showsVerticalScrollIndicator={false}>
            <View style={ok.ring1}>
              <View style={ok.ring2}>
                <View style={ok.dot}>
                  <Check size={38} color="#fff" strokeWidth={3} />
                </View>
              </View>
            </View>
            <Text style={ok.title}>Request submitted!</Text>
            <Text style={ok.sub}>{created.number ? `${created.number} · the team has been notified` : 'The team has been notified'}</Text>
            {created.uploadingMedia ? (
              // Owner 2026-12-14 (loading animations): a moving line instead of a spinner while photos upload.
              <View style={[ok.mediaStatus, ok.uploadBox]}>
                <Text style={ok.uploadText}>Attaching before {created.attachmentCount === 2 ? 'photo and video' : 'photo'}…</Text>
                <SweepLine />
              </View>
            ) : created.failedMedia.length ? (
              <View style={[s.error, ok.mediaStatus]}>
                <TriangleAlert size={16} color={OC.errorText} />
                <Text style={s.errorText}>
                  {submitting ? 'Uploading attachments…' : `Couldn’t attach the before ${created.failedMedia.map((file) => MEDIA_LABEL[file.type]).join(' and ')}.`}
                </Text>
                {submitting ? <ActivityIndicator size="small" color={OC.errorText} /> : (
                  <Tap onPress={retryAttachments} style={s.undo} accessibilityRole="button" accessibilityLabel="Retry before attachments">
                    <Text style={s.undoText}>Retry</Text>
                  </Tap>
                )}
              </View>
            ) : created.attachmentCount > 0 ? (
              <Animated.View entering={ZoomIn.springify().damping(14)} style={[ok.mediaStatus, ok.attached]}>
                <CircleCheck size={16} color={OC.successText} />
                <Text style={ok.attachedText}>{created.attachmentCount === 2 ? 'Before photo and video attached' : 'Before attachment added'}</Text>
              </Animated.View>
            ) : null}
            {created.ai ? (
              <LinearGradient colors={[OC.heroFrom, OC.heroTo]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={ok.card}>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <Sparkles size={15} color="#fff" />
                    <Text style={ok.cardLabel}>Sorted by AI</Text>
                  </View>
                  {/* Web stores confidence as high / medium / low, not a percentage. */}
                  <View style={ok.conf}>
                    <Text style={ok.confText}>{String(created.ai.confidence || 'low').replace(/^./, (c) => c.toUpperCase())} confidence</Text>
                  </View>
                </View>
                <Text style={ok.cat}>{getIssueCodeDisplayName(created.ai.issue_code) || 'General'}</Text>
                <Text style={ok.cardLabel}>{getSkillGroupDisplayName(created.ai.skill_group)} team will pick this up</Text>
                <View style={ok.cells}>
                  <View style={ok.cell}>
                    <Text style={ok.cellLabel}>Priority</Text>
                    <Text style={[ok.cellValue, { color: OC.heroYellow }]}>{String(created.priority || created.ai.priority || 'medium').replace(/^./, (c) => c.toUpperCase())}</Text>
                  </View>
                  <View style={ok.cell}>
                    <Text style={ok.cellLabel}>Status</Text>
                    <Text style={ok.cellValue}>Open</Text>
                  </View>
                </View>
              </LinearGradient>
            ) : null}
            <View style={{ flex: 1 }} />
            <View style={ok.btns}>
              <Tap onPress={() => setCreated(null)} disabled={submitting} style={[ok.btn, ok.btnGhost]}>
                <Text style={[ok.btnText, { color: OC.text }]}>Raise another</Text>
              </Tap>
              <Tap onPress={track} disabled={submitting} style={ok.btn}>
                <Text style={ok.btnText}>Track request</Text>
              </Tap>
            </View>
          </ScrollView>
        ) : (
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
          <ScrollView
            pointerEvents={submitting ? 'none' : 'auto'}
            contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: insets.bottom + 110, gap: 16 }}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Header */}
            <View style={s.head}>
              <Tap onPress={close} style={s.round} accessibilityLabel="Close">
                <X size={20} color={OC.text} />
              </Tap>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={s.title}>Raise request</Text>
                <Text style={s.subtitle}>Describe the issue · AI sorts the category</Text>
              </View>
            </View>

            {/* Property */}
            {properties.length > 1 ? (
              <View>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
                  <Text style={[s.label, { marginBottom: 0 }]}>Property</Text>
                  {properties.length > 4 ? (
                    <Tap onPress={() => { setPropQuery(''); setShowPropPicker(true); }} style={s.propAllBtn}>
                      <Search size={13} color={OC.primaryDark} />
                      <Text style={s.propAllText}>Choose from {properties.length}</Text>
                      <ChevronDown size={13} color={OC.primaryDark} />
                    </Tap>
                  ) : null}
                </View>
                <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
                  {[...properties]
                    .sort((a, b) => (a.id === propertyId ? -1 : b.id === propertyId ? 1 : 0))
                    .map((p) => (
                      <FilterChip
                        key={p.id}
                        label={cleanName(p.name)}
                        leading={<PropertyThumbnail imageUrl={p.imageUrl} compact />}
                        active={propertyId === p.id}
                        onPress={() => setPropertyId(p.id)}
                      />
                    ))}
                </ScrollView>
              </View>
            ) : null}

            {/* Description */}
            <View>
              <Text style={s.label}>What's the issue?</Text>
              <View style={s.card}>
                <TextInput
                  value={description}
                  onChangeText={onText}
                  placeholder={'Describe it in your own words…\ne.g. Water leaking from the AC on the 2nd floor'}
                  placeholderTextColor={OC.textSoft}
                  multiline
                  textAlignVertical="top"
                  style={s.input}
                  accessibilityLabel="Issue description"
                />

                {suggestions.length ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="always" contentContainerStyle={{ gap: 8 }}>
                    {suggestions.map((x) => (
                      <Tap key={x} onPress={() => updateDescription((d) => `${d.trimEnd()} ${x} `)} style={s.suggest}>
                        <Text style={s.suggestText}>{x}</Text>
                      </Tap>
                    ))}
                  </ScrollView>
                ) : null}

                {mentionQuery != null && mentionMatches.length ? (
                  <View style={s.mentions}>
                    {mentionMatches.map((u) => (
                      <Tap key={u.id} onPress={() => pickMention(u)} style={({ pressed }) => [s.mentionRow, pressed && { backgroundColor: OC.hairline }]}>
                        <View style={s.avatar}>
                          <Text style={s.avatarText}>{u.full_name.split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase()}</Text>
                        </View>
                        <View style={{ marginLeft: 10 }}>
                          <Text style={s.mentionName}>{u.full_name}</Text>
                          <Text style={s.mentionRole}>{String(u.role || '').replace(/_/g, ' ')}</Text>
                        </View>
                      </Tap>
                    ))}
                  </View>
                ) : null}

                {tagged ? (
                  <View style={s.tagged}>
                    <AtSign size={13} color={OC.primaryDark} />
                    <Text style={s.taggedText}>Assigned to {tagged.full_name}</Text>
                    <Tap
                      hitSlop={8}
                      onPress={() => {
                        updateDescription((d) => d.replace(`@${tagged.full_name} `, '').replace(`@${tagged.full_name}`, ''));
                        setTagged(null);
                      }}
                    >
                      <X size={14} color={OC.primaryDark} />
                    </Tap>
                  </View>
                ) : null}

                {recording || transcribing ? (
                  <View style={s.listening}>
                    {transcribing ? <ActivityIndicator size="small" color={OC.primary} /> : <Mic size={14} color={OC.error} />}
                    <Text style={[s.mentionRole, { color: transcribing ? OC.primaryDark : OC.errorText }]}>
                      {transcribing ? 'Turning your voice into text…' : `Listening… ${seconds}s`}
                    </Text>
                  </View>
                ) : null}

                <View style={s.tools}>
                  <ToolPill icon={Sparkles} label={enhancing ? 'Fixing grammar…' : 'Fix grammar'} busy={enhancing} disabled={description.trim().length < 3} onPress={enhance} />
                  {wordingUndo !== null ? (
                    <Tap onPress={() => updateDescription(wordingUndo)} style={s.undo} accessibilityRole="button" accessibilityLabel="Undo grammar edit">
                      <Text style={s.undoText}>Undo edit</Text>
                    </Tap>
                  ) : null}
                  {VOICE_AVAILABLE ? (
                    <ToolPill icon={recording ? Square : Mic} label={recording ? `${seconds}s` : 'Voice'} active={recording} busy={transcribing} onPress={toggleVoice} />
                  ) : null}
                </View>
                {grammarNotice ? <Text style={s.rowSub} accessibilityLiveRegion="polite">{grammarNotice}</Text> : null}
              </View>
            </View>

            <View>
              <View style={s.attachmentHeading}>
                <Text style={s.attachmentTitle}>Before attachments</Text>
                <Text style={s.rowSub}>Optional</Text>
              </View>
              <View style={s.attachmentChoices}>
                {(['image', 'video'] as const).map((type) => (
                  <BeforeAttachment
                    key={type}
                    type={type}
                    file={beforeMedia[type]}
                    onPick={() => setMediaPicker(type)}
                    onRemove={() => setBeforeMedia((current) => ({ ...current, [type]: undefined }))}
                  />
                ))}
              </View>
            </View>

            {/* AI classification preview */}
            {description.trim().length >= 5 && (classifying || classification) ? (
              <View style={[s.card, { flexDirection: 'row', alignItems: 'center' }]}>
                <Pulse active={classifying || !classification} style={[s.iconBox, { backgroundColor: TINT.purple.bg }]}>
                  {classifying || !classification ? <Sparkles size={18} color={TINT.purple.fg} /> : <Brain size={18} color={TINT.purple.fg} />}
                </Pulse>
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={s.rowTitle}>AI category</Text>
                  {classifying || !classification ? (
                    <RotatingText style={s.rowSub} lines={['Reading your issue…', 'Finding the right team…', 'Checking how urgent it is…']} />
                  ) : (
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                      <Pill text={getSkillGroupDisplayName(classification.skill_group)} bg={TINT.slate.bg} fg={OC.primaryDark} />
                      <Pill text={getIssueCodeDisplayName(classification.issue_code)} bg="#F1F5F9" fg={OC.text} />
                      <Pill
                        text={classification.confidence === 'high' ? 'Sure' : 'Unsure'}
                        bg={classification.confidence === 'high' ? '#D1FAE5' : '#FEF3C7'}
                        fg={classification.confidence === 'high' ? OC.successText : OC.warningText}
                      />
                    </View>
                  )}
                </View>
              </View>
            ) : null}

            {/* Switches */}
            {!internalBlocked || showCritical ? (
              <View style={[s.card, { padding: 0 }]}>
                {!internalBlocked ? (
                  <SwitchRow icon={EyeOff} tint="amber" title="Internal ticket" sub="Not visible to tenants" value={isInternal} onChange={setIsInternal} color={OC.warning} sound={INTERNAL_SWITCH_SOUND} />
                ) : null}
                {!internalBlocked && showCritical ? <View style={s.sep} /> : null}
                {showCritical ? (
                  <SwitchRow icon={TriangleAlert} tint="red" title="Mark as critical" sub="Needs immediate action · alerts the response team" value={isCritical} onChange={setIsCritical} color={OC.error} sound={CRITICAL_SWITCH_SOUND} />
                ) : null}
              </View>
            ) : null}

            {error ? (
              <View style={s.error}>
                <TriangleAlert size={16} color={OC.errorText} />
                <Text style={s.errorText}>{error}</Text>
              </View>
            ) : null}
          </ScrollView>

          {/* Primary action: floating pill over the form (owner 2026-12-14), lifts with the keyboard */}
          <View pointerEvents="box-none" style={[s.footer, { paddingBottom: Math.max(insets.bottom, 12) + 10 }]}>
            {/* Owner 2026-12-14 ("submit button animation is not good"): on send the plane flies off, three dots wave
                beside the words and a thin bar fills along the bottom edge; the pill stays navy throughout. */}
            <Tap onPress={submit} disabled={!canSubmit} style={[s.primary, canSubmit || submitting ? s.primaryReady : s.primaryIdle, { overflow: 'hidden' }]} accessibilityRole="button" accessibilityState={{ busy: submitting, disabled: !canSubmit }}>
              {submitting ? (
                <Animated.View key="dots" entering={FadeIn.delay(180).duration(200)}>
                  <WaveDots />
                </Animated.View>
              ) : (
                <Animated.View key="plane" entering={FadeIn.duration(200)} exiting={PlaneOut}>
                  <Send size={18} color={canSubmit ? '#fff' : OC.textMuted} />
                </Animated.View>
              )}
              <Animated.Text key={submissionPhase ?? 'idle'} entering={FadeIn.duration(220)} style={[s.primaryText, !canSubmit && !submitting && { color: OC.textMuted }]}>
                {submissionPhase === 'media' ? 'Attaching photos' : submitting ? 'Raising request' : isCritical ? 'Raise critical request' : 'Raise request'}
              </Animated.Text>
              <ProgressEdge busy={submitting} runKey={submissionPhase} />
            </Tap>
          </View>
        </KeyboardAvoidingView>
        )}

        <MediaCaptureModal
          isOpen={mediaPicker !== null}
          mediaType={mediaPicker ?? undefined}
          onClose={() => setMediaPicker(null)}
          onCapture={(file) => {
            if (file.type === mediaPicker) setBeforeMedia((current) => ({ ...current, [file.type]: file }));
          }}
          title={mediaPicker === 'video' ? 'Before video' : 'Before photo'}
        />

        <Modal visible={showPropPicker} animationType="slide" transparent onRequestClose={() => setShowPropPicker(false)}>
          <View style={s.pickerBackdrop}>
            <Pressable style={StyleSheet.absoluteFill} onPress={() => setShowPropPicker(false)} />
            <View style={[s.pickerSheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
              <View style={s.pickerHead}>
                <Text style={s.title}>Select property</Text>
                <Tap onPress={() => setShowPropPicker(false)} style={s.pickerClose} accessibilityLabel="Close property picker">
                  <X size={18} color={OC.text} />
                </Tap>
              </View>
              <View style={s.pickerSearch}>
                <Search size={16} color={OC.textSoft} />
                <TextInput
                  value={propQuery}
                  onChangeText={setPropQuery}
                  placeholder={`Search ${properties.length} properties…`}
                  placeholderTextColor={OC.textSoft}
                  style={s.pickerInput}
                />
              </View>
              <ScrollView style={{ maxHeight: 360 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                {properties
                  .filter((p) => !propQuery.trim() || p.name.toLowerCase().includes(propQuery.trim().toLowerCase()))
                  .map((p) => {
                    const active = p.id === propertyId;
                    return (
                      <Tap
                        key={p.id}
                        onPress={() => {
                          setPropertyId(p.id);
                          setShowPropPicker(false);
                        }}
                        style={[s.pickerRow, active && s.pickerRowOn]}
                        accessibilityRole="button"
                        accessibilityState={{ selected: active }}
                      >
                        <PropertyThumbnail imageUrl={p.imageUrl} />
                        <Text style={[s.pickerRowText, active && { color: OC.primaryDark, fontFamily: OF.display }]} numberOfLines={1}>
                          {cleanName(p.name)}
                        </Text>
                        {active ? <Check size={16} color={OC.primaryDark} /> : null}
                      </Tap>
                    );
                  })}
              </ScrollView>
            </View>
          </View>
        </Modal>
      </View>
    </Modal>
  );
}

function BeforeAttachment({ type, file, onPick, onRemove }: {
  type: MediaFile['type'];
  file?: MediaFile;
  onPick: () => void;
  onRemove: () => void;
}) {
  const label = MEDIA_LABEL[type];
  const Icon = type === 'image' ? ImagePlus : Video;
  const tint = type === 'image' ? TINT.slate : TINT.blue;
  const preview = file?.type === 'image' ? file.uri : file?.previewUri;
  return (
    <View style={[s.attachmentTile, file && s.attachmentTileFilled]}>
      <Tap
        onPress={onPick}
        style={s.attachmentAction}
        accessibilityRole="button"
        accessibilityLabel={`${file ? 'Replace' : 'Add'} before ${label}`}
      >
        <View style={[s.attachmentThumb, { backgroundColor: tint.bg }]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {preview ? <Image source={{ uri: preview }} style={StyleSheet.absoluteFill} contentFit="cover" /> : <Icon size={19} color={tint.fg} />}
        </View>
        <View style={{ flex: 1 }}>
          <Text style={s.attachmentLabel}>{file ? `${type === 'image' ? 'Photo' : 'Video'} added` : `Add ${label}`}</Text>
          {file ? <Text style={s.attachmentReplace}>Replace</Text> : null}
        </View>
      </Tap>
      {file ? (
        <Tap onPress={onRemove} style={s.attachmentRemove} accessibilityRole="button" accessibilityLabel={`Remove before ${label}`}>
          <X size={15} color={OC.textMuted} />
        </Tap>
      ) : null}
    </View>
  );
}

function PropertyThumbnail({ imageUrl, compact = false }: { imageUrl?: string | null; compact?: boolean }) {
  const uri = resolveStorageUrl(imageUrl?.trim());
  const [failedUri, setFailedUri] = useState<string>();

  return (
    <View style={[s.propertyThumb, compact && s.propertyThumbCompact]} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Building2 size={compact ? 14 : 20} color={OC.primaryDark} />
      {uri && uri !== failedUri ? (
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          contentFit="cover"
          cachePolicy="memory-disk"
          transition={120}
          onError={() => setFailedUri(uri)}
        />
      ) : null}
    </View>
  );
}

function ToolPill({ icon: Icon, label, onPress, busy, disabled, active }: { icon: any; label: string; onPress: () => void; busy?: boolean; disabled?: boolean; active?: boolean }) {
  return (
    <Tap onPress={onPress} disabled={disabled || busy} accessibilityRole="button" accessibilityState={{ busy: !!busy, disabled: !!(disabled || busy) }} style={[s.pill, active && { backgroundColor: '#FDECEC', borderColor: '#FECACA' }, (disabled || busy) && { opacity: 0.5 }]}>
      {busy ? <ActivityIndicator size="small" color={OC.primaryDark} /> : <Icon size={15} color={active ? OC.errorText : OC.primaryDark} />}
      <Text style={[s.pillText, active && { color: OC.errorText }]}>{label}</Text>
    </Tap>
  );
}

function Pill({ text, bg, fg }: { text: string; bg: string; fg: string }) {
  return (
    <View style={{ backgroundColor: bg, borderRadius: OR.pill, paddingHorizontal: 10, paddingVertical: 4 }}>
      <Text style={{ fontFamily: OF.display, fontSize: 11, color: fg }}>{text}</Text>
    </View>
  );
}

function SwitchRow({ icon: Icon, tint, title, sub, value, onChange, color, sound }: {
  icon: typeof EyeOff;
  tint: keyof typeof TINT;
  title: string;
  sub: string;
  value: boolean;
  onChange: (v: boolean) => void;
  color: string;
  sound: number;
}) {
  const progress = useSharedValue(value ? 1 : 0);
  const playerRef = useRef<AudioPlayer | null>(null);

  useEffect(() => {
    progress.value = withSpring(value ? 1 : 0, {
      damping: 19,
      stiffness: 280,
      overshootClamping: true,
      reduceMotion: ReduceMotion.System,
    });
  }, [progress, value]);

  useEffect(() => {
    if (Platform.OS === 'web' || !requireOptionalNativeModule('ExpoAudio')) return;
    let disposed = false;
    import('expo-audio').then(({ createAudioPlayer }) => {
      if (!disposed) playerRef.current = createAudioPlayer(sound);
    }).catch(() => {});
    return () => {
      disposed = true;
      playerRef.current?.remove();
      playerRef.current = null;
    };
  }, [sound]);

  const trackStyle = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(progress.value, [0, 1], [SWITCH_OFF_COLOR, color]),
  }));
  const knobStyle = useAnimatedStyle(() => ({ transform: [{ translateX: progress.value * 18 }] }));
  const checkStyle = useAnimatedStyle(() => ({ opacity: progress.value }));

  const toggle = () => {
    const next = !value;
    onChange(next);
    const player = playerRef.current;
    if (!player) return;
    player.volume = next ? 0.65 : 0.48;
    player.seekTo(0).then(() => {
      if (playerRef.current === player) player.play();
    }).catch(() => {});
  };

  return (
    <Tap onPress={toggle} scaleTo={0.99} style={s.switchRow} accessibilityRole="switch" accessibilityState={{ checked: value }}>
      <View style={[s.iconBox, { backgroundColor: TINT[tint].bg }]}>
        <Icon size={18} color={TINT[tint].fg} />
      </View>
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={s.rowTitle}>{title}</Text>
        <Text style={s.rowSub}>{sub}</Text>
      </View>
      <Animated.View style={[s.track, trackStyle]}>
        <Animated.View style={[s.knob, knobStyle]}>
          <Animated.View style={checkStyle}><Check size={11} color={color} /></Animated.View>
        </Animated.View>
      </Animated.View>
    </Tap>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center' },
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  title: { fontFamily: OF.display, fontSize: 22, color: OC.text, lineHeight: 27 },
  subtitle: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  label: { fontFamily: OF.display, fontSize: 14, color: OC.text, marginBottom: 10 },
  card: { backgroundColor: '#fff', borderRadius: 22, padding: 14, gap: 12, ...shadowCard },
  input: { minHeight: 106, fontFamily: OF.body, fontSize: 15, color: OC.text, lineHeight: 21, padding: 0 },
  suggest: { backgroundColor: '#EEF2F4', borderRadius: OR.pill, paddingHorizontal: 12, paddingVertical: 6 },
  suggestText: { fontFamily: OF.body, fontSize: 13, color: OC.primaryDark },
  mentions: { borderWidth: 1, borderColor: OC.hairline, borderRadius: 16, overflow: 'hidden' },
  mentionRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10 },
  avatar: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#8FA6AC', alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: OF.display, fontSize: 12, color: '#fff' },
  mentionName: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  mentionRole: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, textTransform: 'capitalize' },
  tagged: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', backgroundColor: TINT.slate.bg, borderRadius: OR.pill, paddingHorizontal: 10, paddingVertical: 5 },
  taggedText: { fontFamily: OF.display, fontSize: 12, color: OC.primaryDark },
  attachmentHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 },
  attachmentTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  attachmentChoices: { flexDirection: 'row', gap: 10 },
  attachmentTile: { flex: 1, minWidth: 0, minHeight: 64, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: OC.border, borderRadius: 17, backgroundColor: '#fff' },
  attachmentTileFilled: { borderColor: OC.primaryLight },
  attachmentAction: { flex: 1, minWidth: 0, alignSelf: 'stretch', flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 9, paddingVertical: 9 },
  attachmentThumb: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  attachmentLabel: { fontFamily: OF.display, fontSize: 13, color: OC.text },
  attachmentReplace: { fontFamily: OF.body, fontSize: 12, color: OC.primaryDark, marginTop: 2 },
  attachmentRemove: { width: 36, minHeight: 44, alignItems: 'center', justifyContent: 'center', marginRight: 3 },
  listening: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  tools: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, borderTopWidth: 1, borderTopColor: OC.hairline, paddingTop: 10 },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 13, borderRadius: OR.pill, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff' },
  pillText: { fontFamily: OF.body, fontSize: 13, color: OC.primaryDark },
  undo: { justifyContent: 'center', minHeight: 36, paddingHorizontal: 8 },
  undoText: { fontFamily: OF.display, fontSize: 13, color: OC.primaryDark },
  iconBox: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  rowSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  switchRow: { flexDirection: 'row', alignItems: 'center', padding: 14 },
  sep: { height: 1, backgroundColor: OC.hairline, marginHorizontal: 14 },
  track: { width: 44, height: 26, borderRadius: 13, backgroundColor: SWITCH_OFF_COLOR, padding: 3 },
  knob: { width: 20, height: 20, borderRadius: 10, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  error: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#FDECEC', borderRadius: 14, padding: 12 },
  errorText: { flex: 1, fontFamily: OF.body, fontSize: 13, color: OC.errorText },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 20 },
  primary: { minHeight: 58, borderRadius: 999, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 22, paddingVertical: 10 },
  primaryReady: { backgroundColor: OC.navy, shadowColor: '#0B1B20', shadowOpacity: 0.28, shadowRadius: 18, shadowOffset: { width: 0, height: 10 }, elevation: 12 },
  primaryIdle: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: OC.border, shadowColor: '#0B1B20', shadowOpacity: 0.1, shadowRadius: 12, shadowOffset: { width: 0, height: 6 }, elevation: 6 },
  primaryText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  propAllBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: '#EEF3F4', borderRadius: OR.pill, paddingHorizontal: 10, paddingVertical: 5 },
  propAllText: { fontFamily: OF.display, fontSize: 12, color: OC.primaryDark },
  pickerBackdrop: { flex: 1, backgroundColor: 'rgba(15,23,32,0.45)', justifyContent: 'flex-end' },
  pickerSheet: { backgroundColor: '#fff', borderTopLeftRadius: 26, borderTopRightRadius: 26, padding: 20, gap: 12 },
  pickerHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  pickerClose: { width: 38, height: 38, borderRadius: 19, backgroundColor: OC.bg, alignItems: 'center', justifyContent: 'center' },
  pickerSearch: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, borderRadius: 14, borderWidth: 1, borderColor: OC.border, backgroundColor: OC.bg, paddingHorizontal: 12 },
  pickerInput: { flex: 1, fontFamily: OF.body, fontSize: 14, color: OC.text, paddingVertical: 0 },
  propertyThumb: { width: 44, height: 44, borderRadius: 11, backgroundColor: TINT.slate.bg, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  propertyThumbCompact: { width: 26, height: 26, borderRadius: 13 },
  pickerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 8, paddingVertical: 7, borderRadius: 14 },
  pickerRowOn: { backgroundColor: '#EEF3F4' },
  pickerRowText: { flex: 1, fontFamily: OF.body, fontSize: 14, color: OC.text },
});

/** Figma 07 · Request submitted. */
const ok = StyleSheet.create({
  wrap: { flexGrow: 1, alignItems: 'center', paddingHorizontal: 20 },
  ring1: { width: 210, height: 210, borderRadius: 105, backgroundColor: '#E7F8F1', alignItems: 'center', justifyContent: 'center' },
  ring2: { width: 166, height: 166, borderRadius: 83, backgroundColor: '#C9F2DF', alignItems: 'center', justifyContent: 'center' },
  dot: { width: 110, height: 110, borderRadius: 55, backgroundColor: OC.success, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: OF.display, fontSize: 26, color: OC.text, marginTop: 28 },
  sub: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted, marginTop: 6, textAlign: 'center' },
  mediaStatus: { alignSelf: 'stretch', marginTop: 12 },
  uploadBox: { gap: 8, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 14, backgroundColor: '#F1F5F6' },
  uploadText: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  attached: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, alignSelf: 'center', paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, backgroundColor: '#E7F6EE' },
  attachedText: { fontFamily: OF.display, fontSize: 12.5, color: OC.successText },
  card: { alignSelf: 'stretch', borderRadius: 26, padding: 20, marginTop: 28 },
  cardLabel: { fontFamily: OF.body, fontSize: 13, color: 'rgba(255,255,255,0.72)' },
  conf: { backgroundColor: 'rgba(110,231,183,0.18)', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  confText: { fontFamily: OF.display, fontSize: 12, color: '#6EE7B7' },
  cat: { fontFamily: OF.display, fontSize: 26, color: '#fff', marginTop: 12 },
  cells: { flexDirection: 'row', gap: 10, marginTop: 16 },
  cell: { flex: 1, borderRadius: 14, padding: 10, backgroundColor: 'rgba(255,255,255,0.08)' },
  cellLabel: { fontFamily: OF.body, fontSize: 12, color: 'rgba(255,255,255,0.6)' },
  cellValue: { fontFamily: OF.display, fontSize: 16, color: '#fff', marginTop: 2 },
  btns: { flexDirection: 'row', gap: 12, alignSelf: 'stretch' },
  btn: { flex: 1, minHeight: 56, borderRadius: 18, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  btnGhost: { backgroundColor: '#fff', borderWidth: 1, borderColor: OC.border },
  btnText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
});
