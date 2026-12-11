/**
 * The ring for "ticket assigned to you", shared by the in-app alert (app/ticket-alert.tsx) and the lock-screen
 * alert (components/liveTickets/LockAlert.tsx).
 *
 *  - Critical / High with "Ring in silent mode" on, on an app build that has expo-audio: plays the bell on the
 *    media stream (silent / vibrate mode mutes the ring + notification streams, not media).
 *  - Otherwise: a looping notification sound on our own channel (respects the ringer setting).
 *  - Plus a long repeating vibration when Vibrate is on.
 * Older builds (no expo-audio / no Notifee) degrade to vibration only; nothing throws.
 */
import { NativeModules, Platform, Vibration } from 'react-native';
import { CH, ensureChannels, notifeeMod } from './notifee';
import { getAlertSettings } from './settings';

let requireOptional: ((name: string) => any) | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  requireOptional = require('expo-modules-core').requireOptionalNativeModule;
} catch {
  requireOptional = null;
}
const hasNative = (name: string) => {
  try {
    return !!requireOptional?.(name);
  } catch {
    return false;
  }
};

/** This app build can ring full screen when the app is closed (AlertActivity + background push task). */
export const isRingCapableBuild = () => Platform.OS === 'android' && hasNative('ExpoTaskManager') && !!NativeModules.NotifeeApiModule;
const hasExpoAudio = () => hasNative('ExpoAudio');

export const RING_NOTIF_ID = 'tkt-ring-active';
/** Native lock-screen alert screen (android/app/src/main/java/com/autopilotoffices/fms/AlertActivity.kt). */
export const ALERT_ACTIVITY = 'com.autopilotoffices.fms.AlertActivity';
let player: any = null;

export const silentEligible = (priority?: string | null) => ['critical', 'urgent', 'high'].includes(String(priority ?? '').toLowerCase());

async function playMediaBell(): Promise<boolean> {
  if (!hasExpoAudio()) return false;
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const audio = require('expo-audio');
    await audio.setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionModeAndroid: 'doNotMix' });
    let p: any = null;
    try {
      p = audio.createAudioPlayer(require('../../assets/sounds/notification.wav'));
    } catch {
      p = audio.createAudioPlayer({ uri: 'android.resource://com.autopilotoffices.fms/raw/notification' });
    }
    p.loop = true;
    p.volume = 1;
    p.play();
    player = p;
    return true;
  } catch (e) {
    console.warn('[liveTickets] media bell', e);
    return false;
  }
}

async function showRingNotification(title?: string | null) {
  const m = notifeeMod();
  if (!m || Platform.OS !== 'android') return;
  await ensureChannels();
  const { default: notifee, AndroidCategory, AndroidVisibility } = m;
  try {
    await notifee.displayNotification({
      id: RING_NOTIF_ID,
      title: 'Ticket assigned to you',
      body: title ?? 'Ringing',
      data: { kind: 'ring' },
      android: {
        channelId: CH.ringInApp,
        smallIcon: 'notification_icon',
        color: '#1D4E56',
        category: AndroidCategory.ALARM,
        visibility: AndroidVisibility.PUBLIC,
        loopSound: true,
        ongoing: true,
        autoCancel: false,
        pressAction: { id: 'ring', launchActivity: 'default' },
      },
    });
  } catch (e) {
    console.warn('[liveTickets] ring notification', e);
  }
}

export async function startRing(t?: { title?: string | null; priority?: string | null }) {
  const s = getAlertSettings();
  const media = s.ringSilent && silentEligible(t?.priority) ? await playMediaBell() : false;
  if (!media) await showRingNotification(t?.title);
  if (s.vibrate) Vibration.vibrate([0, 700, 500, 700, 500], true);
}

export async function stopRing(extraNotifId?: string) {
  Vibration.cancel();
  const p = player;
  player = null;
  if (p) {
    try {
      p.pause();
      p.remove?.();
    } catch {
      // already released
    }
  }
  const m = notifeeMod();
  if (!m) return;
  try {
    await m.default.cancelNotification(RING_NOTIF_ID);
    if (extraNotifId) await m.default.cancelNotification(extraNotifId);
  } catch {
    // nothing showing
  }
}
