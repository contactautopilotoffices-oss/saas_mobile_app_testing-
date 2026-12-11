/**
 * Native live ticket card (android/.../livecard/LiveCardModule.kt): our own notification layout matching
 * Figma 08 (icon tile, big headline, stage track with a "you are here" marker, stage labels, pill buttons) —
 * owner 2026-11-24: "the notification UI is too simple, check how Rapido / Blinkit do it".
 *
 * Builds without the module (older dev clients, iOS) keep the Notifee card in tracker.ts.
 */
import { NativeModules, Platform } from 'react-native';

type Btn = { label: string; action: string };
export type NativeCard = {
  ticketId: string;
  propertyId: string;
  channelId: string;
  title: string;
  sub: string;
  line?: string;
  number?: string;
  stage: number;
  stageLabels: string[];
  progress: number;
  critical?: boolean;
  deadlineMs?: number | null;
  contentAction?: string;
  primary?: Btn | null;
  secondary?: Btn | null;
};

const mod = (): any => (Platform.OS === 'android' ? (NativeModules as any).LiveTicketCard : null);

export const hasNativeLiveCard = () => !!mod()?.show;

export async function showNativeCard(card: NativeCard): Promise<boolean> {
  const m = mod();
  if (!m?.show) return false;
  try {
    return !!(await m.show(card));
  } catch (e) {
    console.warn('[liveTickets] native card', e);
    return false;
  }
}

export async function cancelNativeCard(ticketId: string) {
  const m = mod();
  if (!m?.cancel) return;
  try {
    await m.cancel(ticketId);
  } catch {
    // already gone
  }
}

export async function nativeCardIds(): Promise<string[]> {
  const m = mod();
  if (!m?.shownIds) return [];
  try {
    return ((await m.shownIds()) as string[]) ?? [];
  } catch {
    return [];
  }
}
