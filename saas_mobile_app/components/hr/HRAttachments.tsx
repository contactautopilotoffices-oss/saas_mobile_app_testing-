/**
 * Attachments for HR tickets and replies. Files go to POST /api/hr/upload (never straight to storage);
 * `anonymous` makes the server store them under a random, non-identifying name.
 *
 *   const att = useHrAttachments(type === 'anonymous_feedback');
 *   <HRAttachmentButtons att={att} />
 *   <HRAttachmentList att={att} />
 *   att.uploading → disable submit;  att.urls → attachment_urls
 */
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useTheme } from '@/context';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import { toast } from '@/lib/toast';
import { pickDocument, openDocumentUrl } from '@/components/ppm/mobile/pickDocument';
import { hrService, hrErrorMessage, type PickedHRFile } from '@/services/hrService';
import { resolveStorageUrl } from '@/lib/storageUrl';
import { attachmentName } from './hrUi';

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_FILES = 5;
const DOC_EXTENSIONS = ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'jpg', 'jpeg', 'png'];

export interface HRAttachmentItem {
  key: string;
  name: string;
  status: 'uploading' | 'done' | 'error';
  url?: string;
}

export interface HRAttachmentsState {
  items: HRAttachmentItem[];
  uploading: boolean;
  urls: string[];
  canAdd: boolean;
  pickCamera: () => void;
  pickGallery: () => void;
  pickFile: () => void;
  remove: (key: string) => void;
  reset: () => void;
}

export function useHrAttachments(anonymous: boolean): HRAttachmentsState {
  const [items, setItems] = useState<HRAttachmentItem[]>([]);
  const seq = useRef(0);
  const anonRef = useRef(anonymous);
  anonRef.current = anonymous;

  const upload = useCallback(async (file: PickedHRFile) => {
    if (file.size && file.size > MAX_BYTES) {
      toast.error('File is too large', 'Choose a file up to 15 MB.');
      return;
    }
    seq.current += 1;
    const key = `att_${seq.current}`;
    setItems((prev) => [...prev, { key, name: file.name, status: 'uploading' }]);
    try {
      const res = await hrService.uploadAttachment(file, anonRef.current);
      setItems((prev) => prev.map((i) => (i.key === key ? { ...i, status: 'done', url: res.url } : i)));
    } catch (err) {
      setItems((prev) => prev.map((i) => (i.key === key ? { ...i, status: 'error' } : i)));
      toast.error(hrErrorMessage(err, 'Could not upload the file.'));
    }
  }, []);

  const fromAsset = (a: ImagePicker.ImagePickerAsset): PickedHRFile => {
    const ext = (a.mimeType?.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
    return {
      uri: a.uri,
      name: a.fileName || `photo_${Date.now()}.${ext}`,
      mimeType: a.mimeType || 'image/jpeg',
      size: a.fileSize,
    };
  };

  const pickCamera = useCallback(async () => {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) {
        toast.warning('Camera permission is needed', 'Allow camera access in Settings to take a photo.');
        return;
      }
      const res = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.7 });
      if (res.canceled || !res.assets?.[0]) return;
      await upload(fromAsset(res.assets[0]));
    } catch (err) {
      toast.fromError(err, 'Could not open the camera.');
    }
  }, [upload]);

  const pickGallery = useCallback(async () => {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
      if (res.canceled || !res.assets?.[0]) return;
      await upload(fromAsset(res.assets[0]));
    } catch (err) {
      toast.fromError(err, 'Could not open the gallery.');
    }
  }, [upload]);

  const pickFile = useCallback(async () => {
    try {
      const doc = await pickDocument({ extensions: DOC_EXTENSIONS, maxBytes: MAX_BYTES });
      if (!doc) return;
      await upload({ uri: doc.uri, name: doc.name, mimeType: doc.mimeType, size: doc.size });
    } catch (err) {
      toast.error(err instanceof Error && err.message ? err.message : 'Could not attach the file.');
    }
  }, [upload]);

  const remove = useCallback((key: string) => setItems((prev) => prev.filter((i) => i.key !== key)), []);
  const reset = useCallback(() => setItems([]), []);

  return useMemo(
    () => ({
      items,
      uploading: items.some((i) => i.status === 'uploading'),
      urls: items.filter((i) => i.status === 'done' && i.url).map((i) => i.url as string),
      canAdd: items.length < MAX_FILES,
      pickCamera,
      pickGallery,
      pickFile,
      remove,
      reset,
    }),
    [items, pickCamera, pickGallery, pickFile, remove, reset]
  );
}

/** Camera / Gallery / File buttons. `compact` shows one paperclip that opens a chooser. */
export function HRAttachmentButtons({ att, compact }: { att: HRAttachmentsState; compact?: boolean }) {
  const { colors } = useTheme();
  if (compact) {
    return (
      <IconButton
        icon="attach"
        accessibilityLabel="Attach a file"
        disabled={!att.canAdd}
        onPress={() =>
          Alert.alert('Attach', 'Add a photo or a document', [
            { text: 'Camera', onPress: att.pickCamera },
            { text: 'Gallery', onPress: att.pickGallery },
            { text: 'Document', onPress: att.pickFile },
            { text: 'Cancel', style: 'cancel' },
          ])
        }
        color={colors.textSecondary}
      />
    );
  }
  const btn = (icon: keyof typeof Ionicons.glyphMap, label: string, onPress: () => void) => (
    <PressableScale
      key={label}
      onPress={onPress}
      disabled={!att.canAdd}
      accessibilityLabel={`Attach from ${label}`}
      style={[styles.pickBtn, { borderColor: colors.border, backgroundColor: colors.surface, opacity: att.canAdd ? 1 : 0.5 }]}
    >
      <Ionicons name={icon} size={18} color={colors.primary} />
      <Text style={[styles.pickText, { color: colors.textPrimary }]}>{label}</Text>
    </PressableScale>
  );
  return (
    <View style={styles.pickRow}>
      {btn('camera-outline', 'Camera', att.pickCamera)}
      {btn('images-outline', 'Gallery', att.pickGallery)}
      {btn('document-attach-outline', 'Document', att.pickFile)}
    </View>
  );
}

export function HRAttachmentList({ att }: { att: HRAttachmentsState }) {
  const { colors } = useTheme();
  if (!att.items.length) return null;
  return (
    <View style={{ gap: 6 }}>
      {att.items.map((i) => (
        <View key={i.key} style={[styles.item, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          {i.status === 'uploading' ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <Ionicons
              name={i.status === 'error' ? 'alert-circle' : 'checkmark-circle'}
              size={18}
              color={i.status === 'error' ? colors.error : colors.success}
            />
          )}
          <Text style={[styles.itemName, { color: colors.textPrimary }]} numberOfLines={1}>
            {i.name}
          </Text>
          <Text style={[styles.itemState, { color: i.status === 'error' ? colors.error : colors.textTertiary }]}>
            {i.status === 'uploading' ? 'Uploading…' : i.status === 'error' ? 'Failed' : 'Ready'}
          </Text>
          <IconButton icon="close" size={18} accessibilityLabel={`Remove ${i.name}`} onPress={() => att.remove(i.key)} />
        </View>
      ))}
    </View>
  );
}

/**
 * Tappable list of stored attachment URLs (ticket or comment). Web may store relative `/api/storage/<bucket>/<path>`
 * links (its storage proxy); they are resolved to the public object URL before opening.
 */
export function HRAttachmentLinks({ urls }: { urls: string[] | null | undefined }) {
  const { colors } = useTheme();
  if (!urls?.length) return null;
  return (
    <View style={{ gap: 6 }}>
      {urls.map((u, idx) => (
        <PressableScale
          key={`${u}_${idx}`}
          onPress={() => openDocumentUrl(resolveStorageUrl(u))}
          accessibilityRole="link"
          accessibilityLabel={`Open attachment ${idx + 1}`}
          style={[styles.link, { borderColor: colors.border }]}
        >
          <Ionicons name="document-attach-outline" size={16} color={colors.primary} />
          <Text style={[styles.linkText, { color: colors.primary }]} numberOfLines={1}>
            {attachmentName(u)}
          </Text>
          <Ionicons name="open-outline" size={14} color={colors.textTertiary} />
        </PressableScale>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pickRow: { flexDirection: 'row', gap: 8 },
  pickBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  pickText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: 10, borderRadius: 10, borderWidth: 1 },
  itemName: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 13 },
  itemState: { fontFamily: 'Urbanist-SemiBold', fontSize: 11 },
  link: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 10, borderWidth: 1 },
  linkText: { flex: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
});
