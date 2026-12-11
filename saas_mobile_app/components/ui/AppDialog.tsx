/**
 * App-styled replacement for the plain grey Android/iOS pop-up (audit 2026-11-20: 169 places used
 * Alert.alert, which looked nothing like the rest of the app).
 *
 * installAppDialog() points Alert.alert at this host, so every existing call keeps its title,
 * message, buttons and onPress behaviour, and simply looks like the app:
 *  - white rounded card with the title, message and buttons;
 *  - 'destructive' buttons red, 'cancel' light, the main one dark teal;
 *  - tapping outside / Android back = the cancel button (or closes when the call allows it).
 * The host renders inside its own transparent Modal, so it also shows above sheets and modals.
 */
import React, { useEffect, useState } from 'react';
import { Alert, Modal, Pressable, StyleSheet, Text, View, type AlertButton, type AlertOptions } from 'react-native';
import Animated, { FadeIn, ZoomIn } from 'react-native-reanimated';

type Dialog = { id: number; title: string; message?: string; buttons: AlertButton[]; options?: AlertOptions };

let push: ((d: Dialog) => void) | null = null;
let seq = 0;
const nativeAlert = Alert.alert.bind(Alert);

export function appAlert(title: string, message?: string, buttons?: AlertButton[], options?: AlertOptions) {
  const d: Dialog = { id: ++seq, title: String(title ?? ''), message: message ? String(message) : undefined, buttons: buttons?.length ? buttons : [{ text: 'OK' }], options };
  if (!push) return nativeAlert(title, message, buttons, options); // host not mounted yet
  push(d);
}

/** Route every Alert.alert in the app through the styled dialog. Call once at startup. */
export function installAppDialog() {
  (Alert as any).alert = appAlert;
}

const TEAL = '#1D4E56';

export function AppDialogHost() {
  const [queue, setQueue] = useState<Dialog[]>([]);
  useEffect(() => {
    push = (d) => setQueue((q) => [...q, d]);
    return () => {
      push = null;
    };
  }, []);
  const d = queue[0];
  const close = () => setQueue((q) => q.slice(1));
  const press = (b?: AlertButton) => {
    close();
    // Let the dialog close before the action (some actions open another modal).
    if (b?.onPress) setTimeout(() => b.onPress?.(), 120);
  };
  const cancelBtn = d?.buttons.find((b) => b.style === 'cancel');
  const dismiss = () => {
    if (!d) return;
    if (cancelBtn) return press(cancelBtn);
    if (d.options?.cancelable) {
      close();
      d.options?.onDismiss?.();
    }
  };

  if (!d) return null;
  const many = d.buttons.length > 2;
  // Order like the platform: cancel first (left / top), the rest after.
  const ordered = [...d.buttons].sort((a, b) => Number(b.style === 'cancel') - Number(a.style === 'cancel'));
  return (
    <Modal visible transparent animationType="none" statusBarTranslucent onRequestClose={dismiss}>
      <Animated.View entering={FadeIn.duration(140)} style={s.backdrop}>
        <Pressable style={StyleSheet.absoluteFill} onPress={dismiss} accessibilityLabel="Close dialog" />
        <Animated.View key={d.id} entering={ZoomIn.duration(170)} style={s.card} accessibilityRole="alert">
          {d.title ? <Text style={s.title}>{d.title}</Text> : null}
          {d.message ? <Text style={s.message}>{d.message}</Text> : null}
          <View style={[s.buttons, many && { flexDirection: 'column' }]}>
            {ordered.map((b, i) => {
              const danger = b.style === 'destructive';
              const cancel = b.style === 'cancel';
              const primary = !danger && !cancel && i === ordered.length - 1;
              return (
                <Pressable
                  key={`${b.text}-${i}`}
                  onPress={() => press(b)}
                  style={({ pressed }) => [
                    s.btn,
                    !many && { flex: 1 },
                    cancel ? s.btnCancel : danger ? s.btnDanger : primary ? s.btnPrimary : s.btnPlain,
                    pressed && { opacity: 0.8 },
                  ]}
                  accessibilityRole="button"
                >
                  <Text style={[s.btnText, cancel ? { color: '#1A2332' } : danger ? { color: '#FFFFFF' } : primary ? { color: '#FFFFFF' } : { color: TEAL }]} numberOfLines={1}>
                    {b.text ?? 'OK'}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(13,48,54,0.42)', alignItems: 'center', justifyContent: 'center', padding: 28 },
  card: { width: '100%', maxWidth: 380, backgroundColor: '#FFFFFF', borderRadius: 26, padding: 22, shadowColor: '#0F172A', shadowOpacity: 0.2, shadowRadius: 24, shadowOffset: { width: 0, height: 12 }, elevation: 20 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 17, color: '#1A2332' },
  message: { fontFamily: 'Urbanist-SemiBold', fontSize: 14, lineHeight: 20, color: '#64748B', marginTop: 8 },
  buttons: { flexDirection: 'row', gap: 10, marginTop: 20 },
  btn: { height: 48, borderRadius: 16, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  btnCancel: { backgroundColor: '#EEF2F4' },
  btnDanger: { backgroundColor: '#DC2626' },
  btnPrimary: { backgroundColor: TEAL },
  btnPlain: { backgroundColor: '#E6EEF0' },
  btnText: { fontFamily: 'Poppins-SemiBold', fontSize: 15 },
});
