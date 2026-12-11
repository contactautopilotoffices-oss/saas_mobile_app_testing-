/**
 * Petty cash home — Figma 07 Petty cash / 01 "Petty cash Wallet" (light Ops design), replacing the old tabbed screen
 * for every role. Logic is the web port of saas_one components/pettyCash/PettyCashDashboard.tsx.
 *
 * Web rule sources
 *   - Wallet (pc_wallet, org level, NOT per property): balance = received − spent − returned. GET /api/petty-cash/context
 *     `wallet` (+ `blocker` / `can_request` for the next request). Money arrives only when ACCOUNTS marks a request
 *     paid; allocation and approval move no money.
 *   - Queues = web dashboard tabs, gated by the server capability flags in context.caps (mobile server
 *     lib/pettyCash/access.ts, aligned to web): canAllocate → To allocate, canApprove → To approve,
 *     canAllocate|canApprove → Assigned, canDisburse (role accounts only) → To pay + Reconciliation,
 *     isAdmin → Overview, All requests, Vision AI usage, canManageRouting → Property routing. Everyone: My requests,
 *     My expenses. Pending counts from context.counts; the "Needs you" feed is GET /api/petty-cash/pending-actions
 *     (web NotificationBell).
 *   - Search = server search on purpose (GET /api/petty-cash?search=).
 *
 * Figma → real data swaps (engineering/figma-services-flow-check-2026-11-20.md)
 *   - "MY WALLET · TOWER A" → org wallet ("All properties"); one wallet per person per organisation.
 *   - "Cash allocated · From Rahul Mehra +₹10,000" → "Cash received · Paid by accounts" from paid requests (credit
 *     only on payment; the payer's name is on the request timeline, not in the list API).
 *   - Activity feed = my latest requests (paid / returned) + my latest expenses (first page of each), not a ledger API.
 *   - "PC-0412" → web numbers PC-2026-00412; categories are web PC categories.
 *   - "2 requests waiting for your approval · ₹3,400" → counts per queue from context.counts (no amount in context).
 *   - Bottom nav (Home/Tickets/Scan/…) is the Ops shell's; this stack screen keeps a back button instead.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { OpsSkeleton, OpsState, stateKind } from '@/components/ops/States';
import { View, Text, StyleSheet, ScrollView, Pressable, TextInput, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { toast } from '@/lib/toast';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import PageTransition from '@/components/ui/PageTransition';
import { ErrorState } from '@/components/ui/StateViews';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { FilterChip, OBar, EmptyState } from '@/components/ops/primitives';
import { Group } from '@/components/ops/DetailParts';
import { OpsSheet } from '@/components/ops/Sheets';
import { Appear } from '@/components/ops/Filters';
import PcPage from '@/components/petty-cash/PcPage';
import { PcNotice, PcKicker } from '@/components/petty-cash/PcBits';
import { PC_KEYS, usePettyCashContext } from '@/components/petty-cash/usePettyCash';
import RequestQueue from '@/components/petty-cash/RequestQueue';
import ExpenseHistoryTab from '@/components/petty-cash/ExpenseHistoryTab';
import OverviewTab from '@/components/petty-cash/OverviewTab';
import VisionUsageTab from '@/components/petty-cash/VisionUsageTab';
import RoutingSettings from '@/components/petty-cash/RoutingSettings';
import { pettyCashService, formatINR, type PettyCashCountKey, type PettyCashRequest, type PettyCashTab } from '@/services/pettyCashService';
import { Wallet, ReceiptText } from 'lucide-react-native';

type TabKey = PettyCashTab | 'activity' | 'overview' | 'expenses' | 'vision_usage' | 'routing';
const QUEUE_TABS: TabKey[] = ['mine', 'allocations', 'approvals', 'assigned', 'disbursements', 'reconciliation', 'all'];

type FeedItem = { id: string; date: string; title: string; sub: string; amount: number; sign: 1 | -1; icon: keyof typeof Ionicons.glyphMap; requestId?: string; muted?: boolean };

const CATEGORY_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  travel: 'car-outline',
  'food & beverages': 'cafe-outline',
  'office supplies': 'document-text-outline',
  'repairs & maintenance': 'construct-outline',
  housekeeping: 'sparkles-outline',
  fuel: 'flame-outline',
  courier: 'paper-plane-outline',
  'printing & stationery': 'print-outline',
  utilities: 'flash-outline',
};

const istDay = (iso?: string | null) => {
  const t = iso ? new Date(iso).getTime() : NaN;
  return Number.isNaN(t) ? '' : new Date(t + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
};
function dayLabel(day: string) {
  const today = istDay(new Date().toISOString());
  const yesterday = istDay(new Date(Date.now() - 86400000).toISOString());
  if (day === today) return 'TODAY';
  if (day === yesterday) return 'YESTERDAY';
  const d = new Date(`${day}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return 'EARLIER';
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC', ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}) }).toUpperCase();
}

/** Cash still with the requester on one request (web WorkflowRequestDetail balance for v2). */
const leftOn = (r: PettyCashRequest) => Math.max(0, Number(r.paid_amount || 0) - Number(r.actual_spent || 0) - Number(r.amount_returned || 0));

export default function PettyCashHomeScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const ctxQ = usePettyCashContext();
  const context = ctxQ.data;
  // The context is requested for membership.org_id, and the server answers for exactly that org
  // (or refuses), so when it is known the lists can key on it and load in parallel with the
  // context. Without a membership org the server picks the org, so the lists still wait for it.
  const org = ctxQ.requestedOrg || context?.organization_id || '';
  const listsEnabled = !!ctxQ.requestedOrg || !!context;
  const caps = context?.caps;
  const [tab, setTab] = useState<TabKey>('activity');
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState('');
  const [needsOpen, setNeedsOpen] = useState(false);
  const [pickOpen, setPickOpen] = useState(false);

  const pendingQ = useServerQuery(['petty-cash', 'pending-actions', org], () => pettyCashService.getPendingActions(org), {
    enabled: listsEnabled,
    staleTime: 60 * 1000,
  });
  // Same keys as RequestQueue ('mine', page 1, no search) and ExpenseHistoryTab (page 1, all modes) so the cache is shared.
  const mineQ = useServerQuery([...PC_KEYS.list(org, 'mine', 1), ''], () => pettyCashService.getRequests('mine', { orgId: org, page: 1 }), {
    enabled: listsEnabled,
    staleTime: 60 * 1000,
  });
  const expQ = useServerQuery(['petty-cash', 'expenses', org, '1', 'all'], () => pettyCashService.getMyExpenses(org, 1), {
    enabled: listsEnabled,
    staleTime: 60 * 1000,
  });

  const tabs = useMemo(
    () => [
      { key: 'activity' as TabKey, label: 'Wallet activity' },
      { key: 'mine' as TabKey, label: 'My requests' },
      ...(caps?.canAllocate ? [{ key: 'allocations' as TabKey, label: 'To allocate' }] : []),
      ...(caps?.canApprove ? [{ key: 'approvals' as TabKey, label: 'To approve' }] : []),
      ...(caps?.canDisburse
        ? [
            { key: 'disbursements' as TabKey, label: 'To pay' },
            { key: 'reconciliation' as TabKey, label: 'Reconciliation' },
          ]
        : []),
      { key: 'expenses' as TabKey, label: 'My expenses' },
      ...(caps?.canAllocate || caps?.canApprove ? [{ key: 'assigned' as TabKey, label: 'Assigned to me' }] : []),
      ...(caps?.isAdmin
        ? [
            { key: 'overview' as TabKey, label: 'Overview' },
            { key: 'all' as TabKey, label: 'All requests' },
            { key: 'vision_usage' as TabKey, label: 'Vision AI usage' },
          ]
        : []),
      ...(caps?.canManageRouting ? [{ key: 'routing' as TabKey, label: 'Property routing' }] : []),
    ],
    [caps]
  );

  const refresh = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: PC_KEYS.all });
  }, [queryClient]);
  const { refreshing, onRefresh } = usePullToRefresh(refresh);
  const openRequest = useCallback((id: string) => router.push({ pathname: '/petty-cash/[id]', params: { id } } as any), [router]);

  const mine = useMemo(() => mineQ.data?.requests || [], [mineQ.data]);
  const spendable = useMemo(
    () => mine.filter((r) => r.workflow_version === 2 && ['paid', 'settlement_submitted'].includes(r.status) && !r.cancel_requested_at && leftOn(r) > 0),
    [mine]
  );

  const feed = useMemo(() => {
    const items: FeedItem[] = [];
    for (const e of expQ.data?.expenses || []) {
      const withdrawn = e.review_status === 'withdrawn' || e.review_status === 'rejected';
      items.push({
        id: `e-${e.id}`,
        date: (e.expense_date || e.created_at || '').slice(0, 10),
        title: e.vendor || e.description || 'Expense',
        sub: ['Expense', e.category, e.payment_mode, withdrawn ? e.review_status : null].filter(Boolean).join(' · '),
        amount: Number(e.amount || 0),
        sign: -1,
        icon: CATEGORY_ICON[(e.category || '').toLowerCase()] || 'receipt-outline',
        requestId: e.request_id,
        muted: withdrawn,
      });
    }
    for (const r of mine) {
      if (Number(r.paid_amount) > 0 && (r.payment_date || r.paid_at)) {
        items.push({
          id: `p-${r.id}`,
          date: (r.payment_date || istDay(r.paid_at)).slice(0, 10),
          title: 'Cash received',
          sub: ['Paid by accounts', r.request_no, r.paid_mode].filter(Boolean).join(' · '),
          amount: Number(r.paid_amount),
          sign: 1,
          icon: 'wallet-outline',
          requestId: r.id,
        });
      }
      if (Number(r.amount_returned) > 0) {
        items.push({
          id: `r-${r.id}`,
          date: istDay(r.closed_at || r.settled_at || r.paid_at || r.created_at),
          title: 'Cash returned',
          sub: ['To accounts', r.request_no].join(' · '),
          amount: Number(r.amount_returned),
          sign: -1,
          icon: 'sync-outline',
          requestId: r.id,
        });
      }
    }
    items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
    const groups: { day: string; items: FeedItem[] }[] = [];
    for (const it of items.slice(0, 30)) {
      const g = groups[groups.length - 1];
      if (g && g.day === it.date) g.items.push(it);
      else groups.push({ day: it.date, items: [it] });
    }
    return groups;
  }, [expQ.data, mine]);

  if (!context) {
    return (
      <PcPage kicker="My wallet and requests" title="Petty cash">
        {ctxQ.isLoading ? (
          <OpsSkeleton variant="cards" style={{ marginTop: 8 }} />
        ) : (
          <ErrorState error={ctxQ.error} fallback="Could not load wallet and permissions" onRetry={() => ctxQ.refetch()} />
        )}
      </PcPage>
    );
  }

  const wallet = context.wallet;
  const pending = pendingQ.data?.actions || [];
  const count = (k: PettyCashCountKey) => Number(context.counts?.[k] || 0);
  const queueNeeds = [
    caps?.canAllocate && count('allocations') ? { key: 'allocations' as TabKey, n: count('allocations'), label: 'to allocate' } : null,
    caps?.canApprove && count('approvals') ? { key: 'approvals' as TabKey, n: count('approvals'), label: 'waiting for your approval' } : null,
    caps?.canDisburse && count('disbursements') ? { key: 'disbursements' as TabKey, n: count('disbursements'), label: 'to pay' } : null,
    caps?.canDisburse && count('reconciliation') ? { key: 'reconciliation' as TabKey, n: count('reconciliation'), label: 'to reconcile' } : null,
  ].filter(Boolean) as { key: TabKey; n: number; label: string }[];
  const queueTotal = queueNeeds.reduce((s, q) => s + q.n, 0);
  const bannerText = queueTotal
    ? queueNeeds.length === 1
      ? `${queueNeeds[0].n} ${queueNeeds[0].n === 1 ? 'request' : 'requests'} ${queueNeeds[0].label}`
      : queueNeeds.map((q) => `${q.n} ${q.label.replace('waiting for your approval', 'to approve')}`).join(' · ')
    : pending.length
      ? `${pending.length} ${pending.length === 1 ? 'update needs' : 'updates need'} you`
      : '';

  const received = Number(wallet.received || 0);
  const share = (v: number) => (received > 0 ? (Math.max(0, v) / received) * 100 : 0);

  const quick = [
    { key: 'new', label: 'New request', icon: 'add' as const, disabled: !context.properties.length, onPress: () => router.push('/petty-cash/new' as any) },
    {
      key: 'expense',
      label: 'Add expense',
      icon: 'document-text-outline' as const,
      onPress: () => {
        if (spendable.length === 1) router.push({ pathname: '/petty-cash/record-expense', params: { requestId: spendable[0].id } } as any);
        else if (spendable.length > 1) setPickOpen(true);
        else toast.info('No cash to spend yet', 'Expenses are added against a paid request with cash left.');
      },
    },
    ...(caps?.canAllocate ? [{ key: 'allocations', label: 'To allocate', icon: 'git-branch-outline' as const, badge: count('allocations'), onPress: () => setTab('allocations') }] : []),
    ...(caps?.canApprove ? [{ key: 'approvals', label: 'To approve', icon: 'checkmark' as const, badge: count('approvals'), onPress: () => setTab('approvals') }] : []),
    ...(caps?.canDisburse ? [{ key: 'disbursements', label: 'To pay', icon: 'cash-outline' as const, badge: count('disbursements'), onPress: () => setTab('disbursements') }] : []),
    { key: 'expenses', label: 'My expenses', icon: 'wallet-outline' as const, onPress: () => setTab('expenses') },
  ];

  const commitSearch = () => {
    const q = searchText.trim();
    setSearch(q);
    if (q && !QUEUE_TABS.includes(tab)) setTab(caps?.isAdmin ? 'all' : 'mine');
  };

  return (
    <PcPage
      kicker="My wallet and requests"
      title="Petty cash"
      right={{ icon: searchOpen ? 'close' : 'search', label: searchOpen ? 'Close search' : 'Search requests', onPress: () => {
        if (searchOpen) {
          setSearchOpen(false);
          setSearchText('');
          setSearch('');
        } else setSearchOpen(true);
      } }}
      refreshControl={<ThemedRefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
    >
      {searchOpen ? (
        <View style={s.search}>
          <Ionicons name="search" size={18} color={OC.textMuted} />
          <TextInput
            autoFocus
            value={searchText}
            onChangeText={setSearchText}
            onSubmitEditing={commitSearch}
            onBlur={commitSearch}
            returnKeyType="search"
            placeholder="Search requests by purpose"
            placeholderTextColor={OC.textSoft}
            style={s.searchInput}
          />
        </View>
      ) : null}

      {/* Wallet card (Figma 01) — org-level pc_wallet */}
      <LinearGradient colors={[OC.heroFrom, OC.heroTo]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={s.wallet}>
        <View style={s.ringOuter} pointerEvents="none" />
        <View style={s.ringInner} pointerEvents="none" />
        <View style={s.walletTop}>
          <Text style={s.walletLabel}>MY WALLET · ALL PROPERTIES</Text>
          <Wallet size={22} color="#fff" strokeWidth={1.8} />
        </View>
        <Text style={s.walletBig} adjustsFontSizeToFit numberOfLines={1}>
          {formatINR(wallet.balance)}
        </Text>
        <Text style={s.walletSub}>Available balance</Text>
        <OBar
          height={7}
          style={{ marginTop: 18 }}
          track={OC.heroFaint}
          segments={[
            { value: share(wallet.spent), color: '#8FA6AC' },
            { value: share(wallet.returned), color: 'rgba(255,255,255,0.45)' },
            { value: share(wallet.balance), color: '#E8EEF0' },
          ]}
        />
        <View style={s.walletCols}>
          {(
            [
              ['Received', wallet.received],
              ['Spent', wallet.spent],
              ['Returned', wallet.returned],
            ] as const
          ).map(([label, v], i) => (
            <View key={label} style={[s.walletCol, i > 0 && s.walletColSep]}>
              <Text style={s.walletColValue} adjustsFontSizeToFit numberOfLines={1}>
                {formatINR(v)}
              </Text>
              <Text style={s.walletColLabel}>{label}</Text>
            </View>
          ))}
        </View>
      </LinearGradient>

      {/* Quick actions (Figma 01) — only what this person may do */}
      <View style={s.quick}>
        {quick.map((qa) => (
          <Pressable
            key={qa.key}
            onPress={qa.onPress}
            disabled={qa.disabled}
            style={({ pressed }) => [s.quickItem, { opacity: qa.disabled ? 0.4 : pressed ? 0.8 : 1 }]}
            accessibilityRole="button"
            accessibilityLabel={qa.label}
          >
            <View style={[s.quickTile, tab === qa.key && { backgroundColor: OC.navy }]}>
              <Ionicons name={qa.icon} size={26} color={tab === qa.key ? '#fff' : OC.text} />
              {'badge' in qa && qa.badge ? (
                <View style={s.quickBadge}>
                  <Text style={s.quickBadgeText}>{qa.badge > 99 ? '99+' : qa.badge}</Text>
                </View>
              ) : null}
            </View>
            <Text style={s.quickLabel} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>
              {qa.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {bannerText ? (
        <Pressable onPress={() => setNeedsOpen(true)} style={s.banner} accessibilityRole="button" accessibilityLabel={`${bannerText}. Review`}>
          <View style={s.bannerIcon}>
            <Text style={s.bannerBang}>!</Text>
          </View>
          <Text style={s.bannerText} numberOfLines={2}>
            {bannerText}
          </Text>
          <Text style={s.bannerAction}>Review ›</Text>
        </Pressable>
      ) : null}

      {wallet.blocker ? <PcNotice tone="warning" text={`Next request unavailable: ${wallet.blocker}`} /> : null}
      {!context.properties.length ? <PcNotice tone="warning" text="An active property assignment is needed to request cash." /> : null}
      {context.counts_error && tab !== 'overview' ? <PcNotice tone="warning" text={context.counts_error} /> : null}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={s.tabs}>
        {tabs.map((t) => {
          const n = t.key === 'activity' ? 0 : Number(context.counts?.[t.key as PettyCashCountKey] || 0);
          return <FilterChip key={t.key} label={n ? `${t.label} · ${n}` : t.label} active={t.key === tab} onPress={() => setTab(t.key)} />;
        })}
      </ScrollView>
      {search && QUEUE_TABS.includes(tab) ? <Text style={s.searchNote}>Showing requests matching “{search}”</Text> : null}

      <PageTransition key={`${org}:${tab}:${search}`}>
        {tab === 'activity' ? (
          mineQ.isLoading || expQ.isLoading ? (
            <OpsSkeleton variant="list" count={3} style={{ marginTop: 8 }} />
          ) : !feed.length ? (
            <EmptyState icon={ReceiptText} title="No wallet activity yet" sub="Cash received from accounts, expenses and returns show here." />
          ) : (
            feed.map((g, gi) => (
              <View key={g.day || gi} style={{ marginBottom: 16 }}>
                <PcKicker style={{ marginLeft: 6 }}>{dayLabel(g.day)}</PcKicker>
                <Group>
                  {g.items.map((it, i) => (
                    <Appear key={it.id} index={i}>
                      <Pressable onPress={() => it.requestId && openRequest(it.requestId)} disabled={!it.requestId} style={s.feedRow} accessibilityRole="button">
                        <View style={s.feedIcon}>
                          <Ionicons name={it.icon} size={22} color={OC.text} />
                        </View>
                        <View style={{ flex: 1, marginLeft: 14 }}>
                          <Text style={[s.feedTitle, it.muted && { color: OC.textSoft, textDecorationLine: 'line-through' }]} numberOfLines={1}>
                            {it.title}
                          </Text>
                          <Text style={s.feedSub} numberOfLines={1}>
                            {it.sub}
                          </Text>
                        </View>
                        <Text style={[s.feedAmount, it.sign > 0 && { color: OC.primary }, it.muted && { color: OC.textSoft }]}>
                          {it.sign > 0 ? '+' : '−'}
                          {formatINR(it.amount)}
                        </Text>
                      </Pressable>
                    </Appear>
                  ))}
                </Group>
              </View>
            ))
          )
        ) : tab === 'routing' ? (
          <RoutingSettings context={context} onSaved={() => void ctxQ.refetch()} />
        ) : tab === 'expenses' ? (
          <ExpenseHistoryTab org={org} onOpen={openRequest} />
        ) : tab === 'overview' ? (
          <OverviewTab org={org} countsIssue={context.counts_error} onOpen={openRequest} />
        ) : tab === 'vision_usage' ? (
          <VisionUsageTab org={org} onOpenRequest={openRequest} />
        ) : (
          <RequestQueue context={context} tab={tab as PettyCashTab} search={search} onOpen={openRequest} onChanged={() => void ctxQ.refetch()} />
        )}
      </PageTransition>

      {/* Needs you: queue shortcuts + web NotificationBell feed */}
      <OpsSheet visible={needsOpen} onClose={() => setNeedsOpen(false)} title="Needs you">
        <ScrollView contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
          {queueNeeds.map((q) => (
            <Pressable
              key={q.key}
              onPress={() => {
                setNeedsOpen(false);
                setTab(q.key);
              }}
              style={s.sheetRow}
            >
              <View style={[s.feedIcon, { backgroundColor: OC.navy }]}>
                <Text style={[s.feedTitle, { color: '#fff' }]}>{q.n}</Text>
              </View>
              <Text style={[s.feedTitle, { flex: 1, marginLeft: 14 }]}>{q.label.charAt(0).toUpperCase() + q.label.slice(1)}</Text>
              <Ionicons name="chevron-forward" size={18} color={OC.textSoft} />
            </Pressable>
          ))}
          {pending.slice(0, 20).map((a) => (
            <Pressable
              key={a.id}
              disabled={!a.request_id}
              onPress={() => {
                setNeedsOpen(false);
                if (a.request_id) openRequest(a.request_id);
              }}
              style={s.sheetRow}
            >
              <View style={s.feedIcon}>
                <Ionicons name="notifications-outline" size={20} color={OC.text} />
              </View>
              <View style={{ flex: 1, marginLeft: 14 }}>
                <Text style={s.feedTitle} numberOfLines={1}>
                  {a.title}
                </Text>
                <Text style={s.feedSub} numberOfLines={2}>
                  {[a.badgeLabel, a.subtitle].filter(Boolean).join(' · ')}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={OC.textSoft} />
            </Pressable>
          ))}
          {!queueNeeds.length && !pending.length ? <Text style={s.feedSub}>Nothing needs you right now.</Text> : null}
        </ScrollView>
      </OpsSheet>

      {/* Add expense: choose the paid request the money came from */}
      <OpsSheet visible={pickOpen} onClose={() => setPickOpen(false)} title="Add expense to">
        <ScrollView contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
          {spendable.map((r) => (
            <Pressable
              key={r.id}
              onPress={() => {
                setPickOpen(false);
                router.push({ pathname: '/petty-cash/record-expense', params: { requestId: r.id } } as any);
              }}
              style={s.sheetRow}
            >
              <View style={s.feedIcon}>
                <Ionicons name="wallet-outline" size={20} color={OC.text} />
              </View>
              <View style={{ flex: 1, marginLeft: 14 }}>
                <Text style={s.feedTitle} numberOfLines={1}>
                  {r.purpose || r.request_no}
                </Text>
                <Text style={s.feedSub} numberOfLines={1}>
                  {r.request_no} · {formatINR(leftOn(r))} left
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={OC.textSoft} />
            </Pressable>
          ))}
        </ScrollView>
      </OpsSheet>
    </PcPage>
  );
}

const s = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 50, borderRadius: 18, backgroundColor: '#fff', paddingHorizontal: 14, marginBottom: 14, ...shadowCard },
  searchInput: { flex: 1, fontFamily: OF.body, fontSize: 15, color: OC.text, paddingVertical: 0 },
  searchNote: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginBottom: 10 },
  wallet: { borderRadius: 28, padding: 22, overflow: 'hidden', marginBottom: 20 },
  ringOuter: { position: 'absolute', right: -40, top: -50, width: 240, height: 240, borderRadius: 120, borderWidth: 28, borderColor: 'rgba(255,255,255,0.06)' },
  ringInner: { position: 'absolute', right: 0, top: -6, width: 150, height: 150, borderRadius: 75, backgroundColor: 'rgba(0,0,0,0.12)' },
  walletTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  walletLabel: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.4, color: 'rgba(255,255,255,0.8)' },
  walletBig: { fontFamily: OF.display, fontSize: 40, lineHeight: 50, color: '#fff', marginTop: 16 },
  walletSub: { fontFamily: OF.body, fontSize: 14, color: 'rgba(255,255,255,0.75)', marginTop: 2 },
  walletCols: { flexDirection: 'row', marginTop: 16 },
  walletCol: { flex: 1, paddingRight: 8 },
  walletColSep: { borderLeftWidth: 1, borderLeftColor: 'rgba(255,255,255,0.16)', paddingLeft: 14 },
  walletColValue: { fontFamily: OF.display, fontSize: 18, color: '#fff' },
  walletColLabel: { fontFamily: OF.body, fontSize: 13, color: 'rgba(255,255,255,0.7)', marginTop: 2 },
  quick: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 14, marginBottom: 18 },
  quickItem: { width: '25%', alignItems: 'center' },
  quickTile: { width: 64, height: 64, borderRadius: 22, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  quickBadge: { position: 'absolute', top: -4, right: -4, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: OC.warning, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: OC.bg },
  quickBadgeText: { fontFamily: OF.display, fontSize: 11, color: '#fff' },
  quickLabel: { fontFamily: OF.display, fontSize: 13, color: OC.text, marginTop: 8, paddingHorizontal: 2 },
  banner: { flexDirection: 'row', alignItems: 'center', backgroundColor: OC.navy, borderRadius: 22, paddingHorizontal: 16, paddingVertical: 16, marginBottom: 16 },
  bannerIcon: { width: 30, height: 30, borderRadius: 15, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center' },
  bannerBang: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  bannerText: { flex: 1, fontFamily: OF.body, fontSize: 14, lineHeight: 19, color: '#fff', marginHorizontal: 12 },
  bannerAction: { fontFamily: OF.display, fontSize: 14, color: '#C9D6DA' },
  tabs: { paddingHorizontal: 20, paddingBottom: 14, paddingTop: 2 },
  feedRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 14 },
  feedIcon: { width: 52, height: 52, borderRadius: 16, backgroundColor: '#F1F4F6', alignItems: 'center', justifyContent: 'center' },
  feedTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  feedSub: { fontFamily: OF.body, fontSize: 13, color: OC.textSoft, marginTop: 2 },
  feedAmount: { fontFamily: OF.display, fontSize: 16, color: OC.text, marginLeft: 8 },
  sheetRow: { flexDirection: 'row', alignItems: 'center', padding: 10, borderRadius: 18, borderWidth: 1, borderColor: OC.hairline, backgroundColor: '#fff' },
});
