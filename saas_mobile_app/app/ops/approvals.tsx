/**
 * Figma 02_20 · Approvals inbox, 02_21 · Approve sheet, 02_22 · Approved toast.
 *
 * Owner 2026-11-24 ("filters are not proper … check each request properly"):
 *  - Filters are scrollable chips, one per kind that has something waiting (no row of five squeezed tabs).
 *  - Every card opens the request: a monthly requisition opens its full review (items, comparison file, remarks) and
 *    is decided there — web approves requisitions one at a time against the file revision the approver saw — POs open
 *    the PO approvals queue, petty cash its request, materials the property's material requests.
 */
import React, { useMemo, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ListFilter, IndianRupee, Wallet, Package, CircleCheck, ClipboardList } from 'lucide-react-native';
import OpsPage from '@/components/ops/OpsPage';
import { ApprovalCard, SuccessBanner } from '@/components/ops/DetailParts';
import { FilterChip } from '@/components/ops/primitives';
import { OC, OF } from '@/components/ops/theme';
import { useOpsDetail, useOpsScope } from '@/hooks/useOpsDetail';
import { useApprovalFlow } from '@/components/ops/approvals';
import type { ApprovalItem } from '@/components/ops/detailTypes';
import RequisitionDetailModal from '@/components/procurement/RequisitionDetailModal';
import { usePalette, shareFile, XLSX_MIME } from '@/components/procurement/RequisitionUi';
import { getRequisition, downloadRequisitionExcel, type MonthlyRequisition } from '@/services/procurementRequisitionsService';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';

type Kind = ApprovalItem['kind'];
type Tab = 'all' | Kind;
const ICON: Record<Kind, any> = { po: IndianRupee, petty_cash: Wallet, material: Package, requisition: ClipboardList };
const KIND_LABEL: Record<Kind, string> = { po: 'POs', petty_cash: 'Petty cash', material: 'Materials', requisition: 'Requisitions' };
const ORDER: Kind[] = ['requisition', 'po', 'petty_cash', 'material'];

export default function OpsApprovalsScreen() {
  const router = useRouter();
  const { propertyId } = useOpsScope();
  const { data, isLoading, isRefetching, error, refetch, invalidateAll } = useOpsDetail('approvals', { propertyId });
  const [tab, setTab] = useState<Tab>('all');
  const [done, setDone] = useState<string | null>(null);
  const [review, setReview] = useState<MonthlyRequisition | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const reqPalette = usePalette(false);
  const [exporting, setExporting] = useState(false);
  const exportRequisition = async (r: MonthlyRequisition) => {
    if (exporting) return;
    setExporting(true);
    try {
      const uri = await downloadRequisitionExcel(r);
      const month = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][(r.requisition_month || 1) - 1];
      await shareFile(uri, XLSX_MIME, `${r.property?.name || 'Requisition'} ${month} ${r.requisition_year}.xlsx`);
    } catch (e) {
      toast.error(friendlyError(e, 'Could not download the Excel sheet.'));
    } finally {
      setExporting(false);
    }
  };
  const flow = useApprovalFlow((msg) => {
    setDone(msg);
    invalidateAll();
  });

  const counts = useMemo(() => {
    const c: Record<Kind, number> = { po: 0, petty_cash: 0, material: 0, requisition: 0 };
    for (const it of data?.items ?? []) c[it.kind] = (c[it.kind] ?? 0) + 1;
    return c;
  }, [data?.items]);
  const kindsWithItems = ORDER.filter((k) => counts[k] > 0);
  // A filter that no longer has items (after a decision) falls back to All.
  const activeTab: Tab = tab !== 'all' && counts[tab] === 0 ? 'all' : tab;
  const items = (data?.items ?? []).filter((i) => activeTab === 'all' || i.kind === activeTab);

  const openRequisition = async (it: ApprovalItem) => {
    if (opening) return;
    setOpening(it.id);
    try {
      setReview(await getRequisition(it.id));
    } catch (e) {
      toast.error(friendlyError(e, 'Could not open the requisition'));
    } finally {
      setOpening(null);
    }
  };

  const open = (it: ApprovalItem) => {
    if (it.kind === 'requisition') return void openRequisition(it);
    if (it.kind === 'po') return router.push('/po-approvals' as any);
    if (it.kind === 'petty_cash') return router.push(`/petty-cash/${it.id}` as any);
    if (it.propertyId) router.push(`/property/${it.propertyId}/procurement/requests` as any);
  };

  return (
    <OpsPage
      title="Approvals"
      subtitle="Everything waiting on you"
      right={ListFilter}
      rightLabel="Open PO approvals"
      onRight={() => router.push('/po-approvals' as any)}
      loading={isLoading}
      error={!data ? error : null}
      refreshing={isRefetching}
      onRefresh={refetch}
      banner={<SuccessBanner message={done} onDone={() => setDone(null)} />}
      empty={data && data.items.length === 0 ? { icon: CircleCheck, title: 'Nothing waiting on you', sub: 'POs, petty cash, material requests and monthly requisitions for your decision show here.' } : null}
    >
      {data ? (
        <>
          {kindsWithItems.length > 1 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }} style={{ marginHorizontal: -4 }}>
              <FilterChip label={`All · ${data.items.length}`} active={activeTab === 'all'} onPress={() => setTab('all')} />
              {kindsWithItems.map((k) => (
                <FilterChip key={k} label={`${KIND_LABEL[k]} · ${counts[k]}`} active={activeTab === k} onPress={() => setTab(k)} />
              ))}
            </ScrollView>
          ) : kindsWithItems.length === 1 ? (
            <Text style={{ fontFamily: OF.body, fontSize: 13, color: OC.textMuted }}>
              {counts[kindsWithItems[0]]} {KIND_LABEL[kindsWithItems[0]].toLowerCase()} waiting on you
            </Text>
          ) : null}
          {items.map((it) => (
            <ApprovalCard
              key={`${it.kind}-${it.id}`}
              item={it}
              icon={ICON[it.kind]}
              busy={flow.busyId === it.id || opening === it.id}
              onOpen={() => open(it)}
              // A requisition is reviewed (items, comparison file) and decided in its own sheet, like web.
              onApprove={() => (it.kind === 'requisition' ? openRequisition(it) : flow.start(it, 'approve'))}
              onReject={() => (it.kind === 'requisition' ? openRequisition(it) : flow.start(it, 'reject'))}
              approveLabel={it.kind === 'requisition' ? 'Review & approve' : undefined}
            />
          ))}
          {items.length === 0 ? <Text style={{ fontFamily: OF.body, color: OC.textMuted, textAlign: 'center' }}>Nothing in this list.</Text> : null}
          <View style={{ height: 8 }} />
        </>
      ) : null}
      {flow.sheet}
      <RequisitionDetailModal
        visible={!!review}
        requisition={review}
        canApprove
        palette={reqPalette}
        onClose={() => setReview(null)}
        onChanged={() => {
          setReview(null);
          setDone('Requisition updated. Procurement notified.');
          invalidateAll();
        }}
        onRefetched={(fresh: MonthlyRequisition) => setReview(fresh)}
        onExport={exportRequisition}
        exporting={exporting}
      />
    </OpsPage>
  );
}
