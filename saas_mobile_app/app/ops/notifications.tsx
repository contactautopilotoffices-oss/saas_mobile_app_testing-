/**
 * Figma 02_07 · Notifications. Same source and tap routing as components/notifications/NotificationModal
 * (GET /api/users/notifications, mark read on tap, task / HR / ticket links), in the Ops design.
 * "Needs your action" on top is the web bell's Pending tab (GET/PATCH /api/pending-actions + petty cash).
 */
import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { TriangleAlert, IndianRupee, Wallet, Zap, Gauge, Check, Bell, Package, Users, Ticket } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { Group } from '@/components/ops/DetailParts';
import { FilterChip } from '@/components/ops/primitives';
import { OC, OF, TINT, TintName } from '@/components/ops/theme';
import { useServerQuery } from '@/hooks/useServerQuery';
import { apiFetch } from '@/utils/api/mobileApi';
import { useAuth } from '@/hooks/useAuth';
import { markNotificationRead, markAllNotificationsRead } from '@/services/notificationService';
import { taskRouteFor } from '@/components/tasks/taskLinks';
import { hrRouteFor } from '@/components/hr/hrLinks';
import { useOpsProperties } from '@/hooks/useOpsDashboard';
import { PendingActionsSection, usePendingInbox } from '@/components/notifications/NotificationModal';

type Filter = 'all' | 'approvals' | 'alerts' | 'updates';

const text = (n: any) => `${n.type ?? n.notification_type ?? ''} ${n.title ?? ''}`.toLowerCase();
const isApproval = (n: any) => /approv|po_|purchase|petty|material_request|requisition/.test(text(n));
const isAlert = (n: any) => /sla|breach|escalat|spike|overdue|missed|alert|urgent|critical|fault|low/.test(text(n));
const kindOf = (n: any): Exclude<Filter, 'all'> => (isApproval(n) ? 'approvals' : isAlert(n) ? 'alerts' : 'updates');

function iconFor(n: any): { Icon: any; tint: TintName } {
  const t = text(n);
  if (/sla|breach|escalat|critical|urgent/.test(t)) return { Icon: TriangleAlert, tint: 'red' };
  if (/petty/.test(t)) return { Icon: Wallet, tint: 'purple' };
  if (/po_|purchase|approv/.test(t)) return { Icon: IndianRupee, tint: 'slate' };
  if (/material/.test(t)) return { Icon: Package, tint: 'orange' };
  if (/electric|spike/.test(t)) return { Icon: Zap, tint: 'amber' };
  if (/diesel|dg|generator|reading/.test(t)) return { Icon: Gauge, tint: 'slate' };
  if (/completed|done|resolved|closed/.test(t)) return { Icon: Check, tint: 'green' };
  if (/visitor/.test(t)) return { Icon: Users, tint: 'blue' };
  if (/ticket/.test(t)) return { Icon: Ticket, tint: 'slate' };
  return { Icon: Bell, tint: 'slate' };
}

function ago(iso: string) {
  const ms = Date.now() - new Date(iso).getTime();
  const m = Math.floor(ms / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  return d === 1 ? 'Yesterday' : `${d}d`;
}

const isToday = (iso: string) => {
  const f = (d: Date) => d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  return f(new Date(iso)) === f(new Date());
};

export default function OpsNotificationsScreen() {
  const router = useRouter();
  const { user, membership } = useAuth();
  const qc = useQueryClient();
  const properties = useOpsProperties();
  const [filter, setFilter] = useState<Filter>('all');
  const role = membership?.org_role ?? undefined;
  const key = ['notifications', user?.id ?? '', role ?? 'all'];

  const { data, isLoading, isFetching, error, refetch } = useServerQuery<any[]>(
    key,
    async () => {
      const url = role ? `/api/users/notifications?role=${encodeURIComponent(role)}` : '/api/users/notifications';
      const res = await apiFetch<{ success: boolean; data: any[] }>(url);
      if (!res.success || !res.data) throw new Error('Failed to load notifications');
      return res.data;
    },
    { enabled: !!user, staleTime: 0 },
  );
  const all = data ?? [];
  const inbox = usePendingInbox(!!user);
  const refreshAll = () => {
    refetch();
    inbox.refetch();
  };
  const counts = useMemo(() => {
    const c = { approvals: 0, alerts: 0, updates: 0 };
    for (const n of all) if (!n.is_read) c[kindOf(n)]++;
    return c;
  }, [all]);
  const list = filter === 'all' ? all : all.filter((n) => kindOf(n) === filter);
  const today = list.filter((n) => n.created_at && isToday(n.created_at));
  const earlier = list.filter((n) => !n.created_at || !isToday(n.created_at));

  const markRead = (n: any) => {
    if (!n?.id || n.is_read) return;
    qc.setQueryData(key, (prev: any[] | undefined) => (prev ? prev.map((x) => (x.id === n.id ? { ...x, is_read: true } : x)) : prev));
    markNotificationRead(String(n.id)).catch(() => {});
  };

  const markAll = async () => {
    if (!user?.id) return;
    qc.setQueryData(key, (prev: any[] | undefined) => (prev ? prev.map((x) => ({ ...x, is_read: true })) : prev));
    await markAllNotificationsRead(user.id);
    refetch();
  };

  const onPress = (n: any) => {
    markRead(n);
    const type = n.type ?? n.notification_type;
    const taskRoute = taskRouteFor({ type, link: n.deep_link, taskId: n.task_id });
    if (taskRoute) return router.push(taskRoute as never);
    const hrRoute = hrRouteFor({ type, link: n.deep_link });
    if (hrRoute) return router.push(hrRoute as never);
    const pid = n.property_id ?? properties[0]?.id;
    if (n.ticket_id && pid) return router.push(`/property/${pid}/tickets/${n.ticket_id}` as any);
    if (isApproval(n)) return router.push('/ops/approvals' as any);
  };

  const renderRows = (rows: any[]) => (
    <Group>
      {rows.map((n) => {
        const { Icon, tint } = iconFor(n);
        return (
          <Pressable key={n.id} onPress={() => onPress(n)} style={({ pressed }) => [s.row, pressed && { opacity: 0.7 }]}>
            <View style={[s.icon, { backgroundColor: TINT[tint].bg }]}>
              <Icon size={20} color={TINT[tint].fg} />
            </View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={s.title} numberOfLines={1}>
                {n.title || 'Notification'}
              </Text>
              <Text style={s.sub} numberOfLines={2}>
                {n.body ?? n.message ?? ''}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end', marginLeft: 8, gap: 8 }}>
              <Text style={s.time}>{n.created_at ? ago(n.created_at) : ''}</Text>
              {!n.is_read ? <View style={s.dot} /> : null}
            </View>
          </Pressable>
        );
      })}
    </Group>
  );

  return (
    <OpsPage
      title="Notifications"
      showNav={false}
      loading={isLoading}
      error={!data ? error : null}
      refreshing={isFetching && !isLoading}
      onRefresh={refreshAll}
      rightText="Mark all read"
      onRight={markAll}
      empty={data && all.length === 0 && inbox.items.length === 0 ? { icon: Bell, title: "You're all caught up", sub: 'New alerts and approvals will show here.' } : null}
    >
      <PendingActionsSection inbox={inbox} propertyId={properties[0]?.id ?? null} />
      {all.length > 0 ? (
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20 }}>
        <FilterChip label="All" active={filter === 'all'} onPress={() => setFilter('all')} />
        <FilterChip label={`Approvals${counts.approvals ? ` · ${counts.approvals}` : ''}`} active={filter === 'approvals'} onPress={() => setFilter('approvals')} />
        <FilterChip label={`Alerts${counts.alerts ? ` · ${counts.alerts}` : ''}`} active={filter === 'alerts'} onPress={() => setFilter('alerts')} />
        <FilterChip label="Updates" active={filter === 'updates'} onPress={() => setFilter('updates')} />
      </ScrollView>
      ) : null}
      {today.length ? (
        <>
          <Text style={s.section}>Today</Text>
          {renderRows(today)}
        </>
      ) : null}
      {earlier.length ? (
        <>
          <Text style={s.section}>Earlier</Text>
          {renderRows(earlier.slice(0, 40))}
        </>
      ) : null}
      {list.length === 0 && all.length > 0 ? <Text style={[s.sub, { textAlign: 'center' }]}>Nothing in this filter.</Text> : null}
    </OpsPage>
  );
}

const s = StyleSheet.create({
  section: { fontFamily: OF.display, fontSize: 16, color: OC.text, marginBottom: -4 },
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 14 },
  icon: { width: 42, height: 42, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  sub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 2 },
  time: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  dot: { width: 9, height: 9, borderRadius: 5, backgroundColor: OC.error },
});
