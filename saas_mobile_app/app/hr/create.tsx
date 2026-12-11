/**
 * Raise an HR ticket — port of web TicketCreateModal (CM): 4 type tiles with web's notes, category auto-select
 * (single match shown read-only), subject + description, attachments through POST /api/hr/upload.
 * No priority picker: like web, the server stores `medium`.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TextInput, KeyboardAvoidingView, Platform, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import AppSheet from '@/components/ui/AppSheet';
import Skeleton from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { haptics } from '@/lib/haptics';
import {
  hrService,
  hrErrorMessage,
  HR_TYPE_META,
  type HRCategory,
  type HRTicketType,
} from '@/services/hrService';
import { useHrAttachments, HRAttachmentButtons, HRAttachmentList } from '@/components/hr/HRAttachments';
import { useTone, typeTone } from '@/components/hr/hrUi';

const TYPES: HRTicketType[] = ['grievance', 'hr_query', 'confidential_feedback', 'anonymous_feedback'];
const EMPTY_CATS: HRCategory[] = [];

function categoryLabel(c: HRCategory) {
  return c.sub_category_name ? `${c.category_name} — ${c.sub_category_name}` : c.category_name;
}

/** Web CM:87-104: same type, plus any is_confidential / is_anonymous category for those two types. */
function categoriesFor(type: HRTicketType, all: HRCategory[]) {
  return all.filter((c) => {
    if (type === 'confidential_feedback') return c.ticket_type === 'confidential_feedback' || Boolean(c.is_confidential);
    if (type === 'anonymous_feedback') return c.ticket_type === 'anonymous_feedback' || Boolean(c.is_anonymous);
    return c.ticket_type === type;
  });
}

function TypeTile({ type, active, onPress }: { type: HRTicketType; active: boolean; onPress: () => void }) {
  const { colors } = useTheme();
  const tone = useTone(typeTone(type));
  const meta = HR_TYPE_META[type];
  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected: active }}
      accessibilityLabel={`${meta.label}, ${meta.sub}`}
      style={[
        styles.tile,
        {
          borderColor: active ? colors.primary : colors.border,
          backgroundColor: active ? tone.bg : colors.surface,
          borderWidth: active ? 2 : 1,
        },
      ]}
    >
      <Ionicons name={meta.icon as keyof typeof Ionicons.glyphMap} size={22} color={active ? tone.fg : colors.textSecondary} />
      <Text style={[styles.tileLabel, { color: active ? tone.fg : colors.textPrimary }]} numberOfLines={2}>
        {meta.label}
      </Text>
      <Text style={[styles.tileSub, { color: active ? tone.fg : colors.textTertiary }]} numberOfLines={1}>
        {meta.sub}
      </Text>
    </PressableScale>
  );
}

export default function CreateHRTicketScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();

  const [type, setType] = useState<HRTicketType>('grievance');
  const [pickedCategoryId, setPickedCategoryId] = useState<string>('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [showGuide, setShowGuide] = useState(false);
  const [showCategories, setShowCategories] = useState(false);
  const [saving, setSaving] = useState(false);
  const [touched, setTouched] = useState(false);
  const savingRef = useRef(false);
  // Leaving mid-submit must not navigate afterwards (L11).
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const { data: categories = EMPTY_CATS, isLoading, isError, error, refetch, isFetching } = useServerQuery(
    ['hr', 'categories'],
    () => hrService.getCategories()
  );

  const matched = useMemo(() => categoriesFor(type, categories), [type, categories]);
  const categoryId = matched.length === 1 ? matched[0].id : matched.some((c) => c.id === pickedCategoryId) ? pickedCategoryId : '';
  const selectedCategory = matched.find((c) => c.id === categoryId) || null;
  const callout = useTone(typeTone(type));

  // Anonymous uploads (no user id / file name in the path) for the anonymous type and for an anonymous-flagged
  // category under any type — the server rejects named attachments on those (L10).
  const anonymousUpload = type === 'anonymous_feedback' || Boolean(selectedCategory?.is_anonymous);
  const att = useHrAttachments(anonymousUpload);
  // Files already uploaded under the other mode keep that storage path; start clean when the mode flips.
  const prevAnonRef = useRef(anonymousUpload);
  useEffect(() => {
    if (prevAnonRef.current === anonymousUpload) return;
    prevAnonRef.current = anonymousUpload;
    if (att.items.length) att.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anonymousUpload]);

  const selectType = (t: HRTicketType) => {
    haptics.select();
    if (t !== type && att.items.length) {
      // Files uploaded for one type keep that type's storage path; start clean so an anonymous ticket
      // never carries a named upload (and vice versa).
      att.reset();
    }
    setType(t);
    setPickedCategoryId('');
  };

  const errors = {
    category: !categoryId ? 'Choose a category' : '',
    subject: !subject.trim() ? 'Enter a subject' : '',
    description: !description.trim() ? 'Describe the issue' : '',
  };
  const valid = !errors.category && !errors.subject && !errors.description;

  const submit = async () => {
    if (savingRef.current) return;
    setTouched(true);
    if (!valid) {
      toast.warning('Please complete the required fields');
      return;
    }
    if (att.uploading) {
      toast.info('Please wait for the attachments to finish uploading');
      return;
    }
    savingRef.current = true;
    setSaving(true);
    try {
      const ticket = await hrService.createTicket({
        ticket_type: type,
        category_id: categoryId,
        subject: subject.trim(),
        description: description.trim(),
        attachment_urls: att.urls,
      });
      queryClient.invalidateQueries({ queryKey: ['hr', 'tickets'] });
      toast.success('Ticket raised', ticket?.ticket_number ? `#${ticket.ticket_number}` : undefined);
      if (!mountedRef.current) return; // the user already left this screen
      if (ticket?.id) router.replace(`/hr/${ticket.id}` as never);
      else router.back();
    } catch (err) {
      toast.error(hrErrorMessage(err, 'Could not raise the ticket.'));
    } finally {
      savingRef.current = false;
      if (mountedRef.current) setSaving(false);
    }
  };

  const fieldStyle = [styles.input, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surface }];

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right', 'bottom']}>
      <View style={[styles.header, { borderBottomColor: colors.border }]}>
        <IconButton icon="close" accessibilityLabel="Close" onPress={() => router.back()} color={colors.textPrimary} />
        <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Raise HR Ticket</Text>
        <IconButton
          icon="information-circle-outline"
          accessibilityLabel="Ticket type guide"
          onPress={() => setShowGuide(true)}
          color={colors.primary}
        />
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {/* Request type */}
          <View style={styles.labelRow}>
            <Text style={[styles.label, { color: colors.textPrimary }]}>Request type</Text>
            <PressableScale onPress={() => setShowGuide(true)} accessibilityLabel="Open the ticket type guide">
              <Text style={[styles.link, { color: colors.primary }]}>Ticket type guide</Text>
            </PressableScale>
          </View>
          <View style={styles.tiles}>
            {TYPES.map((t) => (
              <TypeTile key={t} type={t} active={type === t} onPress={() => selectType(t)} />
            ))}
          </View>

          <View style={[styles.callout, { backgroundColor: callout.bg }]}>
            <Ionicons
              name={HR_TYPE_META[type].icon as keyof typeof Ionicons.glyphMap}
              size={16}
              color={callout.fg}
              style={{ marginTop: 1 }}
            />
            <Text style={[styles.calloutText, { color: callout.fg }]}>{HR_TYPE_META[type].note}</Text>
          </View>

          {/* Category */}
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            Category <Text style={{ color: colors.error }}>*</Text>
          </Text>
          {isLoading && !categories.length ? (
            <Skeleton width="100%" height={48} borderRadius={10} />
          ) : isError && !categories.length ? (
            <ErrorState compact error={error} fallback="Could not load categories." onRetry={() => refetch()} retrying={isFetching} />
          ) : matched.length === 0 ? (
            <Text style={[styles.hint, { color: colors.textSecondary }]}>
              No categories are set up for this request type yet. Please ask HR to add one.
            </Text>
          ) : matched.length === 1 ? (
            <View style={[styles.readonly, { borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}>
              <Ionicons name="pricetag-outline" size={16} color={colors.textSecondary} />
              <Text style={[styles.readonlyText, { color: colors.textPrimary }]}>{categoryLabel(matched[0])}</Text>
              <Ionicons name="lock-closed-outline" size={14} color={colors.textTertiary} />
            </View>
          ) : (
            <PressableScale
              onPress={() => setShowCategories(true)}
              accessibilityRole="button"
              accessibilityLabel="Choose a category"
              style={[
                styles.readonly,
                { borderColor: touched && errors.category ? colors.error : colors.border, backgroundColor: colors.surface },
              ]}
            >
              <Ionicons name="pricetag-outline" size={16} color={colors.textSecondary} />
              <Text style={[styles.readonlyText, { color: selectedCategory ? colors.textPrimary : colors.textTertiary }]}>
                {selectedCategory ? categoryLabel(selectedCategory) : 'Select a category'}
              </Text>
              <Ionicons name="chevron-down" size={16} color={colors.textTertiary} />
            </PressableScale>
          )}
          {touched && errors.category && matched.length > 1 ? (
            <Text style={[styles.err, { color: colors.error }]}>{errors.category}</Text>
          ) : null}

          {/* Subject */}
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            Subject <Text style={{ color: colors.error }}>*</Text>
          </Text>
          <TextInput
            value={subject}
            onChangeText={setSubject}
            placeholder="Short summary of your request"
            placeholderTextColor={colors.textTertiary}
            maxLength={200}
            style={[...fieldStyle, touched && errors.subject ? { borderColor: colors.error } : null]}
            accessibilityLabel="Subject"
          />
          {touched && errors.subject ? <Text style={[styles.err, { color: colors.error }]}>{errors.subject}</Text> : null}

          {/* Description */}
          <Text style={[styles.label, { color: colors.textPrimary }]}>
            Detailed description <Text style={{ color: colors.error }}>*</Text>
          </Text>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="Explain what happened, when, and what you need"
            placeholderTextColor={colors.textTertiary}
            multiline
            maxLength={5000}
            textAlignVertical="top"
            style={[...fieldStyle, styles.textarea, touched && errors.description ? { borderColor: colors.error } : null]}
            accessibilityLabel="Detailed description"
          />
          {touched && errors.description ? <Text style={[styles.err, { color: colors.error }]}>{errors.description}</Text> : null}

          {/* Attachments */}
          <Text style={[styles.label, { color: colors.textPrimary }]}>Attachments (optional)</Text>
          {type === 'anonymous_feedback' ? (
            <Text style={[styles.hint, { color: colors.textSecondary }]}>
              Files are stored under a random name. Photos and documents can still contain identifying details, so check them first.
            </Text>
          ) : null}
          <HRAttachmentButtons att={att} />
          <HRAttachmentList att={att} />
        </ScrollView>

        <View style={[styles.footer, { borderTopColor: colors.border, backgroundColor: colors.background }]}>
          <PressableScale
            onPress={submit}
            disabled={saving || att.uploading}
            accessibilityRole="button"
            accessibilityLabel="Submit ticket"
            style={[styles.submit, { backgroundColor: colors.primaryFill, opacity: saving || att.uploading ? 0.6 : 1 }]}
          >
            {saving ? <ActivityIndicator color="#FFFFFF" /> : <Ionicons name="send" size={16} color="#FFFFFF" />}
            <Text style={styles.submitText}>{saving ? 'Submitting…' : att.uploading ? 'Uploading…' : 'Submit ticket'}</Text>
          </PressableScale>
        </View>
      </KeyboardAvoidingView>

      {/* Category picker */}
      <AppSheet visible={showCategories} onClose={() => setShowCategories(false)} title="Choose a category" maxHeight="80%">
        <View style={{ gap: 8 }}>
          {matched.map((c) => {
            const active = c.id === categoryId;
            return (
              <PressableScale
                key={c.id}
                onPress={() => {
                  haptics.select();
                  setPickedCategoryId(c.id);
                  setShowCategories(false);
                }}
                accessibilityRole="radio"
                accessibilityState={{ selected: active }}
                style={[
                  styles.catRow,
                  { borderColor: active ? colors.primary : colors.border, backgroundColor: colors.surface },
                ]}
              >
                <Text style={[styles.catText, { color: colors.textPrimary }]}>{categoryLabel(c)}</Text>
                {active ? <Ionicons name="checkmark-circle" size={18} color={colors.primary} /> : null}
              </PressableScale>
            );
          })}
        </View>
      </AppSheet>

      {/* Type guide */}
      <AppSheet visible={showGuide} onClose={() => setShowGuide(false)} title="Ticket type guide">
        <View style={{ gap: 14 }}>
          {TYPES.map((t) => (
            <View key={t} style={{ gap: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name={HR_TYPE_META[t].icon as keyof typeof Ionicons.glyphMap} size={16} color={colors.primary} />
                <Text style={[styles.guideTitle, { color: colors.textPrimary }]}>{HR_TYPE_META[t].label}</Text>
                <Text style={[styles.guideSub, { color: colors.textTertiary }]}>· {HR_TYPE_META[t].sub}</Text>
              </View>
              <Text style={[styles.guideText, { color: colors.textSecondary }]}>{HR_TYPE_META[t].note}</Text>
            </View>
          ))}
        </View>
      </AppSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 17, marginLeft: 4 },
  body: { padding: 16, gap: 8, paddingBottom: 32 },
  labelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 14, marginTop: 8 },
  link: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, marginTop: 8 },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  tile: { width: '48%', flexGrow: 1, borderRadius: 12, padding: 12, gap: 4, minHeight: 96 },
  tileLabel: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  tileSub: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  callout: { flexDirection: 'row', gap: 8, padding: 12, borderRadius: 12 },
  calloutText: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18 },
  readonly: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    minHeight: 48,
  },
  readonlyText: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 12, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  textarea: { minHeight: 140 },
  hint: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17 },
  err: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  footer: { padding: 16, borderTopWidth: StyleSheet.hairlineWidth },
  submit: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 12,
  },
  submitText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 15 },
  catRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
  },
  catText: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  guideTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  guideSub: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  guideText: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18 },
});
