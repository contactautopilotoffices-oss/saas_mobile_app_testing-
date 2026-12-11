// @ts-nocheck
/**
 * Port of web components/approvals/PoApprovals.tsx — the founders' queue: every PO waiting for
 * approval, judged and decided in one place. Org super admin only (the server enforces it too).
 *
 *   <PoApprovals orgId={membership.org_id} />
 *
 * Routes: GET /api/po-approver/queue?org_id&page&search, GET /api/po-approver/po/[id]?org_id,
 *         POST /api/po-approver/decide { org_id, po_id, decision: approve|reject|question, reason }.
 *
 * Not on mobile: linking the Zoho account (web /api/po-approver/connect → Zoho OAuth → callback). When
 * the link is missing the banner says to link it from the web app; Approve / Reject / Ask stay
 * disabled exactly as on web (not provisioned or not linked).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { View, Text, StyleSheet, ScrollView, TextInput, ActivityIndicator, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AppSheet from '@/components/ui/AppSheet';
import IconButton from '@/components/ui/IconButton';
import PressableScale from '@/components/ui/PressableScale';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/StateViews';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { useServerQuery } from '@/hooks/useServerQuery';
import { useTheme } from '@/context';
import { friendlyError } from '@/lib/errors';
import { toast } from '@/lib/toast';
import { Btn, Field, toneText, DANGER, WARN } from '@/components/procurement/CatalogUi';
import { getApproverQueue, getApproverPo, decideApproverPo } from '@/services/poService';

const inr = (n: number | null | undefined) => (n == null ? '—' : `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`);

export default function PoApprovals({ orgId }: { orgId: string }) {
  const { colors, isDark } = useTheme();
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  // The query keys on the debounced term so typing does not fire a Zoho round trip per keystroke
  // (same 300 ms debounce as before; clearing the box applies at once).
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), search ? 300 : 0);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => {
    setPage(1);
  }, [search]);

  const queueQuery = useServerQuery(
    ['po-approvals', orgId, String(page), debouncedSearch],
    () => getApproverQueue(orgId, page, debouncedSearch),
    { enabled: !!orgId, staleTime: 60_000, placeholderData: (prev) => prev }
  );
  const q = queueQuery.data ?? null;
  const error = queueQuery.error ?? null;
  const loading = queueQuery.isFetching;
  const load = useCallback(() => queueQuery.refetch(), [queueQuery.refetch]);
  const reloadAll = useCallback(
    () => queryClient.invalidateQueries({ queryKey: ['po-approvals', orgId] }),
    [queryClient, orgId]
  );

  const pull = usePullToRefresh(load);
  const link = q?.link;
  const amber = toneText(WARN, isDark);

  return (
    <ScrollView
      contentContainerStyle={st.scroll}
      keyboardShouldPersistTaps="handled"
      refreshControl={<ThemedRefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />}
    >
      <View style={st.head}>
        <View style={{ flex: 1 }}>
          <Text style={[st.h2, { color: colors.textPrimary }]}>PO Approvals</Text>
          <Text style={[st.sub, { color: colors.textSecondary }]}>
            {q ? `${q.pagination.total} waiting for you` : 'Purchase orders waiting for approval.'} Your decision is recorded in Zoho under your name.
          </Text>
        </View>
        <IconButton icon="refresh" accessibilityLabel="Refresh" onPress={load} color={colors.textSecondary} />
      </View>

      {q && !q.provisioned ? (
        <View style={[st.banner, { borderColor: `${WARN}4D`, backgroundColor: `${WARN}0D` }]}>
          <Text style={[st.bannerText, { color: colors.textPrimary }]}>
            Approvals are not switched on yet: the database step for them (20261026000001_po_approver.sql) has not been applied. You can read the
            queue; Approve and Reject stay off until it is.
          </Text>
        </View>
      ) : null}
      {q && q.provisioned && !link?.connected ? (
        <View style={[st.banner, { borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}>
          <Text style={[st.bannerText, { color: colors.textPrimary }]}>
            Link your Zoho account once so Zoho records approvals as <Text style={{ fontFamily: 'Urbanist-Bold' }}>you</Text>.
          </Text>
          {link?.last_error ? <Text style={[st.small, { color: colors.error, marginTop: 2 }]}>{link.last_error}</Text> : null}
          <View style={st.linkRow}>
            <Ionicons name="desktop-outline" size={14} color={colors.textTertiary} />
            <Text style={[st.small, { color: colors.textTertiary, flex: 1 }]}>
              {q.env_ready ? 'Link your Zoho account from the web app.' : 'The server needs its Zoho client settings first.'}
            </Text>
          </View>
        </View>
      ) : null}
      {link?.connected ? (
        <Text style={[st.small, { color: colors.textTertiary, marginBottom: 10 }]}>Zoho linked{link.zoho_email ? ` as ${link.zoho_email}` : ''}.</Text>
      ) : null}

      <View style={[st.search, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <Ionicons name="search" size={16} color={colors.textTertiary} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search PO, vendor or site…"
          placeholderTextColor={colors.textTertiary}
          style={[st.searchInput, { color: colors.textPrimary }]}
          autoCorrect={false}
          returnKeyType="search"
        />
        {search ? <IconButton icon="close-circle" size={16} accessibilityLabel="Clear search" color={colors.textTertiary} onPress={() => setSearch('')} /> : null}
      </View>

      {loading && !q && !error ? (
        <LoadingState variant="list" count={4} />
      ) : error && !q ? (
        <ErrorState error={error} fallback="Could not load the approval queue." onRetry={load} compact />
      ) : null}

      {q && q.items.length === 0 ? <EmptyState icon="checkmark-done-outline" title="Nothing is waiting for approval." /> : null}

      {q && q.items.length > 0 ? (
        <View style={[st.list, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          {q.items.map((p, idx) => {
            const open = openId === p.id;
            const waitColor = p.waiting_days != null && p.waiting_days >= 3 ? amber : colors.textSecondary;
            return (
              <View key={p.id} style={idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
                <PressableScale
                  haptic="select"
                  scaleTo={0.99}
                  onPress={() => setOpenId(open ? null : p.id)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  accessibilityLabel={`${p.po_number}, ${p.vendor_name ?? ''}, ${inr(p.po_amount)}`}
                  style={st.item}
                >
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={[st.poNo, { color: colors.textPrimary }]}>{p.po_number}</Text>
                    <Text style={[st.small, { color: colors.textTertiary }]} numberOfLines={1}>
                      {p.vendor_name ?? '—'}
                      {p.project_name ? ` · ${p.project_name}` : ''}
                    </Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[st.amount, { color: colors.textPrimary }]}>{inr(p.po_amount)}</Text>
                    {p.waiting_days != null ? (
                      <Text style={[st.pill, { color: waitColor, backgroundColor: `${p.waiting_days >= 3 ? WARN : '#64748B'}1A` }]}>
                        {p.waiting_days === 0 ? 'Today' : `${p.waiting_days} day${p.waiting_days > 1 ? 's' : ''}`}
                      </Text>
                    ) : null}
                  </View>
                  <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={colors.textTertiary} />
                </PressableScale>
                {open ? (
                  <Review
                    orgId={orgId}
                    item={p}
                    canAct={!!q.provisioned && !!link?.connected}
                    onDone={(m) => {
                      setFlash(m);
                      toast.success(m);
                      setOpenId(null);
                      reloadAll();
                    }}
                  />
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}
      {error && q ? <Text style={[st.small, { color: colors.error, marginTop: 8 }]}>{friendlyError(error, 'Could not load the approval queue.')}</Text> : null}
      {flash ? <Text style={[st.sub, { color: colors.textPrimary, marginTop: 10 }]}>{flash}</Text> : null}

      {q && q.pagination.total_pages > 1 ? (
        <View style={st.pager}>
          <Text style={[st.small, { color: colors.textSecondary }]}>
            Page {q.pagination.page} of {q.pagination.total_pages}
          </Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Btn label="Previous" outline color={colors.textSecondary} disabled={page <= 1} onPress={() => setPage(page - 1)} style={st.pageBtn} />
            <Btn
              label="Next"
              outline
              color={colors.textSecondary}
              disabled={page >= q.pagination.total_pages}
              onPress={() => setPage(page + 1)}
              style={st.pageBtn}
            />
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}

function Review({ orgId, item, canAct, onDone }) {
  const { colors, isDark } = useTheme();
  const [d, setD] = useState(null);
  const [err, setErr] = useState<string | null>(null);
  const [showTerms, setShowTerms] = useState(false);
  const [mode, setMode] = useState<null | 'reject' | 'question' | 'approve'>(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  useEffect(() => {
    let alive = true;
    getApproverPo(orgId, item.id)
      .then((x) => alive && setD(x))
      .catch((e) => alive && setErr(friendlyError(e, 'Could not load the lines.')));
    return () => {
      alive = false;
    };
  }, [orgId, item.id]);

  const send = async (decision: 'approve' | 'reject' | 'question') => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setErr(null);
    try {
      const r = await decideApproverPo(orgId, item.id, decision, text);
      onDone(`${item.po_number}: ${r.message}`);
    } catch (e) {
      setErr(friendlyError(e, 'Could not record the decision.'));
      setMode(decision === 'approve' ? null : mode);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const up = isDark ? '#F87171' : '#DC2626';
  const down = isDark ? '#34D399' : '#059669';
  const meta = [
    item.raised_by && `Raised by ${item.raised_by}`,
    item.po_date && `PO date ${item.po_date}`,
    item.delivery_date && `Delivery ${item.delivery_date}`,
    item.approvers.length ? `Approver: ${item.approvers.join(', ')}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const note = d?.note_to_approver || item.note_to_approver;

  return (
    <View style={[st.review, { backgroundColor: colors.surfaceElevated }]}>
      {meta ? <Text style={[st.small, { color: colors.textSecondary }]}>{meta}</Text> : null}
      {note ? (
        <View style={[st.quote, { borderColor: colors.primary }]}>
          <Text style={[st.sub, { color: colors.textPrimary }]}>“{note}”</Text>
        </View>
      ) : null}
      {!d && !err ? <Text style={[st.sub, { color: colors.textTertiary }]}>Loading the lines…</Text> : null}
      {d && d.lines.length > 0 ? (
        <View style={[st.lines, { borderColor: colors.border, backgroundColor: colors.surface }]}>
          {d.lines.map((l, idx) => (
            <View key={l.id} style={[st.line, idx > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
              <View style={st.lineTop}>
                <Text style={[st.lineName, { color: colors.textPrimary }]}>{l.name ?? '—'}</Text>
                <Text style={[st.lineAmt, { color: colors.textPrimary }]}>{inr(l.item_total)}</Text>
              </View>
              <Text style={[st.small, { color: colors.textSecondary }]}>
                Qty {l.quantity ?? '—'}
                {l.unit ? ` ${l.unit}` : ''} · Rate {inr(l.rate)}
              </Text>
              <Text style={[st.small, { color: colors.textSecondary }]}>
                Last time:{' '}
                {l.previous ? (
                  <>
                    <Text>{inr(l.previous.rate)}</Text>
                    {l.change_pct != null && l.change_pct !== 0 ? (
                      <Text style={{ fontFamily: 'Urbanist-Bold', color: l.change_pct > 0 ? up : down }}>
                        {'  '}
                        {l.change_pct > 0 ? '+' : ''}
                        {l.change_pct}%
                      </Text>
                    ) : null}
                  </>
                ) : (
                  <Text style={{ color: colors.textTertiary }}>first time</Text>
                )}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {d && (d.terms || d.notes) ? (
        <View>
          <TouchableOpacity onPress={() => setShowTerms(!showTerms)} hitSlop={8}>
            <Text style={[st.link, { color: colors.primary }]}>{showTerms ? 'Hide terms' : 'Show terms'}</Text>
          </TouchableOpacity>
          {showTerms ? (
            <Text style={[st.small, { color: colors.textPrimary, marginTop: 4 }]} selectable>
              {[d.terms, d.notes].filter(Boolean).join('\n\n')}
            </Text>
          ) : null}
        </View>
      ) : null}
      {err ? <Text style={[st.small, { color: colors.error }]}>{err}</Text> : null}

      {!mode || mode === 'approve' ? (
        <View style={st.actions}>
          <Btn
            label="Approve"
            color={colors.primaryFill}
            disabled={!canAct}
            onPress={() => {
              setMode('approve');
              setText('');
            }}
          />
          <Btn
            label="Reject"
            color={DANGER}
            disabled={!canAct}
            onPress={() => {
              setMode('reject');
              setText('');
            }}
          />
          <Btn
            label="Ask Purchase a question"
            outline
            color={colors.textSecondary}
            disabled={!canAct}
            onPress={() => {
              setMode('question');
              setText('');
            }}
          />
          {!canAct ? <Text style={[st.small, { color: colors.textTertiary, alignSelf: 'center' }]}>Link your Zoho (above) to act.</Text> : null}
        </View>
      ) : null}
      {mode === 'reject' || mode === 'question' ? (
        <View>
          <Field
            autoFocus
            placeholder={mode === 'reject' ? 'Why is it rejected? Purchase will see this.' : 'What do you want to ask Purchase?'}
            value={text}
            onChangeText={setText}
            multiline
            style={{ marginBottom: 8 }}
          />
          <View style={st.actions}>
            <Btn
              label={mode === 'reject' ? 'Reject this PO' : 'Send question'}
              color={mode === 'reject' ? DANGER : colors.primaryFill}
              disabled={busy || text.trim().length < (mode === 'reject' ? 5 : 3)}
              loading={busy}
              onPress={() => send(mode)}
            />
            <Btn label="Cancel" outline color={colors.textSecondary} onPress={() => setMode(null)} />
          </View>
        </View>
      ) : null}

      <AppSheet
        visible={mode === 'approve'}
        onClose={() => setMode(null)}
        title="Approve this PO?"
        footer={
          <View style={st.sheetFooter}>
            <Btn label="Cancel" outline color={colors.textSecondary} onPress={() => setMode(null)} style={{ flex: 1 }} />
            <Btn label={busy ? 'Approving…' : 'Yes, approve'} color={colors.primaryFill} disabled={busy} onPress={() => send('approve')} style={{ flex: 1 }} />
          </View>
        }
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 16 }}
      >
        <Text style={[st.body, { color: colors.textPrimary }]}>
          Approve <Text style={{ fontFamily: 'Urbanist-Bold' }}>{item.po_number}</Text> for{' '}
          <Text style={{ fontFamily: 'Urbanist-Bold' }}>{item.vendor_name ?? 'the vendor'}</Text>, <Text style={{ fontFamily: 'Urbanist-Bold' }}>{inr(item.po_amount)}</Text>? Zoho
          will record this as your approval.
        </Text>
        {err ? <Text style={[st.small, { color: colors.error, marginTop: 8 }]}>{err}</Text> : null}
      </AppSheet>
    </View>
  );
}

const st = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 48 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginBottom: 12 },
  h2: { fontFamily: 'Poppins-SemiBold', fontSize: 20 },
  sub: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18, marginTop: 2 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17 },
  body: { fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20 },
  link: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  banner: { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 12 },
  bannerText: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 8 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, minHeight: 44, marginBottom: 12 },
  searchInput: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 14, paddingVertical: 10 },
  list: { borderWidth: 1, borderRadius: 16, overflow: 'hidden' },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12, minHeight: 56 },
  poNo: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  amount: { fontFamily: 'Urbanist-Bold', fontSize: 14, fontVariant: ['tabular-nums'] },
  pill: { fontFamily: 'Urbanist-Bold', fontSize: 11, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, overflow: 'hidden', marginTop: 3 },
  review: { paddingHorizontal: 14, paddingBottom: 14, paddingTop: 6, gap: 10 },
  quote: { borderLeftWidth: 2, paddingLeft: 10 },
  lines: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12 },
  line: { paddingVertical: 9 },
  lineTop: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  lineName: { fontFamily: 'Urbanist-Bold', fontSize: 13, flex: 1 },
  lineAmt: { fontFamily: 'Urbanist-Bold', fontSize: 13, fontVariant: ['tabular-nums'] },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  sheetFooter: { flexDirection: 'row', gap: 10, flex: 1 },
  pager: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14 },
  pageBtn: { paddingVertical: 8, paddingHorizontal: 12 },
});
