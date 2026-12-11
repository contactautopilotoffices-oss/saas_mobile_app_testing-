// @ts-nocheck
/**
 * Payment-sheet Approval Workspace — mobile port of web saas_one
 * frontend/components/accounts/ApprovalWorkspace.tsx.
 *
 *   <ApprovalWorkspace orgId={orgId} initialSheetId={sheetIdFromNotification} onBatchUpdated={reload} />
 *
 * Same behaviour as web:
 *  - List: Pending Approval (status=submitted, default) / Approved & Aligned (status=approved) /
 *    All Batches, from GET /api/accounts/sheets; batch cards with status badge, lines, net.
 *  - Detail: GET /api/accounts/sheets/:id — header, summary (lines, requested, deductions,
 *    net payable), line items with Approved / Rejected / Under Review.
 *  - "Approve Entire Batch" while submitted / partially_approved → PATCH action approve_all.
 *  - Per pending line: approve (approve_items) or reject with a reason (reject_items,
 *    default reason 'Dropped by Approver'). Who may approve is enforced by the server
 *    (admins + designated approvers) and surfaces as an error message.
 *
 * Not on mobile: "Export Sheet CSV" / "Export Bank CMS" (/api/accounts/sheets/:id/export-csv |
 * export-cms are not on the mobile server) — a note points to the web app.
 * Difference: web silently ignores a failed single-line approve / reject; mobile shows a toast.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import * as haptics from '@/lib/haptics';
import IconButton from '@/components/ui/IconButton';
import PressableScale from '@/components/ui/PressableScale';
import { Sheet, Btn, Field, Banner, usePalette, toneText, DANGER, WARN, SUCCESS, INFO } from '@/components/procurement/CatalogUi';
import { inr } from '@/services/accounts/roles';
import {
  fetchPaymentSheet,
  fetchPaymentSheets,
  patchPaymentSheet,
  type SheetListFilter,
} from '@/services/financeSheetsService';

interface Props {
  orgId: string;
  initialSheetId?: string;
  onBatchUpdated?: () => void;
}

const SLATE = '#64748B';
const STATUS_BADGES: Record<string, { label: string; color: string }> = {
  submitted: { label: 'Pending Approval', color: WARN },
  partially_approved: { label: 'Partially Approved', color: INFO },
  approved: { label: 'Approved & Aligned', color: SUCCESS },
  rejected: { label: 'Rejected', color: '#EF4444' },
  completed: { label: 'Settled & Paid', color: SLATE },
};

const TABS: { key: SheetListFilter; label: string }[] = [
  { key: 'pending', label: 'Pending Approval' },
  { key: 'approved', label: 'Approved & Aligned' },
  { key: 'all', label: 'All Batches' },
];

const dateIn = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN') : '—');

function Badge({ status }: { status: string }) {
  const p = usePalette();
  const b = STATUS_BADGES[status] || { label: status, color: SLATE };
  const fg = toneText(b.color, p.isDark);
  return (
    <View style={[s.badge, { backgroundColor: b.color + '1A', borderColor: b.color + '55' }]}>
      <Text style={[s.badgeText, { color: fg }]} numberOfLines={1}>
        {b.label}
      </Text>
    </View>
  );
}

export default function ApprovalWorkspace({ orgId: propOrgId, initialSheetId, onBatchUpdated }: Props) {
  const { membership, user } = useAuth();
  const p = usePalette();
  const { colors } = useTheme();
  const primary = colors?.primary || '#708F96';
  const orgId =
    propOrgId ||
    membership?.org_id ||
    (user?.user_metadata?.organization_id as string | undefined);

  const [sheets, setSheets] = useState<any[]>([]);
  const [loadingSheets, setLoadingSheets] = useState(true);
  const [activeTab, setActiveTab] = useState<SheetListFilter>('pending');

  const [selectedSheetId, setSelectedSheetId] = useState<string | null>(initialSheetId || null);
  const [sheetDetail, setSheetDetail] = useState<any | null>(null);
  const [items, setItems] = useState<any[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [rejectingItem, setRejectingItem] = useState<any | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [actionLoading, setActionLoading] = useState(false);
  const actionRef = useRef(false);
  const [actionMsg, setActionMsg] = useState<{ text: string; error?: boolean } | null>(null);

  const fetchSheets = useCallback(async () => {
    setLoadingSheets(true);
    try {
      setSheets(await fetchPaymentSheets(orgId, activeTab));
    } catch {
      setSheets([]);
    } finally {
      setLoadingSheets(false);
    }
  }, [orgId, activeTab]);

  useEffect(() => {
    fetchSheets();
  }, [fetchSheets]);

  const fetchSheetDetail = useCallback(
    async (id: string) => {
      if (!orgId) return;
      setLoadingDetail(true);
      try {
        const data = await fetchPaymentSheet(id, orgId);
        setSheetDetail(data.sheet);
        setItems(data.items || []);
      } catch (e) {
        setSheetDetail(null);
        setItems([]);
        setSelectedSheetId(null);
        toast.fromError(e, 'Could not open this payment sheet.');
      } finally {
        setLoadingDetail(false);
      }
    },
    [orgId]
  );

  useEffect(() => {
    if (selectedSheetId) {
      fetchSheetDetail(selectedSheetId);
    } else {
      setSheetDetail(null);
      setItems([]);
      setActionMsg(null);
    }
  }, [selectedSheetId, fetchSheetDetail]);

  const begin = () => {
    if (actionRef.current) return false;
    actionRef.current = true;
    setActionLoading(true);
    return true;
  };
  const end = () => {
    actionRef.current = false;
    setActionLoading(false);
  };

  const afterChange = (id: string) => {
    fetchSheetDetail(id);
    fetchSheets();
    onBatchUpdated?.();
  };

  const handleApproveAll = async () => {
    if (!selectedSheetId || !orgId || !begin()) return;
    setActionMsg(null);
    try {
      await patchPaymentSheet(selectedSheetId, { org_id: orgId, action: 'approve_all' }, 'Failed to approve batch');
      haptics.success();
      setActionMsg({ text: 'All items approved & aligned for Accounts!' });
      afterChange(selectedSheetId);
    } catch (e) {
      setActionMsg({ text: friendlyError(e, 'Failed to approve batch'), error: true });
    } finally {
      end();
    }
  };

  const handleApproveItem = async (itemId: string) => {
    if (!selectedSheetId || !orgId || !begin()) return;
    try {
      await patchPaymentSheet(selectedSheetId, { org_id: orgId, action: 'approve_items', item_ids: [itemId] });
      haptics.success();
      afterChange(selectedSheetId);
    } catch (e) {
      toast.fromError(e, 'Could not approve this line.');
    } finally {
      end();
    }
  };

  const handleRejectItem = async () => {
    if (!selectedSheetId || !rejectingItem || !orgId || !begin()) return;
    try {
      await patchPaymentSheet(selectedSheetId, {
        org_id: orgId,
        action: 'reject_items',
        item_ids: [rejectingItem.id],
        reason: rejectReason || 'Dropped by Approver',
      });
      setRejectingItem(null);
      setRejectReason('');
      afterChange(selectedSheetId);
    } catch (e) {
      toast.fromError(e, 'Could not reject this line.');
    } finally {
      end();
    }
  };

  // ── Detail loading (web keeps the list visible until the detail lands) ──
  if (selectedSheetId && !sheetDetail) {
    return (
      <View style={s.center}>
        <ActivityIndicator color={primary} />
        <Text style={[s.small, { color: p.muted, marginTop: 8 }]}>Loading payment sheet...</Text>
        {!loadingDetail ? (
          <Btn label="Back" outline color={primary} onPress={() => setSelectedSheetId(null)} style={{ marginTop: 12 }} />
        ) : null}
      </View>
    );
  }

  // ── VIEW: SINGLE SHEET DETAIL ──
  if (selectedSheetId && sheetDetail) {
    const canApproveAll = sheetDetail.status === 'submitted' || sheetDetail.status === 'partially_approved';
    return (
      <View>
        <View style={[s.card, { backgroundColor: p.card, borderColor: p.border }]}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
            <IconButton icon="arrow-back" size={20} color={p.subtext} accessibilityLabel="Back to batches" onPress={() => setSelectedSheetId(null)} style={{ marginLeft: -10, marginTop: -10 }} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[s.title, { color: p.text }]}>{sheetDetail.title}</Text>
              <View style={{ marginTop: 6 }}>
                <Badge status={sheetDetail.status} />
              </View>
              <Text style={[s.tiny, { color: p.muted, marginTop: 6 }]}>
                Batch: <Text style={{ fontFamily: 'Urbanist-Bold', color: p.subtext }}>{sheetDetail.batch_number}</Text> · Submitted by{' '}
                {sheetDetail.creator?.full_name || 'Procurement'} on {dateIn(sheetDetail.created_at)}
              </Text>
            </View>
          </View>
          {loadingDetail ? <ActivityIndicator size="small" color={primary} style={{ marginTop: 8 }} /> : null}
          <Text style={[s.tiny, { color: p.muted, marginTop: 10 }]}>
            Sheet CSV and Bank CMS exports are available on the web app.
          </Text>
          {canApproveAll && (
            <Btn
              label="Approve Entire Batch"
              icon="checkmark-circle"
              color={SUCCESS}
              onPress={handleApproveAll}
              loading={actionLoading}
              style={{ marginTop: 12 }}
            />
          )}
        </View>

        {/* Summary */}
        <View style={s.grid}>
          <SummaryCell label="Total PO Lines" value={`${items.length} Lines`} />
          <SummaryCell label="Total Requested" value={inr(sheetDetail.total_request_amount)} />
          <SummaryCell
            label="Total Deductions"
            value={`-${inr(Number(sheetDetail.total_gst_hold || 0) + Number(sheetDetail.total_tds || 0))}`}
            color={WARN}
          />
          <SummaryCell label="NET PAYABLE DISBURSEMENT" value={inr(sheetDetail.total_payable_amount)} color={SUCCESS} strong />
        </View>

        {actionMsg ? <Banner text={actionMsg.text} kind={actionMsg.error ? 'error' : 'success'} onClose={() => setActionMsg(null)} /> : null}

        <Text style={[s.sectionTitle, { color: p.text }]}>Line Item Breakdown</Text>
        <Text style={[s.tiny, { color: p.muted, marginBottom: 10 }]}>
          Rejecting an item automatically removes it from the Accounts disbursement queue
        </Text>

        {items.map((item) => {
          const isApproved = item.approval_status === 'approved';
          const isRejected = item.approval_status === 'rejected';
          const st = isApproved
            ? { label: 'Approved', color: SUCCESS, icon: 'checkmark' }
            : isRejected
              ? { label: 'Rejected', color: '#EF4444', icon: 'close' }
              : { label: 'Under Review', color: WARN, icon: 'time-outline' };
          const stFg = toneText(st.color, p.isDark);
          return (
            <View
              key={item.id}
              style={[
                s.card,
                {
                  backgroundColor: isApproved ? SUCCESS + '0D' : isRejected ? '#EF4444' + '0D' : p.card,
                  borderColor: p.border,
                  opacity: isRejected ? 0.7 : 1,
                },
              ]}
            >
              <View style={s.rowBetween}>
                <View style={[s.badge, { backgroundColor: st.color + '1A', borderColor: st.color + '55', flexDirection: 'row', gap: 3 }]}>
                  <Ionicons name={st.icon} size={11} color={stFg} />
                  <Text style={[s.badgeText, { color: stFg }]}>{st.label}</Text>
                </View>
                <View style={[s.tag, { backgroundColor: p.input }]}>
                  <Text style={[s.tagText, { color: p.subtext }]}>{item.department || 'Capex'}</Text>
                </View>
              </View>
              <Text style={[s.bold, { color: toneText(primary, p.isDark), marginTop: 8 }]}>{item.po_number}</Text>
              <Text style={[s.small, { fontFamily: 'Urbanist-Bold', color: p.text }]} numberOfLines={1}>
                {item.vendor_name}
              </Text>
              <Text style={[s.tiny, { color: p.muted }]} numberOfLines={1}>
                {item.category || 'General'} · {item.site_name || '—'}
              </Text>

              <View style={[s.amountGrid, { borderColor: p.border }]}>
                <Amt label="PO Total" value={inr(item.total_po_amount)} />
                <Amt label="Request Amt" value={inr(item.request_amount)} />
                <Amt label="GST Hold" value={item.gst_hold ? inr(item.gst_hold) : '—'} />
                <Amt label="TDS" value={item.tds ? inr(item.tds) : '—'} />
              </View>
              <View style={s.rowBetween}>
                <Text style={[s.tiny, { color: p.subtext }]}>Net Payable</Text>
                <Text style={[s.bold, { color: toneText(SUCCESS, p.isDark) }]}>{inr(item.net_payable_amount)}</Text>
              </View>

              <Text style={[s.tiny, { color: p.muted, marginTop: 6 }]} numberOfLines={2}>
                Remarks / UTR:{' '}
                {item.rejection_reason ? (
                  <Text style={{ fontFamily: 'Urbanist-Bold', color: toneText('#EF4444', p.isDark) }}>{item.rejection_reason}</Text>
                ) : (
                  item.remarks || item.utr_no || '—'
                )}
              </Text>

              {item.approval_status === 'pending' ? (
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  <Btn
                    label="Approve"
                    icon="checkmark"
                    color={SUCCESS}
                    outline
                    disabled={actionLoading}
                    onPress={() => handleApproveItem(item.id)}
                    style={{ flex: 1, paddingVertical: 8 }}
                  />
                  <Btn
                    label="Reject"
                    icon="close"
                    color={DANGER}
                    outline
                    disabled={actionLoading}
                    onPress={() => {
                      setRejectingItem(item);
                      setRejectReason('');
                    }}
                    style={{ flex: 1, paddingVertical: 8 }}
                  />
                </View>
              ) : (
                <Text style={[s.tiny, { color: p.muted, marginTop: 8, textAlign: 'right' }]}>Signed off</Text>
              )}
            </View>
          );
        })}

        <Sheet
          visible={!!rejectingItem}
          onClose={() => setRejectingItem(null)}
          title="Reject / Remove PO Line Item"
          footer={
            <>
              <Btn label="Cancel" outline color={p.subtext} onPress={() => setRejectingItem(null)} style={{ flex: 1 }} />
              <Btn label="Confirm Rejection" color={DANGER} onPress={handleRejectItem} loading={actionLoading} style={{ flex: 1 }} />
            </>
          }
        >
          {rejectingItem ? (
            <Text style={[s.small, { color: p.subtext, marginBottom: 12, lineHeight: 18 }]}>
              Are you sure you want to drop <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text }}>{rejectingItem.po_number}</Text> (
              {rejectingItem.vendor_name}) of {inr(rejectingItem.net_payable_amount)}? This will automatically cancel it in
              Accounts.
            </Text>
          ) : null}
          <Field
            label="Reason for Rejection / Deferral"
            value={rejectReason}
            onChangeText={setRejectReason}
            placeholder="e.g., Hold until site inspection / Exceeds monthly cap"
          />
        </Sheet>
      </View>
    );
  }

  // ── VIEW: LIST OF BATCHES ──
  return (
    <View>
      <View style={s.tabRow}>
        <View style={[s.tabBar, { backgroundColor: p.input }]}>
          {TABS.map((t) => {
            const active = activeTab === t.key;
            return (
              <TouchableOpacity
                key={t.key}
                onPress={() => {
                  haptics.select();
                  setActiveTab(t.key);
                }}
                style={[s.tabBtn, active && { backgroundColor: p.card }]}
                activeOpacity={0.85}
              >
                <Text style={[s.tabText, { color: active ? toneText(primary, p.isDark) : p.subtext }]} numberOfLines={1} adjustsFontSizeToFit>
                  {t.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <IconButton icon="refresh" size={18} color={p.subtext} accessibilityLabel="Refresh batches" onPress={fetchSheets} />
      </View>

      {loadingSheets ? (
        <View style={s.center}>
          <ActivityIndicator color={primary} />
          <Text style={[s.small, { color: p.muted, marginTop: 8 }]}>Loading payment sheets...</Text>
        </View>
      ) : sheets.length === 0 ? (
        <View style={[s.card, s.center, { backgroundColor: p.card, borderColor: p.border }]}>
          <Ionicons name="document-text-outline" size={36} color={p.muted} />
          <Text style={[s.bold, { color: p.text, marginTop: 10 }]}>No payment batches in this queue</Text>
          <Text style={[s.small, { color: p.subtext, marginTop: 4, textAlign: 'center' }]}>
            When the Procurement team submits a PO payment sheet, it will appear here for review and approval.
          </Text>
        </View>
      ) : (
        sheets.map((sheet) => (
          <PressableScale
            key={sheet.id}
            onPress={() => setSelectedSheetId(sheet.id)}
            style={[s.card, { backgroundColor: p.card, borderColor: p.border }]}
            accessibilityRole="button"
            accessibilityLabel={`Open ${sheet.title}`}
          >
            <View style={[s.rowBetween, { alignItems: 'flex-start' }]}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[s.mono, { color: toneText(primary, p.isDark) }]}>{sheet.batch_number}</Text>
                <Text style={[s.bold, { color: p.text, fontSize: 14 }]} numberOfLines={1}>
                  {sheet.title}
                </Text>
              </View>
              <Badge status={sheet.status} />
            </View>
            <View style={[s.listStats, { borderColor: p.border }]}>
              <View style={{ flex: 1 }}>
                <Text style={[s.tiny, { color: p.muted }]}>Total POs</Text>
                <Text style={[s.bold, { color: p.text }]}>{sheet.total_pos} Lines</Text>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[s.tiny, { color: p.muted }]}>Net Disbursement</Text>
                <Text style={[s.bold, { fontFamily: 'Urbanist-Bold', color: toneText(SUCCESS, p.isDark) }]}>{inr(sheet.total_payable_amount)}</Text>
              </View>
            </View>
            <View style={s.rowBetween}>
              <Text style={[s.tiny, { color: p.muted }]}>By {sheet.creator?.full_name || 'Procurement'}</Text>
              <Text style={[s.tiny, { color: p.muted }]}>{dateIn(sheet.created_at)}</Text>
            </View>
          </PressableScale>
        ))
      )}
    </View>
  );
}

function SummaryCell({ label, value, color, strong }: { label: string; value: string; color?: string; strong?: boolean }) {
  const p = usePalette();
  return (
    <View
      style={[
        s.summaryCell,
        { backgroundColor: color && strong ? color + '0F' : p.card, borderColor: color && strong ? color + '55' : p.border },
      ]}
    >
      <Text style={[s.tiny, { color: color && strong ? toneText(color, p.isDark) : p.muted, fontWeight: strong ? '800' : '500' }]}>
        {label}
      </Text>
      <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: strong ? 15 : 13, color: color ? toneText(color, p.isDark) : p.text, marginTop: 2 }}>
        {value}
      </Text>
    </View>
  );
}

function Amt({ label, value }: { label: string; value: string }) {
  const p = usePalette();
  return (
    <View style={{ width: '50%', paddingVertical: 3 }}>
      <Text style={[s.tiny, { color: p.muted }]}>{label}</Text>
      <Text style={[s.small, { fontFamily: 'Urbanist-Bold', color: p.text }]}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 14, marginBottom: 10 },
  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: 40 },
  title: { fontFamily: 'Urbanist-Bold', fontSize: 16 },
  badge: { alignSelf: 'flex-start', alignItems: 'center', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1 },
  badgeText: { fontFamily: 'Urbanist-Bold', fontSize: 10 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' },
  summaryCell: { width: '48.5%', borderWidth: 1, borderRadius: 12, padding: 11, marginBottom: 10 },
  sectionTitle: { fontFamily: 'Urbanist-Bold', fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 4 },
  rowBetween: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  tag: { paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 },
  tagText: { fontFamily: 'Urbanist-Bold', fontSize: 10 },
  amountGrid: { flexDirection: 'row', flexWrap: 'wrap', borderTopWidth: 1, borderBottomWidth: 1, paddingVertical: 6, marginVertical: 8 },
  tabRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12 },
  tabBar: { flex: 1, flexDirection: 'row', borderRadius: 12, padding: 3 },
  tabBtn: { flex: 1, alignItems: 'center', paddingVertical: 8, paddingHorizontal: 4, borderRadius: 9 },
  tabText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  mono: { fontSize: 11, fontWeight: '800', fontFamily: Platform.OS === 'ios' ? 'Menlo' : 'monospace' },
  listStats: { flexDirection: 'row', borderTopWidth: 1, borderBottomWidth: 1, paddingVertical: 8, marginVertical: 10 },
  bold: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  tiny: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
});
