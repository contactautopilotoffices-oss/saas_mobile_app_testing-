/**
 * Handler / HR actions for one ticket (web DM:1755-1880). Only actions whose `permissions.can_*` flag is true
 * are offered; the server re-checks every one and its 400/403/409 sentence is shown as a toast.
 *
 *   <HRActionsSheet visible={open} onClose={() => setOpen(false)} ticket={ticket} onDone={refresh} />
 */
import React, { useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, TextInput, ActivityIndicator, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import { ErrorState, LoadingState, EmptyState } from '@/components/ui/StateViews';
import { toast } from '@/lib/toast';
import { haptics } from '@/lib/haptics';
import { HrApiError, hrService, hrErrorMessage, type HRAction, type HRTicketDetail, type HREmployee } from '@/services/hrService';
import { Initials } from './hrUi';

type Mode = 'menu' | 'resolve' | 'force_close' | 'escalate' | 'reassign';

const EMPTY: HREmployee[] = [];

export function hasAnyHrAction(t: HRTicketDetail | null | undefined): boolean {
  const p = t?.permissions;
  if (!p) return false;
  return Boolean(
    p.can_start || p.can_resolve || p.can_force_close || p.can_escalate || p.can_reassign || (p.can_reopen && !p.is_submitter)
  );
}

export default function HRActionsSheet({
  visible,
  onClose,
  ticket,
  onDone,
}: {
  visible: boolean;
  onClose: () => void;
  ticket: HRTicketDetail;
  onDone: () => void;
}) {
  const { colors } = useTheme();
  const p = ticket.permissions;
  const [mode, setMode] = useState<Mode>('menu');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [search, setSearch] = useState('');
  const [target, setTarget] = useState<HREmployee | null>(null);

  const nextLevel = (ticket.current_level || 1) + 1;
  const nextOwner = ticket.escalation_flow?.find((s) => s.level === nextLevel)?.assignee;

  const employeesQuery = useServerQuery(['hr', 'employees'], () => hrService.getEmployees(), {
    enabled: visible && mode === 'reassign' && Boolean(p?.can_reassign),
  });
  const candidates = useMemo(() => {
    const q = search.toLowerCase().trim();
    return (employeesQuery.data || EMPTY)
      .filter((e) => e.user_id && e.user_id !== ticket.assigned_to_user_id)
      .filter(
        (e) =>
          !q ||
          e.full_name?.toLowerCase().includes(q) ||
          e.department?.toLowerCase().includes(q) ||
          e.designation?.toLowerCase().includes(q) ||
          e.employee_code?.toLowerCase().includes(q)
      )
      .slice(0, 100);
  }, [employeesQuery.data, search, ticket.assigned_to_user_id]);

  const reset = () => {
    setMode('menu');
    setNote('');
    setSearch('');
    setTarget(null);
  };

  const close = () => {
    if (busyRef.current) return;
    onClose();
  };

  const run = async (action: HRAction, success: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await hrService.act(ticket.id, action);
      toast.success(success);
      onClose();
      onDone();
    } catch (err) {
      toast.error(hrErrorMessage(err, 'Could not update the ticket.'));
      // 409: the ticket changed under us (someone else acted first) — close the sheet and reload the real state.
      if (err instanceof HrApiError && err.status === 409) {
        onClose();
        onDone();
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const submitMode = () => {
    const text = note.trim();
    if (mode === 'resolve') {
      if (!text) return toast.warning('A resolution note is required');
      run({ action: 'resolve', note: text }, 'Ticket resolved — waiting for the submitter to acknowledge');
    } else if (mode === 'force_close') {
      if (!text) return toast.warning('A reason is required to force close');
      Alert.alert(
        'Force close this ticket?',
        'It will move to Pending Acknowledgement under HR authority. The submitter still has to acknowledge it.',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Force close', style: 'destructive', onPress: () => run({ action: 'force_close', note: text }, 'Ticket force closed') },
        ]
      );
    } else if (mode === 'escalate') {
      run({ action: 'escalate', reason: text || undefined }, `Escalated to Level ${nextLevel}`);
    } else if (mode === 'reassign') {
      if (!target?.user_id) return toast.warning('Choose who should handle this ticket');
      run(
        { action: 'reassign', assigned_to_user_id: target.user_id, note: text || undefined },
        `Reassigned to ${target.full_name}`
      );
    }
  };

  const item = (
    icon: keyof typeof Ionicons.glyphMap,
    title: string,
    sub: string,
    onPress: () => void,
    danger?: boolean
  ) => (
    <PressableScale
      key={title}
      onPress={() => {
        haptics.select();
        onPress();
      }}
      disabled={busy}
      accessibilityRole="button"
      accessibilityLabel={title}
      style={[styles.item, { borderColor: colors.border, backgroundColor: colors.surface }]}
    >
      <View style={[styles.itemIcon, { backgroundColor: colors.surfaceElevated }]}>
        <Ionicons name={icon} size={18} color={danger ? colors.error : colors.primary} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[styles.itemTitle, { color: danger ? colors.error : colors.textPrimary }]}>{title}</Text>
        <Text style={[styles.itemSub, { color: colors.textSecondary }]}>{sub}</Text>
      </View>
      <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} />
    </PressableScale>
  );

  const titles: Record<Mode, string> = {
    menu: 'Ticket actions',
    resolve: 'Resolve ticket',
    force_close: 'Force close',
    escalate: `Escalate to Level ${nextLevel}`,
    reassign: 'Reassign ticket',
  };

  const footer =
    mode === 'menu' ? null : (
      <View style={styles.footerRow}>
        <PressableScale
          onPress={() => (busy ? undefined : reset())}
          style={[styles.btn, { borderColor: colors.border, borderWidth: 1 }]}
          accessibilityLabel="Back to actions"
        >
          <Text style={[styles.btnText, { color: colors.textPrimary }]}>Back</Text>
        </PressableScale>
        <PressableScale
          onPress={submitMode}
          disabled={busy}
          accessibilityRole="button"
          accessibilityLabel={titles[mode]}
          style={[styles.btn, { flex: 2, backgroundColor: mode === 'force_close' ? colors.error : colors.primaryFill, opacity: busy ? 0.6 : 1 }]}
        >
          {busy ? <ActivityIndicator color="#FFFFFF" size="small" /> : null}
          <Text style={[styles.btnText, { color: '#FFFFFF' }]}>
            {mode === 'resolve' ? 'Resolve' : mode === 'force_close' ? 'Force close' : mode === 'escalate' ? 'Escalate' : 'Reassign'}
          </Text>
        </PressableScale>
      </View>
    );

  return (
    <AppSheet
      visible={visible}
      onClose={close}
      onClosed={reset}
      title={titles[mode]}
      subtitle={`#${ticket.ticket_number}`}
      footer={footer}
      maxHeight="90%"
      dismissible={!busy}
    >
      {mode === 'menu' ? (
        <View style={{ gap: 8 }}>
          {p?.can_start
            ? item('hand-left-outline', 'Acknowledge', 'Pick the ticket up (status → Acknowledged)', () =>
                run({ action: 'in_progress' }, 'Ticket acknowledged')
              )
            : null}
          {p?.can_resolve ? item('checkmark-done-outline', 'Resolve', 'Add a resolution note; the submitter confirms it', () => setMode('resolve')) : null}
          {p?.can_escalate
            ? item('trending-up-outline', `Escalate to L${nextLevel}`, nextOwner ? `Next owner: ${nextOwner}` : 'Move to the next level', () =>
                setMode('escalate')
              )
            : null}
          {p?.can_reassign ? item('swap-horizontal-outline', 'Reassign', 'Hand the ticket to another person', () => setMode('reassign')) : null}
          {p?.can_reopen && !p.is_submitter
            ? item('refresh-outline', 'Reopen', 'Bring the ticket back for more work', () =>
                Alert.alert('Reopen this ticket?', undefined, [
                  { text: 'Cancel', style: 'cancel' },
                  { text: 'Reopen', onPress: () => run({ action: 'reopen' }, 'Ticket reopened') },
                ])
              )
            : null}
          {p?.can_force_close
            ? item('close-circle-outline', 'Force close', 'HR only — reason required, submitter still acknowledges', () => setMode('force_close'), true)
            : null}
          {busy ? <ActivityIndicator color={colors.primary} style={{ marginTop: 8 }} /> : null}
        </View>
      ) : mode === 'reassign' ? (
        <View style={{ gap: 10 }}>
          <Text style={{ fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17, color: colors.textTertiary }}>
            Only people configured for this ticket type in Admin Config, or an HR / HR manager / director authority, can take it over.
          </Text>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search people…"
            placeholderTextColor={colors.textTertiary}
            style={[styles.input, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surface }]}
            accessibilityLabel="Search people"
          />
          {employeesQuery.isLoading && !employeesQuery.data ? (
            <LoadingState variant="list" count={4} />
          ) : employeesQuery.isError && !employeesQuery.data ? (
            <ErrorState compact error={employeesQuery.error} fallback="Could not load people." onRetry={() => employeesQuery.refetch()} />
          ) : candidates.length === 0 ? (
            <EmptyState compact icon="people-outline" title="No one found" message="Try another name." />
          ) : (
            candidates.map((e) => {
              const active = target?.id === e.id;
              return (
                <PressableScale
                  key={e.id}
                  onPress={() => {
                    haptics.select();
                    setTarget(e);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: active }}
                  style={[styles.person, { borderColor: active ? colors.primary : colors.border, backgroundColor: colors.surface }]}
                >
                  <Initials name={e.full_name} size={34} />
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.itemTitle, { color: colors.textPrimary }]} numberOfLines={1}>
                      {e.full_name}
                    </Text>
                    <Text style={[styles.itemSub, { color: colors.textSecondary }]} numberOfLines={1}>
                      {e.designation} • {e.department}
                    </Text>
                  </View>
                  {active ? <Ionicons name="checkmark-circle" size={20} color={colors.primary} /> : null}
                </PressableScale>
              );
            })
          )}
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder="Note (optional)"
            placeholderTextColor={colors.textTertiary}
            multiline
            maxLength={1000}
            style={[styles.input, styles.noteInput, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surface }]}
            accessibilityLabel="Reassign note"
          />
        </View>
      ) : (
        <View style={{ gap: 10 }}>
          {mode === 'escalate' ? (
            <Text style={[styles.help, { color: colors.textSecondary }]}>
              {nextOwner ? `The ticket moves to Level ${nextLevel} (${nextOwner}).` : `The ticket moves to Level ${nextLevel}.`} You can add a reason.
            </Text>
          ) : mode === 'force_close' ? (
            <Text style={[styles.help, { color: colors.textSecondary }]}>
              Force closing records your reason as the resolution. The submitter still has to acknowledge it.
            </Text>
          ) : (
            <Text style={[styles.help, { color: colors.textSecondary }]}>
              Describe how this was resolved. The submitter will be asked to acknowledge or reopen.
            </Text>
          )}
          <TextInput
            value={note}
            onChangeText={setNote}
            placeholder={mode === 'escalate' ? 'Reason (optional)' : mode === 'force_close' ? 'Reason (required)' : 'Resolution note (required)'}
            placeholderTextColor={colors.textTertiary}
            multiline
            autoFocus
            maxLength={2000}
            style={[styles.input, styles.noteInput, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surface }]}
            accessibilityLabel={mode === 'escalate' ? 'Escalation reason' : mode === 'force_close' ? 'Force close reason' : 'Resolution note'}
          />
        </View>
      )}
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, borderRadius: 12, borderWidth: 1 },
  itemIcon: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  itemTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  itemSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 10, borderRadius: 12, borderWidth: 1 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  noteInput: { minHeight: 100, textAlignVertical: 'top' },
  help: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18 },
  footerRow: { flexDirection: 'row', gap: 10 },
  btn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 13,
    borderRadius: 12,
  },
  btnText: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
});
