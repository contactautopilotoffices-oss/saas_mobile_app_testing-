/**
 * 52-week Excel import + "Clear data" — port of the web PPMCalendar upload
 * modal (POST /api/ppm/upload, DELETE /api/ppm/clear). Admin only (the
 * server also checks). Importing REPLACES the property's PPM schedules,
 * exactly like web.
 */

import React, { useState } from 'react';
import { View, Text, Modal, TouchableOpacity, StyleSheet, Alert, ScrollView } from 'react-native';
import { FileSpreadsheet, Upload, Trash2 } from 'lucide-react-native';
import { ppmService } from '@/services/ppmService';
import { pickDocument, type PickedDocument } from './pickDocument';
import { Button, type PPMColors } from './ui';
import IconButton from '@/components/ui/IconButton';

export default function PPMImportModal({
  visible,
  onClose,
  propertyId,
  colors,
  onChanged,
}: {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  colors: PPMColors;
  onChanged: () => Promise<unknown> | void;
}) {
  const [file, setFile] = useState<PickedDocument | null>(null);
  const [uploading, setUploading] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [result, setResult] = useState<{ success: boolean; message: string } | null>(null);

  const close = () => {
    if (uploading || clearing) return;
    setFile(null);
    setResult(null);
    onClose();
  };

  const choose = async () => {
    try {
      const picked = await pickDocument({ extensions: ['xlsx'], maxBytes: 10 * 1024 * 1024 });
      if (picked) {
        setFile(picked);
        setResult(null);
      }
    } catch (err: any) {
      setResult({ success: false, message: err?.message || 'Could not pick the file' });
    }
  };

  const upload = () => {
    if (!file) return;
    Alert.alert(
      'Import PPM schedule',
      "This replaces all of this property's PPM tasks with the rows in the file. Continue?",
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Import',
          style: 'destructive',
          onPress: async () => {
            setUploading(true);
            setResult(null);
            const res = await ppmService.importExcel(propertyId, file);
            setUploading(false);
            if (res.success) {
              setResult({ success: true, message: `${res.data} tasks imported successfully.` });
              setFile(null);
              await onChanged();
            } else {
              setResult({ success: false, message: String(res.error || 'Upload failed') });
            }
          },
        },
      ],
    );
  };

  const clear = () => {
    Alert.alert(
      'Clear PPM data',
      "Delete ALL Planned Preventive Maintenance tasks for this property? This cannot be undone.",
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear data',
          style: 'destructive',
          onPress: async () => {
            setClearing(true);
            setResult(null);
            const res = await ppmService.clearData(propertyId);
            setClearing(false);
            if (res.success) {
              setResult({ success: true, message: 'Planned Preventive Maintenance data cleared successfully.' });
              await onChanged();
            } else {
              setResult({ success: false, message: String(res.error || 'Clear failed') });
            }
          },
        },
      ],
    );
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={close}>
      <View style={st.overlay}>
        <TouchableOpacity style={{ flex: 1 }} onPress={close} />
        <View style={[st.sheet, { backgroundColor: colors.card }]}>
          <View style={st.head}>
            <FileSpreadsheet size={22} color={colors.primary} />
            <Text style={[st.title, { color: colors.text }]}>Upload PPM Excel</Text>
            <IconButton accessibilityLabel="Close" onPress={close} size={20} color={colors.textSecondary} style={{ marginRight: -10 }} />
          </View>
          <ScrollView contentContainerStyle={{ paddingBottom: 24 }}>
            <Text style={[st.body, { color: colors.textSecondary }]}>
              52-week PPM sheet (.xlsx): headers on row 3, data from row 4. Columns A–J: SI No, System Name, Details,
              Scope of Work, Frequency, Vendor Name, Location, Scope, Maker, Checker; then Planned Date / Done Date /
              Remark for each month.
            </Text>

            <TouchableOpacity
              onPress={choose}
              disabled={uploading || clearing}
              style={[st.drop, { borderColor: colors.primary + '66', backgroundColor: colors.surface }]}
            >
              <Upload size={22} color={colors.primary} />
              <Text style={[st.dropText, { color: colors.text }]} numberOfLines={2}>
                {file ? file.name : 'Choose .xlsx file'}
              </Text>
              {file?.size ? (
                <Text style={[st.small, { color: colors.textTertiary }]}>{(file.size / 1024).toFixed(0)} KB</Text>
              ) : null}
            </TouchableOpacity>

            {result ? (
              <Text style={[st.result, { color: result.success ? colors.success : colors.error }]}>{result.message}</Text>
            ) : null}

            <Button
              colors={colors}
              label="Upload & Import"
              onPress={upload}
              loading={uploading}
              disabled={!file || clearing}
              icon={<Upload size={15} color="#FFFFFF" />}
              style={{ marginTop: 14 }}
            />
            <Button
              colors={colors}
              label="Clear Data"
              variant="danger"
              onPress={clear}
              loading={clearing}
              disabled={uploading}
              icon={<Trash2 size={15} color={colors.error} />}
              style={{ marginTop: 10 }}
            />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 20, paddingTop: 16, maxHeight: '85%' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 },
  title: { flex: 1, fontSize: 17, fontFamily: 'Poppins-SemiBold' },
  body: { fontSize: 12, fontFamily: 'Urbanist-Medium', lineHeight: 18 },
  drop: { borderWidth: 1.5, borderStyle: 'dashed', borderRadius: 14, alignItems: 'center', padding: 20, gap: 6, marginTop: 14 },
  dropText: { fontSize: 14, fontFamily: 'Urbanist-Bold', textAlign: 'center' },
  small: { fontSize: 11, fontFamily: 'Urbanist-Medium' },
  result: { fontSize: 13, fontFamily: 'Urbanist-Bold', marginTop: 12, textAlign: 'center' },
});
