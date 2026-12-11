import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, Modal, TouchableOpacity, StyleSheet, ActivityIndicator, Share, Linking } from 'react-native';
import { toast } from '@/lib/toast';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import Svg, { Path, Rect } from 'react-native-svg';
import * as Sharing from 'expo-sharing';
import * as MediaLibrary from 'expo-media-library';
import { File, Paths } from 'expo-file-system';
import { Share2, Download, QrCode, ExternalLink, Link2 } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { encodeQR } from '@/components/checklist/qrEncoder';
import { vmsService } from '@/services/vmsService';

/**
 * Visitor kiosk link + QR — port of web ClientQRGeneratorModal variant 'visitor-kiosk'
 * (ClientQRGeneratorModal.tsx:42-45): the public web kiosk at `${webOrigin}/kiosk/<propertyId>`.
 * The URL comes from the server (same web origin as the invite route), the QR is drawn with
 * the app's local encoder (components/checklist/qrEncoder.ts) like ChecklistQRModal.
 * Web's copy / download / print map to share link, open, share QR image and save to gallery.
 */

const QUIET = 4;

interface Props {
  visible: boolean;
  propertyId: string;
  onClose: () => void;
}

export default function KioskLinkModal({ visible, propertyId, onClose }: Props) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const svgRef = useRef<any>(null);
  const [url, setUrl] = useState<string>('');
  const [propertyName, setPropertyName] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'share' | 'save' | null>(null);

  useEffect(() => {
    if (!visible || !propertyId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    vmsService.getKioskLink(propertyId).then((res) => {
      if (cancelled) return;
      if (res.success && res.data) {
        setUrl(res.data.url);
        setPropertyName(res.data.property_name || '');
      } else {
        setError(String(res.error || 'Could not load the kiosk link'));
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [visible, propertyId]);

  const { path, dim } = useMemo(() => {
    if (!url) return { path: '', dim: 0 };
    try {
      const matrix = encodeQR(url);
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
  }, [url]);

  const writePng = () =>
    new Promise<string>((resolve, reject) => {
      if (!svgRef.current?.toDataURL) {
        reject(new Error('QR image is not ready'));
        return;
      }
      svgRef.current.toDataURL(
        (base64: string) => {
          try {
            const safe = (propertyName || 'property').replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 40);
            const file = new File(Paths.cache, `Visitor_Kiosk_QR_${safe}_${Date.now()}.png`);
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

  const handleShareLink = async () => {
    if (!url) return;
    try {
      await Share.share({ message: url, url, title: 'Visitor Kiosk Link' });
    } catch {
      // dismissed
    }
  };

  const handleOpen = async () => {
    if (!url) return;
    try {
      await Linking.openURL(url);
    } catch (err: any) {
      toast.fromError(err, "Couldn't open the link.");
    }
  };

  const handleShareQr = async () => {
    setBusy('share');
    try {
      const uri = await writePng();
      if (!(await Sharing.isAvailableAsync())) {
        toast.info('Sharing unavailable', 'Sharing is not available on this device.');
        return;
      }
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Visitor Kiosk QR', UTI: 'public.png' });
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
      toast.success('QR code saved to gallery', 'Print it and place it at the reception.');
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
                Visitor Kiosk Link
              </Text>
            </View>
            <IconButton accessibilityLabel="Close" onPress={onClose} size={20} color={colors.textSecondary} style={{ marginRight: -10 }} />
          </View>

          <Text style={[styles.blurb, { color: colors.textSecondary }]}>
            Open this link on the lobby tablet to run the check-in kiosk, or print the QR so visitors can check
            themselves in from their own phone. No login required.
          </Text>

          <View style={styles.qrWrap}>
            {loading ? (
              <View style={styles.qrPlaceholder}>
                <ActivityIndicator color="#000" />
              </View>
            ) : dim > 0 ? (
              <Svg ref={svgRef} width={220} height={220} viewBox={`0 0 ${dim} ${dim}`}>
                <Rect x={0} y={0} width={dim} height={dim} fill="#FFFFFF" />
                <Path d={path} fill="#000000" />
              </Svg>
            ) : (
              <View style={styles.qrPlaceholder}>
                <Text style={{ color: '#475569', fontFamily: 'Urbanist-Medium', textAlign: 'center' }}>
                  {error || 'Could not create QR code'}
                </Text>
              </View>
            )}
          </View>

          {!!propertyName && (
            <Text style={[styles.propName, { color: colors.text }]} numberOfLines={1}>
              {propertyName}
            </Text>
          )}
          <Text style={[styles.caption, { color: colors.textSecondary }]}>Scan to Check In as a Visitor</Text>

          {!!url && (
            <View style={[styles.urlBox, { borderColor: colors.border }]}>
              <Link2 size={14} color={colors.textSecondary} />
              <Text style={[styles.urlText, { color: colors.text }]} numberOfLines={2} selectable>
                {url}
              </Text>
            </View>
          )}

          <View style={styles.actions}>
            <TouchableOpacity style={[styles.actionBtn, { borderColor: colors.border }]} onPress={handleShareLink} disabled={!url}>
              <Share2 size={16} color={colors.text} />
              <Text style={[styles.actionText, { color: colors.text }]}>SHARE LINK</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.actionBtn, { borderColor: colors.border }]} onPress={handleOpen} disabled={!url}>
              <ExternalLink size={16} color={colors.text} />
              <Text style={[styles.actionText, { color: colors.text }]}>OPEN</Text>
            </TouchableOpacity>
          </View>
          <View style={[styles.actions, { marginTop: 10 }]}>
            <TouchableOpacity
              style={[styles.actionBtn, { borderColor: colors.border }]}
              onPress={handleSave}
              disabled={!!busy || dim === 0}
            >
              {busy === 'save' ? <ActivityIndicator size="small" color={colors.text} /> : <Download size={16} color={colors.text} />}
              <Text style={[styles.actionText, { color: colors.text }]}>SAVE QR</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.actionBtn, { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill }]}
              onPress={handleShareQr}
              disabled={!!busy || dim === 0}
            >
              {busy === 'share' ? <ActivityIndicator size="small" color="#FFFFFF" /> : <QrCode size={16} color="#FFFFFF" />}
              <Text style={[styles.actionText, { color: '#FFFFFF' }]}>SHARE / PRINT QR</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
      <AppToast />
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  card: { width: '100%', maxWidth: 380, borderRadius: 20, borderWidth: 1, padding: 20 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  title: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  blurb: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginBottom: 14, lineHeight: 17 },
  qrWrap: { alignSelf: 'center', padding: 8, backgroundColor: '#FFFFFF', borderRadius: 12 },
  qrPlaceholder: { width: 220, height: 220, alignItems: 'center', justifyContent: 'center', padding: 12 },
  propName: { fontSize: 15, fontFamily: 'Urbanist-Bold', textAlign: 'center', marginTop: 12 },
  caption: { fontSize: 12, fontFamily: 'Urbanist-Medium', textAlign: 'center', marginTop: 2 },
  urlBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    marginTop: 12,
  },
  urlText: { flex: 1, fontSize: 12, fontFamily: 'Urbanist-Medium' },
  actions: { flexDirection: 'row', gap: 10, marginTop: 14 },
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
  actionText: { fontSize: 11, fontFamily: 'Urbanist-Bold', letterSpacing: 0.8 },
});
