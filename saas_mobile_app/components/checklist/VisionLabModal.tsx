import React, { useState } from 'react';
import { Modal, View, Text, TouchableOpacity, ScrollView, Image, TextInput, ActivityIndicator, KeyboardAvoidingView, Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { X, FlaskConical, Camera, Image as ImageIcon, Plus, Trash2, Sparkles, AlertCircle } from 'lucide-react-native';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import IconButton from '@/components/ui/IconButton';
import { requestCameraPermissionWithSettings, requestMediaLibraryPermissionWithSettings } from '@/utils/permissions';
import { checklistService, AIScoreResult } from '@/services/checklistService';
import { AIParameterBreakdown, parseParamScores } from './AIScoreCard';
import { DateField } from '@/components/ops/Select';

/**
 * Port of web SOPVisionTestingModal ("AI Vision Testing Lab", org super admins only).
 * Clean reference photo + test field photo + step name + scheduled date + checkpoints →
 * /api/checklist/test-vision → score, pass/fail, timestamp verdict, observation, parameters.
 * Images are resized to 1280px JPEG on the device before upload (web sends the original file),
 * so EXIF is not sent; the EXIF capture time is passed as fieldFileLastModified instead.
 */

const DEFAULT_PRESETS: Record<string, string[]> = {
  'Meeting Room': [
    'Tabletop cleared of all laptops and personal items',
    'Cables & power cords tucked away neatly',
    'Chairs pushed in and aligned uniformly',
    'Floor clean with zero trash or paper debris',
  ],
  Cafeteria: [
    'Dining tables sanitized with no food crumbs or stains',
    'Floor mopped and shiny',
    'Trash bins emptied with fresh liners',
    'Chairs arranged neatly around tables',
  ],
  Restroom: [
    'Countertop and mirrors dry and spotless',
    'Washbasins sanitized with no soap scum',
    'Soap & tissue paper dispensers stocked',
    'Floor dry and free of water puddles',
  ],
};

function todayDdMmYyyy(): string {
  const t = new Date();
  return `${String(t.getDate()).padStart(2, '0')}/${String(t.getMonth() + 1).padStart(2, '0')}/${t.getFullYear()}`;
}

/** EXIF "YYYY:MM:DD HH:MM:SS" → epoch ms (device local time, like a browser File.lastModified) */
function exifToMs(exif: any): number | null {
  const raw = exif?.DateTimeOriginal || exif?.DateTimeDigitized || exif?.DateTime;
  if (typeof raw !== 'string') return null;
  const m = raw.match(/^(\d{4}):(\d{2}):(\d{2})\s+(\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  return isNaN(d.getTime()) ? null : d.getTime();
}

interface Props {
  visible: boolean;
  onClose: () => void;
}

export default function VisionLabModal({ visible, onClose }: Props) {
  const { theme } = useTheme();
  const colors = Colors[theme];

  const [referenceUri, setReferenceUri] = useState<string | null>(null);
  const [fieldUri, setFieldUri] = useState<string | null>(null);
  const [fieldFileName, setFieldFileName] = useState<string | null>(null);
  const [fieldFileLastModified, setFieldFileLastModified] = useState<number | null>(null);
  const [stepTitle, setStepTitle] = useState('Meeting Room Conference Table Inspection');
  const [expectedDate, setExpectedDate] = useState(todayDdMmYyyy);
  const [parameters, setParameters] = useState<{ name: string }[]>([
    { name: 'Tabletop surface cleared of all laptops and items' },
    { name: 'Chairs tucked in and aligned uniformly' },
    { name: 'Floor clean with zero debris' },
  ]);
  const [newParamText, setNewParamText] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [result, setResult] = useState<(AIScoreResult & { expectedDateStr?: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pickImage = async (target: 'reference' | 'field', source: 'camera' | 'gallery') => {
    const granted = source === 'camera' ? await requestCameraPermissionWithSettings() : await requestMediaLibraryPermissionWithSettings();
    if (!granted) return;
    const opts = { mediaTypes: ['images'] as ImagePicker.MediaType[], quality: 0.9, allowsEditing: false, exif: target === 'field' };
    const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
    if (res.canceled || !res.assets?.[0]) return;
    const asset = res.assets[0];
    setResult(null);
    setError(null);
    if (target === 'reference') {
      setReferenceUri(asset.uri);
    } else {
      setFieldUri(asset.uri);
      setFieldFileName(asset.fileName || null);
      // Live camera capture is "now"; gallery picks use the photo's EXIF capture time when present
      setFieldFileLastModified(source === 'camera' ? Date.now() : exifToMs(asset.exif));
    }
  };

  const addParam = () => {
    if (!newParamText.trim()) return;
    setParameters((prev) => [...prev, { name: newParamText.trim() }]);
    setNewParamText('');
  };

  const applyPreset = (key: string) => {
    setParameters((DEFAULT_PRESETS[key] || []).map((p) => ({ name: p })));
    setStepTitle(`${key} Cleanliness Inspection`);
  };

  const runTest = async () => {
    if (!referenceUri || !fieldUri) {
      setError('Please upload both the Clean Reference Image and the Test Field Image.');
      return;
    }
    setIsRunning(true);
    setError(null);
    setResult(null);
    try {
      const data = await checklistService.testVision({
        referenceUri,
        fieldUri,
        parameters,
        stepTitle,
        expectedDate,
        fieldFileName,
        fieldFileLastModified,
      });
      setResult(data);
    } catch (err: any) {
      setError(err?.message || 'Vision scoring request failed');
    } finally {
      setIsRunning(false);
    }
  };

  const label = (text: string) => (
    <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 6 }}>{text}</Text>
  );

  const imageSlot = (target: 'reference' | 'field', uri: string | null, title: string, hint: string) => (
    <View style={{ flex: 1, gap: 6 }}>
      {label(title)}
      <View style={{ height: 130, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, overflow: 'hidden', justifyContent: 'center', alignItems: 'center' }}>
        {uri ? (
          <>
            <Image resizeMethod="resize" source={{ uri }} style={{ width: '100%', height: '100%' }} resizeMode="cover" />
            <TouchableOpacity
              onPress={() => {
                if (target === 'reference') setReferenceUri(null);
                else {
                  setFieldUri(null);
                  setFieldFileName(null);
                  setFieldFileLastModified(null);
                }
              }}
              hitSlop={10}
              accessibilityLabel="Remove photo"
              style={{ position: 'absolute', top: 6, right: 6, width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center' }}
            >
              <X size={13} color="#FFF" />
            </TouchableOpacity>
          </>
        ) : (
          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: colors.textTertiary, textAlign: 'center', paddingHorizontal: 8 }}>{hint}</Text>
        )}
      </View>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        <TouchableOpacity onPress={() => pickImage(target, 'camera')} style={{ flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 4, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border }}>
          <Camera size={12} color={colors.text} />
          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.text }}>Camera</Text>
        </TouchableOpacity>
        <TouchableOpacity onPress={() => pickImage(target, 'gallery')} style={{ flex: 1, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 4, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border }}>
          <ImageIcon size={12} color={colors.text} />
          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.text }}>Gallery</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const inputStyle = {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    fontFamily: 'Urbanist-Medium',
    color: colors.text,
    backgroundColor: colors.surface,
  } as const;

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'flex-end' }}>
          <View style={{ maxHeight: '94%', backgroundColor: colors.card, borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingBottom: 24 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 16, borderBottomWidth: 1, borderBottomColor: colors.border }}>
              <View style={{ width: 36, height: 36, borderRadius: 12, backgroundColor: '#EDE9FE', justifyContent: 'center', alignItems: 'center' }}>
                <FlaskConical size={18} color="#7C3AED" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 15, fontFamily: 'Urbanist-Bold', color: colors.text }}>AI Vision Testing Lab</Text>
                <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: colors.textSecondary }}>
                  Test scoring, timestamp verification, and feedback on sample photos.
                </Text>
              </View>
              <IconButton accessibilityLabel="Close" onPress={onClose} size={18} color={colors.textSecondary} style={{ marginRight: -10 }} />
            </View>

            <ScrollView contentContainerStyle={{ padding: 16, gap: 16 }} keyboardShouldPersistTaps="handled">
              <View style={{ flexDirection: 'row', gap: 10 }}>
                {imageSlot('reference', referenceUri, 'Clean Reference', 'How the space must look when cleaned')}
                {imageSlot('field', fieldUri, 'Test Field Photo', 'A messy, clean, or old photo to test')}
              </View>

              <View>
                {label('Checklist Step Name')}
                <TextInput value={stepTitle} onChangeText={setStepTitle} style={inputStyle} placeholderTextColor={colors.textTertiary} />
              </View>
              <View>
                {label('Scheduled date')}
                <DateField format="dmy" value={expectedDate} onChange={setExpectedDate} />
              </View>

              <View style={{ gap: 8 }}>
                {label(`Inspection Checkpoints (${parameters.length})`)}
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                  <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: 'uppercase' }}>Presets:</Text>
                  {Object.keys(DEFAULT_PRESETS).map((key) => (
                    <TouchableOpacity key={key} onPress={() => applyPreset(key)} style={{ paddingHorizontal: 10, paddingVertical: 5, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface }}>
                      <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.text }}>{key}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
                {parameters.map((p, idx) => (
                  <View key={idx} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 10, borderRadius: 10, borderWidth: 1, borderColor: colors.border }}>
                    <Text style={{ flex: 1, fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.text }}>{p.name}</Text>
                    <TouchableOpacity onPress={() => setParameters((prev) => prev.filter((_, i) => i !== idx))} hitSlop={8}>
                      <Trash2 size={14} color="#F43F5E" />
                    </TouchableOpacity>
                  </View>
                ))}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <TextInput
                    value={newParamText}
                    onChangeText={setNewParamText}
                    onSubmitEditing={addParam}
                    placeholder="Add a checkpoint..."
                    placeholderTextColor={colors.textTertiary}
                    style={[inputStyle, { flex: 1 }]}
                  />
                  <TouchableOpacity onPress={addParam} style={{ width: 44, borderRadius: 10, backgroundColor: colors.text, justifyContent: 'center', alignItems: 'center' }}>
                    <Plus size={16} color={colors.background} />
                  </TouchableOpacity>
                </View>
              </View>

              {!!error && (
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', padding: 10, borderRadius: 10, backgroundColor: '#FFF1F2', borderWidth: 1, borderColor: '#FECDD3' }}>
                  <AlertCircle size={14} color="#E11D48" />
                  <Text style={{ flex: 1, fontSize: 12, fontFamily: 'Urbanist-Medium', color: '#9F1239' }}>{error}</Text>
                </View>
              )}

              <TouchableOpacity
                onPress={runTest}
                disabled={isRunning}
                style={{ flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 8, paddingVertical: 14, borderRadius: 14, backgroundColor: '#7C3AED', opacity: isRunning ? 0.7 : 1 }}
              >
                {isRunning ? <ActivityIndicator size="small" color="#FFF" /> : <Sparkles size={15} color="#FFF" />}
                <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Bold', color: '#FFF', textTransform: 'uppercase', letterSpacing: 0.8 }}>
                  {isRunning ? 'Analyzing...' : 'Run AI Vision Audit Test'}
                </Text>
              </TouchableOpacity>

              {result && (
                <View style={{ gap: 10, padding: 12, borderRadius: 16, borderWidth: 1, borderColor: result.pass ? '#A7F3D0' : '#FECDD3', backgroundColor: result.pass ? '#ECFDF5' : '#FFF1F2' }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ width: 46, height: 46, borderRadius: 14, backgroundColor: result.pass ? '#10B981' : '#F43F5E', justifyContent: 'center', alignItems: 'center' }}>
                      <Text style={{ color: '#FFF', fontSize: 18, fontFamily: 'Urbanist-Bold' }}>{result.score}</Text>
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Bold', color: result.pass ? '#065F46' : '#9F1239', textTransform: 'uppercase' }}>
                        {result.pass ? 'Audit Passed · Cleanliness Verified' : 'Action Required · Audit Failed'}
                      </Text>
                      <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: '#64748B' }}>Model: {result.modelUsed || 'Qwen Vision'}</Text>
                      <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: result.pass ? '#065F46' : '#9F1239' }}>
                        {result.pass ? 'Pass (Score >= 70)' : 'Fail / Veto Triggered'}
                      </Text>
                    </View>
                  </View>
                  {!!result.timestamp_detected && (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#94A3B8', textTransform: 'uppercase' }}>Timestamp:</Text>
                      <View style={{ paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, borderWidth: 1, borderColor: result.is_stale_image ? '#FCD34D' : '#6EE7B7', backgroundColor: result.is_stale_image ? '#FEF3C7' : '#D1FAE5' }}>
                        <Text style={{ fontSize: 10, fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace', color: result.is_stale_image ? '#78350F' : '#064E3B' }}>{result.timestamp_detected}</Text>
                      </View>
                    </View>
                  )}
                  <View style={{ backgroundColor: 'rgba(255,255,255,0.9)', borderRadius: 10, padding: 10, gap: 4 }}>
                    <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#94A3B8', textTransform: 'uppercase' }}>AI Observation & Guidance:</Text>
                    <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: '#334155', lineHeight: 17 }}>{result.reason}</Text>
                  </View>
                  <AIParameterBreakdown params={parseParamScores(result.parameters)} />
                </View>
              )}
            </ScrollView>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
