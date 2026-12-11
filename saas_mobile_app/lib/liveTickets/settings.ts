/**
 * Ticket alert settings (Figma "08 Live ticket alerts" 15 + "10 Ticket assigned alerts" 10), kept on the phone.
 * Read synchronously from a memory copy; loaded once from MMKV at start; listeners for the settings screen.
 */
import { useEffect, useState } from 'react';
import { mmkvAsyncStorage } from '@/utils/storage';

export type WatchMode = 'off' | 'critical' | 'all';

export type AlertSettings = {
  /** Ring (full screen, sound) when a ticket is assigned to me. */
  ring: boolean;
  /** Ring again every minute until I open the ticket. */
  keepRinging: boolean;
  /** Critical and High ring even in silent mode (Android: needs Do Not Disturb access). */
  ringSilent: boolean;
  /** Small chip on the always-on display / lock screen. */
  aod: boolean;
  /** Pinned live tracker on the lock screen + notification panel. */
  tracker: boolean;
  vibrate: boolean;
  /** Pause alerts (on break): tickets still arrive as quiet notifications. */
  paused: boolean;
  /** Live cards for other tickets at my property (opt-in, e.g. property admin). */
  watch: WatchMode;
  /** Admins: alert when a running ticket at my property passes its SLA (Figma 08-11). */
  breachAlerts: boolean;
  /** Warn me 15 min before my ticket's SLA runs out (Figma 08-10). */
  slaWarning: boolean;
  /** When the break started (ISO), for the On break card. */
  pausedAt: string | null;
};

export const DEFAULT_SETTINGS: AlertSettings = {
  ring: true,
  keepRinging: true,
  ringSilent: true,
  aod: true,
  tracker: true,
  vibrate: true,
  paused: false,
  watch: 'off',
  breachAlerts: true,
  slaWarning: true,
  pausedAt: null,
};

const KEY = 'live_tickets:settings:v1';
let current: AlertSettings = { ...DEFAULT_SETTINGS };
let loaded = false;
const listeners = new Set<(s: AlertSettings) => void>();

export async function loadAlertSettings(): Promise<AlertSettings> {
  if (loaded) return current;
  try {
    const raw = await mmkvAsyncStorage.getItem(KEY);
    if (raw) current = { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    // keep defaults
  }
  loaded = true;
  return current;
}

export function getAlertSettings(): AlertSettings {
  return current;
}

export async function setAlertSettings(patch: Partial<AlertSettings>) {
  current = { ...current, ...patch };
  listeners.forEach((l) => l(current));
  try {
    await mmkvAsyncStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // memory copy still applies this session
  }
}

export function useAlertSettings(): [AlertSettings, (p: Partial<AlertSettings>) => void] {
  const [s, setS] = useState(current);
  useEffect(() => {
    let alive = true;
    loadAlertSettings().then((v) => alive && setS(v));
    const l = (v: AlertSettings) => setS(v);
    listeners.add(l);
    return () => {
      alive = false;
      listeners.delete(l);
    };
  }, []);
  return [s, (p) => void setAlertSettings(p)];
}
