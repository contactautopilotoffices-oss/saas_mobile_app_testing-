/**
 * UI sounds (owner 2026-12-14: "add tap sound when submit actions").
 *   sounds.tap()      soft click when a submit button is pressed (raise request, confirm booking)
 *   sounds.success()  a second, softer tap when the action went through (ticket raised, room booked,
 *                     booking cancelled, the showSuccess burst for close / approve / reassign …)
 * Both clips are cut from the owner's tap sound pack (2026-12-14, replaced the generated tones).
 * Fire-and-forget, never throws, quiet volume. Players load once and are reused. Builds without the
 * expo-audio native module (or web) just stay silent. The phone's silent / vibrate mode is respected
 * (expo-audio's default mode does not play in silent mode on iOS; Android follows media volume).
 */
import { Platform } from 'react-native';

let requireOptional: ((name: string) => unknown) | null = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  requireOptional = require('expo-modules-core').requireOptionalNativeModule;
} catch {
  requireOptional = null;
}

const SRC = {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  tap: require('../assets/sounds/tap.wav'),
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  success: require('../assets/sounds/success.wav'),
} as const;
const VOLUME = { tap: 0.5, success: 0.6 } as const;

type Key = keyof typeof SRC;
const players: Partial<Record<Key, any>> = {};
let audio: any | undefined;

function lib(): any | null {
  if (audio !== undefined) return audio;
  audio = null;
  if (Platform.OS === 'web') return null;
  try {
    if (!requireOptional?.('ExpoAudio')) return null;
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    audio = require('expo-audio');
  } catch {
    audio = null;
  }
  return audio;
}

function play(key: Key) {
  const a = lib();
  if (!a) return;
  try {
    let p = players[key];
    if (!p) {
      p = a.createAudioPlayer(SRC[key]);
      p.volume = VOLUME[key];
      players[key] = p;
    }
    void Promise.resolve(p.seekTo?.(0))
      .catch(() => null)
      .then(() => p.play());
  } catch {
    // a sound must never break the action
  }
}

/** Load both players ahead of time so the first tap has no delay. */
export function preloadSounds() {
  const a = lib();
  if (!a) return;
  (Object.keys(SRC) as Key[]).forEach((k) => {
    try {
      if (!players[k]) {
        players[k] = a.createAudioPlayer(SRC[k]);
        players[k].volume = VOLUME[k];
      }
    } catch {
      // ignore
    }
  });
}

export const sounds = {
  tap: () => play('tap'),
  success: () => play('success'),
};
