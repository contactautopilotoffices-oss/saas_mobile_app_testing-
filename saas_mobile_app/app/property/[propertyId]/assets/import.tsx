/**
 * Bulk import assets — port of web BulkImportAssetsModal:
 *   1. download the .xlsx template (GET /api/assets/template, your categories listed)
 *   2. pick an .xlsx / .csv → POST /api/assets/bulk-import mode=validate (no writes) → preview
 *   3. "Import N Assets" → mode=import → result, with "Print QR Labels for These".
 * Managers only (server: canManage + property access). Max 2000 rows per file (server).
 */

import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, ActivityIndicator } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import IconButton from '@/components/ui/IconButton';
import { EmptyState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { haptics } from '@/lib/haptics';
import { pickDocument, type PickedDocument } from '@/components/ppm/mobile/pickDocument';
import { downloadStockFile } from '@/components/stock/stockFiles';
import AssetLabelsSheet from '@/components/assets/AssetLabelsSheet';
import {
  assetService,
  assetCaps,
  type AssetImportValidateResult,
  type AssetImportResult,
} from '@/services/assetService';

type Step = 'upload' | 'preview' | 'importing' | 'result';

export default function AssetImportScreen() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { membership } = useAuth();
  const { canManage } = assetCaps(membership);
  const { propertyId } = useLocalSearchParams<{ propertyId: string }>();
  const propertyName = membership?.properties.find((p) => p.id === propertyId)?.name;

  const [step, setStep] = useState<Step>('upload');
  const [file, setFile] = useState<PickedDocument | null>(null);
  const [validating, setValidating] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [validation, setValidation] = useState<AssetImportValidateResult | null>(null);
  const [result, setResult] = useState<AssetImportResult | null>(null);
  const [showLabels, setShowLabels] = useState(false);
  const busy = useRef(false);

  const card = { backgroundColor: isDark ? colors.surface : '#FFFFFF', borderColor: isDark ? colors.border : '#E5E7EB' };

  const handleTemplate = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      await downloadStockFile('/api/assets/template', 'asset_import_template.xlsx');
    } catch (err) {
      toast.fromError(err, 'Failed to download the template');
    } finally {
      setDownloading(false);
    }
  };

  const handlePick = async () => {
    if (busy.current) return;
    let picked: PickedDocument | null;
    try {
      picked = await pickDocument({ extensions: ['xlsx', 'csv'], maxBytes: 10 * 1024 * 1024 });
    } catch (err) {
      toast.fromError(err, 'Could not open this file');
      return;
    }
    if (!picked) return;
    busy.current = true;
    setFile(picked);
    setValidating(true);
    try {
      const data = await assetService.bulkImport(picked, propertyId as string, 'validate');
      setValidation(data);
      setStep('preview');
    } catch (err) {
      toast.fromError(err, 'Could not read this file');
    } finally {
      busy.current = false;
      setValidating(false);
    }
  };

  const handleImport = async () => {
    if (!file || busy.current) return;
    busy.current = true;
    setStep('importing');
    try {
      const data = await assetService.bulkImport(file, propertyId as string, 'import');
      setResult(data);
      setStep('result');
      haptics.success();
      await queryClient.invalidateQueries({ queryKey: ['assets'] });
    } catch (err) {
      toast.fromError(err, 'Import failed');
      setStep('preview');
    } finally {
      busy.current = false;
    }
  };

  const errorList = (errors: { row: number; field: string; message: string }[]) =>
    errors.length > 0 && (
      <View style={[styles.card, card]}>
        <Text style={[styles.sectionTitle, { color: '#DC2626' }]}>ROWS WITH ISSUES</Text>
        {errors.slice(0, 50).map((e, i) => (
          <Text key={i} style={[styles.small, { color: colors.textPrimary }]}>
            Row {e.row} · {e.field}: {e.message}
          </Text>
        ))}
        {errors.length > 50 && (
          <Text style={[styles.small, { color: colors.textSecondary }]}>…and {errors.length - 50} more</Text>
        )}
      </View>
    );

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: colors.background }]} edges={['top', 'bottom', 'left', 'right']}>
      <View style={styles.header}>
        <IconButton
          accessibilityLabel={step === 'preview' ? 'Back to file choice' : 'Close'}
          icon={step === 'preview' ? 'arrow-back' : 'close'}
          disabled={step === 'importing'}
          onPress={() => (step === 'preview' ? setStep('upload') : router.back())}
          color={colors.textPrimary}
        />
        <View style={{ flex: 1, marginLeft: 4 }}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Bulk Import Assets</Text>
          {!!propertyName && <Text style={[styles.headerSub, { color: colors.textSecondary }]}>{propertyName}</Text>}
        </View>
      </View>

      {!canManage ? (
        <EmptyState icon="lock-closed-outline" title="Not available" message="You cannot import assets." />
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {step === 'upload' && (
            <>
              <TouchableOpacity
                onPress={handleTemplate}
                disabled={downloading}
                style={[styles.templateBtn, { borderColor: colors.primary }]}
                accessibilityRole="button"
              >
                {downloading ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Ionicons name="download-outline" size={18} color={colors.primary} />
                )}
                <View style={{ flex: 1 }}>
                  <Text style={[styles.templateTitle, { color: colors.primary }]}>Download the import template (.xlsx)</Text>
                  <Text style={[styles.small, { color: colors.textSecondary }]}>Includes your categories</Text>
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={handlePick}
                disabled={validating}
                style={[styles.dropZone, card]}
                accessibilityRole="button"
              >
                {validating ? (
                  <ActivityIndicator color={colors.primary} />
                ) : (
                  <Ionicons name="cloud-upload-outline" size={30} color={colors.primary} />
                )}
                <Text style={[styles.dropTitle, { color: colors.textPrimary }]}>
                  {validating ? 'Reading file...' : 'Choose your .xlsx or .csv file'}
                </Text>
                <Text style={[styles.small, { color: colors.textSecondary, textAlign: 'center' }]}>
                  Category, Asset Name and the rest of the fields from the template
                </Text>
              </TouchableOpacity>
            </>
          )}

          {step === 'preview' && validation && (
            <>
              <View style={styles.statRow}>
                <View style={[styles.stat, card]}>
                  <Text style={[styles.statNum, { color: '#10B981' }]}>{validation.valid}</Text>
                  <Text style={[styles.small, { color: colors.textSecondary }]}>Ready to import</Text>
                </View>
                <View style={[styles.stat, card]}>
                  <Text style={[styles.statNum, { color: '#EF4444' }]}>{validation.invalid}</Text>
                  <Text style={[styles.small, { color: colors.textSecondary }]}>Rows with issues</Text>
                </View>
              </View>

              {validation.unmapped_columns.length > 0 && (
                <Text style={[styles.small, { color: colors.textSecondary }]}>
                  Columns not recognized (ignored): {validation.unmapped_columns.join(', ')}
                </Text>
              )}

              {validation.preview.length > 0 && (
                <View style={[styles.card, card]}>
                  <Text style={[styles.sectionTitle, { color: colors.textSecondary }]}>PREVIEW</Text>
                  {validation.preview.slice(0, 15).map((r) => (
                    <View key={r.row} style={styles.previewRow}>
                      <Text style={[styles.previewName, { color: colors.textPrimary }]} numberOfLines={1}>
                        {r.name}
                      </Text>
                      <Text style={[styles.small, { color: colors.textSecondary }]} numberOfLines={1}>
                        {[r.category, [r.floor, r.location].filter(Boolean).join(' / ')].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                  ))}
                  {validation.preview.length > 15 && (
                    <Text style={[styles.small, { color: colors.textSecondary }]}>
                      …and {validation.valid - 15} more
                    </Text>
                  )}
                </View>
              )}

              {errorList(validation.errors)}

              <TouchableOpacity
                onPress={handleImport}
                disabled={validation.valid === 0}
                style={[styles.primaryBtn, { backgroundColor: colors.primary, opacity: validation.valid === 0 ? 0.5 : 1 }]}
              >
                <Text style={styles.primaryBtnText}>
                  Import {validation.valid} Asset{validation.valid === 1 ? '' : 's'}
                </Text>
              </TouchableOpacity>
            </>
          )}

          {step === 'importing' && (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={colors.primary} />
              <Text style={[styles.dropTitle, { color: colors.textPrimary }]}>Importing assets...</Text>
            </View>
          )}

          {step === 'result' && result && (
            <>
              <View style={[styles.card, card, { alignItems: 'center' }]}>
                <Ionicons name="checkmark-circle" size={40} color="#10B981" />
                <Text style={[styles.statNum, { color: colors.textPrimary }]}>{result.imported}</Text>
                <Text style={[styles.small, { color: colors.textSecondary }]}>
                  imported · {result.skipped} skipped of {result.total}
                </Text>
              </View>
              {result.created.length > 0 && (
                <TouchableOpacity
                  onPress={() => setShowLabels(true)}
                  style={[styles.secondaryBtn, { borderColor: isDark ? colors.border : '#E5E7EB' }]}
                >
                  <Ionicons name="qr-code-outline" size={16} color={colors.primary} />
                  <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>Print QR Labels for These</Text>
                </TouchableOpacity>
              )}
              {errorList(result.errors)}
              <TouchableOpacity onPress={() => router.back()} style={[styles.primaryBtn, { backgroundColor: colors.primary }]}>
                <Text style={styles.primaryBtnText}>Done</Text>
              </TouchableOpacity>
            </>
          )}
        </ScrollView>
      )}

      <AssetLabelsSheet
        visible={showLabels}
        assets={result?.created ?? []}
        propertyName={propertyName}
        onClose={() => setShowLabels(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8 },
  headerTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 18, letterSpacing: -0.3 },
  headerSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  content: { padding: 16, gap: 12, paddingBottom: 40 },
  templateBtn: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 14, borderRadius: 14, borderWidth: 1, borderStyle: 'dashed' },
  templateTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  dropZone: { alignItems: 'center', gap: 8, paddingVertical: 32, paddingHorizontal: 16, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed' },
  dropTitle: { fontFamily: 'Urbanist-Bold', fontSize: 15, textAlign: 'center' },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17 },
  statRow: { flexDirection: 'row', gap: 10 },
  stat: { flex: 1, alignItems: 'center', padding: 14, borderRadius: 14, borderWidth: 1 },
  statNum: { fontFamily: 'Poppins-SemiBold', fontSize: 26 },
  card: { borderRadius: 14, borderWidth: 1, padding: 14, gap: 8 },
  sectionTitle: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.4 },
  previewRow: { gap: 2 },
  previewName: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  primaryBtn: { alignItems: 'center', justifyContent: 'center', paddingVertical: 14, borderRadius: 14 },
  primaryBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 15 },
  secondaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderRadius: 14, borderWidth: 1 },
  secondaryBtnText: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  center: { alignItems: 'center', gap: 12, paddingVertical: 60 },
});
