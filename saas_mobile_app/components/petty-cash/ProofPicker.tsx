/**
 * ProofPicker — mobile counterpart of web components/pettyCash/ProofUpload.tsx.
 *
 * Takes photos (camera) or picks images (gallery), uploads each to POST /api/petty-cash/upload and keeps the
 * returned `{ upload_id, file_name, file_type }` list. When `onOcrExtracted` is given, each image is also sent
 * to POST /api/petty-cash/ocr (Vision AI + Fraud Guard), like web.
 *
 *   <ProofPicker org={orgId} value={proofs} onChange={setProofs} onBusyChange={setUploading} label="Proofs" />
 *
 * PDFs: the app has no document picker dependency, so only images can be attached from mobile.
 */
import React, { useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import PressableScale from '@/components/ui/PressableScale';
import { PcButton, PcLabel } from './PcBits';
import { pettyCashService, type PettyCashOcrData, type PettyCashUpload } from '@/services/pettyCashService';

export default function ProofPicker({
  org,
  value,
  onChange,
  disabled,
  requestId,
  onBusyChange,
  onOcrExtracted,
  label = 'Proofs',
}: {
  org: string;
  value: PettyCashUpload[];
  onChange: (files: PettyCashUpload[]) => void;
  disabled?: boolean;
  requestId?: string;
  onBusyChange?: (busy: boolean) => void;
  onOcrExtracted?: (data: PettyCashOcrData) => void;
  label?: string;
}) {
  const { colors } = useTheme();
  const [busy, setBusy] = useState(false);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [error, setError] = useState('');

  const pick = async (camera: boolean) => {
    setError('');
    try {
      const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        toast.warning('Permission needed', `Allow ${camera ? 'camera' : 'photo library'} access to attach bills.`);
        return;
      }
      const result = camera
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.8 })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, allowsMultipleSelection: true });
      if (result.canceled || !result.assets?.length) return;
      setBusy(true);
      onBusyChange?.(true);
      const uploaded = [...value];
      try {
        for (const asset of result.assets) {
          if (asset.fileSize && asset.fileSize > 15 * 1024 * 1024) throw new Error('Each file must be up to 15MB');
          const mime = (asset.mimeType || 'image/jpeg').toLowerCase().replace('image/jpg', 'image/jpeg');
          const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
          const name = asset.fileName || `receipt_${Date.now()}.${ext}`;
          const up = await pettyCashService.uploadReceipt(asset.uri, name, mime, org);
          uploaded.push(up);
          if (onOcrExtracted) {
            setOcrBusy(true);
            try {
              const ocr = await pettyCashService.ocrReceipt(asset.uri, name, mime, org, requestId);
              if (ocr) onOcrExtracted(ocr);
            } catch (ocrErr) {
              console.warn('OCR extraction warning:', ocrErr);
            } finally {
              setOcrBusy(false);
            }
          }
        }
        onChange([...uploaded]);
      } catch (e) {
        if (uploaded.length > value.length) onChange([...uploaded]);
        setError(friendlyError(e, 'Upload failed'));
      } finally {
        setBusy(false);
        onBusyChange?.(false);
      }
    } catch {
      toast.error('Could not open the camera or gallery');
    }
  };

  return (
    <View style={styles.wrap}>
      <PcLabel>{label}</PcLabel>
      <Text style={[styles.hint, { color: colors.textTertiary }]}>JPEG, PNG or WebP images; up to 15MB each</Text>
      <View style={styles.row}>
        <PcButton compact tone="secondary" icon="camera-outline" label="Camera" disabled={busy || disabled} onPress={() => pick(true)} style={{ flex: 1 }} />
        <PcButton compact tone="secondary" icon="images-outline" label="Gallery" disabled={busy || disabled} onPress={() => pick(false)} style={{ flex: 1 }} />
      </View>
      {busy ? (
        <View style={styles.status}>
          <ActivityIndicator size="small" color={colors.primary} />
          <Text style={[styles.statusText, { color: colors.textSecondary }]}>{ocrBusy ? 'Analyzing receipt with Vision AI…' : 'Uploading document…'}</Text>
        </View>
      ) : null}
      {error ? <Text style={[styles.error, { color: colors.error }]}>{error}</Text> : null}
      {value.length > 0 ? (
        <View style={[styles.list, { borderColor: colors.border }]}>
          <View style={styles.listHead}>
            <Text style={[styles.listTitle, { color: colors.textSecondary }]}>Attached ({value.length})</Text>
            <PressableScale haptic="select" disabled={busy || disabled} onPress={() => onChange([])}>
              <Text style={[styles.clear, { color: colors.error }]}>Clear all</Text>
            </PressableScale>
          </View>
          {value.map((file) => (
            <View key={file.upload_id} style={styles.fileRow}>
              <Ionicons name="document-text-outline" size={16} color={colors.primary} />
              <Text style={[styles.fileName, { color: colors.textPrimary }]} numberOfLines={1}>
                {file.file_name}
              </Text>
              <PressableScale
                haptic="select"
                accessibilityLabel={`Remove ${file.file_name}`}
                disabled={busy || disabled}
                onPress={() => onChange(value.filter((f) => f.upload_id !== file.upload_id))}
                style={styles.remove}
              >
                <Ionicons name="close" size={16} color={colors.textSecondary} />
              </PressableScale>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: 12 },
  hint: { fontFamily: 'Urbanist-Regular', fontSize: 11, marginBottom: 8 },
  row: { flexDirection: 'row', gap: 8 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  statusText: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  error: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 8 },
  list: { borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 10, gap: 6 },
  listHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  listTitle: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  clear: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  fileName: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 13 },
  remove: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
});
