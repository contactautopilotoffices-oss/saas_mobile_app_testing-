/**
 * HR ticket detail — port of web HRTicketDetailModal (DM). Everything shown comes from GET /api/hr/tickets/{id}
 * (masked and filtered by the server); actions appear only when the matching permissions.can_* flag is true.
 * Accepts the id from the route segment (/hr/{ticketId}) or an `id` / `ticketId` search param (push links).
 */
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, TouchableOpacity, Linking, KeyboardAvoidingView, Keyboard } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { ErrorState } from '@/components/ui/StateViews';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import Skeleton from '@/components/ui/Skeleton';
import { toast } from '@/lib/toast';
import { haptics } from '@/lib/haptics';
import { HrApiError, hrErrorMessage, hrService, type HRAction, type HRPerson, type HRTicketDetail } from '@/services/hrService';
import { HRStatusChip, HRTypeBadge, HRSlaChip, Pill, SectionCard, Initials, formatHrDate, useTone } from '@/components/hr/hrUi';
import HREscalationStepper from '@/components/hr/HREscalationStepper';
import HRTimeline from '@/components/hr/HRTimeline';
import HRDiscussion from '@/components/hr/HRDiscussion';
import HRActionsSheet, { hasAnyHrAction } from '@/components/hr/HRActionsSheet';
import { HRAttachmentLinks } from '@/components/hr/HRAttachments';

type Tab = 'discussion' | 'timeline';

function firstParam(v: string | string[] | undefined): string {
  return (Array.isArray(v) ? v[0] : v) || '';
}

function PersonRow({ person, caption }: { person: HRPerson; caption?: string }) {
  const { colors } = useTheme();
  const anon = Boolean(person.is_anonymous);
  const lines = [person.designation, person.department].filter((x) => x && x !== 'Hidden' && x !== 'Confidential');
  return (
    <View style={styles.person}>
      {anon ? (
        <View style={[styles.anonAvatar, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}>
          <Ionicons name="eye-off" size={16} color={colors.textSecondary} />
        </View>
      ) : (
        <Initials name={person.full_name} size={38} />
      )}
      <View style={{ flex: 1 }}>
        <Text style={[styles.personName, { color: colors.textPrimary }]} numberOfLines={1}>
          {person.full_name}
          {person.is_primary_handler ? <Text style={{ color: colors.primary }}> · Primary</Text> : null}
        </Text>
        {caption ? <Text style={[styles.personSub, { color: colors.textTertiary }]}>{caption}</Text> : null}
        {lines.length ? (
          <Text style={[styles.personSub, { color: colors.textSecondary }]} numberOfLines={1}>
            {lines.join(' • ')}
          </Text>
        ) : null}
        {!anon && person.employee_code && person.employee_code !== 'N/A' ? (
          <Text style={[styles.personSub, { color: colors.textTertiary }]}>{person.employee_code}</Text>
        ) : null}
      </View>
      {!anon && person.phone && person.phone !== 'hidden' ? (
        <IconButton icon="call-outline" accessibilityLabel={`Call ${person.full_name}`} onPress={() => Linking.openURL(`tel:${person.phone}`)} color={colors.primary} />
      ) : null}
      {!anon && person.email && person.email !== 'hidden' ? (
        <IconButton icon="mail-outline" accessibilityLabel={`Email ${person.full_name}`} onPress={() => Linking.openURL(`mailto:${person.email}`)} color={colors.primary} />
      ) : null}
    </View>
  );
}

function DetailSkeleton() {
  return (
    <View style={{ padding: 16, gap: 12 }}>
      <Skeleton width="45%" height={14} />
      <Skeleton width="85%" height={22} />
      <Skeleton width="60%" height={14} />
      <Skeleton width="100%" height={120} borderRadius={14} />
      <Skeleton width="100%" height={90} borderRadius={14} />
      <Skeleton width="100%" height={160} borderRadius={14} />
    </View>
  );
}

export default function HRTicketDetailScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ ticketId?: string | string[]; id?: string | string[] }>();
  const routeId = firstParam(params.ticketId);
  const ticketId = (routeId && routeId !== 'index' ? routeId : '') || firstParam(params.id);

  const [tab, setTab] = useState<Tab>('discussion');
  const [actionsOpen, setActionsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  const { data: ticket, isLoading, isError, error, refetch, isFetching } = useServerQuery(
    ['hr', 'ticket', ticketId],
    () => hrService.getTicket(ticketId),
    { enabled: Boolean(ticketId), staleTime: 15000 }
  );
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const refreshAll = useCallback(() => {
    refetch();
    queryClient.invalidateQueries({ queryKey: ['hr', 'tickets'] });
  }, [refetch, queryClient]);

  // Back with no history (opened from a push / deep link) goes to the HR list instead of doing nothing.
  const goBack = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace('/hr' as never);
  }, [router]);
  // "Back to HR": pop back to the HR list if it is in the stack, else replace this screen with it (after a push
  // the previous screen may not be HR at all).
  const backToHr = useCallback(() => {
    if (router.canGoBack()) router.dismissTo('/hr' as never);
    else router.replace('/hr' as never);
  }, [router]);

  // Reply box: keep it above the keyboard (KeyboardAvoidingView below) and scroll it into view on focus.
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const composerFocused = useRef(false);
  const scrollToComposer = useCallback(() => {
    setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60);
  }, []);
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => {
      if (composerFocused.current) scrollToComposer();
    });
    return () => sub.remove();
  }, [scrollToComposer]);

  const submitterAct = async (action: HRAction, success: string) => {
    if (busyRef.current || !ticket) return;
    busyRef.current = true;
    setBusy(true);
    try {
      await hrService.act(ticket.id, action);
      toast.success(success);
      refreshAll();
    } catch (err) {
      toast.error(hrErrorMessage(err, 'Could not update the ticket.'));
      // 409: someone else changed the ticket first — reload so the screen shows its real state.
      if (err instanceof HrApiError && err.status === 409) refreshAll();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const ackTone = useTone('amber');
  const okTone = useTone('green');
  const forceTone = useTone('red');

  const header = (
    <View style={[styles.header, { borderBottomColor: colors.border }]}>
      <IconButton icon="arrow-back" accessibilityLabel="Back" onPress={goBack} color={colors.textPrimary} />
      <Text style={[styles.headerTitle, { color: colors.textPrimary }]} numberOfLines={1}>
        {ticket?.ticket_number || 'HR Ticket'}
      </Text>
      {ticket && hasAnyHrAction(ticket) ? (
        <PressableScale
          onPress={() => {
            haptics.tap();
            setActionsOpen(true);
          }}
          accessibilityRole="button"
          accessibilityLabel="Ticket actions"
          style={[styles.actionsBtn, { backgroundColor: colors.primaryFill }]}
        >
          <Ionicons name="flash-outline" size={15} color="#FFFFFF" />
          <Text style={styles.actionsText}>Actions</Text>
        </PressableScale>
      ) : (
        <View style={{ width: 44 }} />
      )}
    </View>
  );

  if (!ticketId) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
        {header}
        <ErrorState title="Ticket not found" message="This link does not point to an HR ticket." />
      </SafeAreaView>
    );
  }

  if (isLoading && !ticket) {
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
        {header}
        <DetailSkeleton />
      </SafeAreaView>
    );
  }

  if (!ticket) {
    const status = error instanceof HrApiError ? error.status : 0;
    return (
      <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]}>
        {header}
        <ErrorState
          title={status === 403 ? 'No access' : status === 404 ? 'Ticket not found' : undefined}
          message={
            status === 403
              ? "You don't have access to this ticket."
              : status === 404
              ? 'This ticket does not exist or was removed.'
              : undefined
          }
          error={status === 403 || status === 404 ? undefined : error}
          fallback="Could not load this ticket."
          onRetry={status === 403 || status === 404 ? undefined : () => refetch()}
          retrying={isFetching}
          secondaryActionLabel="Back to HR"
          onSecondaryAction={backToHr}
        />
      </SafeAreaView>
    );
  }

  const t: HRTicketDetail = ticket;
  const p = t.permissions;
  const snap = t.employee_snapshot || {};
  const forceClosed = Boolean(snap.force_closed);
  const roster = t.assigned_level_users?.length ? t.assigned_level_users : t.assigned_to_details ? [t.assigned_to_details] : [];
  const isDone = t.status === 'closed' || t.status === 'pending_acknowledgement' || t.status === 'resolved';

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      {/* 'padding' on both platforms (Android edge-to-edge no longer resizes the window). The header sits inside
          the KeyboardAvoidingView and the SafeAreaView starts at the top of the screen (no native header), so its
          frame is already in screen coordinates and no extra vertical offset is needed. */}
      <KeyboardAvoidingView style={styles.safe} behavior="padding" keyboardVerticalOffset={0}>
      {header}
      {isError && ticket ? (
        <Text style={[styles.staleNote, { color: colors.textTertiary }]}>Showing saved data — pull to refresh.</Text>
      ) : null}

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={styles.body}
        keyboardShouldPersistTaps="handled"
        refreshControl={<ThemedRefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {/* Summary */}
        <View style={{ gap: 8 }}>
          <View style={styles.chips}>
            <HRTypeBadge type={t.ticket_type} />
            <HRStatusChip status={t.status} level={t.current_level} />
            <Pill label={`Level ${t.current_level || 1} / ${t.max_level || t.escalation_flow?.length || 1}`} tone="slate" icon="git-branch-outline" />
            <HRSlaChip ticket={t} now={now} />
          </View>
          <Text style={[styles.subject, { color: colors.textPrimary }]}>{t.subject}</Text>
          {t.category?.category_name ? (
            <Text style={[styles.meta, { color: colors.textSecondary }]}>
              {t.category.category_name}
              {t.category.sub_category_name ? ` — ${t.category.sub_category_name}` : ''}
            </Text>
          ) : null}
          <Text style={[styles.meta, { color: colors.textTertiary }]}>Raised {formatHrDate(t.created_at)}</Text>
        </View>

        {/* Submitter: acknowledge / reopen (web DM:1706-1732) */}
        {p?.can_acknowledge_resolution ? (
          <View style={[styles.banner, { backgroundColor: ackTone.bg }]}>
            <View style={styles.bannerHead}>
              <Ionicons name="alert-circle" size={18} color={ackTone.fg} />
              <Text style={[styles.bannerTitle, { color: ackTone.fg }]}>Please confirm resolution</Text>
            </View>
            <Text style={[styles.bannerText, { color: ackTone.fg }]}>
              Your ticket has been marked resolved. Acknowledge if you are satisfied, or reopen it if it still needs attention.
            </Text>
            <View style={styles.bannerBtns}>
              <PressableScale
                onPress={() => submitterAct({ action: 'acknowledge' }, 'Thanks — ticket closed')}
                disabled={busy}
                accessibilityRole="button"
                accessibilityLabel="Acknowledge and confirm resolution"
                style={[styles.bannerBtn, { backgroundColor: colors.primaryFill, opacity: busy ? 0.6 : 1 }]}
              >
                {busy ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Ionicons name="checkmark" size={16} color="#FFFFFF" />}
                <Text style={styles.bannerBtnText}>Acknowledge</Text>
              </PressableScale>
              {p.can_reopen ? (
                <PressableScale
                  onPress={() => submitterAct({ action: 'reopen' }, 'Ticket reopened')}
                  disabled={busy}
                  accessibilityRole="button"
                  accessibilityLabel="Reopen ticket"
                  style={[styles.bannerBtn, { borderWidth: 1, borderColor: ackTone.fg, opacity: busy ? 0.6 : 1 }]}
                >
                  <Ionicons name="refresh" size={16} color={ackTone.fg} />
                  <Text style={[styles.bannerBtnText, { color: ackTone.fg }]}>Reopen</Text>
                </PressableScale>
              ) : null}
            </View>
          </View>
        ) : null}
        {/* No submitter "Reopen" on closed tickets: web offers submitter actions only on pending_acknowledgement. */}

        {/* Resolution / force close / acknowledgement */}
        {t.resolution_note && isDone ? (
          <View style={[styles.banner, { backgroundColor: forceClosed ? forceTone.bg : okTone.bg }]}>
            <View style={styles.bannerHead}>
              <Ionicons name={forceClosed ? 'close-circle' : 'checkmark-done-circle'} size={18} color={forceClosed ? forceTone.fg : okTone.fg} />
              <Text style={[styles.bannerTitle, { color: forceClosed ? forceTone.fg : okTone.fg }]}>
                {forceClosed ? 'Force closed by HR' : `Resolved at Level ${t.current_level || 1}`}
                {t.resolved_by?.full_name ? ` · ${t.resolved_by.full_name}` : ''}
              </Text>
            </View>
            <Text style={[styles.bannerText, { color: forceClosed ? forceTone.fg : okTone.fg }]}>“{t.resolution_note}”</Text>
            {t.resolved_at ? (
              <Text style={[styles.bannerMeta, { color: forceClosed ? forceTone.fg : okTone.fg }]}>{formatHrDate(t.resolved_at)}</Text>
            ) : null}
            {t.status === 'closed' ? (
              <Text style={[styles.bannerMeta, { color: forceClosed ? forceTone.fg : okTone.fg }]}>
                Acknowledged by the submitter{snap.acknowledged_at ? ` on ${formatHrDate(snap.acknowledged_at)}` : ''}
                {snap.acknowledgement_note ? ` — ${snap.acknowledgement_note}` : ''}
              </Text>
            ) : t.status === 'pending_acknowledgement' && !p?.is_submitter ? (
              <Text style={[styles.bannerMeta, { color: forceClosed ? forceTone.fg : okTone.fg }]}>Waiting for the submitter to acknowledge.</Text>
            ) : null}
          </View>
        ) : null}

        {/* Description */}
        <SectionCard title="Description" icon="document-text-outline">
          <Text style={[styles.desc, { color: colors.textPrimary }]}>{t.description}</Text>
          <HRAttachmentLinks urls={t.attachment_urls} />
        </SectionCard>

        {/* People */}
        <SectionCard title="Raised by" icon={t.is_anonymous ? 'eye-off-outline' : 'person-outline'}>
          <PersonRow
            person={t.submitter_details || { full_name: snap.name || 'Employee' }}
            caption={
              t.submitter_details?.is_anonymous
                ? 'Identity hidden'
                : t.submitter_details?.manager_name && t.submitter_details.manager_name !== 'Hidden' && t.submitter_details.manager_name !== 'N/A'
                ? `Reports to ${t.submitter_details.manager_name}`
                : t.is_confidential
                ? 'Confidential channel — manager bypassed'
                : undefined
            }
          />
        </SectionCard>

        <SectionCard title={`Handling at Level ${t.current_level || 1}`} icon="shield-checkmark-outline">
          {roster.length ? (
            roster.map((u, idx) => <PersonRow key={`${u.id || u.full_name}_${idx}`} person={u} />)
          ) : (
            <Text style={[styles.meta, { color: colors.textSecondary }]}>{t.current_level_owner || 'Not assigned yet'}</Text>
          )}
        </SectionCard>

        {t.escalation_flow?.length ? (
          <SectionCard title="Escalation path" icon="git-network-outline">
            <HREscalationStepper flow={t.escalation_flow} currentLevel={t.current_level || 1} />
          </SectionCard>
        ) : null}

        {/* Tabs */}
        <View style={[styles.tabs, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}>
          {(['discussion', 'timeline'] as Tab[]).map((k) => {
            const active = tab === k;
            const count = k === 'discussion' ? t.comments?.length || 0 : t.audit_logs?.length || 0;
            return (
              <TouchableOpacity
                key={k}
                onPress={() => {
                  haptics.select();
                  setTab(k);
                }}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                style={[styles.tabBtn, active && { backgroundColor: colors.surface }]}
              >
                <Ionicons
                  name={k === 'discussion' ? 'chatbubbles-outline' : 'time-outline'}
                  size={15}
                  color={active ? colors.primary : colors.textSecondary}
                />
                <Text style={[styles.tabText, { color: active ? colors.textPrimary : colors.textSecondary }]}>
                  {k === 'discussion' ? 'Discussion' : 'Timeline'} ({count})
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {tab === 'discussion' ? (
          <HRDiscussion
            ticket={t}
            onPosted={refreshAll}
            onComposerFocus={() => {
              composerFocused.current = true;
              scrollToComposer();
            }}
            onComposerBlur={() => {
              composerFocused.current = false;
            }}
          />
        ) : (
          <HRTimeline logs={t.audit_logs || []} />
        )}
      </ScrollView>
      </KeyboardAvoidingView>

      <HRActionsSheet visible={actionsOpen} onClose={() => setActionsOpen(false)} ticket={t} onDone={refreshAll} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  headerTitle: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 16, marginLeft: 4 },
  actionsBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 10, marginRight: 8 },
  actionsText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 13 },
  staleNote: { fontFamily: 'Urbanist-Regular', fontSize: 11, textAlign: 'center', paddingTop: 4 },
  body: { padding: 16, gap: 14, paddingBottom: 40 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  subject: { fontFamily: 'Poppins-SemiBold', fontSize: 20 },
  meta: { fontFamily: 'Urbanist-Regular', fontSize: 13 },
  desc: { fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20 },
  banner: { borderRadius: 14, padding: 14, gap: 6 },
  bannerHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bannerTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14, flex: 1 },
  bannerText: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18 },
  bannerMeta: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
  bannerBtns: { flexDirection: 'row', gap: 10, marginTop: 6 },
  bannerBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 12, borderRadius: 10 },
  bannerBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 14 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  anonAvatar: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  personName: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  personSub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  tabs: { flexDirection: 'row', borderRadius: 10, padding: 3, borderWidth: StyleSheet.hairlineWidth },
  tabBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 9, borderRadius: 8 },
  tabText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
});
