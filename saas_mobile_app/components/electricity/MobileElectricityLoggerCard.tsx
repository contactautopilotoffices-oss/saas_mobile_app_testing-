// @ts-nocheck
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { View, Text, StyleSheet, TextInput, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { Image } from 'expo-image';
import IconButton from '@/components/ui/IconButton';
import { haptics } from '@/lib/haptics';
import { toast } from '@/lib/toast';
import Animated, { useAnimatedStyle, useSharedValue, withTiming, interpolate, interpolateColor } from 'react-native-reanimated';
import { Settings2, RotateCcw, Save, Trash2, Pencil, Camera, CheckCircle2, AlertCircle, Zap, X } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { Colors } from '@/constants/Colors';
import {
  ElectricityMeter, MeterMultiplier, ElectricityReading, MeterOcrResult, istToday, localDateFromYmd, ymdFromLocalDate,
  electricityService, ocrStatusFor,
} from '@/services/electricityService';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';

// Short, human text for a failed save. Adds the server's own `error` string only when it is readable
// (never a raw status line, JSON body, or JS exception text).
function saveErrorText(err: any): string {
  const raw = typeof err?.message === 'string' ? err.message : typeof err === 'string' ? err : '';
  if (/network|internet|timed? ?out|failed to fetch|aborted/i.test(raw)) {
    return "Couldn't save the reading. Check your connection and try again.";
  }
  let reason = raw;
  const m = raw.match(/^Server error \d+:\s*([\s\S]*)$/);
  if (m) {
    reason = '';
    try {
      const parsed = JSON.parse(m[1]);
      if (typeof parsed?.error === 'string') reason = parsed.error;
    } catch { /* not JSON: no readable reason */ }
  }
  reason = reason.trim();
  const readable = !!reason && reason.length <= 140 && !/[\n{}<>[\]]/.test(reason)
    && !/^(save failed|failed to save|unknown error|request failed)/i.test(reason)
    && !/(TypeError|SyntaxError|ReferenceError|JSON|undefined|\[object)/i.test(reason);
  return readable ? `Couldn't save the reading: ${reason}` : "Couldn't save the reading. Please try again.";
}

interface MobileElectricityLoggerCardProps {
  meter: ElectricityMeter;
  readings: ElectricityReading[];
  multipliers: MeterMultiplier[];
  onSaveReading: (payload: any) => Promise<void>;
  onMultiplierSave?: (meterId: string, payload: any) => Promise<void>;
  onDelete?: (meterId: string) => void;
  onEdit?: (meter: ElectricityMeter) => void;
  sheetName?: string;
  locationName?: string;
  colors: typeof Colors.light;
  isDark?: boolean;
  /** Needed for the meter photo + AI OCR check (web ElectricityLoggerCard). */
  propertyId?: string;
  /** A reading an admin flagged for re-capture (ocr_status 'retake'): date and opening are locked to it. */
  retakeTask?: ElectricityReading | null;
}

export function MobileElectricityLoggerCard({
  meter,
  readings,
  multipliers,
  onSaveReading,
  onMultiplierSave,
  onDelete,
  onEdit,
  sheetName,
  locationName,
  colors,
  isDark,
  propertyId,
  retakeTask,
}: MobileElectricityLoggerCardProps) {
  const [closingReading, setClosingReading] = useState('');
  // Default to today's IST business date (local-midnight Date so the picker fields line up)
  const [readingDate, setReadingDate] = useState(() => localDateFromYmd(retakeTask?.reading_date?.slice(0, 10) || istToday()));

  // Photo + AI OCR (web ElectricityLoggerCard processMeterPhoto)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [ocrResult, setOcrResult] = useState<MeterOcrResult | null>(null);
  const [photoBusy, setPhotoBusy] = useState<null | 'upload'>(null);
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'info' | 'success' | 'error' } | null>(null);

  // Retake mode: lock the date to the flagged reading (web disables the date input)
  useEffect(() => {
    if (retakeTask?.reading_date) setReadingDate(localDateFromYmd(retakeTask.reading_date.slice(0, 10)));
  }, [retakeTask?.id, retakeTask?.reading_date]);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  // Inline error for a failed "Save Entry"; cleared on edit or retry
  const [saveError, setSaveError] = useState<string | null>(null);

  // Multiplier State
  const [isSavingMultiplier, setIsSavingMultiplier] = useState(false);
  const [editCtPrimary, setEditCtPrimary] = useState('');
  const [editCtSecondary, setEditCtSecondary] = useState('');
  const [editPtPrimary, setEditPtPrimary] = useState('');
  const [editPtSecondary, setEditPtSecondary] = useState('');
  const [editMeterConstant, setEditMeterConstant] = useState('');

  const [isFlipped, setIsFlipped] = useState(false);

  const flipValue = useSharedValue(0);

  const toggleFlip = () => {
    const nextFlipped = !isFlipped;
    setIsFlipped(nextFlipped);
    flipValue.value = withTiming(nextFlipped ? 1 : 0, { duration: 400 });
  };

  const frontAnimatedStyle = useAnimatedStyle(() => {
    const rotateY = interpolate(flipValue.value, [0, 1], [0, 180]);
    const opacity = interpolate(flipValue.value, [0, 0.5, 0.5, 1], [1, 1, 0, 0]);
    return {
      transform: [
        { perspective: 1000 },
        { rotateY: `${rotateY}deg` }
      ],
      backfaceVisibility: 'hidden',
      opacity,
      width: '100%',
    };
  });

  const backAnimatedStyle = useAnimatedStyle(() => {
    const rotateY = interpolate(flipValue.value, [0, 1], [180, 360]);
    const opacity = interpolate(flipValue.value, [0, 0.5, 0.5, 1], [0, 0, 1, 1]);
    return {
      transform: [
        { perspective: 1000 },
        { rotateY: `${rotateY}deg` }
      ],
      backfaceVisibility: 'hidden',
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      opacity,
      width: '100%',
    };
  });

  const activeMultiplier = multipliers.length > 0 ? multipliers[0] : null;

  // Pre-fill the editor like web ElectricityLoggerCard (safe defaults CT 200/5, PT 11000/110, constant 1)
  useEffect(() => {
    const a = activeMultiplier;
    setEditCtPrimary(a?.ct_ratio_primary != null ? String(a.ct_ratio_primary) : '200');
    setEditCtSecondary(a?.ct_ratio_secondary != null ? String(a.ct_ratio_secondary) : '5');
    setEditPtPrimary(a?.pt_ratio_primary != null ? String(a.pt_ratio_primary) : '11000');
    setEditPtSecondary(a?.pt_ratio_secondary != null ? String(a.pt_ratio_secondary) : '110');
    setEditMeterConstant(a?.meter_constant != null && !isNaN(Number(a.meter_constant)) ? String(a.meter_constant) : '1');
  }, [activeMultiplier?.id, activeMultiplier?.ct_ratio_primary, activeMultiplier?.ct_ratio_secondary, activeMultiplier?.pt_ratio_primary, activeMultiplier?.pt_ratio_secondary, activeMultiplier?.meter_constant]);

  const getLocalDateStr = ymdFromLocalDate;

  const { opening } = useMemo(() => {
    const meterReadings = readings
      .filter((r) => r.meter_id === meter.id)
      .sort((a, b) => {
        const dateA = a.reading_date || "";
        const dateB = b.reading_date || "";
        if (dateA !== dateB) return dateA < dateB ? 1 : -1;
        return (a.created_at || "") < (b.created_at || "") ? 1 : -1;
      });

    const readingDateStr = getLocalDateStr(readingDate);
    const before = meterReadings.find((r) => (r.reading_date || "") < readingDateStr);
    const current = meterReadings.find((r) => (r.reading_date || "") === readingDateStr);

    let openVal = 0;
    if (before) {
      openVal = before.closing_reading;
    } else if (current && current.opening_reading != null) {
      // Editing an existing reading that has no prior reading
      openVal = current.opening_reading;
    } else if (meterReadings.length === 0) {
      // Absolutely no readings exist, safe to use last_reading (which acts as initial reading)
      openVal = meter.last_reading ?? 0;
    } else {
      // Backdating before any existing readings
      openVal = 0;
    }
    
    // Retake: web opens on the flagged reading's own opening
    if (retakeTask && readingDateStr === (retakeTask.reading_date || '').slice(0, 10)) {
      openVal = Number(retakeTask.opening_reading) || 0;
    }

    return { opening: openVal };
  }, [meter.id, meter.last_reading, readings, readingDate, retakeTask?.id, retakeTask?.opening_reading]);

  // Pre-fill closing reading if selecting a date that already has a reading
  useEffect(() => {
    const readingDateStr = getLocalDateStr(readingDate);
    const existing = readings.find(r => r.meter_id === meter.id && (r.reading_date || "") === readingDateStr);
    if (existing) {
      setClosingReading(String(existing.closing_reading));
    } else {
      setClosingReading('');
    }
  }, [readingDate, meter.id]); // intentionally omitting `readings` to avoid overwriting active typing during background refetches

  const numericClosing = closingReading === '' ? 0 : parseFloat(closingReading);
  const hasValidReading = !isNaN(numericClosing) && closingReading !== '' && numericClosing > opening;

  // Web: photo -> compress (1024px) -> upload -> OCR; auto-fill the closing when confidence > 80.
  const processMeterPhoto = async (source: 'camera' | 'gallery') => {
    if (!propertyId) return;
    try {
      const perm = source === 'camera'
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission needed', source === 'camera' ? 'Allow camera access to photograph the meter.' : 'Allow photo access to choose a meter photo.');
        return;
      }
      const opts = { mediaTypes: ['images'] as ImagePicker.MediaType[], quality: 0.8, allowsEditing: false };
      const picked = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      if (picked.canceled || !picked.assets?.[0]?.uri) return;

      setSaveError(null);
      setPhotoBusy('upload');
      setStatusMessage({ text: 'Compressing image...', type: 'info' });
      const asset = picked.assets[0];
      const compressed = await ImageManipulator.manipulateAsync(
        asset.uri,
        asset.width && asset.width > 1024 ? [{ resize: { width: 1024 } }] : [],
        { compress: 0.7, format: ImageManipulator.SaveFormat.JPEG },
      );
      setStatusMessage({ text: 'Uploading photo & AI extraction...', type: 'info' });
      const res = await electricityService.uploadMeterPhotoForOcr(propertyId, meter.id, {
        uri: compressed.uri,
        name: `${meter.id}_${Date.now()}.jpg`,
        mimeType: 'image/jpeg',
      });
      if (res.photoUrl) setPhotoUrl(res.photoUrl);
      if (res.error || !res.result) throw new Error(res.error || 'OCR failed');

      setOcrResult(res.result);
      setStatusMessage({ text: 'OCR Completed Successfully', type: 'success' });
      setTimeout(() => setStatusMessage(null), 3000);
      if (res.result.reading && res.result.confidence > 80) setClosingReading(String(res.result.reading));
    } catch (e: any) {
      console.error('Photo upload/OCR failed:', e);
      setStatusMessage({ text: 'Upload or OCR failed. Try again.', type: 'error' });
      setTimeout(() => setStatusMessage(null), 4000);
    } finally {
      setPhotoBusy(null);
    }
  };

  const openPhotoMenu = () => {
    Alert.alert('Meter Photo', 'Capture the meter display for an AI check', [
      { text: 'Camera', onPress: () => processMeterPhoto('camera') },
      { text: 'Gallery', onPress: () => processMeterPhoto('gallery') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const clearPhoto = () => { setPhotoUrl(null); setOcrResult(null); };

  const savingRef = useRef(false);
  const handleSaveEntry = async () => {
    if (!hasValidReading || savingRef.current) return;
    savingRef.current = true;
    setIsSubmitting(true);
    setSaveError(null);
    try {
      // Web sends the photo + OCR fields only when an OCR result exists for the entry.
      const ocrFields = ocrResult
        ? {
            photo_url: photoUrl || ocrResult.photo_url || null,
            ocr_reading: ocrResult.reading,
            ocr_confidence: ocrResult.confidence,
            ocr_status: ocrStatusFor(numericClosing, ocrResult),
          }
        : {};
      await onSaveReading({
        meter_id: meter.id,
        reading_date: getLocalDateStr(readingDate),
        opening_reading: opening,
        closing_reading: numericClosing,
        // Log against the selected (most recent) multiplier version, like web
        multiplier_id: activeMultiplier?.id ?? null,
        ...ocrFields,
      });
      haptics.success();
      setClosingReading('');
      clearPhoto();

      // Auto-advance date by 1 day for consecutive logging (not while answering a retake)
      if (!retakeTask) {
        const nextDate = new Date(readingDate);
        nextDate.setDate(nextDate.getDate() + 1);
        setReadingDate(nextDate);
      }
    } catch (e) {
      // Keep the typed reading and photo so the user can retry
      console.error(e);
      haptics.error();
      setSaveError(saveErrorText(e));
    } finally {
      savingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSaveMultiplier = async () => {
    if (!onMultiplierSave || isSavingMultiplier) return;
    setIsSavingMultiplier(true);
    try {
      // Web defaults when a field is blank / invalid (columns are NOT NULL)
      const cP = parseFloat(editCtPrimary) || 200;
      const cS = parseFloat(editCtSecondary) || 5;
      const pP = parseFloat(editPtPrimary) || 11000;
      const pS = parseFloat(editPtSecondary) || 110;
      const mC = parseFloat(editMeterConstant) || 1;

      await onMultiplierSave(meter.id, {
        meter_id: meter.id,
        ct_ratio_primary: cP,
        ct_ratio_secondary: cS,
        pt_ratio_primary: pP,
        pt_ratio_secondary: pS,
        meter_constant: mC,
        effective_from: getLocalDateStr(readingDate),
        updateExistingId: activeMultiplier?.id ?? null,
        retroactivelyUpdate: true,
      });
      haptics.success();
      toggleFlip();
    } catch (e) {
      console.error(e);
      toast.fromError(e, "Couldn't save the meter settings.");
    } finally {
      setIsSavingMultiplier(false);
    }
  };

  const currentMultVal = activeMultiplier?.multiplier_value ?? 1;

  return (
    <View style={styles.container}>
      <Animated.View pointerEvents={isFlipped ? 'none' : 'auto'} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }, frontAnimatedStyle]}>
        {/* Left Side Status Strip */}
        <View style={[styles.statusStrip, { backgroundColor: hasValidReading ? colors.primary : colors.border }]} />

        <View style={styles.cardContent}>
          {retakeTask && (
            <View style={styles.retakeBanner}>
              <AlertCircle size={16} color="#f43f5e" />
              <View style={{ flex: 1 }}>
                <Text style={[styles.retakeTitle, !isDark && { color: '#BE123C' }]}>RETAKE REQUIRED</Text>
                <Text style={[styles.retakeSub, !isDark && { color: '#BE123C' }]}>PHOTO MISMATCH OR BLUR</Text>
              </View>
              <Text style={[styles.retakeDate, !isDark && { color: '#BE123C' }]}>
                {localDateFromYmd(retakeTask.reading_date.slice(0, 10)).toLocaleDateString('en-US', { day: '2-digit', month: 'short' })}
              </Text>
            </View>
          )}
          {/* Header */}
          <View style={styles.headerRow}>
            <View style={styles.headerTitleContainer}>
              <Text style={[styles.meterName, { color: colors.text }]} numberOfLines={1}>
                {locationName ? `${locationName} · ${meter.name}` : meter.name}
              </Text>
              <Text style={[styles.meterMeta, { color: colors.textTertiary }]} numberOfLines={1}>
                {sheetName ? `${sheetName} · ` : ''}{meter.meter_type === 'main' ? 'Main Grid' : meter.meter_type || 'Meter'} · {meter.meter_number || 'No #'}
              </Text>
            </View>
            <View style={styles.actionButtons}>
              {onEdit && (
                <TouchableOpacity onPress={() => onEdit(meter)} style={[styles.iconBtn, { backgroundColor: isDark ? '#21262d' : '#f0f9ff' }]}>
                  <Pencil size={16} color={isDark ? '#cbd5e1' : '#2563eb'} />
                </TouchableOpacity>
              )}
              {onDelete && (
                <TouchableOpacity onPress={() => onDelete(meter.id)} style={[styles.iconBtn, { backgroundColor: isDark ? '#21262d' : '#fef2f2' }]}>
                  <Trash2 size={16} color="#ef4444" />
                </TouchableOpacity>
              )}
              <TouchableOpacity onPress={toggleFlip} style={[styles.iconBtn, { backgroundColor: isDark ? '#21262d' : '#f1f5f9' }]}>
                <Settings2 size={16} color={isDark ? '#cbd5e1' : '#64748b'} />
              </TouchableOpacity>
            </View>
          </View>

          {/* Reading Date */}
          <View style={styles.fieldSection}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Reading Date</Text>
            <TouchableOpacity
              disabled={!!retakeTask}
              onPress={() => setShowDatePicker(true)}
              style={[styles.dateInput, { backgroundColor: colors.background, borderColor: colors.border, opacity: retakeTask ? 0.6 : 1 }]}
            >
              <Text style={[styles.dateText, { color: colors.text }]}>
                {readingDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
              </Text>
            </TouchableOpacity>
          </View>
          <CustomDatePicker
            visible={showDatePicker}
            selectedDate={getLocalDateStr(readingDate)}
            onSelect={(date) => {
              setReadingDate(new Date(date + "T00:00:00"));
              setShowDatePicker(false);
              setSaveError(null);
            }}
            onClose={() => setShowDatePicker(false)}
            colors={colors}
          />

          {/* Opening Reading */}
          <View style={[styles.openingBox, { backgroundColor: colors.background, borderColor: colors.border }]}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Opening Reading (Auto)</Text>
            <Text style={[styles.openingVal, { color: colors.textSecondary }]}>
              {opening.toFixed(2)} <Text style={styles.unitText}>kWh</Text>
            </Text>
          </View>

          {/* Closing Reading */}
          <View style={styles.fieldSection}>
            <View style={styles.closingLabelRow}>
              <Text style={[styles.fieldLabel, { color: colors.primary, marginBottom: 0 }]}>Closing Reading</Text>
              {photoBusy ? (
                <View style={styles.ocrChip}>
                  <ActivityIndicator size="small" color={colors.primary} />
                  <Text style={[styles.ocrChipText, { color: colors.primary }]}>AI EXTRACTING...</Text>
                </View>
              ) : ocrResult ? (
                <View style={styles.ocrChip}>
                  {ocrResult.confidence >= 92 ? <CheckCircle2 size={12} color={isDark ? '#10b981' : '#047857'} /> : <AlertCircle size={12} color={isDark ? '#f59e0b' : '#B45309'} />}
                  <Text style={[styles.ocrChipText, { color: ocrResult.confidence >= 92 ? (isDark ? '#10b981' : '#047857') : (isDark ? '#f59e0b' : '#B45309') }]}>
                    AI READ: {ocrResult.reading ?? '—'} ({ocrResult.confidence}%)
                  </Text>
                  {ocrResult.conversion_applied && (
                    <View style={styles.pfChip}>
                      <Zap size={10} color="#3b82f6" />
                      <Text style={[styles.pfChipText, !isDark && { color: '#1D4ED8' }]}>PF {ocrResult.pf_used}</Text>
                    </View>
                  )}
                </View>
              ) : null}
            </View>
            <View style={styles.closingInputContainer}>
              <TextInput
                value={closingReading}
                onChangeText={(t) => { setClosingReading(t); setSaveError(null); }}
                keyboardType="decimal-pad"
                placeholder="Reading"
                placeholderTextColor={colors.textTertiary}
                style={[styles.closingInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]}
              />
              <View style={styles.closingRight}>
                <Text style={[styles.unitText, { color: colors.textSecondary }]}>kWh</Text>
                {propertyId && (
                  <TouchableOpacity
                    onPress={openPhotoMenu}
                    disabled={!!photoBusy}
                    style={[styles.cameraBtn, { backgroundColor: photoUrl ? 'rgba(16,185,129,0.15)' : colors.card, borderColor: photoUrl ? '#10b981' : colors.border }]}
                  >
                    {photoBusy ? <ActivityIndicator size="small" color={colors.primary} /> : <Camera size={16} color={photoUrl ? '#10b981' : colors.textSecondary} />}
                  </TouchableOpacity>
                )}
              </View>
            </View>
            {statusMessage && (
              <Text style={[styles.statusText, { color: statusMessage.type === 'error' ? (isDark ? '#ef4444' : '#DC2626') : statusMessage.type === 'success' ? (isDark ? '#10b981' : '#047857') : colors.textSecondary }]}>
                {statusMessage.text}
              </Text>
            )}
            {photoUrl && (
              <View style={styles.photoRow}>
                <Image source={{ uri: photoUrl }} style={styles.photoThumb} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                <Text style={[styles.statusText, { flex: 1, color: colors.textSecondary }]}>
                  {ocrResult && closingReading !== '' && !isNaN(numericClosing)
                    ? `Check: ${ocrStatusFor(numericClosing, ocrResult).toUpperCase()}`
                    : 'Photo attached'}
                </Text>
                <IconButton accessibilityLabel="Remove photo" onPress={clearPhoto} size={16} color={colors.textSecondary} />
              </View>
            )}
          </View>

          {/* Multiplied Preview */}
          {hasValidReading && (
            <View style={[styles.previewBox, { backgroundColor: isDark ? colors.primaryLight : 'rgba(112,143,150,0.10)', borderColor: colors.primary }]}>
              <View style={styles.previewHeaderRow}>
                <Text style={[styles.previewTitle, !isDark && { color: "#1D4ED8" }]}>Multiplied Consumption</Text>
                <Text style={[styles.previewMult, { color: colors.textSecondary }]}>×{currentMultVal.toFixed(2)}</Text>
              </View>
              <Text style={[styles.previewVal, { color: isDark ? colors.primary : colors.primaryDark }]}>
                {((numericClosing - opening) * currentMultVal).toFixed(1)} <Text style={styles.previewValUnit}>kWh</Text>
              </Text>
              <Text style={[styles.previewRaw, { color: colors.textTertiary }]}>Raw: {(numericClosing - opening).toFixed(1)} kWh</Text>
            </View>
          )}

          {saveError && (
            <View style={styles.saveErrorRow}>
              <AlertCircle size={14} color="#ef4444" />
              <Text style={[styles.saveErrorText, !isDark && { color: '#DC2626' }]}>{saveError}</Text>
            </View>
          )}

          {/* Save Button */}
          <TouchableOpacity
            style={[styles.saveButton, { backgroundColor: hasValidReading ? colors.primaryFill : colors.background }]}
            disabled={!hasValidReading || isSubmitting}
            onPress={handleSaveEntry}
          >
            {isSubmitting ? (
              <ActivityIndicator color={hasValidReading ? '#fff' : colors.textSecondary} />
            ) : (
              <>
                <Save size={18} color={hasValidReading ? '#fff' : colors.textSecondary} />
                <Text style={[styles.saveButtonText, { color: hasValidReading ? '#fff' : colors.textSecondary }]}>Save Entry</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </Animated.View>

      {/* Back side: Meter Constant Configuration */}
      <Animated.View pointerEvents={isFlipped ? 'auto' : 'none'} style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }, backAnimatedStyle]}>
        <View style={styles.cardContent}>
          <View style={styles.backHeader}>
            <View>
              <Text style={[styles.meterName, { color: colors.text }]}>Meter Constant</Text>
              <Text style={[styles.meterMeta, { color: colors.textTertiary }]}>Configuration</Text>
            </View>
            <TouchableOpacity onPress={toggleFlip} style={[styles.iconBtn, { backgroundColor: colors.background }]}>
              <RotateCcw size={16} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>

          <View style={styles.configGrid}>
            <View style={styles.configCol}>
              <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>CT Primary (A)</Text>
              <TextInput value={editCtPrimary} onChangeText={setEditCtPrimary} keyboardType="decimal-pad" style={[styles.configInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]} />
            </View>
            <View style={styles.configCol}>
              <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>CT Secondary (A)</Text>
              <TextInput value={editCtSecondary} onChangeText={setEditCtSecondary} keyboardType="decimal-pad" style={[styles.configInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]} />
            </View>
          </View>
          <View style={styles.configGrid}>
            <View style={styles.configCol}>
              <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>PT Primary (V)</Text>
              <TextInput value={editPtPrimary} onChangeText={setEditPtPrimary} keyboardType="decimal-pad" style={[styles.configInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]} />
            </View>
            <View style={styles.configCol}>
              <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>PT Secondary (V)</Text>
              <TextInput value={editPtSecondary} onChangeText={setEditPtSecondary} keyboardType="decimal-pad" style={[styles.configInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]} />
            </View>
          </View>

          <View style={styles.fieldSection}>
            <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Meter Constant</Text>
            <TextInput value={editMeterConstant} onChangeText={setEditMeterConstant} keyboardType="decimal-pad" style={[styles.configInput, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]} />
          </View>

          <View style={styles.totalFactorBox}>
            <Text style={[styles.fieldLabel, { color: colors.primary, textAlign: 'center' }]}>TOTAL FACTOR</Text>
            <Text style={[styles.totalFactorVal, { color: colors.primary }]}>
              ×{((parseFloat(editCtPrimary) || 0) / (parseFloat(editCtSecondary) || 1) * (parseFloat(editPtPrimary) || 0) / (parseFloat(editPtSecondary) || 1) * (parseFloat(editMeterConstant) || 0)).toFixed(2)}
            </Text>
          </View>

          <TouchableOpacity
            style={[styles.saveButton, { backgroundColor: colors.primaryFill, marginTop: 'auto' }]}
            disabled={isSavingMultiplier}
            onPress={handleSaveMultiplier}
          >
            {isSavingMultiplier ? <ActivityIndicator color="#fff" /> : <Text style={[styles.saveButtonText, { color: '#fff' }]}>Save Settings</Text>}
          </TouchableOpacity>
        </View>
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    marginBottom: 16,
  },
  retakeBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: 'rgba(244,63,94,0.25)', backgroundColor: 'rgba(244,63,94,0.1)', marginBottom: 12 },
  retakeTitle: { fontSize: 11, fontFamily: 'Poppins-SemiBold', color: '#f43f5e', letterSpacing: 0.5 },
  retakeSub: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#f43f5e', opacity: 0.8 },
  retakeDate: { fontSize: 10, fontFamily: 'Poppins-SemiBold', color: '#f43f5e', opacity: 0.7 },
  closingLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginBottom: 6, flexWrap: 'wrap' },
  ocrChip: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  ocrChipText: { fontSize: 10, fontFamily: 'Poppins-SemiBold' },
  pfChip: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 4, paddingVertical: 1, borderRadius: 4, backgroundColor: 'rgba(59,130,246,0.1)' },
  pfChipText: { fontSize: 10, fontFamily: 'Poppins-SemiBold', color: '#3b82f6' },
  cameraBtn: { marginLeft: 6, width: 32, height: 32, borderRadius: 8, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  statusText: { fontSize: 11, fontFamily: 'Urbanist-SemiBold', marginTop: 6 },
  saveErrorRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1, borderColor: 'rgba(239,68,68,0.25)', backgroundColor: 'rgba(239,68,68,0.08)', marginBottom: 12 },
  saveErrorText: { flex: 1, fontSize: 12, fontFamily: 'Urbanist-Bold', color: '#ef4444' },
  photoRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 },
  photoThumb: { width: 44, height: 44, borderRadius: 8, backgroundColor: '#0002' },
  card: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 10,
    elevation: 2,
  },
  statusStrip: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    width: 6,
    zIndex: 10,
  },
  cardContent: {
    padding: 20,
    paddingLeft: 24,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: 16,
  },
  headerTitleContainer: {
    flex: 1,
    paddingRight: 8,
  },
  meterName: {
    fontSize: 18,
    fontFamily: 'Poppins-SemiBold',
    lineHeight: 22,
  },
  meterMeta: {
    fontSize: 13,
    fontFamily: 'Urbanist-SemiBold',
    marginTop: 2,
  },
  actionButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  iconBtn: {
    padding: 8,
    borderRadius: 10,
  },
  fieldSection: {
    marginBottom: 16,
  },
  fieldLabel: {
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 6,
  },
  dateInput: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  dateText: {
    fontSize: 15,
    fontFamily: 'Urbanist-Bold',
  },
  openingBox: {
    borderWidth: 1,
    borderStyle: 'dashed',
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  openingVal: {
    fontSize: 18,
    fontFamily: 'Poppins-SemiBold',
  },
  unitText: {
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
    textTransform: 'uppercase',
  },
  closingInputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  closingInput: {
    flex: 1,
    borderWidth: 2,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: 18,
    fontFamily: 'Poppins-SemiBold',
  },
  closingRight: {
    position: 'absolute',
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  previewBox: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 16,
  },
  previewHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  previewTitle: {
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
    textTransform: 'uppercase',
    color: '#3b82f6', // primary typically
  },
  previewMult: {
    fontSize: 11,
    fontFamily: 'Urbanist-Medium',
  },
  previewVal: {
    fontSize: 24,
    fontFamily: 'Poppins-SemiBold',
  },
  previewValUnit: {
    fontSize: 12,
    fontFamily: 'Urbanist-Bold',
    opacity: 0.6,
  },
  previewRaw: {
    fontSize: 11,
    fontFamily: 'Urbanist-Medium',
    marginTop: 2,
  },
  saveButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 12,
    gap: 8,
  },
  saveButtonText: {
    fontSize: 16,
    fontFamily: 'Poppins-SemiBold',
  },
  backHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 20,
  },
  configGrid: {
    flexDirection: 'row',
    gap: 12,
    marginBottom: 16,
  },
  configCol: {
    flex: 1,
  },
  configInput: {
    borderWidth: 1,
    borderRadius: 10,
    padding: 10,
    fontSize: 15,
    fontFamily: 'Urbanist-Medium',
  },
  totalFactorBox: {
    backgroundColor: 'rgba(59, 130, 246, 0.05)',
    borderWidth: 1,
    borderColor: 'rgba(59, 130, 246, 0.2)',
    borderRadius: 12,
    padding: 12,
    alignItems: 'center',
    marginBottom: 20,
  },
  totalFactorVal: {
    fontSize: 20,
    fontFamily: 'Poppins-SemiBold',
    marginTop: 4,
  }
});
