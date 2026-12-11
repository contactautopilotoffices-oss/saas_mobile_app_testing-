/**
 * Figma 02 Visitors · 03 "Kiosk Check in type", 04 "Kiosk Details", 05 "Kiosk Capture photo", 06 "Kiosk Logged".
 * One flow for the staff check-in (+) and the full-screen kiosk.
 * Web rules (saas_one frontend/components/vms/VMSKiosk.tsx): category step Visitor / Vendor / Other (sent as `category`),
 * name + whom to meet required, mobile 10 digits sent as +91 (vmsService.normalizeVisitorMobile), optional custom visitor
 * ID, photo optional and uploaded after the log is created, self check-out by visitor ID, success screens reset after 30 s.
 * Server (POST /api/visitors) sets visitor_id, created_by and approval_status (pending when a host is named).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView, KeyboardAvoidingView, Platform, ActivityIndicator, StatusBar } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image as ExpoImage } from 'expo-image';
import { CameraView, useCameraPermissions } from 'expo-camera';
import { User, Package, CalendarDays, LogOut, ChevronRight, X, RefreshCw } from 'lucide-react-native';
import { vmsService, VisitorCategory } from '@/services/vmsService';
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';
import { Initials } from '@/components/ops/DetailParts';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { PageHead, Field, FieldInput, PrimaryButton } from './parts';

type Step = 'type' | 'details' | 'camera' | 'logged' | 'checkout' | 'checkout_done';
type Host = { id: string; name: string; role?: string };

const TYPES: { key: VisitorCategory; title: string; sub: string; Icon: any }[] = [
  { key: 'visitor', title: 'Visitor', sub: 'General visitor', Icon: User },
  { key: 'vendor', title: 'Vendor', sub: 'Delivery or service', Icon: Package },
  { key: 'other', title: 'Other', sub: 'Interview, meeting, etc.', Icon: CalendarDays },
];

export function CheckInFlow({
  propertyId,
  mode,
  onExit,
  onCheckedIn,
}: {
  propertyId: string;
  mode: 'staff' | 'kiosk';
  /** Back from the first step (staff: close; kiosk: exit kiosk). */
  onExit: () => void;
  /** After a check-in or check-out so the list can refetch. */
  onCheckedIn?: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [step, setStep] = useState<Step>('type');
  const [category, setCategory] = useState<VisitorCategory>('visitor');
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [comingFrom, setComingFrom] = useState('');
  const [badgeId, setBadgeId] = useState('');
  const [hostQuery, setHostQuery] = useState('');
  const [host, setHost] = useState<Host | null>(null);
  const [suggestions, setSuggestions] = useState<Host[]>([]);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [logged, setLogged] = useState<{ name: string; id: string; host: string; pending: boolean } | null>(null);
  const [checkoutId, setCheckoutId] = useState('');
  const [checkoutName, setCheckoutName] = useState('');

  // Host search (web HostAutoComplete): debounced, from 2 characters, until a host is picked.
  useEffect(() => {
    if (host || hostQuery.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    const t = setTimeout(async () => {
      const res = await vmsService.searchHosts(propertyId, hostQuery.trim());
      if (res.success && res.data) setSuggestions(res.data.slice(0, 6).map((h) => ({ id: h.id, name: h.name, role: h.role })));
    }, 300);
    return () => clearTimeout(t);
  }, [hostQuery, host, propertyId]);

  const reset = useCallback(() => {
    setName('');
    setMobile('');
    setComingFrom('');
    setBadgeId('');
    setHostQuery('');
    setHost(null);
    setSuggestions([]);
    setPhotoUri(null);
    setLogged(null);
    setCheckoutId('');
    setCheckoutName('');
    setCategory('visitor');
    setStep('type');
  }, []);

  // Web: success screens return to the start after 30 s (kiosk only; staff closes the flow).
  useEffect(() => {
    if (mode !== 'kiosk' || (step !== 'logged' && step !== 'checkout_done')) return;
    const t = setTimeout(reset, 30000);
    return () => clearTimeout(t);
  }, [step, mode, reset]);

  const hostName = host?.name ?? hostQuery.trim();
  const mobileOk = mobile.length === 0 || mobile.length === 10;
  const canSubmit = !!name.trim() && !!hostName && mobileOk;

  const submit = async () => {
    if (!name.trim()) return toast.warning(mode === 'kiosk' ? 'Please enter your name' : 'Visitor name is required');
    if (!hostName) return toast.warning('Please choose whom to meet');
    if (!mobileOk) return toast.warning('Mobile number must be 10 digits');
    setLoading(true);
    try {
      const res = await vmsService.checkIn({
        propertyId,
        name: name.trim(),
        mobile: mobile || undefined,
        category,
        whom_to_meet: hostName,
        host_id: host?.id || undefined,
        coming_from: comingFrom.trim() || undefined,
        visitor_id: badgeId.trim() || undefined,
      });
      if (res.success && res.data) {
        // Web: photo upload after check-in, non-blocking.
        if (photoUri) {
          vmsService.uploadPhoto(photoUri, res.data.visitor_id, propertyId).then((up) => {
            if (!up.success) console.warn('Visitor photo upload failed:', up.error);
          });
        }
        haptics.success();
        setLogged({ name: name.trim(), id: res.data.visitor_id, host: hostName, pending: res.data.visitor?.approval_status === 'pending' });
        setStep('logged');
        onCheckedIn?.();
      } else {
        toast.fromError(res.error, "Couldn't check in. Please try again.");
      }
    } catch (err: any) {
      toast.fromError(err, "Couldn't check in. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  // Web VMSKiosk.tsx:135-150: self check-out by visitor ID.
  const checkOut = async () => {
    const id = checkoutId.trim();
    if (!id) return toast.warning('Please enter your Visitor ID');
    setLoading(true);
    try {
      const res = await vmsService.checkOut(id, propertyId);
      if (res.success) {
        setCheckoutName(res.data?.name || 'Visitor');
        haptics.success();
        setStep('checkout_done');
        onCheckedIn?.();
      } else {
        toast.fromError(res.error, 'Visitor ID not found. Please check and try again.');
      }
    } catch (err: any) {
      toast.fromError(err, 'Visitor ID not found. Please check and try again.');
    } finally {
      setLoading(false);
    }
  };

  if (step === 'camera') {
    return (
      <CaptureScreen
        onClose={() => setStep('details')}
        onCaptured={(uri) => {
          setPhotoUri(uri);
          setStep('details');
        }}
      />
    );
  }

  const pad = { paddingTop: insets.top + 12, paddingHorizontal: 20 };
  const doneFooter = (
    <View style={{ gap: 10, marginTop: 24 }}>
      <PrimaryButton label={mode === 'kiosk' ? 'Done' : 'Check in another'} onPress={reset} />
      <PrimaryButton label={mode === 'kiosk' ? 'Exit kiosk' : 'Back to visitors'} tone="ghost" onPress={onExit} />
    </View>
  );

  if (step === 'logged' && logged) {
    return (
      <ScrollView style={s.page} contentContainerStyle={[pad, s.center, { paddingBottom: insets.bottom + 24 }]}>
        <StatusBar barStyle="dark-content" />
        <View style={s.bigAvatar}>
          {photoUri ? <ExpoImage source={{ uri: photoUri }} style={s.bigAvatarImg} contentFit="cover" /> : <Initials name={logged.name} size={180} />}
        </View>
        <Text style={s.doneTitle}>{mode === 'kiosk' ? 'Your visit has been logged' : `${logged.name} is checked in`}</Text>
        <Text style={s.doneSub}>{logged.pending ? `Waiting for ${logged.host} to approve` : `${logged.host} will be notified`}</Text>
        <View style={s.idCard}>
          <Text style={s.idLabel}>{mode === 'kiosk' ? 'YOUR VISITOR ID' : 'VISITOR ID'}</Text>
          <Text style={s.idValue} selectable adjustsFontSizeToFit numberOfLines={1}>
            {logged.id}
          </Text>
          <Text style={s.idHint}>Please remember this ID for check-out</Text>
        </View>
        {doneFooter}
      </ScrollView>
    );
  }

  if (step === 'checkout_done') {
    return (
      <ScrollView style={s.page} contentContainerStyle={[pad, s.center, { paddingBottom: insets.bottom + 24 }]}>
        <View style={[s.bigAvatar, { alignItems: 'center', justifyContent: 'center', backgroundColor: '#E7F8F1' }]}>
          <LogOut size={64} color="#059669" />
        </View>
        <Text style={s.doneTitle}>Goodbye, {checkoutName}</Text>
        <Text style={s.doneSub}>Your visit has been completed.</Text>
        {doneFooter}
      </ScrollView>
    );
  }

  if (step === 'checkout') {
    return (
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.page}>
        <ScrollView contentContainerStyle={[pad, { paddingBottom: 40 }]} keyboardShouldPersistTaps="handled">
          <PageHead onBack={() => setStep('type')} eyebrow="Visitor management" title="Check out" sub="Enter the visitor ID you got at check-in" />
          <View style={s.card}>
            <Field label="Visitor ID" last>
              <FieldInput
                value={checkoutId}
                onChangeText={(v) => setCheckoutId(v.toUpperCase())}
                placeholder="e.g. PROP-00123"
                autoCapitalize="characters"
                autoCorrect={false}
                autoFocus
                style={{ letterSpacing: 2 }}
              />
            </Field>
          </View>
          <PrimaryButton label="Check out" icon={LogOut} onPress={checkOut} loading={loading} disabled={!checkoutId.trim()} style={{ marginTop: 20 }} />
        </ScrollView>
      </KeyboardAvoidingView>
    );
  }

  if (step === 'type') {
    return (
      <ScrollView style={s.page} contentContainerStyle={[pad, { paddingBottom: insets.bottom + 24 }]}>
        <StatusBar barStyle="dark-content" />
        <PageHead onBack={onExit} eyebrow="Visitor management" title="Check in" sub="Who is visiting today?" />
        <View style={{ gap: 14 }}>
          {TYPES.map((t) => (
            <Pressable
              key={t.key}
              onPress={() => {
                haptics.select();
                setCategory(t.key);
                setStep('details');
              }}
              style={({ pressed }) => [s.typeCard, category === t.key && s.typeCardOn, pressed && { opacity: 0.9 }]}
              accessibilityRole="button"
              accessibilityLabel={`${t.title}: ${t.sub}`}
            >
              <View style={s.typeIcon}>
                <t.Icon size={24} color={OC.text} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={s.typeTitle}>{t.title}</Text>
                <Text style={s.typeSub}>{t.sub}</Text>
              </View>
              <ChevronRight size={20} color={OC.textSoft} />
            </Pressable>
          ))}
          <Pressable onPress={() => setStep('checkout')} style={({ pressed }) => [s.typeCard, { marginTop: 12 }, pressed && { opacity: 0.9 }]} accessibilityRole="button">
            <View style={[s.typeIcon, { width: 50, height: 50 }]}>
              <LogOut size={22} color={OC.text} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.typeTitle, { fontSize: 17 }]}>Checking out?</Text>
              <Text style={s.typeSub}>Enter your visitor ID</Text>
            </View>
            <ChevronRight size={20} color={OC.textSoft} />
          </Pressable>
        </View>
      </ScrollView>
    );
  }

  // details
  const typeTitle = TYPES.find((t) => t.key === category)?.title ?? 'Visitor';
  return (
    <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.page}>
      <ScrollView contentContainerStyle={[pad, { paddingBottom: 130 }]} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <PageHead onBack={() => setStep('type')} eyebrow={`Step 2 of 3 · ${typeTitle}`} title={mode === 'kiosk' ? 'Your details' : 'Visitor details'} />
        <View style={s.card}>
          <Field label="Name *">
            <FieldInput value={name} onChangeText={setName} placeholder="Full name" autoCapitalize="words" />
          </Field>
          <Field label="Mobile">
            <FieldInput
              value={mobile.length > 5 ? `${mobile.slice(0, 5)} ${mobile.slice(5)}` : mobile}
              onChangeText={(v) => setMobile(v.replace(/\D/g, '').slice(0, 10))}
              placeholder="10-digit mobile number"
              keyboardType="phone-pad"
              maxLength={11}
            />
            {!mobileOk ? <Text style={s.err}>Enter all 10 digits</Text> : null}
          </Field>
          <Field label="Coming from">
            <FieldInput value={comingFrom} onChangeText={setComingFrom} placeholder="Company or address" />
          </Field>
          <Field label="Visitor ID">
            <FieldInput value={badgeId} onChangeText={(v) => setBadgeId(v.toUpperCase())} placeholder="Leave empty for auto" autoCapitalize="characters" autoCorrect={false} />
          </Field>
          <Field label="Whom to meet *" last>
            {host ? (
              <View style={s.hostRow}>
                <Initials name={host.name} size={40} />
                <Text style={s.hostName} numberOfLines={1}>
                  {host.name}
                  {host.role ? <Text style={s.hostRole}> · {host.role.replace(/_/g, ' ')}</Text> : null}
                </Text>
                <Pressable
                  onPress={() => {
                    setHost(null);
                    setHostQuery('');
                  }}
                  hitSlop={10}
                  accessibilityLabel="Remove host"
                >
                  <X size={20} color={OC.textMuted} />
                </Pressable>
              </View>
            ) : (
              <FieldInput value={hostQuery} onChangeText={setHostQuery} placeholder="Search host name" autoCorrect={false} />
            )}
            {suggestions.length > 0 ? (
              <View style={s.suggest}>
                {suggestions.map((h) => (
                  <Pressable
                    key={h.id}
                    onPress={() => {
                      haptics.select();
                      setHost(h);
                      setHostQuery(h.name);
                      setSuggestions([]);
                    }}
                    style={({ pressed }) => [s.suggestRow, pressed && { backgroundColor: '#F4F7F8' }]}
                  >
                    <Initials name={h.name} size={30} />
                    <Text style={s.suggestName} numberOfLines={1}>
                      {h.name}
                    </Text>
                    {h.role ? <Text style={s.hostRole}>{h.role.replace(/_/g, ' ')}</Text> : null}
                  </Pressable>
                ))}
              </View>
            ) : null}
          </Field>
        </View>

        {/* Step 3: photo (optional) */}
        <Pressable onPress={() => setStep('camera')} style={({ pressed }) => [s.photoCard, pressed && { opacity: 0.9 }]} accessibilityRole="button">
          {photoUri ? (
            <ExpoImage source={{ uri: photoUri }} style={s.photoThumb} contentFit="cover" />
          ) : (
            <View style={[s.photoThumb, { alignItems: 'center', justifyContent: 'center' }]}>
              <User size={34} color={OC.textSoft} />
            </View>
          )}
          <View style={{ flex: 1, marginLeft: 16 }}>
            <Text style={s.typeTitle}>{photoUri ? 'Photo captured' : 'Take photo'}</Text>
            <Text style={s.typeSub}>{photoUri ? 'Change photo' : 'Optional · step 3 of 3'}</Text>
          </View>
          {photoUri ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: '#059669' }} />
              <Text style={{ fontFamily: OF.display, fontSize: 14, color: '#059669' }}>Done</Text>
            </View>
          ) : (
            <ChevronRight size={20} color={OC.textSoft} />
          )}
        </Pressable>
      </ScrollView>
      <View style={[s.footer, { paddingBottom: insets.bottom + 12 }]}>
        <PrimaryButton label="Confirm" onPress={submit} loading={loading} disabled={!canSubmit} />
      </View>
    </KeyboardAvoidingView>
  );
}

/** Figma 05: front camera with an oval face guide, flip and shutter. */
function CaptureScreen({ onClose, onCaptured }: { onClose: () => void; onCaptured: (uri: string) => void }) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [facing, setFacing] = useState<'front' | 'back'>('front');
  const [busy, setBusy] = useState(false);
  const cam = useRef<CameraView>(null);

  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) requestPermission();
  }, [permission, requestPermission]);

  const shoot = async () => {
    if (!cam.current || busy) return;
    setBusy(true);
    try {
      const photo = await cam.current.takePictureAsync({ quality: 0.6 });
      if (photo?.uri) onCaptured(photo.uri);
    } catch (e: any) {
      toast.fromError(e, "Couldn't take the photo.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: '#11161C' }}>
      <StatusBar barStyle="light-content" />
      {permission?.granted ? (
        <CameraView ref={cam} style={StyleSheet.absoluteFill} facing={facing} />
      ) : (
        <View style={[StyleSheet.absoluteFill, s.center, { justifyContent: 'center', padding: 32 }]}>
          {permission && !permission.canAskAgain ? (
            <Text style={[s.camHint, { textAlign: 'center' }]}>Camera access is off. Allow it in Settings, or skip the photo (it is optional).</Text>
          ) : (
            <ActivityIndicator color="#fff" />
          )}
        </View>
      )}
      <View style={[s.camTop, { paddingTop: insets.top + 12 }]}>
        <Pressable onPress={onClose} style={s.camBtn} accessibilityLabel="Close camera">
          <X size={22} color="#fff" />
        </Pressable>
        <Text style={s.camTitle}>Capture photo</Text>
        <Pressable onPress={() => setFacing((f) => (f === 'front' ? 'back' : 'front'))} style={s.camBtn} accessibilityLabel="Flip camera">
          <RefreshCw size={20} color="#fff" />
        </Pressable>
      </View>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, s.center, { justifyContent: 'center' }]}>
        <View style={s.oval} />
        <Text style={[s.camHint, { marginTop: 20 }]}>Fit your face inside the circle</Text>
      </View>
      <View style={[s.camBottom, { paddingBottom: insets.bottom + 24 }]}>
        <Pressable onPress={shoot} disabled={!permission?.granted || busy} style={s.shutter} accessibilityRole="button" accessibilityLabel="Take photo">
          {busy ? <ActivityIndicator color={OC.navy} /> : <View style={s.shutterInner} />}
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: OC.bg },
  center: { alignItems: 'center' },
  card: { backgroundColor: '#fff', borderRadius: 24, paddingHorizontal: 18, paddingVertical: 4, ...shadowCard },
  typeCard: { flexDirection: 'row', alignItems: 'center', gap: 16, backgroundColor: '#fff', borderRadius: 24, padding: 16, borderWidth: 2, borderColor: 'transparent', ...shadowCard },
  typeCardOn: { borderColor: OC.navy },
  typeIcon: { width: 56, height: 56, borderRadius: 16, backgroundColor: '#F1F4F6', alignItems: 'center', justifyContent: 'center' },
  typeTitle: { fontFamily: OF.display, fontSize: 18, color: OC.text },
  typeSub: { fontFamily: OF.bodyRegular, fontSize: 14, color: OC.textSoft, marginTop: 2 },
  err: { fontFamily: OF.body, fontSize: 12, color: OC.errorText, marginTop: 4 },
  hostRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 2 },
  hostName: { flex: 1, fontFamily: OF.display, fontSize: 17, color: OC.text },
  hostRole: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, textTransform: 'capitalize' },
  suggest: { marginTop: 8, borderRadius: 16, borderWidth: 1, borderColor: OC.hairline, overflow: 'hidden' },
  suggestRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 10 },
  suggestName: { flex: 1, fontFamily: OF.displayMedium, fontSize: 15, color: OC.text },
  photoCard: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 24, padding: 16, marginTop: 14, ...shadowCard },
  photoThumb: { width: 64, height: 64, borderRadius: 32, backgroundColor: '#DCE4E7' },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 16, paddingTop: 12, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: OC.hairline },
  bigAvatar: { width: 196, height: 196, borderRadius: 98, borderWidth: 8, borderColor: '#fff', backgroundColor: '#DCE4E7', overflow: 'hidden', marginTop: 60, alignItems: 'center', justifyContent: 'center', ...shadowCard },
  bigAvatarImg: { width: '100%', height: '100%' },
  doneTitle: { fontFamily: OF.display, fontSize: 24, lineHeight: 30, color: OC.text, marginTop: 28, textAlign: 'center' },
  doneSub: { fontFamily: OF.bodyRegular, fontSize: 15, color: OC.textSoft, marginTop: 8, textAlign: 'center' },
  idCard: { alignSelf: 'stretch', backgroundColor: '#fff', borderRadius: 24, paddingVertical: 22, paddingHorizontal: 18, alignItems: 'center', marginTop: 28, ...shadowCard },
  idLabel: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.6, color: OC.textSoft },
  idValue: { fontFamily: OF.display, fontSize: 36, letterSpacing: 3, color: OC.text, marginTop: 10 },
  idHint: { fontFamily: OF.bodyRegular, fontSize: 14, color: OC.textSoft, marginTop: 8 },
  camTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20 },
  camBtn: { width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.22)', alignItems: 'center', justifyContent: 'center' },
  camTitle: { fontFamily: OF.display, fontSize: 17, color: '#fff' },
  oval: { width: 230, height: 300, borderRadius: 150, borderWidth: 3, borderColor: '#F5F0EB' },
  camHint: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  camBottom: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', paddingTop: 30, backgroundColor: 'rgba(17,22,28,0.85)', borderTopLeftRadius: 40, borderTopRightRadius: 40 },
  shutter: { width: 82, height: 82, borderRadius: 41, borderWidth: 4, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  shutterInner: { width: 64, height: 64, borderRadius: 32, backgroundColor: '#fff' },
});
