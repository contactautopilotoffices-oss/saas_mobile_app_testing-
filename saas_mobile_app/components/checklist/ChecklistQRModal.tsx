import React, { useMemo, useRef, useState } from 'react';
import { View, Text, Modal, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import * as Sharing from 'expo-sharing';
import * as MediaLibrary from 'expo-media-library';
import { File, Paths } from 'expo-file-system';
import { Share2, Download, QrCode } from 'lucide-react-native';
import { toast } from '@/lib/toast';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { encodeQR } from './qrEncoder';

/**
 * QR payload for a checklist template. Web's scanner (UniversalQRScannerModal.detectQRType)
 * reads any JSON with `template_id` as a checklist and opens /checklist/<id>; the app scanner
 * (checklist/scan.tsx) parses the same JSON.
 */
export function checklistQRPayload(templateId: string): string {
  return JSON.stringify({ type: 'checklist', template_id: templateId });
}

interface Props {
  visible: boolean;
  templateId: string | null;
  title?: string;
  subtitle?: string;
  onClose: () => void;
}

const QUIET = 4;

export default function ChecklistQRModal({ visible, templateId, title, subtitle, onClose }: Props) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const svgRef = useRef<any>(null);
  const [busy, setBusy] = useState<'share' | 'save' | null>(null);

  const { path, dim } = useMemo(() => {
    if (!templateId) return { path: '', dim: 0 };
    try {
      const matrix = encodeQR(checklistQRPayload(templateId));
      let d = '';
      matrix.forEach((row, y) =>
        row.forEach((dark, x) => {
          if (dark) d += `M${x + QUIET} ${y + QUIET}h1v1h-1z`;
        }),
      );
      return { path: d, dim: matrix.length + QUIET * 2 };
    } catch {
      return { path: '', dim: 0 };
    }
  }, [templateId]);

  // Render the SVG to a PNG file in the cache folder
  const writePng = () =>
    new Promise<string>((resolve, reject) => {
      if (!svgRef.current?.toDataURL) {
        reject(new Error('QR image is not ready'));
        return;
      }
      svgRef.current.toDataURL(
        (base64: string) => {
          try {
            const safe = (title || 'checklist').replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 40);
            const file = new File(Paths.cache, `Checklist_QR_${safe}_${Date.now()}.png`);
            file.create();
            file.write(base64, { encoding: 'base64' });
            resolve(file.uri);
          } catch (err) {
            reject(err);
          }
        },
        { width: 1024, height: 1024 },
      );
    });

  const handleShare = async () => {
    setBusy('share');
    try {
      const uri = await writePng();
      if (!(await Sharing.isAvailableAsync())) {
        toast.info('Sharing unavailable', 'Sharing is not available on this device.');
        return;
      }
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: title || 'Checklist QR', UTI: 'public.png' });
    } catch (err: any) {
      toast.fromError(err, "Couldn't share the QR code.");
    } finally {
      setBusy(null);
    }
  };

  const handleSave = async () => {
    setBusy('save');
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        toast.warning('Permission needed', 'Allow media library access to save the QR code.');
        return;
      }
      const uri = await writePng();
      await MediaLibrary.saveToLibraryAsync(uri);
      toast.success('QR code saved to gallery', 'Print it and place it at the checklist location.');
    } catch (err: any) {
      toast.fromError(err, "Couldn't save the QR code.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <QrCode size={18} color={colors.text} />
              <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>
                Checklist QR
              </Text>
            </View>
            <IconButton accessibilityLabel="Close" onPress={onClose} size={20} color={colors.textSecondary} style={{ marginRight: -10 }} />
          </View>

          <View style={styles.qrWrap}>
            {dim > 0 ? (
              <Svg ref={svgRef} width={240} height={240} viewBox={`0 0 ${dim} ${dim}`}>
                <Rect x={0} y={0} width={dim} height={dim} fill="#FFFFFF" />
                <Path d={path} fill="#000000" />
              </Svg>
            ) : (
              <Text style={{ color: colors.textSecondary, fontFamily: 'Urbanist-Medium' }}>Could not create QR code</Text>
            )}
          </View>

          {!!title && (
            <Text style={[styles.tplTitle, { color: colors.text }]} numberOfLines={2}>
              {title}
            </Text>
          )}
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            {subtitle || 'Scan with the app or web scanner to open this checklist.'}
          </Text>

          <View style={styles.actions}>
            <TouchableOpacity
              style={[styles.actionBtn, { borderColor: colors.border }]}
              onPress={handleSave}
              disabled={!!busy || dim === 0}
            >
              {busy === 'save' ? <ActivityIndicator size="small" color={colors.text} /> : <Download size={16} color={colors.text} />}
              <Text style={[styles.actionText, { color: colors.text }]}>SAVE</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill }]}
              onPress={handleShare}
              disabled={!!busy || dim === 0}
            >
              {busy === 'share' ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Share2 size={16} color="#FFFFFF" />}
              <Text style={[styles.actionText, { color: '#FFFFFF' }]}>SHARE / PRINT</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
      <AppToast />
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 360, borderRadius: 20, borderWidth: 1, padding: 20 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 },
  title: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  qrWrap: { alignSelf: 'center', padding: 8, backgroundColor: '#FFFFFF', borderRadius: 12 },
  tplTitle: { fontSize: 15, fontFamily: 'Urbanist-Bold', textAlign: 'center', marginTop: 14 },
  hint: { fontSize: 12, fontFamily: 'Urbanist-Medium', textAlign: 'center', marginTop: 4 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 18 },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  actionText: { fontSize: 12, fontFamily: 'Urbanist-Bold', letterSpacing: 1 },
});
