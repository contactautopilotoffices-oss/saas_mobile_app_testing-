/**
 * Electricity reading flow — Figma 05 Electricity:
 *   05-02 "Log camera reads the meter"  → step 1: live camera (or gallery), photo → upload → AI read
 *   05-03 "Log review and save"          → step 2: opening (auto), closing, multiplied consumption, Save entry
 *   05-04 "Log closing lower than opening" → same step with the "Fix reading" banner (owner swap: NOT "Retake required";
 *          retake is only the admin OCR status shown when a staff retake task exists)
 *
 * Rules are web's (saas_one frontend/components/electricity/ElectricityLoggerCard.tsx + ElectricityStaffDashboard.tsx),
 * carried over from components/electricity/MobileElectricityLoggerCard.tsx:
 *   - photo is compressed to 1024 px, uploaded, read by /api/electricity/ocr (web /api/ocr/meter);
 *     the closing reading is auto-filled only when confidence > 80; label "AI READ: x (y%)"
 *   - ocr_status via ocrStatusFor: verified ≥ 92 and equal / retake < 75 or blurry / review otherwise
 *   - PF conversion shows "Converted (PF: x)"
 *   - reading date: max today; locked to the flagged date for a staff retake task (ocr_status = 'retake')
 *   - opening = previous day's closing (or the retake reading's own opening); closing must be > opening
 *   - final units = raw × the selected multiplier version
 *   - anomaly warning when the units are above 1.25 × the meter's 30-day average (alert_status 'warning')
 * The server (/api/electricity/readings POST) re-checks: closing < opening (when closing > 0), future dates, negatives.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Modal, Pressable, ScrollView, TextInput, ActivityIndicator, KeyboardAvoidingView, Platform, Alert, Linking } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image } from 'expo-image';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { X, Zap, ZapOff, Upload, RefreshCw, Sparkles, Camera, Keyboard, Check } from 'lucide-react-native';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { OpsSheet } from '@/components/ops/Sheets';
import { haptics } from '@/lib/haptics';
import {
  electricityService,
  ocrStatusFor,
  istToday,
  type ElectricityMeter,
  type ElectricityReading,
  type MeterMultiplier,
  type MeterOcrResult,
  type OcrStatus,
} from '@/services/electricityService';
import { FlowHead, FooterBar, NavyBanner, AmberNote, WhiteCard, Hair, ValueRow, DateSheet, fmtNum, fmtFlex, fmtDay } from '@/components/utilityLog/LogKit';

export interface MeterLogPayload {
  meter_id: string;
  reading_date: string;
  opening_reading: number;
  closing_reading: number;
  multiplier_id: string | null;
  photo_url?: string | null;
  ocr_reading?: number | null;
  ocr_confidence?: number | null;
  ocr_status?: OcrStatus | null;
}

// Short, human text for a failed save (same rules as MobileElectricityLoggerCard).
function saveErrorText(err: any): string {
  const raw = typeof err?.message === 'string' ? err.message : typeof err === 'string' ? err : '';
  if (/network|internet|timed? ?out|failed to fetch|aborted/i.test(raw)) return "Couldn't save the reading. Check your connection and try again.";
  let reason = raw;
  const m = raw.match(/^Server error \d+:\s*([\s\S]*)$/);
  if (m) {
    reason = '';
    try {
      const parsed = JSON.parse(m[1]);
      if (typeof parsed?.error === 'string') reason = parsed.error;
    } catch {
      /* not JSON */
    }
  }
  reason = reason.trim();
  const readable =
    !!reason &&
    reason.length <= 140 &&
    !/[\n{}<>[\]]/.test(reason) &&
    !/^(save failed|failed to save|unknown error|request failed)/i.test(reason) &&
    !/(TypeError|SyntaxError|ReferenceError|JSON|undefined|\[object)/i.test(reason);
  return readable ? `Couldn't save the reading: ${reason}` : "Couldn't save the reading. Please try again.";
}

const OCR_LABEL: Record<OcrStatus, { label: string; bg: string; fg: string }> = {
  verified: { label: 'Verified', bg: '#D1FAE5', fg: '#047857' },
  review: { label: 'Needs review', bg: '#FEF3C7', fg: '#B45309' },
  mismatch: { label: 'Mismatch', bg: '#FEF3C7', fg: '#B45309' },
  retake: { label: 'Unclear photo', bg: '#FEE2E2', fg: '#B91C1C' },
  pending: { label: 'Pending check', bg: '#EEF2F5', fg: '#475569' },
};

export default function MeterLogFlow({
  visible,
  onClose,
  propertyId,
  meter,
  readings,
  multipliers,
  retakeTask,
  average,
  startWith = 'camera',
  initialDate,
  onSave,
  onSaved,
}: {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  meter: ElectricityMeter | null;
  readings: ElectricityReading[];
  /** This meter's multiplier versions, most recent first (index 0 is the default, like the old card). */
  multipliers: MeterMultiplier[];
  retakeTask?: ElectricityReading | null;
  average?: number | null;
  startWith?: 'camera' | 'type';
  initialDate?: string | null;
  onSave: (payload: MeterLogPayload, units: number) => Promise<void>;
  onSaved: (message: string) => void;
}) {
  const today = istToday();
  const [step, setStep] = useState<'camera' | 'review'>(startWith === 'camera' ? 'camera' : 'review');
  const [readingDate, setReadingDate] = useState(today);
  const [closing, setClosing] = useState('');
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [localPhoto, setLocalPhoto] = useState<string | null>(null);
  const [ocr, setOcr] = useState<MeterOcrResult | null>(null);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [multId, setMultId] = useState<string | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [multOpen, setMultOpen] = useState(false);
  const inputRef = useRef<React.ElementRef<typeof TextInput>>(null);
  const savingRef = useRef(false);
  const ocrFilled = useRef(false);

  // Reset every time the flow opens for a meter.
  useEffect(() => {
    if (!visible || !meter) return;
    setStep(startWith === 'camera' ? 'camera' : 'review');
    const d = retakeTask?.reading_date?.slice(0, 10) || (initialDate && initialDate <= today ? initialDate : today);
    setReadingDate(d);
    setPhotoUrl(null);
    setLocalPhoto(null);
    setOcr(null);
    setOcrError(null);
    setSaveError(null);
    ocrFilled.current = false;
    setMultId(multipliers[0]?.id ?? null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, meter?.id]);

  // Opening = previous closing (web), retake opens on the flagged reading's own opening.
  const meterReadings = useMemo(
    () =>
      readings
        .filter((r) => r.meter_id === meter?.id)
        .sort((a, b) => {
          const da = a.reading_date || '';
          const db = b.reading_date || '';
          if (da !== db) return da < db ? 1 : -1;
          return (a.created_at || '') < (b.created_at || '') ? 1 : -1;
        }),
    [readings, meter?.id],
  );
  const opening = useMemo(() => {
    if (!meter) return 0;
    if (retakeTask && readingDate === (retakeTask.reading_date || '').slice(0, 10)) return Number(retakeTask.opening_reading) || 0;
    const before = meterReadings.find((r) => (r.reading_date || '') < readingDate);
    const current = meterReadings.find((r) => (r.reading_date || '') === readingDate);
    if (before) return Number(before.closing_reading) || 0;
    if (current && current.opening_reading != null) return Number(current.opening_reading) || 0;
    if (meterReadings.length === 0) return Number(meter.last_reading) || 0;
    return 0;
  }, [meter, meterReadings, readingDate, retakeTask]);

  // A date that already has a reading pre-fills its closing (saving again updates that day, like web).
  const existing = meterReadings.find((r) => (r.reading_date || '') === readingDate) ?? null;
  useEffect(() => {
    if (!visible) return;
    if (ocrFilled.current) return;
    setClosing(existing ? String(existing.closing_reading) : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, readingDate, meter?.id]);

  const mult = multipliers.find((m) => m.id === multId) ?? multipliers[0] ?? null;
  const multValue = Number(mult?.multiplier_value) || 1;
  const n = closing === '' ? NaN : parseFloat(closing);
  const entered = !isNaN(n);
  const valid = entered && n >= 0 && n > opening;
  const raw = valid ? n - opening : 0;
  const units = raw * multValue;
  const anomaly = valid && !!average && units > average * 1.25;
  const status: OcrStatus | null = ocr && entered ? ocrStatusFor(n, ocr) : null;
  const dateLocked = !!retakeTask;

  // ── Photo → compress → upload → OCR (web processMeterPhoto) ──────────────
  const processPhoto = async (uri: string, width?: number) => {
    if (!meter) return;
    setOcrBusy(true);
    setOcrError(null);
    setLocalPhoto(uri);
    try {
      const compressed = await ImageManipulator.manipulateAsync(uri, width && width > 1024 ? [{ resize: { width: 1024 } }] : [], {
        compress: 0.7,
        format: ImageManipulator.SaveFormat.JPEG,
      });
      const res = await electricityService.uploadMeterPhotoForOcr(propertyId, meter.id, {
        uri: compressed.uri,
        name: `${meter.id}_${Date.now()}.jpg`,
        mimeType: 'image/jpeg',
      });
      if (res.photoUrl) setPhotoUrl(res.photoUrl);
      if (res.error || !res.result) throw new Error(res.error || 'OCR failed');
      setOcr(res.result);
      if (res.result.reading != null && res.result.confidence > 80) {
        ocrFilled.current = true;
        setClosing(String(res.result.reading));
      }
      haptics.success();
      // Let the "AI READ" pill show for a moment, then move to review.
      setTimeout(() => setStep('review'), 900);
    } catch {
      haptics.error();
      setLocalPhoto(null);
      setOcrError("Couldn't read the meter. Try again, or type the reading.");
    } finally {
      setOcrBusy(false);
    }
  };

  const pickFromGallery = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', 'Allow photo access to choose a meter photo.');
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8, allowsEditing: false });
    if (picked.canceled || !picked.assets?.[0]?.uri) return;
    processPhoto(picked.assets[0].uri, picked.assets[0].width);
  };

  const save = async () => {
    if (!meter || !valid || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      const ocrFields = ocr
        ? { photo_url: photoUrl || ocr.photo_url || null, ocr_reading: ocr.reading, ocr_confidence: ocr.confidence, ocr_status: ocrStatusFor(n, ocr) }
        : {};
      await onSave(
        { meter_id: meter.id, reading_date: readingDate, opening_reading: opening, closing_reading: n, multiplier_id: mult?.id ?? null, ...ocrFields },
        units,
      );
      haptics.success();
      onSaved(`Reading saved for ${meter.name}`);
      onClose();
    } catch (e) {
      haptics.error();
      setSaveError(saveErrorText(e));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // Back to 05-02 for a fresh photo; a closing the AI filled in is dropped, a typed one is kept.
  const retake = () => {
    if (ocrFilled.current) setClosing(existing ? String(existing.closing_reading) : '');
    ocrFilled.current = false;
    setLocalPhoto(null);
    setPhotoUrl(null);
    setOcr(null);
    setOcrError(null);
    setStep('camera');
  };

  const fix = () => {
    setStep('review');
    setTimeout(() => {
      inputRef.current?.focus();
    }, 120);
  };

  if (!meter) return null;

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onClose} statusBarTranslucent>
      {step === 'camera' ? (
        <CameraStep
          title={`${meter.name} · closing reading`}
          busy={ocrBusy}
          ocr={ocr}
          error={ocrError}
          photo={localPhoto}
          onClose={onClose}
          onShot={processPhoto}
          onGallery={pickFromGallery}
          onType={() => setStep('review')}
        />
      ) : (
        <View style={{ flex: 1, backgroundColor: OC.bg }}>
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
            <ReviewBody>
              <FlowHead eyebrow="Electricity · Step 2 of 2" title="Review entry" onBack={retake} />
              <WhiteCard style={{ paddingHorizontal: 18, paddingTop: 18, paddingBottom: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={s.thumb}>
                    {localPhoto || photoUrl ? (
                      <Image source={{ uri: (localPhoto || photoUrl) as string }} style={StyleSheet.absoluteFill} contentFit="cover" />
                    ) : (
                      <View style={s.meterFace}>
                        <View style={s.meterLcd}>
                          <Text style={s.meterLcdText} numberOfLines={1}>
                            {entered ? Math.round(n) : '—'}
                          </Text>
                        </View>
                        <View style={{ flexDirection: 'row', gap: 6, marginTop: 6 }}>
                          <View style={s.meterDot} />
                          <View style={s.meterDot} />
                        </View>
                      </View>
                    )}
                  </View>
                  <View style={{ flex: 1, marginLeft: 14 }}>
                    <Text style={s.meterName} numberOfLines={2}>
                      {meter.name}
                    </Text>
                    <Pressable onPress={() => setDateOpen(true)} disabled={dateLocked} hitSlop={6} accessibilityRole="button" accessibilityLabel="Change reading date">
                      <Text style={s.meterSub}>
                        Reading date · <Text style={!dateLocked ? { textDecorationLine: 'underline' } : null}>{fmtDay(readingDate)}</Text>
                        {dateLocked ? ' · locked' : ''}
                      </Text>
                    </Pressable>
                    <View style={s.chips}>
                      {retakeTask ? <Chip label="Retake requested" bg="#FEE2E2" fg="#B91C1C" /> : null}
                      {ocr ? <Chip label={`AI read ${Math.round(ocr.confidence)}%`} /> : <Chip label="Typed" />}
                      {status && status !== 'pending' ? <Chip label={OCR_LABEL[status].label} bg={OCR_LABEL[status].bg} fg={OCR_LABEL[status].fg} /> : null}
                      {ocr?.conversion_applied ? <Chip label={`Converted (PF: ${ocr.pf_used ?? '—'})`} bg="#EAF1FE" fg="#1D4ED8" /> : null}
                    </View>
                  </View>
                </View>
                {ocr ? (
                  <Text style={s.aiLine}>
                    AI READ: {ocr.reading != null ? fmtFlex(ocr.reading, 3) : '—'} ({Math.round(ocr.confidence)}%)
                    {ocr.reading != null && ocr.confidence <= 80 ? ' · too unsure to fill in, please type it' : ''}
                  </Text>
                ) : null}

                <View style={{ height: 14 }} />
                <ValueRow label="Opening reading (Auto)" value={`${fmtFlex(opening, 2)} kWh`} muted />
                <Hair />
                <Pressable style={s.closingRow} onPress={() => inputRef.current?.focus()} accessibilityRole="button">
                  <Text style={s.closingLabel}>Closing reading</Text>
                  <View style={{ flexDirection: 'row', alignItems: 'baseline', flexShrink: 1 }}>
                    <TextInput
                      ref={inputRef}
                      value={closing}
                      onChangeText={(t) => {
                        setClosing(t.replace(/[^0-9.]/g, ''));
                        setSaveError(null);
                      }}
                      keyboardType="decimal-pad"
                      placeholder="Type reading"
                      placeholderTextColor="#B6C2CE"
                      style={[s.closingInput, entered && !valid && { textDecorationLine: 'underline' }]}
                      accessibilityLabel="Closing reading in kWh"
                      returnKeyType="done"
                    />
                    <Text style={s.closingUnit}>kWh</Text>
                  </View>
                </Pressable>
                <Hair />
                <ValueRow
                  label="Multiplied consumption"
                  value={`${fmtNum(Math.round(units))} kWh`}
                  muted
                  strong
                />
                <Pressable onPress={() => multipliers.length > 1 && setMultOpen(true)} disabled={multipliers.length <= 1} hitSlop={6}>
                  <Text style={s.rawLine}>
                    Raw {fmtFlex(raw, 2)} kWh × {fmtFlex(multValue, 2)}
                    {multipliers.length > 1 ? '  ·  change ›' : ''}
                  </Text>
                </Pressable>
              </WhiteCard>

              {entered && !valid ? (
                <View style={{ marginTop: 14 }}>
                  <NavyBanner text={n < 0 ? 'Reading cannot be negative' : `Closing reading must be greater than opening (${fmtFlex(opening, 2)})`} action="Fix" onAction={fix} />
                </View>
              ) : null}
              {anomaly ? (
                <View style={{ marginTop: 14 }}>
                  <AmberNote text={`${fmtNum(Math.round(units))} kWh is more than 1.25× this meter's 30-day average (${fmtNum(average)} kWh). Check before saving; it will be flagged.`} />
                </View>
              ) : null}
              {saveError ? (
                <View style={{ marginTop: 14 }}>
                  <NavyBanner text={saveError} action="Retry" onAction={save} />
                </View>
              ) : null}
              <Text style={s.foot}>Photo is optional. You can type the reading if the camera can't read it.</Text>
            </ReviewBody>
            {entered && !valid ? (
              <FooterBar ghost="Type it" onGhost={fix} primary="Retake photo" primaryIcon={Camera} onPrimary={retake} />
            ) : (
              <FooterBar ghost="Retake" onGhost={retake} primary={existing ? 'Update entry' : 'Save entry'} onPrimary={save} primaryDisabled={!valid} busy={saving} />
            )}
          </KeyboardAvoidingView>

          <DateSheet
            visible={dateOpen}
            value={readingDate}
            max={today}
            onClose={() => setDateOpen(false)}
            onPick={(d) => {
              setReadingDate(d);
              setDateOpen(false);
              setSaveError(null);
            }}
          />
          <OpsSheet visible={multOpen} onClose={() => setMultOpen(false)} title="Multiplier version">
            <ScrollView contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
              {multipliers.map((m) => {
                const on = m.id === mult?.id;
                return (
                  <Pressable
                    key={m.id}
                    onPress={() => {
                      haptics.select();
                      setMultId(m.id);
                      setMultOpen(false);
                    }}
                    style={[s.multRow, on && { borderColor: OC.primary, backgroundColor: '#F4F7F8' }]}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={s.meterName}>× {fmtFlex(Number(m.multiplier_value) || 1, 2)}</Text>
                      <Text style={s.meterSub}>
                        From {fmtDay(m.effective_from)}
                        {m.effective_to ? ` to ${fmtDay(m.effective_to)}` : ''} · CT {fmtFlex(m.ct_ratio_primary)}/{fmtFlex(m.ct_ratio_secondary)} · PT {fmtFlex(m.pt_ratio_primary)}/
                        {fmtFlex(m.pt_ratio_secondary)}
                      </Text>
                    </View>
                    {on ? <Check size={18} color={OC.primaryDark} /> : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          </OpsSheet>
        </View>
      )}
    </Modal>
  );
}

function ReviewBody({ children }: { children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <ScrollView contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: 30 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
      {children}
    </ScrollView>
  );
}

function Chip({ label, bg = '#E8EFF1', fg = OC.text }: { label: string; bg?: string; fg?: string }) {
  return (
    <View style={[s.chip, { backgroundColor: bg }]}>
      <Text style={[s.chipText, { color: fg }]}>{label}</Text>
    </View>
  );
}

/** 05-02: dark camera with the digit frame, AI READ pill, gallery / shutter / flip. */
function CameraStep({
  title,
  busy,
  ocr,
  error,
  photo,
  onClose,
  onShot,
  onGallery,
  onType,
}: {
  title: string;
  busy: boolean;
  ocr: MeterOcrResult | null;
  error: string | null;
  photo: string | null;
  onClose: () => void;
  onShot: (uri: string, width?: number) => void;
  onGallery: () => void;
  onType: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [perm, requestPerm] = useCameraPermissions();
  const [torch, setTorch] = useState(false);
  const [facing, setFacing] = useState<'back' | 'front'>('back');
  const [shooting, setShooting] = useState(false);
  const cam = useRef<CameraView>(null);

  useEffect(() => {
    if (perm && !perm.granted && perm.canAskAgain) requestPerm();
  }, [perm, requestPerm]);

  const shoot = async () => {
    if (!cam.current || busy || shooting) return;
    setShooting(true);
    haptics.tap();
    try {
      const pic = await cam.current.takePictureAsync({ quality: 0.8 });
      if (pic?.uri) onShot(pic.uri, pic.width);
    } catch {
      /* camera busy: user can tap again */
    } finally {
      setShooting(false);
    }
  };

  const granted = !!perm?.granted;
  return (
    <View style={{ flex: 1, backgroundColor: '#2F363D' }}>
      {granted && !photo ? (
        <CameraView ref={cam} style={StyleSheet.absoluteFill} facing={facing} enableTorch={torch} />
      ) : photo ? (
        <Image source={{ uri: photo }} style={StyleSheet.absoluteFill} contentFit="cover" />
      ) : null}
      <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(30,36,42,0.35)' }]} pointerEvents="none" />

      <View style={[s.camTop, { paddingTop: insets.top + 10 }]}>
        <Pressable onPress={onClose} style={s.camRound} accessibilityLabel="Close" hitSlop={6}>
          <X size={22} color="#fff" />
        </Pressable>
        <Text style={s.camTitle} numberOfLines={1}>
          {title}
        </Text>
        <Pressable onPress={() => setTorch((t) => !t)} style={s.camRound} accessibilityLabel={torch ? 'Torch off' : 'Torch on'} disabled={!granted} hitSlop={6}>
          {torch ? <Zap size={20} color="#FACC15" /> : <ZapOff size={20} color="#fff" />}
        </Pressable>
      </View>

      <View style={s.camMiddle} pointerEvents="box-none">
        {!granted && !photo ? (
          <View style={{ alignItems: 'center', paddingHorizontal: 32 }}>
            <Camera size={34} color="#fff" />
            <Text style={[s.camHint, { marginTop: 12, fontSize: 15 }]}>Camera access lets the app read the meter for you.</Text>
            <Pressable
              onPress={() => (perm?.canAskAgain ? requestPerm() : Linking.openSettings())}
              style={[s.pill, { marginTop: 16 }]}
              accessibilityRole="button"
            >
              <Text style={s.pillText}>{perm?.canAskAgain === false ? 'Open settings' : 'Allow camera'}</Text>
            </Pressable>
          </View>
        ) : (
          <View style={s.frame} />
        )}
        {busy || ocr || error ? (
          <View style={[s.pill, { marginTop: 22 }, error ? { backgroundColor: '#FEE2E2' } : null]}>
            {busy ? <ActivityIndicator size="small" color={OC.text} /> : error ? null : <Sparkles size={16} color={OC.primary} />}
            <Text style={[s.pillText, error ? { color: '#B91C1C' } : null]} numberOfLines={2}>
              {busy
                ? 'Reading the meter…'
                : error
                  ? error
                  : `AI READ: ${ocr?.reading != null ? fmtFlex(ocr.reading, 3) : '—'} (${Math.round(ocr?.confidence ?? 0)}%)`}
            </Text>
          </View>
        ) : null}
      </View>

      <View style={[s.camBottom, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        <Text style={s.camHint}>Hold steady on the digits · Camera or Gallery</Text>
        <View style={s.camControls}>
          <Pressable onPress={onGallery} style={s.camSide} accessibilityLabel="Choose from gallery" disabled={busy}>
            <Upload size={22} color="#fff" />
          </Pressable>
          <Pressable onPress={shoot} disabled={!granted || busy || !!photo} style={[s.shutter, (!granted || busy || !!photo) && { opacity: 0.5 }]} accessibilityLabel="Take photo">
            <View style={s.shutterInner} />
          </Pressable>
          <Pressable onPress={() => setFacing((f) => (f === 'back' ? 'front' : 'back'))} style={s.camSide} accessibilityLabel="Switch camera" disabled={!granted}>
            <RefreshCw size={22} color="#fff" />
          </Pressable>
        </View>
        <Pressable onPress={onType} hitSlop={10} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 14 }} accessibilityRole="button">
          <Keyboard size={16} color="rgba(255,255,255,0.85)" />
          <Text style={[s.camHint, { color: 'rgba(255,255,255,0.9)', textDecorationLine: 'underline' }]}>{photo && !busy ? 'Continue to review' : 'Type it instead'}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  thumb: { width: 72, height: 72, borderRadius: 20, overflow: 'hidden', backgroundColor: '#5E6B73', alignItems: 'center', justifyContent: 'center' },
  meterFace: { width: 46, height: 52, borderRadius: 8, backgroundColor: '#E9EEF1', alignItems: 'center', paddingTop: 7 },
  meterLcd: { width: 38, height: 14, borderRadius: 3, backgroundColor: '#1E2B26', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2 },
  meterLcdText: { fontFamily: OF.display, fontSize: 10, color: '#E2E8F0' },
  meterDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#B8C3CB' },
  meterName: { fontFamily: OF.display, fontSize: 17, color: OC.text },
  meterSub: { fontFamily: OF.body, fontSize: 13, color: '#8EA2B5', marginTop: 2 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  chip: { borderRadius: 999, paddingHorizontal: 11, paddingVertical: 5 },
  chipText: { fontFamily: OF.display, fontSize: 12 },
  aiLine: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 10 },
  closingRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 14 },
  closingLabel: { fontFamily: OF.body, fontSize: 15, color: OC.text },
  closingInput: { fontFamily: OF.display, fontSize: 22, color: OC.text, textAlign: 'right', minWidth: 120, paddingVertical: 0 },
  closingUnit: { fontFamily: OF.display, fontSize: 20, color: OC.text, marginLeft: 6 },
  rawLine: { fontFamily: OF.body, fontSize: 13, color: '#8EA2B5', textAlign: 'right', marginTop: -6, marginBottom: 12 },
  foot: { fontFamily: OF.body, fontSize: 13, lineHeight: 17, color: '#8EA2B5', marginTop: 14, paddingHorizontal: 4 },
  multRow: { flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 16, borderWidth: 1, borderColor: OC.border },
  camTop: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingBottom: 12, backgroundColor: 'rgba(40,46,52,0.85)' },
  camRound: { width: 46, height: 46, borderRadius: 23, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  camTitle: { flex: 1, textAlign: 'center', fontFamily: OF.display, fontSize: 16, color: '#fff', marginHorizontal: 10 },
  camMiddle: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  frame: { width: '52%', aspectRatio: 1.75, borderRadius: 18, borderWidth: 3, borderColor: '#fff' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 18, paddingVertical: 10, maxWidth: '88%', ...shadowCard },
  pillText: { fontFamily: OF.display, fontSize: 14, color: OC.text, flexShrink: 1 },
  camBottom: { alignItems: 'center', paddingTop: 14, backgroundColor: 'rgba(40,46,52,0.85)' },
  camHint: { fontFamily: OF.body, fontSize: 14, color: 'rgba(255,255,255,0.8)', textAlign: 'center' },
  camControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', width: '74%', marginTop: 16 },
  camSide: { width: 50, height: 50, borderRadius: 25, backgroundColor: 'rgba(255,255,255,0.16)', alignItems: 'center', justifyContent: 'center' },
  shutter: { width: 78, height: 78, borderRadius: 39, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 62, height: 62, borderRadius: 31, backgroundColor: '#fff' },
});
