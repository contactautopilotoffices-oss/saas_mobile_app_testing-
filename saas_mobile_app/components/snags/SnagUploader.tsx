/**
 * Snag Intake step 1: choose a CSV / Excel snag list (web SnagUploader).
 * Web has a drop zone + <input type=file>; the phone opens the system file picker and
 * the server parses the file (it can't be parsed on the phone).
 */
import React from 'react';
import { View, Text, StyleSheet, ActivityIndicator, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import PressableScale from '@/components/ui/PressableScale';

interface Props {
  busy: boolean;
  fileName: string | null;
  onPick: () => void;
}

export default function SnagUploader({ busy, fileName, onPick }: Props) {
  const { colors, isDark } = useTheme();
  // Light mode: tertiary / brand teal are below 4.5:1 on white, so text uses darker tokens.
  const mutedText = isDark ? colors.textTertiary : colors.textSecondary;
  const linkText = isDark ? colors.primary : '#56707A';

  return (
    <View>
      {busy && fileName ? (
        <View style={[styles.fileCard, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={[styles.fileIcon, { backgroundColor: colors.primary + '1A' }]}>
            <ActivityIndicator color={colors.primary} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.fileName, { color: colors.textPrimary }]} numberOfLines={1}>{fileName}</Text>
            <Text style={[styles.small, { color: colors.textSecondary }]}>Processing...</Text>
          </View>
        </View>
      ) : (
        <PressableScale
          onPress={onPick}
          disabled={busy}
          scaleTo={0.99}
          accessibilityRole="button"
          accessibilityLabel="Choose a CSV or Excel file"
          style={[styles.drop, { borderColor: colors.border, backgroundColor: colors.surface }]}
        >
          <View style={[styles.dropIcon, { backgroundColor: colors.primary + '1A' }]}>
            <Ionicons name="cloud-upload-outline" size={30} color={colors.primary} />
          </View>
          <Text style={[styles.dropTitle, { color: colors.textPrimary }]}>Choose your CSV or Excel file</Text>
          <Text style={[styles.small, { color: colors.textSecondary }]}>Tap to browse your files</Text>
          <View style={styles.formats}>
            <View style={styles.format}>
              <Ionicons name="document-text-outline" size={14} color={colors.textTertiary} />
              <Text style={[styles.formatText, { color: mutedText }]}>CSV</Text>
            </View>
            <View style={styles.format}>
              <Ionicons name="grid-outline" size={14} color={colors.textTertiary} />
              <Text style={[styles.formatText, { color: mutedText }]}>Excel (.xlsx)</Text>
            </View>
          </View>
        </PressableScale>
      )}

      {/* Template hint (web: "CSV Template Format") */}
      <View style={[styles.hint, { backgroundColor: colors.info + '14', borderColor: colors.info + '33' }]}>
        <Ionicons name="information-circle-outline" size={18} color={colors.info} style={{ marginTop: 1 }} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.hintTitle, { color: colors.textSecondary }]}>Template format</Text>
          <Text style={[styles.small, { color: colors.textSecondary }]}>
            Two columns: issue_description and issue_date (DD-MM-YYYY). The first row must be the headers.
          </Text>
          <View style={[styles.code, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}>
            <Text style={[styles.codeText, { color: colors.textPrimary }]}>issue_description,issue_date</Text>
            <Text style={[styles.codeText, { color: colors.textPrimary }]}>"AC not cooling properly",15-01-2026</Text>
          </View>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  drop: {
    borderWidth: 2,
    borderStyle: 'dashed',
    borderRadius: 16,
    paddingVertical: 32,
    paddingHorizontal: 16,
    alignItems: 'center',
    gap: 8,
    minHeight: 200,
    justifyContent: 'center',
  },
  dropIcon: { width: 64, height: 64, borderRadius: 32, alignItems: 'center', justifyContent: 'center', marginBottom: 4 },
  dropTitle: { fontFamily: 'Poppins-Medium', fontSize: 15, textAlign: 'center' },
  formats: { flexDirection: 'row', gap: 16, marginTop: 6 },
  format: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  formatText: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  fileCard: { flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: 1, borderRadius: 14, padding: 14 },
  fileIcon: { width: 42, height: 42, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  fileName: { fontFamily: 'Poppins-Medium', fontSize: 14 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18 },
  hint: { flexDirection: 'row', gap: 8, borderWidth: 1, borderRadius: 12, padding: 12, marginTop: 16 },
  hintTitle: { fontFamily: 'Poppins-Medium', fontSize: 13, marginBottom: 2 },
  code: { borderWidth: 1, borderRadius: 8, padding: 8, marginTop: 8 },
  codeText: { fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }), fontSize: 11 },
});
