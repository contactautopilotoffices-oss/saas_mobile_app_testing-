// @ts-nocheck
/**
 * Invoice Control (mobile): one screen, the same for Procurement, Accounts and super admins.
 * Port of saas_one/frontend/components/invoices/InvoiceControl.tsx.
 *
 * Tabs that need a capability (accept, decide, configure) appear only for those who have it;
 * what each person can DO comes from /api/invoices/summary (caps) and is enforced again by every
 * route. Same tab order, labels and badge counts as web. A `?invoice=<uuid>` route param (bell
 * notification) opens that invoice straight away, as on web.
 *
 *   <InvoiceControl orgId={organizationId} mode="procurement" />
 *
 * Renders inside a tab body (flex: 1): each section owns its own list with pull-to-refresh, and
 * the title + tab row scroll with it.
 */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import * as haptics from '@/lib/haptics';
import { ErrorState } from '@/components/ui/StateViews';
import { usePalette, toneText } from '@/components/procurement/CatalogUi';
import { getSummary, type InvoiceSummary } from '@/services/invoiceService';
import { errText, Loading, ACCENT } from './invoiceUi';
import PoInvoiceStatus from './PoInvoiceStatus';
import InvoiceQueue from './InvoiceQueue';
import InvoiceReview from './InvoiceReview';
import FastTrack from './FastTrack';
import InvoicePolicy from './InvoicePolicy';
import MilestonesDue from './MilestonesDue';
import PoDetailSheet from '../po/PoDetailSheet';

type TabKey = 'milestones' | 'po-status' | 'review' | 'ready' | 'fast-track' | 'to-align' | 'outstanding' | 'exceptions' | 'all-invoices' | 'policy';

const QUEUE_VIEW = { review: 'review', ready: 'ready', 'all-invoices': 'all' } as const;
const FT_VIEW = { 'fast-track': 'all', 'to-align': 'to_align', outstanding: 'invoice_pending', exceptions: 'pending' } as const;

export default function InvoiceControl({ orgId }: { orgId: string; mode?: 'procurement' | 'accounts' }) {
  const p = usePalette();
  const [sum, setSum] = useState<InvoiceSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>('po-status');
  const params = useLocalSearchParams();
  const linkedInvoice = typeof params?.invoice === 'string' ? params.invoice : null;
  const [openInvoice, setOpenInvoice] = useState<string | null>(() => (linkedInvoice && /^[0-9a-f-]{36}$/i.test(linkedInvoice) ? linkedInvoice : null));
  const [refreshKey, setRefreshKey] = useState(0);
  // Web: a PO number in PO Status opens the accounts PoDrawer; here the PO detail sheet.
  const [openPo, setOpenPo] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!orgId) return;
    let alive = true;
    getSummary(orgId)
      .then((d) => { if (alive) { setSum(d); setError(null); } })
      .catch((e) => { if (alive) setError(errText(e)); });
    return () => { alive = false; };
  }, [orgId, refreshKey, retry]);

  // Anything that changes data bumps the key: the badges and the open list both reload from it.
  const changed = useCallback(() => setRefreshKey((k) => k + 1), []);

  const tabs = useMemo(() => {
    if (!sum) return [];
    const c = sum.caps, i = sum.invoices, f = sum.fast_track;
    const list: { key: TabKey; label: string; badge?: number }[] = [
      { key: 'po-status', label: 'PO invoice status' },
      { key: 'review', label: 'Review queue', badge: i.needs_review + i.mismatched },
    ];
    if (c.can_accept) list.push({ key: 'ready', label: 'Ready to reconcile', badge: i.matched_awaiting_accounts });
    list.push(
      { key: 'milestones', label: 'Milestones due' },
      { key: 'fast-track', label: 'Fast-track requests' },
      { key: 'outstanding', label: 'Outstanding documents', badge: f.aligned_invoice_pending.count },
    );
    if (c.can_align && f.approved_to_align.count > 0) list.push({ key: 'to-align', label: 'To align', badge: f.approved_to_align.count });
    list.push({ key: 'all-invoices', label: 'All invoices' });
    if (c.can_decide) list.push({ key: 'exceptions', label: 'Exception review', badge: f.pending_approval.count });
    if (c.can_configure) list.push({ key: 'policy', label: 'Policy' });
    return list;
  }, [sum]);

  if (error && !sum) {
    return <ErrorState message={error} onRetry={() => { setError(null); setRetry((r) => r + 1); }} />;
  }
  if (!sum) return <Loading text="Loading Invoice Control…" />;

  const c = sum.caps;
  const caps = { can_raise_fast_track: c.can_raise_fast_track, can_decide: c.can_decide, can_decide_above_limit: c.can_decide_above_limit, can_align: c.can_align, can_accept: c.can_accept };
  const accent = toneText(ACCENT, p.isDark);

  const header = (
    <View style={{ marginBottom: 12 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Ionicons name="document-text-outline" size={20} color={accent} />
        <Text style={{ color: p.text, fontFamily: 'Poppins-SemiBold', fontSize: 20, marginLeft: 6 }}>Invoice Control</Text>
      </View>
      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2, marginBottom: 12 }}>Collect each vendor invoice once, check it against the PO, and keep payment approval separate from invoice verification.</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" accessibilityRole="tablist">
        {tabs.map((t) => {
          const active = tab === t.key;
          return (
            <TouchableOpacity key={t.key} accessibilityRole="tab" accessibilityState={{ selected: active }} activeOpacity={0.8}
              onPress={() => { if (!active) { haptics.select(); setTab(t.key); } }}
              style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, paddingHorizontal: 12, marginRight: 8, borderRadius: 16, borderWidth: 1,
                backgroundColor: active ? ACCENT : p.input, borderColor: active ? ACCENT : p.border }}>
              <Text style={{ color: active ? '#FFF' : p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>{t.label}</Text>
              {!!t.badge && (
                <View style={{ minWidth: 20, height: 20, paddingHorizontal: 6, borderRadius: 10, marginLeft: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: active ? 'rgba(255,255,255,0.25)' : ACCENT + '26' }}>
                  <Text style={{ color: active ? '#FFF' : accent, fontFamily: 'Urbanist-Bold', fontSize: 11 }}>{t.badge}</Text>
                </View>
              )}
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      {tab === 'po-status' && (
        <PoInvoiceStatus orgId={orgId} header={header} canGenerate={c.can_generate_link} canUploadInternal={c.can_resolve_soft} canSimulate={c.can_configure}
          canResend={c.can_configure || c.can_generate_link} onOpenInvoice={setOpenInvoice} onOpenPo={setOpenPo} onChanged={changed} refreshKey={refreshKey}
          linkExpiryHours={sum.policy.link_expiry_hours ?? 72} />
      )}
      {QUEUE_VIEW[tab] && <InvoiceQueue key={tab} orgId={orgId} header={header} view={QUEUE_VIEW[tab]} refreshKey={refreshKey} onOpen={setOpenInvoice} />}
      {FT_VIEW[tab] && <FastTrack key={tab} orgId={orgId} header={header} view={FT_VIEW[tab]} caps={caps} approvalLimit={sum.policy.approval_limit} refreshKey={refreshKey} onChanged={changed} />}
      {tab === 'milestones' && <MilestonesDue orgId={orgId} header={header} refreshKey={refreshKey} />}
      {tab === 'policy' && <InvoicePolicy orgId={orgId} header={header} canEdit={c.can_configure} onSaved={changed} />}

      <InvoiceReview orgId={orgId} invoiceId={openInvoice} onClose={() => setOpenInvoice(null)} onChanged={changed} />
      <PoDetailSheet orgId={orgId} poId={openPo} onClose={() => { setOpenPo(null); changed(); }} />
    </View>
  );
}
