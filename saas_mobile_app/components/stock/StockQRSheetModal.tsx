import React, { useMemo, useState } from 'react';
import { View, Text, StyleSheet, Modal, TouchableOpacity, ScrollView, ActivityIndicator, Platform } from 'react-native';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import { toast } from '@/lib/toast';
import { QrCode, Download } from 'lucide-react-native';
import { buildQrSheetHtml, qrSheetFileName, qrValue, QR_SHEET_COLS, type QRSheetItem } from './stockQrSheet';
import { shareStockHtmlAsPdf } from './stockFiles';
import { useTheme } from '@/context';

interface Props {
  visible: boolean;
  items: QRSheetItem[];
  propertyName?: string;
  onClose: () => void;
}

/**
 * Download QR Codes (web StockQRSheetModal): one A4 PDF with the QR code of every
 * stock item, optionally one category only, shared through the share sheet.
 */
export default function StockQRSheetModal({ visible, items, propertyName, onClose }: Props) {
  const [category, setCategory] = useState('');
  const [generating, setGenerating] = useState(false);
  const { isDark } = useTheme();
  const styles = useMemo(() => makeStyles(isDark), [isDark]);

  const categories = useMemo(
    () => Array.from(new Set(items.map((i) => i.category).filter(Boolean) as string[])).sort(),
    [items]
  );
  const selected = useMemo(
    () => items.filter((i) => qrValue(i) && (!category || i.category === category)),
    [items, category]
  );

  const handleDownload = async () => {
    if (selected.length === 0 || generating) return;
    setGenerating(true);
    try {
      // Let the spinner paint before the (synchronous) QR encoding starts.
      await new Promise((r) => setTimeout(r, 30));
      const html = buildQrSheetHtml(selected, propertyName, category);
      const kind = await shareStockHtmlAsPdf(html, qrSheetFileName(propertyName, category));
      if (kind === 'html') {
        toast.info('Shared as HTML', 'PDF export is not available in this build. Open the file in a browser to print it.');
      }
    } catch (err: any) {
      toast.fromError(err, "Couldn't create the QR PDF.");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          <View style={styles.header}>
            <View style={styles.iconWrap}>
              <QrCode size={20} color={isDark ? '#60A5FA' : '#2563EB'} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Download QR Codes</Text>
              <Text style={styles.subtitle}>
                {selected.length} item{selected.length === 1 ? '' : 's'}
              </Text>
            </View>
            <IconButton accessibilityLabel="Close" onPress={onClose} size={20} color={isDark ? 'rgba(255,255,255,0.5)' : '#6B7280'} />
          </View>

          {categories.length > 1 && (
            <>
              <Text style={styles.label}>Items</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                {['', ...categories].map((c) => (
                  <TouchableOpacity
                    key={c || 'all'}
                    style={[styles.chip, category === c && styles.chipActive]}
                    onPress={() => setCategory(c)}
                  >
                    <Text style={[styles.chipText, category === c && styles.chipTextActive]}>{c || 'All categories'}</Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            </>
          )}

          <Text style={styles.body}>
            One A4 PDF grouped by category, {QR_SHEET_COLS} QR codes per row, item name below each. Print it, cut along the
            boxes and stick each code where the item is kept.
          </Text>

          <TouchableOpacity
            style={[styles.btn, (generating || selected.length === 0) && { opacity: 0.45 }]}
            disabled={generating || selected.length === 0}
            onPress={handleDownload}
          >
            {generating ? <ActivityIndicator size="small" color="#FFF" /> : <Download size={16} color="#FFF" />}
            <Text style={styles.btnText}>{generating ? 'Generating' : 'Download PDF'}</Text>
          </TouchableOpacity>
        </View>
      </View>
      {Platform.OS === 'android' && <AppToast />}
    </Modal>
  );
}

const makeStyles = (isDark: boolean) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'center', padding: 20 },
  card: { backgroundColor: isDark ? '#13232f' : '#FFFFFF', borderRadius: 24, padding: 20, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 16 },
  iconWrap: { width: 40, height: 40, borderRadius: 14, backgroundColor: 'rgba(59,130,246,0.15)', alignItems: 'center', justifyContent: 'center' },
  title: { color: isDark ? '#FFF' : '#1D1D1F', fontSize: 17, fontFamily: 'Poppins-SemiBold' },
  subtitle: { color: isDark ? 'rgba(255,255,255,0.55)' : '#4B5563', fontSize: 12, fontFamily: 'Urbanist-Medium' },
  label: { color: isDark ? 'rgba(255,255,255,0.55)' : '#4B5563', fontSize: 12, fontFamily: 'Urbanist-SemiBold', marginBottom: 6 },
  chips: { gap: 8, paddingBottom: 12 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.04)', borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.12)' },
  chipActive: { backgroundColor: 'rgba(59,130,246,0.20)', borderColor: 'rgba(59,130,246,0.45)' },
  chipText: { color: isDark ? 'rgba(255,255,255,0.65)' : '#4B5563', fontSize: 12, fontFamily: 'Urbanist-SemiBold' },
  chipTextActive: { color: isDark ? '#93C5FD' : '#1D4ED8' },
  body: { color: isDark ? 'rgba(255,255,255,0.7)' : '#4B5563', fontSize: 13, fontFamily: 'Urbanist-Medium', lineHeight: 19, marginBottom: 18 },
  btn: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#3B82F6', borderRadius: 16, paddingVertical: 14 },
  btnText: { color: '#FFF', fontSize: 14, fontFamily: 'Urbanist-Bold', letterSpacing: 0.5 },
});
