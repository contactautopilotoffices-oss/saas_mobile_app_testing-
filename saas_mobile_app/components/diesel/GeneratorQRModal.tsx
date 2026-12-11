import React, { useMemo, useRef, useState } from 'react';
import { View, Text, Modal, TouchableOpacity, StyleSheet, ActivityIndicator, Share } from 'react-native';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import { toast } from '@/lib/toast';
import Svg, { Path, Rect } from 'react-native-svg';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { X, Share2, Link2, QrCode } from 'lucide-react-native';
import { Colors } from '@/constants/Colors';
import { encodeQR } from '@/components/checklist/qrEncoder';

const WEB_APP_URL = (process.env.EXPO_PUBLIC_WEB_APP_URL || 'https://fms.autopilotoffices.com').replace(/\/$/, '');

/**
 * Generator tag payload. Web's tag (NFC / QR) points at the web scan page
 * app/scan/[generatorId]; the same URL is printed here so one tag works in both the
 * browser (web ScanQuickLog) and the app's diesel scanner (diesel/scan.tsx parses it).
 */
export function generatorTagUrl(generatorId: string): string {
  return `${WEB_APP_URL}/scan/${generatorId}`;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';

/** Generator id from a scanned tag: ".../scan/<uuid>", {"generator_id": "<uuid>"} or a bare uuid. */
export function parseGeneratorTag(data: string): string | null {
  const text = String(data || '').trim();
  const fromUrl = new RegExp(`/scan/(${UUID})`, 'i').exec(text);
  if (fromUrl) return fromUrl[1].toLowerCase();
  try {
    const obj = JSON.parse(text);
    const id = obj?.generator_id || obj?.generatorId;
    if (id && new RegExp(`^${UUID}$`, 'i').test(id)) return String(id).toLowerCase();
  } catch {
    // not JSON
  }
  return new RegExp(`^${UUID}$`, 'i').test(text) ? text.toLowerCase() : null;
}

const QUIET = 4;

export default function GeneratorQRModal({
  visible, generator, colors, onClose,
}: { visible: boolean; generator: { id: string; name: string } | null; colors: typeof Colors.light; onClose: () => void }) {
  const svgRef = useRef<any>(null);
  const [busy, setBusy] = useState(false);
  const url = generator ? generatorTagUrl(generator.id) : '';

  const { path, dim } = useMemo(() => {
    if (!url) return { path: '', dim: 0 };
    try {
      const matrix = encodeQR(url);
      let d = '';
      matrix.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x + QUIET} ${y + QUIET}h1v1h-1z`; }));
      return { path: d, dim: matrix.length + QUIET * 2 };
    } catch {
      return { path: '', dim: 0 };
    }
  }, [url]);

  const shareImage = () => {
    if (!svgRef.current?.toDataURL) return;
    setBusy(true);
    svgRef.current.toDataURL(async (base64: string) => {
      try {
        const safe = (generator?.name || 'DG').replace(/[^a-zA-Z0-9]+/g, '_').slice(0, 40);
        const file = new File(Paths.cache, `DG_Tag_${safe}_${Date.now()}.png`);
        file.create();
        file.write(base64, { encoding: 'base64' });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(file.uri, { mimeType: 'image/png', dialogTitle: `${generator?.name} tag`, UTI: 'public.png' });
        } else {
          toast.info('Sharing is not available on this device.');
        }
      } catch (err: any) {
        toast.fromError(err, "Couldn't share the tag.");
      } finally {
        setBusy(false);
      }
    }, { width: 1024, height: 1024 });
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
          <View style={styles.header}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
              <QrCode size={18} color={colors.text} />
              <Text style={[styles.title, { color: colors.text }]} numberOfLines={1}>{generator?.name || 'Generator'} tag</Text>
            </View>
            <IconButton accessibilityLabel="Close" size={20} color={colors.textSecondary} onPress={onClose} />
          </View>
          <View style={styles.qrWrap}>
            {dim > 0 ? (
              <Svg ref={svgRef} width={240} height={240} viewBox={`0 0 ${dim} ${dim}`}>
                <Rect x={0} y={0} width={dim} height={dim} fill="#FFFFFF" />
                <Path d={path} fill="#000000" />
              </Svg>
            ) : (
              <Text style={{ color: colors.textSecondary }}>Could not create QR code</Text>
            )}
          </View>
          <Text style={[styles.url, { color: colors.textTertiary }]} selectable>{url}</Text>
          <Text style={[styles.hint, { color: colors.textSecondary }]}>
            Stick this on the DG. Scanning it opens the quick log in the app (Diesel → Scan) or on the web.
          </Text>
          <View style={styles.actions}>
            <TouchableOpacity style={[styles.btn, { borderColor: colors.border }]} onPress={() => Share.share({ message: url })}>
              <Link2 size={15} color={colors.text} /><Text style={[styles.btnText, { color: colors.text }]}>Link</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.btn, { backgroundColor: colors.primaryFill, borderColor: colors.primaryFill }]} onPress={shareImage} disabled={busy || dim === 0}>
              {busy ? <ActivityIndicator size="small" color="#FFF" /> : <><Share2 size={15} color="#FFF" /><Text style={[styles.btnText, { color: '#FFF' }]}>Share QR</Text></>}
            </TouchableOpacity>
          </View>
        </View>
      </View>
      <AppToast />
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: 24 },
  card: { width: '100%', maxWidth: 360, borderRadius: 20, borderWidth: 1, padding: 18 },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: 14 },
  title: { fontSize: 16, fontFamily: 'Poppins-SemiBold' },
  qrWrap: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFF', borderRadius: 12, padding: 12 },
  url: { fontSize: 10, fontFamily: 'Urbanist-Medium', textAlign: 'center', marginTop: 10 },
  hint: { fontSize: 12, fontFamily: 'Urbanist-Medium', textAlign: 'center', marginTop: 6 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 14 },
  btn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, borderWidth: 1, borderRadius: 12, paddingVertical: 11 },
  btnText: { fontSize: 13, fontFamily: 'Urbanist-Bold' },
});
