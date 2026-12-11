// Port of web ClientQRGeneratorModal, variant 'tenant-onboarding' (saas_one/frontend/components/vms/
// ClientQRGeneratorModal.tsx), opened from UserDirectory's "Client Onboarding QR" button.
// Clients scan the QR to self-register as a tenant of the property: the link is
// `${webOrigin}/onboard?propertyId=<id>&role=tenant`, built by the server from the same web origin
// as the invite and kiosk-link routes. The QR is drawn with the local encoder
// (components/checklist/qrEncoder.ts) like InviteLinkGeneratorModal and KioskLinkModal.
// Web's copy / download / print map to share link, save QR to gallery and share QR image.
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Share } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import * as Sharing from 'expo-sharing';
import * as MediaLibrary from 'expo-media-library';
import { File, Paths } from 'expo-file-system';
import { Share2, Download, QrCode, Link2 } from 'lucide-react-native';
import AppSheet from '@/components/ui/AppSheet';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { encodeQR } from '@/components/checklist/qrEncoder';
import { fetchClientOnboardingLink } from '@/services/userService';

const QUIET = 4;

interface Props {
  visible: boolean;
  propertyId: string;
  onClose: () => void;
}

export default function ClientOnboardingQRModal({ visible, propertyId, onClose }: Props) {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const svgRef = useRef<any>(null);
  const [url, setUrl] = useState('');
  const [propertyName, setPropertyName] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'share' | 'save' | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!visible || !propertyId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetchClientOnboardingLink(propertyId).then((res) => {
      if (cancelled) return;
      if (res.url) {
        setUrl(res.url);
        setPropertyName(res.propertyName || '');
      } else {
        setUrl('');
        setError(friendlyError(res.error, "Couldn't load the onboarding link."));
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [visible, propertyId, attempt]);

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

  // Same PNG export as KioskLinkModal: render the SVG to a cache file (web file label Client_Onboarding_QR_<property>).
  const writePng = () =>
    new Promise<string>((resolve, reject) => {
      if (!svgRef.current?.toDataURL) {
        reject(new Error('QR image is not ready'));
        return;
      }
      svgRef.current.toDataURL(
        (base64: string) => {
          try {
            const safe = (propertyName || 'Property').replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 40);
            const file = new File(Paths.cache, `Client_Onboarding_QR_${safe}_${Date.now()}.png`);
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
      await Share.share({ message: url, url, title: 'Client Onboarding Link' });
    } catch {
      // dismissed
    }
  };

  const handleShareQr = async () => {
    if (busy) return;
    setBusy('share');
    try {
      const uri = await writePng();
      if (!(await Sharing.isAvailableAsync())) {
        toast.info('Sharing unavailable', 'Sharing is not available on this device.');
        return;
      }
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Client Onboarding QR', UTI: 'public.png' });
    } catch (err: any) {
      toast.fromError(err, "Couldn't share the QR code.");
    } finally {
      setBusy(null);
    }
  };

  const handleSave = async () => {
    if (busy) return;
    setBusy('save');
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== 'granted') {
        toast.warning('Permission needed', 'Allow media library access to save the QR code.');
        return;
      }
      const uri = await writePng();
      await MediaLibrary.saveToLibraryAsync(uri);
      toast.success('QR code saved to gallery');
    } catch (err: any) {
      toast.fromError(err, "Couldn't save the QR code.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <AppSheet visible={visible} onClose={onClose} title="Client Onboarding QR" subtitle={propertyName || undefined}>
      <Text style={[styles.blurb, { color: colors.textSecondary }]}>
        Clients scan this QR code to register, get instant tenant access, and land on their workspace dashboard.
      </Text>

      <View style={styles.qrWrap}>
        {loading ? (
          <View style={styles.qrPlaceholder}>
            <ActivityIndicator color="#000000" />
          </View>
        ) : dim > 0 ? (
          <Svg ref={svgRef} width={220} height={220} viewBox={`0 0 ${dim} ${dim}`}>
            <Rect x={0} y={0} width={dim} height={dim} fill="#FFFFFF" />
            <Path d={path} fill="#000000" />
          </Svg>
        ) : (
          <View style={styles.qrPlaceholder}>
            <Text style={styles.qrError}>{error || 'Link is too long for a QR code. Share the link instead.'}</Text>
            {error ? (
              <TouchableOpacity onPress={() => setAttempt((n) => n + 1)} style={styles.retryBtn} accessibilityRole="button">
                <Text style={styles.retryText}>Try again</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        )}
      </View>

      {!!propertyName && (
        <Text style={[styles.propName, { color: colors.text }]} numberOfLines={1}>
          {propertyName}
        </Text>
      )}
      <Text style={[styles.caption, { color: colors.textSecondary }]}>Scan to Register as Client / Tenant</Text>

      {!!url && (
        <View style={[styles.urlBox, { borderColor: colors.border }]}>
          <Link2 size={14} color={colors.textSecondary} />
          <Text style={[styles.urlText, { color: colors.text }]} numberOfLines={2} selectable>
            {url}
          </Text>
        </View>
      )}

      <TouchableOpacity
        style={[styles.actionBtn, styles.fullBtn, { borderColor: colors.border }, !url && styles.disabled]}
        onPress={handleShareLink}
        disabled={!url}
        accessibilityRole="button"
      >
        <Share2 size={16} color={colors.text} />
        <Text style={[styles.actionText, { color: colors.text }]}>SHARE LINK</Text>
      </TouchableOpacity>
      <View style={styles.actions}>
        <TouchableOpacity
          style={[styles.actionBtn, { borderColor: colors.border }, (!!busy || dim === 0) && styles.disabled]}
          onPress={handleSave}
          disabled={!!busy || dim === 0}
          accessibilityRole="button"
        >
          {busy === 'save' ? <ActivityIndicator size="small" color={colors.text} /> : <Download size={16} color={colors.text} />}
          <Text style={[styles.actionText, { color: colors.text }]}>SAVE QR</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.actionBtn, { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill }, (!!busy || dim === 0) && styles.disabled]}
          onPress={handleShareQr}
          disabled={!!busy || dim === 0}
          accessibilityRole="button"
        >
          {busy === 'share' ? <ActivityIndicator size="small" color="#FFFFFF" /> : <QrCode size={16} color="#FFFFFF" />}
          <Text style={[styles.actionText, { color: '#FFFFFF' }]}>SHARE / PRINT QR</Text>
        </TouchableOpacity>
      </View>
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  blurb: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginBottom: 14, lineHeight: 17 },
  // The QR stays black on white in both themes so it scans.
  qrWrap: { alignSelf: 'center', padding: 8, backgroundColor: '#FFFFFF', borderRadius: 12 },
  qrPlaceholder: { width: 220, height: 220, alignItems: 'center', justifyContent: 'center', padding: 12 },
  qrError: { color: '#475569', fontFamily: 'Urbanist-Medium', textAlign: 'center' },
  retryBtn: { marginTop: 10, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 10, backgroundColor: '#0F172A' },
  retryText: { color: '#FFFFFF', fontSize: 12, fontFamily: 'Urbanist-Bold' },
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
  actions: { flexDirection: 'row', gap: 10, marginTop: 10 },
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
  fullBtn: { flex: 0, marginTop: 14 },
  disabled: { opacity: 0.5 },
  actionText: { fontSize: 11, fontFamily: 'Urbanist-Bold', letterSpacing: 0.8 },
});
