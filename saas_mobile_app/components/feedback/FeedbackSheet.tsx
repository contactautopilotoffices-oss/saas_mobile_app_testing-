/**
 * FeedbackSheet — "Report a bug" for every role (port of web saas_one/frontend/components/ui/FeedbackModal.tsx).
 *
 * Same fields as web: category chips (web BUG_CATEGORIES), a required description, up to 3 screenshots.
 * Mobile adds the context web gets from the URL bar: the current screen goes in error_page_url, and app
 * version, platform and role are appended to the description (feedback_tickets has no columns for them).
 * Opened from the tenant home drawer (TenantDashboard) and GlobalNavigationDrawer.
 */
import React, { useState } from 'react';
import { View, Text, TextInput, ScrollView, StyleSheet, Platform, Alert } from 'react-native';
import { usePathname } from 'expo-router';
import { Image } from 'expo-image';
import Constants from 'expo-constants';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { Bug, Camera, ImagePlus, X, Palette, RefreshCw, TriangleAlert, Upload, Lock, Zap, Lightbulb, Send } from 'lucide-react-native';
import { OpsSheet } from '@/components/ops/Sheets';
import { FilterChip } from '@/components/ops/primitives';
import { OC, OF, OR, TINT } from '@/components/ops/theme';
import Tap from '@/components/ui/Tap';
import { useAuth } from '@/hooks/useAuth';
import { haptics } from '@/lib/haptics';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import { submitBugReport, uploadFeedbackImages, type FeedbackCategory, type FeedbackImage } from '@/services/feedbackService';

const MAX_IMAGES = 3;

// Web BUG_CATEGORIES, same ids and order; lucide icons stand in for the web's emoji.
const CATEGORIES: { id: FeedbackCategory; label: string; icon: any }[] = [
  { id: 'ui_broken', label: 'UI / Display', icon: Palette },
  { id: 'data_not_loading', label: 'Data loading', icon: RefreshCw },
  { id: 'wrong_data', label: 'Incorrect info', icon: TriangleAlert },
  { id: 'upload_failed', label: 'Upload issue', icon: Upload },
  { id: 'permission_error', label: 'Permission error', icon: Lock },
  { id: 'performance', label: 'Slow / lag', icon: Zap },
  { id: 'other', label: 'Other', icon: Lightbulb },
];

interface Props {
  visible: boolean;
  onClose: () => void;
  /** The open property (falls back to the user's first property, like web). */
  propertyId?: string | null;
}

export default function FeedbackSheet({ visible, onClose, propertyId }: Props) {
  const { membership } = useAuth();
  const pathname = usePathname();

  const [category, setCategory] = useState<FeedbackCategory>('ui_broken');
  const [text, setText] = useState('');
  const [images, setImages] = useState<FeedbackImage[]>([]);
  const [sending, setSending] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resolvedPropertyId = propertyId || membership?.properties?.[0]?.id || null;
  const role =
    (resolvedPropertyId && membership?.properties?.find((p: any) => p.id === resolvedPropertyId)?.role) ||
    membership?.org_role ||
    'unknown';
  const appVersion = Constants.expoConfig?.version ?? Constants.nativeApplicationVersion ?? '?';

  const reset = () => {
    setCategory('ui_broken');
    setText('');
    setImages([]);
    setProgress(null);
    setError(null);
  };

  const close = () => {
    if (sending) return;
    onClose();
  };

  const addAssets = async (assets: ImagePicker.ImagePickerAsset[]) => {
    const room = MAX_IMAGES - images.length;
    const picked: FeedbackImage[] = [];
    for (const a of assets.slice(0, room)) {
      try {
        // Web compresses to 1200px / ~800 KB before upload.
        const out = await ImageManipulator.manipulateAsync(a.uri, a.width && a.width > 1200 ? [{ resize: { width: 1200 } }] : [], {
          compress: 0.7,
          format: ImageManipulator.SaveFormat.JPEG,
          base64: true,
        });
        picked.push({ uri: out.uri, base64: out.base64 });
      } catch {
        picked.push({ uri: a.uri, base64: a.base64 ?? null });
      }
    }
    if (assets.length > room) toast.info(`Maximum ${MAX_IMAGES} screenshots allowed`);
    if (picked.length) {
      haptics.select();
      setImages((prev) => [...prev, ...picked].slice(0, MAX_IMAGES));
    }
  };

  const pick = async (source: 'camera' | 'library') => {
    if (images.length >= MAX_IMAGES) return;
    try {
      const perm =
        source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission needed', source === 'camera' ? 'Allow camera access to take a photo.' : 'Allow photo access to attach a screenshot.');
        return;
      }
      const res =
        source === 'camera'
          ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.85, allowsEditing: false })
          : await ImagePicker.launchImageLibraryAsync({
              mediaTypes: ['images'],
              quality: 0.85,
              allowsMultipleSelection: true,
              selectionLimit: MAX_IMAGES - images.length,
            });
      if (res.canceled || !res.assets?.length) return;
      await addAssets(res.assets);
    } catch (e) {
      setError(friendlyError(e, "Couldn't open the photos."));
    }
  };

  const removeImage = (idx: number) => {
    haptics.tap();
    setImages((prev) => prev.filter((_, i) => i !== idx));
  };

  const submit = async () => {
    const description = text.trim();
    if (!description) {
      haptics.error();
      setError('Please describe the issue');
      return;
    }
    setSending(true);
    setError(null);
    try {
      let attachments: string[] = [];
      if (images.length) {
        attachments = await uploadFeedbackImages(images, (done, total) =>
          setProgress(done < total ? `Uploading ${done + 1} of ${total}…` : 'Sending…'),
        );
      }
      setProgress('Sending…');
      const context = `\n\n— Sent from the mobile app v${appVersion} (${Platform.OS}) · role: ${role} · screen: ${pathname}`;
      await submitBugReport({
        organization_id: membership?.org_id ?? null,
        property_id: resolvedPropertyId,
        error_text: description + context,
        error_category: category,
        error_page_url: `app:${pathname}`,
        attachments,
      });
      setSending(false);
      reset();
      onClose();
      toast.success('Bug report sent', 'Thanks! Our team will look into it.');
    } catch (e) {
      haptics.error();
      setError(friendlyError(e, "Couldn't send the report. Please try again."));
      setSending(false);
      setProgress(null);
    }
  };

  const canSend = !!text.trim() && !sending;

  return (
    <OpsSheet visible={visible} onClose={close} title="Report a bug" maxHeight="90%">
      <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 8 }}>
        <View style={s.intro}>
          <View style={[s.introIcon, { backgroundColor: TINT.red.bg }]}>
            <Bug size={18} color={TINT.red.fg} />
          </View>
          <Text style={s.introText}>Tell us what went wrong. Org admins and the support team get your report.</Text>
        </View>

        <Text style={s.label}>Category</Text>
        <View style={s.chips}>
          {CATEGORIES.map((c) => (
            <View key={c.id} style={{ marginBottom: 8 }}>
              <FilterChip
                label={c.label}
                icon={c.icon}
                active={category === c.id}
                onPress={() => {
                  haptics.select();
                  setCategory(c.id);
                }}
              />
            </View>
          ))}
        </View>

        <Text style={s.label}>
          Describe the issue <Text style={{ color: OC.errorText }}>*</Text>
        </Text>
        <TextInput
          value={text}
          onChangeText={(v) => {
            setText(v);
            if (error) setError(null);
          }}
          placeholder="What happened? What page were you on? What steps reproduce this bug?"
          placeholderTextColor={OC.textSoft}
          multiline
          textAlignVertical="top"
          style={s.input}
          editable={!sending}
          maxLength={4000}
        />

        <Text style={s.label}>
          Screenshots <Text style={s.optional}>(optional, max {MAX_IMAGES})</Text>
        </Text>
        <View style={s.thumbs}>
          {images.map((img, idx) => (
            <View key={img.uri + idx} style={s.thumb}>
              <Image source={{ uri: img.uri }} style={StyleSheet.absoluteFill} contentFit="cover" />
              {!sending && (
                <Tap onPress={() => removeImage(idx)} style={s.thumbX} hitSlop={8} accessibilityLabel={`Remove screenshot ${idx + 1}`}>
                  <X size={12} color="#fff" />
                </Tap>
              )}
            </View>
          ))}
          {images.length < MAX_IMAGES && !sending && (
            <>
              <Tap onPress={() => pick('camera')} style={s.addTile} accessibilityLabel="Take a photo">
                <Camera size={20} color={OC.primaryDark} />
                <Text style={s.addText}>Camera</Text>
              </Tap>
              <Tap onPress={() => pick('library')} style={s.addTile} accessibilityLabel="Add from gallery">
                <ImagePlus size={20} color={OC.primaryDark} />
                <Text style={s.addText}>Gallery</Text>
              </Tap>
            </>
          )}
        </View>

        <View style={s.ctxBox}>
          <Text style={s.ctxText} numberOfLines={2}>
            Attached automatically: app v{appVersion} · {Platform.OS} · {role} · {pathname}
          </Text>
        </View>

        {error ? <Text style={s.error}>{error}</Text> : null}

        <Tap
          onPress={submit}
          disabled={!canSend}
          haptic="tap"
          style={[s.submit, !canSend && { opacity: sending ? 0.75 : 0.45 }]}
          accessibilityRole="button"
          accessibilityState={{ disabled: !canSend, busy: sending }}
        >
          <Send size={16} color="#fff" />
          <Text style={s.submitText}>{sending ? progress ?? 'Sending…' : 'Submit bug report'}</Text>
        </Tap>
      </ScrollView>
    </OpsSheet>
  );
}

const s = StyleSheet.create({
  intro: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: OR.md, backgroundColor: '#F4F7F8', marginBottom: 16 },
  introIcon: { width: 34, height: 34, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  introText: { flex: 1, fontFamily: OF.body, fontSize: 13, lineHeight: 18, color: OC.textMuted },
  label: { fontFamily: OF.display, fontSize: 13, color: OC.text, marginBottom: 8 },
  optional: { fontFamily: OF.bodyRegular, fontSize: 12, color: OC.textSoft },
  chips: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8 },
  input: {
    minHeight: 120,
    borderWidth: 1,
    borderColor: OC.border,
    borderRadius: OR.md,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 12,
    fontFamily: OF.body,
    fontSize: 14,
    color: OC.text,
    backgroundColor: '#fff',
    marginBottom: 16,
  },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 },
  thumb: { width: 76, height: 76, borderRadius: OR.sm, overflow: 'hidden', borderWidth: 1, borderColor: OC.border, backgroundColor: '#F4F7F8' },
  thumbX: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(0,0,0,0.65)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  addTile: {
    width: 76,
    height: 76,
    borderRadius: OR.sm,
    borderWidth: 1.5,
    borderStyle: 'dashed',
    borderColor: OC.border,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: '#F8FAFB',
  },
  addText: { fontFamily: OF.body, fontSize: 11, color: OC.primaryDark },
  ctxBox: { paddingVertical: 8, paddingHorizontal: 12, borderRadius: OR.sm, backgroundColor: TINT.slate.bg, marginBottom: 12 },
  ctxText: { fontFamily: OF.bodyRegular, fontSize: 11, color: OC.textMuted },
  error: { fontFamily: OF.body, fontSize: 13, color: OC.errorText, marginBottom: 10 },
  submit: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 50,
    borderRadius: OR.md,
    backgroundColor: OC.navy,
  },
  submitText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
});
