// @ts-nocheck
/**
 * Small shared pieces for the PO detail workspace / PO Approvals / PO Generator screens.
 *
 *   const file = await choosePoFile();            // PDF or image (web accept="application/pdf,image/*"); null when cancelled
 *   <PoCard title="PO particulars"><PoRow label="PO number" value={po.po_number} /></PoCard>
 *   <StatusDot status={p.status} />               // web liveStatusMeta label + Payment Tracker signal colour
 */
import React from 'react';
import { Alert, View, Text, StyleSheet } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { useTheme } from '@/context';
import { pickDocument, openDocumentUrl } from '@/components/ppm/mobile/pickDocument';
import { toneText } from '@/components/procurement/CatalogUi';
import { liveStatusMeta, PAY_STATUS_META } from '@/services/accounts/roles';
import type { PickedUpload } from '@/services/poService';
import { format, parseISO } from 'date-fns';

export { openDocumentUrl };

/** Server limit in /api/accounts/upload. */
export const PO_UPLOAD_MAX_BYTES = 15 * 1024 * 1024;

export const fmtDate = (d?: string | null) => {
  if (!d) return '—';
  try {
    return format(parseISO(d), 'dd/MM/yyyy');
  } catch {
    return '—';
  }
};
export const fmtDateTime = (d?: string | null) => {
  if (!d) return '—';
  try {
    return format(parseISO(d), 'dd/MM/yyyy HH:mm');
  } catch {
    return '—';
  }
};

async function pickImage(source: 'camera' | 'gallery'): Promise<PickedUpload | null> {
  const perm =
    source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error(source === 'camera' ? 'Allow camera access to take a photo.' : 'Allow photo access to pick a picture.');
  const opts = { mediaTypes: ['images'], quality: 0.8, allowsEditing: false };
  const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  if ((a.fileSize ?? 0) > PO_UPLOAD_MAX_BYTES) throw new Error('File exceeds 15MB');
  const mime = a.mimeType && /^image\//.test(a.mimeType) ? a.mimeType : 'image/jpeg';
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const base = (a.fileName || `photo-${Date.now()}`).replace(/\.[^.]*$/, '').replace(/[\\/:]/g, '_');
  return { uri: a.uri, name: `${base}.${ext}`, mimeType: mime };
}

/** Ask where the file comes from (camera, photos, PDF), then pick it. Resolves null when cancelled. */
export function choosePoFile(title = 'Choose a file', message = 'PDF, JPG or PNG'): Promise<PickedUpload | null> {
  return new Promise((resolve, reject) => {
    const go = (fn: () => Promise<PickedUpload | null>) => fn().then(resolve, reject);
    Alert.alert(
      title,
      message,
      [
        { text: 'Take a photo', onPress: () => go(() => pickImage('camera')) },
        { text: 'Choose a photo', onPress: () => go(() => pickImage('gallery')) },
        {
          text: 'Choose a PDF',
          onPress: () =>
            go(async () => {
              const d = await pickDocument({ extensions: ['pdf', 'jpg', 'jpeg', 'png'], maxBytes: PO_UPLOAD_MAX_BYTES });
              return d ? { uri: d.uri, name: d.name, mimeType: d.mimeType } : null;
            }),
        },
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(null) },
      ],
      { cancelable: true, onDismiss: () => resolve(null) }
    );
  });
}

const LIVE_KEYS = ['to_align', 'pre_aligned', 'aligned', 'completed', 'cancelled'];

/** web liveStatusMeta(status) label, coloured with the Payment Tracker signal set (PAY_STATUS_META). */
export function liveStatus(status?: string | null): { label: string; color: string } {
  const key = LIVE_KEYS.includes(status || '') ? status : 'to_align';
  return { label: liveStatusMeta(status).label, color: PAY_STATUS_META[key].color };
}

export function StatusDot({ label, color, size = 12 }: { label: string; color: string; size?: number }) {
  const { isDark } = useTheme();
  const fg = toneText(color, isDark);
  return (
    <View style={s.dotRow}>
      <View style={[s.dot, { backgroundColor: color }]} />
      <Text style={{ color: fg, fontFamily: 'Urbanist-Bold', fontSize: size }}>{label}</Text>
    </View>
  );
}

/** The PO's own approval state from Zoho (web AccountsDashboard PoApprovalLine). */
const PO_APPROVAL: Record<string, { label: string; tone: 'amber' | 'green' | 'grey' | 'red' }> = {
  pending_approval: { label: 'Awaiting approval', tone: 'amber' },
  submitted: { label: 'Awaiting approval', tone: 'amber' },
  approved: { label: 'PO approved', tone: 'green' },
  open: { label: 'PO approved', tone: 'green' },
  partially_billed: { label: 'Partly billed', tone: 'grey' },
  billed: { label: 'Billed', tone: 'grey' },
  closed: { label: 'Closed', tone: 'grey' },
  cancelled: { label: 'PO cancelled', tone: 'red' },
  rejected: { label: 'PO rejected', tone: 'red' },
};
export function PoApprovalLine({ status }: { status?: string | null }) {
  const { colors, isDark } = useTheme();
  if (!status) return null;
  const m = PO_APPROVAL[status] ?? { label: status.replace(/_/g, ' '), tone: 'grey' };
  const color =
    m.tone === 'amber'
      ? isDark ? '#FBBF24' : '#B45309'
      : m.tone === 'green'
        ? isDark ? '#34D399' : '#047857'
        : m.tone === 'red'
          ? isDark ? '#F87171' : '#DC2626'
          : colors.textTertiary;
  return <Text style={{ color, fontFamily: 'Urbanist-SemiBold', fontSize: 11 }}>{m.label}</Text>;
}

export function PoCard({ title, right, children, style, padded = true }: any) {
  const { colors } = useTheme();
  return (
    <View style={[s.card, { backgroundColor: colors.surface, borderColor: colors.border }, !padded && { padding: 0 }, style]}>
      {title ? (
        <View style={[s.cardHead, !padded && { paddingHorizontal: 14, paddingTop: 12 }]}>
          <Text style={[s.cardTitle, { color: colors.textSecondary }]}>{title}</Text>
          {right || null}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function PoRow({ label, value, bold, accent }: { label: string; value: React.ReactNode; bold?: boolean; accent?: string }) {
  const { colors } = useTheme();
  return (
    <View style={s.row}>
      <Text style={[s.rowLabel, { color: colors.textTertiary }]}>{label}</Text>
      <Text style={[s.rowValue, { color: accent || colors.textPrimary, fontWeight: bold ? '800' : '600' }]} selectable>
        {value}
      </Text>
    </View>
  );
}

export const s = StyleSheet.create({
  dotRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, marginBottom: 12 },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, gap: 8 },
  cardTitle: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.6, textTransform: 'uppercase', flexShrink: 1 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, paddingVertical: 4 },
  rowLabel: { fontFamily: 'Urbanist-Regular', fontSize: 13, flexShrink: 0, maxWidth: '45%' },
  rowValue: { fontFamily: 'Urbanist-Regular', fontSize: 13, flex: 1, textAlign: 'right', fontVariant: ['tabular-nums'] },
});
