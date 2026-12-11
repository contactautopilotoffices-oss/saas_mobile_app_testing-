/**
 * HR ticket detail in the Ops design. Owner, 2026-11-19: Figma 10_27 (chat-only thread, no levels) is not how it
 * works; content and actions follow app/hr/[ticketId].tsx (web HRTicketDetailModal). Everything comes from
 * GET /api/hr/tickets/{id}, already masked by the server; actions appear only when a permissions.can_* flag is true.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { OpsSkeleton, OpsState, stateKind } from '@/components/ops/States';
import { View, Text, StyleSheet, ScrollView, Pressable, ActivityIndicator, KeyboardAvoidingView, Keyboard, Linking, RefreshControl, StatusBar } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, Zap, AlertCircle, Check, RotateCcw, CircleX, CheckCheck, EyeOff, Phone, Mail, CloudOff, Lock, CheckCircle2 } from 'lucide-react-native';
import { useServerQuery } from '@/hooks/useServerQuery';
import { HrApiError, hrErrorMessage, hrService, type HRAction, type HRPerson, type HRTicketDetail } from '@/services/hrService';
import { HRStatusChip, HRTypeBadge, HRSlaChip, Pill, formatHrDate } from '@/components/hr/hrUi';
import HREscalationStepper from '@/components/hr/HREscalationStepper';
import HRTimeline from '@/components/hr/HRTimeline';
import HRDiscussion from '@/components/hr/HRDiscussion';
import HRActionsSheet, { hasAnyHrAction } from '@/components/hr/HRActionsSheet';
import { HRAttachmentLinks } from '@/components/hr/HRAttachments';
import { Initials } from '@/components/ops/DetailParts';
import { EmptyState, Segmented } from '@/components/ops/primitives';
import { OC, OF, TINT, shadowCard } from '@/components/ops/theme';
import { useHrOrg } from '@/components/ops/hrDesk';
import { toast } from '@/lib/toast';

type Tab = 'discussion' | 'timeline';
const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || '';

function Card({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <View style={s.card}>
      {title ? <Text style={s.cardTitle}>{title}</Text> : null}
      {children}
    </View>
  );
}

function Person({ person, caption, contact = true }: { person: HRPerson; caption?: string; contact?: boolean }) {
  const anon = Boolean(person.is_anonymous);
  const ok = (x?: string | null) => Boolean(x && x !== 'Hidden' && x !== 'Confidential' && x !== 'N/A' && x !== 'hidden');
  const lines = [person.designation, person.department].filter(ok);
  const extra = anon ? [] : [ok(person.employee_code) ? person.employee_code : null, ok(person.location) ? String(person.location).replace(/[\s,]+$/, '') : null].filter(Boolean);
  const phone = contact && !anon && person.phone && person.phone !== 'hidden' ? person.phone : null;
  const email = contact && !anon && person.email && person.email !== 'hidden' ? person.email : null;
  return (
    <View style={s.person}>
      {anon ? (
        <View style={[s.anon]}>
          <EyeOff size={16} color={OC.textMuted} />
        </View>
      ) : (
        <Initials name={person.full_name || '?'} size={40} />
      )}
      <View style={{ flex: 1 }}>
        <Text style={s.personName} numberOfLines={1}>
          {person.full_name}
          {person.is_primary_handler ? <Text style={{ color: OC.primaryDark }}> · Primary</Text> : null}
        </Text>
        {caption ? <Text style={s.personSub}>{caption}</Text> : null}
        {lines.length ? (
          <Text style={s.personSub} numberOfLines={1}>
            {lines.join(' · ')}
          </Text>
        ) : null}
        {extra.length ? (
          <Text style={s.personSub} numberOfLines={1}>
            {extra.join(' · ')}
          </Text>
        ) : null}
      </View>
      {phone ? (
        <Pressable onPress={() => Linking.openURL(`tel:${phone}`)} style={s.iconBtn} accessibilityLabel={`Call ${person.full_name}`}>
          <Phone size={16} color={OC.primaryDark} />
        </Pressable>
      ) : null}
      {email ? (
        <Pressable onPress={() => Linking.openURL(`mailto:${email}`)} style={s.iconBtn} accessibilityLabel={`Email ${person.full_name}`}>
          <Mail size={16} color={OC.primaryDark} />
        </Pressable>
      ) : null}
    </View>
  );
}

export default function OpsHrTicket() {
  useHrOrg();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const params = useLocalSearchParams<{ ticketId?: string | string[]; id?: string | string[] }>();
  const routeId = first(params.ticketId);
  const ticketId = (routeId && routeId !== 'index' ? routeId : '') || first(params.id);

  const [tab, setTab] = useState<Tab>('discussion');
  const [actionsOpen, setActionsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  const { data: ticket, isLoading, error, refetch, isFetching } = useServerQuery(['hr', 'ticket', ticketId], () => hrService.getTicket(ticketId), {
    enabled: Boolean(ticketId),
    staleTime: 15000,
  });
  const refreshAll = useCallback(() => {
    refetch();
    qc.invalidateQueries({ queryKey: ['hr', 'tickets'] });
  }, [refetch, qc]);

  const goBack = () => (router.canGoBack() ? router.back() : router.replace('/ops/hr' as any));

  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const composerFocused = useRef(false);
  const scrollToComposer = useCallback(() => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 60), []);
  useEffect(() => {
    const sub = Keyboard.addListener('keyboardDidShow', () => composerFocused.current && scrollToComposer());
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
      if (err instanceof HrApiError && err.status === 409) refreshAll();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const status = error instanceof HrApiError ? error.status : 0;
  const t = ticket as HRTicketDetail | undefined;

  const head = (
    <View style={s.head}>
      <Pressable onPress={goBack} style={s.round} accessibilityLabel="Back">
        <ChevronLeft size={22} color={OC.text} />
      </Pressable>
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={s.title} numberOfLines={1}>
          {t?.ticket_number || 'HR ticket'}
        </Text>
        <Text style={s.sub} numberOfLines={1}>
          {t ? `Raised ${formatHrDate(t.created_at)}` : 'HR desk'}
        </Text>
      </View>
      {t && hasAnyHrAction(t) ? (
        <Pressable onPress={() => setActionsOpen(true)} style={s.actionsBtn} accessibilityRole="button" accessibilityLabel="Ticket actions">
          <Zap size={15} color="#fff" />
          <Text style={s.actionsText}>Actions</Text>
        </Pressable>
      ) : null}
    </View>
  );

  let body: React.ReactNode;
  if (!ticketId) body = <OpsState kind="not_found" title="Ticket not found" onBack={() => router.back()} />;
  else if (isLoading && !t) body = <OpsSkeleton variant="detail" />;
  else if (!t)
    body = (
      <OpsState
        kind={stateKind(error, status)}
        title={status === 403 ? "You don't have access to this ticket" : status === 404 ? 'Ticket not found' : undefined}
        onRetry={() => refetch()}
        onBack={() => router.back()}
      />
    );
  else {
    const p = t.permissions;
    const snap = t.employee_snapshot || {};
    const forceClosed = Boolean(snap.force_closed);
    const roster = t.assigned_level_users?.length ? t.assigned_level_users : t.assigned_to_details ? [t.assigned_to_details] : [];
    const isDone = t.status === 'closed' || t.status === 'pending_acknowledgement' || t.status === 'resolved';
    const tone = forceClosed ? TINT.red : TINT.green;
    const restricted = Boolean(t.is_confidential || t.is_anonymous);
    // Web shows the TAT only while there is a next level to escalate into, or once resolved (W:1421-1451).
    const finalLevel = t.has_next_level === false && !isDone;
    // Web hides the reply box once the ticket is resolved / awaiting acknowledgement / closed (W:1274, 1340).
    const threadClosed = isDone;
    const discTicket: HRTicketDetail = threadClosed && t.permissions ? { ...t, permissions: { ...t.permissions, can_comment: false } } : t;
    const resolverName = forceClosed ? 'HR authority intervention' : t.resolved_by?.full_name || t.current_level_owner || 'Level authority';
    const levelOwner = t.escalation_flow?.find((x: any) => x.level === t.current_level)?.assignee || t.current_level_owner || 'Level authority';
    const canAct = hasAnyHrAction(t);
    body = (
      <View style={{ gap: 16 }}>
        <Card>
          <View style={s.chips}>
            <HRTypeBadge type={t.ticket_type} />
            <HRStatusChip status={t.status} level={t.current_level} />
            <Pill label={`Level ${t.current_level || 1} / ${t.max_level || t.escalation_flow?.length || 1}`} tone="slate" icon="git-branch-outline" />
            {t.priority ? <Pill label={`${t.priority[0].toUpperCase()}${t.priority.slice(1)} priority`} tone={t.priority === 'critical' || t.priority === 'high' ? 'red' : 'slate'} /> : null}
            {finalLevel ? null : <HRSlaChip ticket={t} now={now} />}
          </View>
          <Text style={s.subject}>{t.subject}</Text>
          {t.category?.category_name ? (
            <Text style={s.meta}>
              {t.category.category_name}
              {t.category.sub_category_name ? ` — ${t.category.sub_category_name}` : ''}
            </Text>
          ) : null}
          {finalLevel ? (
            <Text style={s.final}>Final level — no further escalation. Level {t.current_level || 1} is the last level set up for this request type, so no TAT applies.</Text>
          ) : t.sla_due_at && !isDone ? (
            <Text style={s.meta}>TAT due {formatHrDate(t.sla_due_at)}</Text>
          ) : null}
        </Card>

        {restricted ? (
          <View style={[s.banner, { backgroundColor: TINT.amber.bg }]}>
            <View style={s.bannerHead}>
              <Lock size={16} color={OC.warningText} />
              <Text style={[s.bannerTitle, { color: OC.warningText }]}>{t.is_anonymous ? 'Anonymous employee submission' : 'Confidential feedback'}</Text>
            </View>
            <Text style={[s.bannerText, { color: OC.warningText }]}>
              {t.is_anonymous ? 'Employee identity has been masked for anonymity.' : 'Access restricted to authorised HR Head & Director level.'}
            </Text>
          </View>
        ) : null}

        {!canAct && !p?.can_acknowledge_resolution && !isDone ? (
          <View style={[s.banner, { backgroundColor: TINT.amber.bg }]}>
            <View style={s.bannerHead}>
              <Lock size={16} color={OC.warningText} />
              <Text style={[s.bannerTitle, { color: OC.warningText }]}>{p?.is_submitter ? 'Under review by the active level handler' : 'Tracking mode — read only'}</Text>
            </View>
            <Text style={[s.bannerText, { color: OC.warningText }]}>
              Active level: Level {t.current_level || 1} ({levelOwner}). {p?.is_submitter ? 'You can talk to the handler in the discussion below.' : 'You can follow all progress and live updates.'}
            </Text>
          </View>
        ) : null}

        {p?.can_acknowledge_resolution ? (
          <View style={[s.banner, { backgroundColor: TINT.amber.bg }]}>
            <View style={s.bannerHead}>
              <AlertCircle size={18} color={OC.warningText} />
              <Text style={[s.bannerTitle, { color: OC.warningText }]}>Please confirm resolution</Text>
            </View>
            <Text style={[s.bannerText, { color: OC.warningText }]}>Your ticket has been marked resolved. Acknowledge if you are satisfied, or reopen it if it still needs attention.</Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
              <Pressable onPress={() => submitterAct({ action: 'acknowledge' }, 'Thanks — ticket closed')} disabled={busy} style={[s.bannerBtn, { backgroundColor: OC.navy, opacity: busy ? 0.6 : 1 }]}>
                {busy ? <ActivityIndicator size="small" color="#fff" /> : <Check size={16} color="#fff" />}
                <Text style={[s.bannerBtnText, { color: '#fff' }]}>Acknowledge</Text>
              </Pressable>
              {p.can_reopen ? (
                <Pressable onPress={() => submitterAct({ action: 'reopen' }, 'Ticket reopened')} disabled={busy} style={[s.bannerBtn, { borderWidth: 1, borderColor: OC.warningText, opacity: busy ? 0.6 : 1 }]}>
                  <RotateCcw size={16} color={OC.warningText} />
                  <Text style={[s.bannerBtnText, { color: OC.warningText }]}>Reopen</Text>
                </Pressable>
              ) : null}
            </View>
          </View>
        ) : null}

        {isDone ? (
          <View style={[s.banner, { backgroundColor: tone.bg }]}>
            <View style={s.bannerHead}>
              {forceClosed ? <CircleX size={18} color={tone.fg} /> : <CheckCheck size={18} color={tone.fg} />}
              <Text style={[s.bannerTitle, { color: tone.fg }]}>
                {forceClosed ? 'Force closed by HR' : `Resolved at Level ${t.current_level || 1}`} · {resolverName}
              </Text>
            </View>
            <Text style={[s.bannerText, { color: tone.fg }]}>{t.resolution_note ? `“${t.resolution_note}”` : 'No formal resolution note recorded.'}</Text>
            {t.resolved_at ? <Text style={[s.bannerMeta, { color: tone.fg }]}>{formatHrDate(t.resolved_at)}</Text> : null}
            {t.status === 'closed' ? (
              <Text style={[s.bannerMeta, { color: tone.fg }]}>
                Acknowledged by the submitter{snap.acknowledged_at ? ` on ${formatHrDate(snap.acknowledged_at)}` : ''}
                {snap.acknowledgement_note ? ` — ${snap.acknowledgement_note}` : ''}
              </Text>
            ) : t.status === 'pending_acknowledgement' && !p?.is_submitter ? (
              <Text style={[s.bannerMeta, { color: tone.fg }]}>Waiting for the submitter to acknowledge.</Text>
            ) : null}
          </View>
        ) : null}

        <Card title="Description">
          <Text style={s.desc}>{t.description}</Text>
          <HRAttachmentLinks urls={t.attachment_urls} />
        </Card>

        <Card title="Raised by">
          <Person
            contact={!restricted}
            person={t.submitter_details || { full_name: snap.name || 'Employee', employee_code: snap.code, location: snap.location }}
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
        </Card>

        <Card title={`Handling at Level ${t.current_level || 1}`}>
          {roster.length > 1 ? <Text style={s.meta}>All {roster.length} people at this level own this ticket.</Text> : null}
          {roster.length ? roster.map((u, i) => <Person key={`${u.id || u.full_name}_${i}`} person={u} contact={!restricted} />) : <Text style={s.meta}>{t.current_level_owner || 'Not assigned yet'}</Text>}
        </Card>

        {t.escalation_flow?.length ? (
          <Card title="Escalation path">
            <HREscalationStepper flow={t.escalation_flow} currentLevel={t.current_level || 1} />
          </Card>
        ) : null}

        <Segmented<Tab>
          value={tab}
          onChange={setTab}
          options={[
            { key: 'discussion', label: `Discussion (${t.comments?.length || 0})` },
            { key: 'timeline', label: `Timeline (${t.audit_logs?.length || 0})` },
          ]}
        />

        <View style={s.card}>
          {tab === 'discussion' ? (
            <HRDiscussion
              ticket={discTicket}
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
          {tab === 'discussion' && threadClosed ? (
            <View style={s.closedNote}>
              <CheckCircle2 size={14} color={OC.successText} />
              <Text style={s.closedNoteText}>
                {p?.is_submitter && t.status !== 'closed'
                  ? 'Ticket resolved — confirm the resolution above or reopen it if the issue persists.'
                  : `Ticket resolved & closed — completed at Level ${t.current_level || 1} (${resolverName}).`}
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <StatusBar barStyle="dark-content" />
      <LinearGradient colors={[OC.bgTop, OC.bg]} style={StyleSheet.absoluteFill} />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
        <ScrollView
          ref={scrollRef}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: insets.bottom + 40 }}
          refreshControl={ticketId ? <RefreshControl refreshing={isFetching && !isLoading} onRefresh={refreshAll} tintColor={OC.primary} /> : undefined}
        >
          {head}
          {body}
        </ScrollView>
      </KeyboardAvoidingView>
      {t ? <HRActionsSheet visible={actionsOpen} onClose={() => setActionsOpen(false)} ticket={t} onDone={refreshAll} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', marginBottom: 18 },
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  title: { fontFamily: OF.display, fontSize: 22, color: OC.text, lineHeight: 27 },
  sub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  actionsBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 40, paddingHorizontal: 14, borderRadius: 20, backgroundColor: OC.navy },
  actionsText: { fontFamily: OF.display, fontSize: 13, color: '#fff' },
  card: { backgroundColor: '#fff', borderRadius: 22, padding: 16, gap: 10, ...shadowCard },
  cardTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  subject: { fontFamily: OF.display, fontSize: 18, color: OC.text, lineHeight: 24 },
  meta: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  desc: { fontFamily: OF.body, fontSize: 14, lineHeight: 21, color: OC.text },
  banner: { borderRadius: 18, padding: 14, gap: 6 },
  bannerHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  bannerTitle: { flex: 1, fontFamily: OF.display, fontSize: 14 },
  bannerText: { fontFamily: OF.body, fontSize: 13, lineHeight: 18 },
  bannerMeta: { fontFamily: OF.body, fontSize: 12 },
  bannerBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 12, borderRadius: 14 },
  bannerBtnText: { fontFamily: OF.display, fontSize: 14 },
  person: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  anon: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', backgroundColor: OC.hairline },
  personName: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  personSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 1 },
  final: { fontFamily: OF.body, fontStyle: 'italic', fontSize: 12, lineHeight: 17, color: OC.textMuted },
  closedNote: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 14, backgroundColor: TINT.green.bg, padding: 10 },
  closedNoteText: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 12, color: OC.successText },
  iconBtn: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#F4F7F8', alignItems: 'center', justifyContent: 'center' },
});
