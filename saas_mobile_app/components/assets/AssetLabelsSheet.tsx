/**
 * Print QR Labels (web AssetQRLabelsModal): preview of the first label and one
 * A4 PDF, 3x6 labels per page, shared through the share sheet so it can be
 * printed or saved. Same QR content as web: `${web origin}/a/${qr_token}`.
 *
 * Usage:
 *   <AssetLabelsSheet visible={!!labels} assets={labels ?? []} propertyName={name} onClose={() => setLabels(null)} />
 */

import React, { useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';
import { Ionicons } from '@expo/vector-icons';
import AppSheet from '@/components/ui/AppSheet';
import { useTheme } from '@/context';
import { toast } from '@/lib/toast';
import { shareStockHtmlAsPdf } from '@/components/stock/stockFiles';
import { ASSET_WEB_ORIGIN, assetScanUrl, type LabelAsset } from '@/services/assetService';
import { buildAssetLabelsHtml, assetLabelsFileName, qrPath, LABEL_COLS, LABEL_ROWS } from './assetLabels';

interface Props {
  visible: boolean;
  assets: LabelAsset[];
  propertyName?: string;
  onClose: () => void;
}

export default function AssetLabelsSheet({ visible, assets, propertyName, onClose }: Props) {
  const { colors, isDark } = useTheme();
  const [generating, setGenerating] = useState(false);
  const busy = useRef(false);

  const preview = assets[0];
  const previewQr = useMemo(() => (preview ? qrPath(assetScanUrl(preview.qr_token)) : null), [preview]);

  const handleDownload = async () => {
    if (busy.current || assets.length === 0) return;
    busy.current = true;
    setGenerating(true);
    try {
      // Let the spinner paint before the (synchronous) QR encoding starts.
      await new Promise((r) => setTimeout(r, 30));
      const kind = await shareStockHtmlAsPdf(buildAssetLabelsHtml(assets), assetLabelsFileName(propertyName));
      if (kind === 'html') {
        toast.info('Shared as HTML', 'PDF export is not available in this build. Open the file in a browser to print it.');
      }
    } catch (err) {
      toast.fromError(err, "Couldn't create the label PDF.");
    } finally {
      busy.current = false;
      setGenerating(false);
    }
  };

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      title="Print QR Labels"
      subtitle={`${assets.length} asset${assets.length === 1 ? '' : 's'} selected`}
      footer={
        <TouchableOpacity
          onPress={handleDownload}
          disabled={generating || assets.length === 0}
          style={[styles.button, { backgroundColor: colors.primary, opacity: generating || assets.length === 0 ? 0.5 : 1 }]}
          accessibilityRole="button"
        >
          {generating ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <Ionicons name="download-outline" size={18} color="#FFFFFF" />
          )}
          <Text style={styles.buttonText}>{generating ? 'Generating…' : 'Download PDF'}</Text>
        </TouchableOpacity>
      }
    >
      {preview && (
        <View style={styles.previewWrap}>
          <View style={[styles.previewCard, { borderColor: isDark ? colors.border : '#E5E7EB' }]}>
            <View style={styles.qrBox}>
              {previewQr ? (
                <Svg width={150} height={150} viewBox={`0 0 ${previewQr.dim} ${previewQr.dim}`}>
                  <Rect width={previewQr.dim} height={previewQr.dim} fill="#FFFFFF" />
                  <Path d={previewQr.d} fill="#000000" />
                </Svg>
              ) : (
                <Text style={{ color: colors.textSecondary }}>QR unavailable</Text>
              )}
            </View>
            <View style={styles.pill}>
              <Text style={styles.pillText} numberOfLines={1}>
                {preview.name}
              </Text>
            </View>
            {/* label preview is always white (it is what prints), so fixed print colours */}
            <Text style={[styles.code, { color: '#8C8C94' }]}>{preview.asset_code}</Text>
          </View>
        </View>
      )}
      <Text style={[styles.body, { color: colors.textPrimary }]}>
        One A4 PDF, {LABEL_COLS}×{LABEL_ROWS} labels per page. Print on adhesive label sheets and stick each one on its
        equipment.
      </Text>
      <Text style={[styles.hint, { color: colors.textSecondary }]}>Labels open {ASSET_WEB_ORIGIN} when scanned.</Text>
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  previewWrap: { alignItems: 'center', marginBottom: 14 },
  previewCard: { width: 200, alignItems: 'center', gap: 8, padding: 14, borderRadius: 16, borderWidth: 1, backgroundColor: '#FFFFFF' },
  qrBox: { width: 150, height: 150, alignItems: 'center', justifyContent: 'center' },
  pill: {
    alignSelf: 'stretch',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: '#FDEAF1',
    borderWidth: 1.2,
    borderColor: '#EC4899',
  },
  pillText: { fontFamily: 'Urbanist-Bold', fontSize: 12, color: '#141418', textAlign: 'center' },
  code: { fontSize: 10, fontFamily: 'monospace' },
  body: { fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20 },
  hint: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 6 },
  button: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 14, borderRadius: 14 },
  buttonText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 15 },
});
