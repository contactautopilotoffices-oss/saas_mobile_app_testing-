/**
 * Mounted once in the root layout. Keeps the live ticket cards in sync and turns "assigned to you" pushes into
 * the ringing alert. Also handles taps on the notification buttons (View ticket, Reassign, Add photo, Complete).
 */
import { useEffect, useRef } from 'react';
import { useStartupDone } from '@/lib/startup';
import { AppState, Linking, Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { notifeeMod, ensureChannels } from '@/lib/liveTickets/notifee';
import { track } from '@/lib/analytics';
import { loadAlertSettings, setAlertSettings } from '@/lib/liveTickets/settings';
import { BREAK_ID } from '@/lib/liveTickets/reminders';
import { setLiveScope, syncLiveTickets } from '@/lib/liveTickets/sync';
import { catchUp, markOpened, onAssignedPush } from '@/lib/liveTickets/assigned';

const ADMIN_ORG_ROLES = ['org_admin', 'org_super_admin', 'master_admin', 'admin', 'ops_super_admin', 'owner'];
export const isAdminMembership = (membership: any) =>
  ADMIN_ORG_ROLES.includes(String(membership?.org_role ?? '').toLowerCase()) ||
  (membership?.properties ?? []).some((p: any) => String(p.role ?? '').toLowerCase() === 'property_admin');

/** End the break (On break card button, settings banner). */
export async function endBreak() {
  await setAlertSettings({ paused: false, pausedAt: null });
  await notifeeMod()?.default.cancelNotification(BREAK_ID).catch(() => null);
}

/** One place for every tap on our own notifications and their buttons. */
function handlePress(id: string, data: Record<string, any> | undefined) {
  track('notification_opened', { kind: String(data?.kind ?? 'ticket'), action: id });
  const ticketId = String(data?.ticketId ?? '');
  const propertyId = String(data?.propertyId ?? '');
  // Cards that carry their own route (meeting countdown → that booking).
  if (id === 'link' && data?.link) {
    router.push(String(data.link) as any);
    return;
  }
  switch (id) {
    case 'sla':
      router.push({ pathname: '/sla-warning', params: { ticketId, propertyId, due: String(data?.due ?? ''), title: String(data?.title ?? '') } } as any);
      return;
    case 'call':
      if (data?.phone) void Linking.openURL(`tel:${data.phone}`);
      else openTicket(data);
      return;
    case 'waiting':
      router.push(`/property/${propertyId || 'all'}/tickets` as any);
      return;
    case 'settings':
      router.push('/ticket-alert-settings' as any);
      return;
    case 'endbreak':
      void endBreak();
      return;
    case 'complete':
      openTicket(data); // Complete is never automatic: the ticket opens with its Complete button
      return;
    default:
      openTicket(data, id);
  }
}

function openTicket(data: Record<string, any> | undefined, action?: string) {
  const ticketId = String(data?.ticketId ?? '');
  const propertyId = String(data?.propertyId ?? '');
  if (!ticketId || !propertyId || ticketId.startsWith('preview-')) return;
  void markOpened(ticketId);
  const q = action && action !== 'open' && action !== 'view' && action !== 'default' ? `?action=${action}` : '';
  router.push(`/property/${propertyId}/tickets/${ticketId}${q}` as any);
}

export default function LiveTicketsHost() {
  const { user, membership, isLoading } = useAuth() as any;
  const userId: string | undefined = user?.id;
  const propertyIds: string[] = (membership?.properties ?? []).map((p: any) => p.id).filter(Boolean);
  const pidsRef = useRef(propertyIds);
  pidsRef.current = propertyIds;
  setLiveScope({ orgId: membership?.org_id ?? null, propertyIds, isAdmin: isAdminMembership(membership) });

  // Start: channels, settings, first sync, catch-up for tickets assigned while the app was closed.
  // Waits until the app is showing (+1.5 s): the first sync and catch-up are network + Notifee work that
  // used to compete with drawing the home (speed work 2026-11-23). Pushes still ring meanwhile (headless).
  const startupReady = useStartupDone(1500);
  useEffect(() => {
    if (isLoading || !userId || Platform.OS === 'web' || !startupReady) return;
    void (async () => {
      await loadAlertSettings();
      await ensureChannels();
      await syncLiveTickets(userId, pidsRef.current, true);
      await catchUp(userId);
    })();
  }, [userId, isLoading, membership?.org_id, startupReady]);

  // App comes back to the front: refresh the cards.
  useEffect(() => {
    if (!userId) return;
    // At most once a minute (quick app switches used to re-query every time); pushes still sync at once.
    let last = 0;
    const sub = AppState.addEventListener('change', (st) => {
      if (st !== 'active' || Date.now() - last < 60_000) return;
      last = Date.now();
      void syncLiveTickets(userId, pidsRef.current);
    });
    return () => sub.remove();
  }, [userId]);

  // Pushes while the app is open: ring for my own assignments, refresh cards for any ticket change.
  useEffect(() => {
    if (!userId || Platform.OS === 'web') return;
    const sub = Notifications.addNotificationReceivedListener((n) => {
      const data = (n.request.content.data ?? {}) as Record<string, any>;
      const type = String(data.type ?? '');
      if (!type.startsWith('TICKET')) return;
      if ((type === 'TICKET_ASSIGNED' || type === 'TICKET_REASSIGNED') && data.ticketId) void onAssignedPush(String(data.ticketId), userId);
      setTimeout(() => void syncLiveTickets(userId, pidsRef.current, true), 800);
    });
    return () => sub.remove();
  }, [userId]);

  // Taps on our own notifications (live card, re-ring alarm) and their buttons.
  useEffect(() => {
    const m = notifeeMod();
    if (!m || !userId) return;
    const { default: notifee, EventType } = m;
    const handle = (type: number, detail: any) => {
      if (type !== EventType.PRESS && type !== EventType.ACTION_PRESS) return;
      const data = detail?.notification?.data;
      handlePress(detail?.pressAction?.id ?? 'open', data);
    };
    const off = notifee.onForegroundEvent(({ type, detail }: any) => handle(type, detail));
    notifee
      .getInitialNotification()
      .then((init: any) => {
        if (init?.notification) handlePress(init.pressAction?.id ?? 'open', init.notification.data);
      })
      .catch(() => null);
    return () => off();
  }, [userId]);

  return null;
}
