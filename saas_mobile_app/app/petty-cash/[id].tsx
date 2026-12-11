/**
 * Petty cash request — Figma 07 Petty cash / 02 "Request receipt and progress" + 05 "Approved toast" (light Ops
 * design), replacing the old detail screen for every role. Logic is the web port of saas_one
 * components/pettyCash/WorkflowRequestDetail.tsx; the server (pc_* RPCs, mobile server lib/pettyCash/access.ts)
 * decides every rule, the app only decides which buttons to offer.
 *
 * Actions (same gates as web; flag / field used):
 *   allocate / approve   assigned allocator / approver of a v2 request, not the requester
 *                        (r.assigned_allocator_id / r.assigned_approver_id === context.user_id). Allocation ≤ requested,
 *                        optional remark; the approver approves the ALLOCATED amount and cannot change it.
 *   send_back / reject   same people, reason required
 *   pay                  context.caps.canDisburse (role accounts only), not the requester, status approved —
 *                        mode, reference, date (not future), optional proof; this credits the wallet
 *   close                accounts, status settlement_submitted (accept / reject each expense first)
 *   return               accounts, paid / settlement_submitted with balance (v2) or unaccounted (v1) > 0
 *   resubmit / submit    requester, sent_back / draft (submit also offers Save draft → save_draft)
 *   settle               requester, paid / settlement_submitted, wallet credit present, no pending cancel,
 *                        zero balance (v2) — v1 settles with bills
 *   cancel               requester before payment; or v2 paid with nothing spent (accounts then confirms the cash)
 *   reassign             context.caps.canManageRouting, submitted / pending_approval / sent_back
 *   add expense          requester, v2, paid / settlement_submitted, no pending cancel, cash left
 * Historical reimbursements show no actions. Every PATCH sends `expected_version: request.version`.
 *
 * Figma → real data swaps: PC-0418 → web PC-2026-00418; the stepper follows the real lifecycle
 * (Draft → Pending allocation → Pending approval → Approved → Paid → Settlement submitted → Closed) with the
 * Sent back / Rejected / Cancelled branches; "Cash allocated by Rahul M." → "Allocated ₹X by <allocator>", and the
 * Paid step reads "Cash received · paid by <accounts user>" (only payment credits the wallet). Figma 05 wrongly
 * keeps "Approve allocation" after approving; here the approver has no further action once approved, so the bar
 * disappears and only the toast confirms.
 */
import React, { useCallback, useMemo, useState } from 'react';
import { OpsSkeleton, OpsState, stateKind } from '@/components/ops/States';
import { View, Text, StyleSheet, Alert, Pressable, ScrollView, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import AppSheet from '@/components/ui/AppSheet';
import DropdownPicker from '@/components/ui/DropdownPicker';
import ThemedRefreshControl from '@/components/ui/ThemedRefreshControl';
import { ErrorState, EmptyState } from '@/components/ui/StateViews';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { OBar } from '@/components/ops/primitives';
import { OpsSheet } from '@/components/ops/Sheets';
import PcPage, { PcBottomBar, PcBarButton, PcToast } from '@/components/petty-cash/PcPage';
import { ChipRow, PcButton, PcCard, PcField, PcKicker, PcLabel, PcNotice, StatusPill } from '@/components/petty-cash/PcBits';
import ProofPicker from '@/components/petty-cash/ProofPicker';
import ExpenseCard from '@/components/petty-cash/ExpenseCard';
import { useReasonPrompt } from '@/components/petty-cash/ReasonSheet';
import { PC_KEYS, openPettyCashDocument, usePettyCashContext } from '@/components/petty-cash/usePettyCash';
import {
  pettyCashService,
  formatINR,
  pettyCashDate,
  pettyCashToday,
  PC_PAYMENT_MODES,
  PC_STATUS_META,
  type PettyCashActivity,
  type PettyCashAssignment,
  type PettyCashExpense,
  type PettyCashUpload,
} from '@/services/pettyCashService';

type ActionDef = { key: string; label: string; primary?: boolean; danger?: boolean };
type Step = { key: string; title: string; sub?: string; state: 'done' | 'current' | 'todo' | 'sent_back' | 'rejected' | 'cancelled' };

const ORDER = ['draft', 'submitted', 'pending_approval', 'approved', 'paid', 'settlement_submitted', 'closed'];
const STEP_TITLE: Record<string, string> = {
  draft: 'Draft',
  submitted: 'Pending allocation',
  pending_approval: 'Pending approval',
  approved: 'Approved',
  paid: 'Paid',
  settlement_submitted: 'Settlement submitted',
  closed: 'Closed',
};
const DONE_TEXT: Record<string, string> = {
  allocate: 'Cash allocated',
  approve: 'Allocation approved',
  pay: 'Marked paid',
  send_back: 'Sent back to the requester',
  reject: 'Request rejected',
  close: 'Request closed',
  return: 'Returned cash confirmed',
  resubmit: 'Request resubmitted',
  submit: 'Request submitted',
  save_draft: 'Draft saved',
  settle: 'Settlement submitted',
  cancel: 'Cancel requested',
  reassign: 'Routing reassigned',
};
const MORE_ICON: Record<string, keyof typeof Ionicons.glyphMap> = {
  send_back: 'arrow-undo-outline',
  reject: 'close-circle-outline',
  cancel: 'trash-outline',
  reassign: 'swap-horizontal-outline',
  return: 'cash-outline',
  close: 'checkmark-done-outline',
  settle: 'checkmark-done-outline',
  pay: 'cash-outline',
};

const shortDate = (iso?: string | null) => (iso ? pettyCashDate(iso).replace(/ \d{4}$/, '') : '');
const firstName = (n?: string | null) => (n || '').trim();

export default function PettyCashDetailScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const { id } = useLocalSearchParams<{ id: string }>();
  const requestId = String(id || '');
  const ctxQ = usePettyCashContext();
  const context = ctxQ.data;
  const org = context?.organization_id || '';

  const q = useServerQuery(PC_KEYS.detail(org, requestId), () => pettyCashService.getRequest(requestId, org), {
    enabled: !!org && !!requestId,
    staleTime: 10 * 1000,
  });
  const detail = q.data;

  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [action, setAction] = useState('');
  const [proofs, setProofs] = useState<PettyCashUpload[]>([]);
  const [amount, setAmount] = useState('');
  const [purpose, setPurpose] = useState('');
  const [propertyId, setPropertyId] = useState('');
  const [remark, setRemark] = useState('');
  const [paidMode, setPaidMode] = useState(PC_PAYMENT_MODES[0]);
  const [paymentRef, setPaymentRef] = useState('');
  const [paymentDate, setPaymentDate] = useState(pettyCashToday());
  const [billDate, setBillDate] = useState('');
  const [vendor, setVendor] = useState('');
  const [legacyAmounts, setLegacyAmounts] = useState<Record<string, string>>({});
  const [replaces, setReplaces] = useState<Record<string, string>>({});
  const [routing, setRouting] = useState<PettyCashAssignment[] | null>(null);
  const [routingError, setRoutingError] = useState('');
  const [reAllocator, setReAllocator] = useState('');
  const [reApprover, setReApprover] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'Operation' | 'Client'>('all');
  const [showVision, setShowVision] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const clearDone = useCallback(() => setDone(null), []);
  const reason = useReasonPrompt();

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: PC_KEYS.all });
  };
  const { refreshing, onRefresh } = usePullToRefresh(refresh);

  const r = detail?.request;
  const me = context?.user_id;
  const owner = !!r && r.requester_id === me;
  const canAllocate = r?.workflow_version === 2 && r.status === 'submitted' && r.assigned_allocator_id === me && !owner;
  const canApprove = r?.workflow_version === 2 && r.status === 'pending_approval' && r.assigned_approver_id === me && !owner;
  const finance = !!context?.caps.canDisburse && !!r && !owner;
  const funded = !!r && ['paid', 'settlement_submitted', 'closed'].includes(r.status);
  const missingCredit = !!(r?.workflow_version === 2 && funded && Number(r.paid_amount) > 0 && detail?.wallet && detail.wallet.received === 0);
  const cancelPending = !!(r?.cancel_requested_at && r.status === 'paid');
  const nothingSpent = !(detail?.expenses || []).some((e) => e.review_status !== 'withdrawn');

  const actions: ActionDef[] = [];
  if (r && context) {
    if (canAllocate) actions.push({ key: 'allocate', label: 'Allocate cash', primary: true });
    if (canApprove) actions.push({ key: 'approve', label: 'Approve allocation', primary: true });
    if (canAllocate || canApprove) actions.push({ key: 'send_back', label: 'Send back' }, { key: 'reject', label: 'Reject', danger: true });
    if (finance && r.status === 'approved') actions.push({ key: 'pay', label: 'Mark paid', primary: true });
    if (finance && r.status === 'settlement_submitted') actions.push({ key: 'close', label: 'Review and close', primary: true });
    if (
      finance &&
      ['paid', 'settlement_submitted'].includes(r.status) &&
      (r.workflow_version === 2 ? detail?.balance || 0 : detail?.reconciliation?.unaccounted || 0) > 0
    ) {
      actions.push({ key: 'return', label: 'Confirm returned cash' });
    }
    if (owner && r.status === 'sent_back') actions.push({ key: 'resubmit', label: 'Correct and resubmit', primary: true });
    if (owner && r.status === 'draft') actions.push({ key: 'submit', label: 'Edit or submit draft', primary: true });
    if (owner && !missingCredit && !cancelPending && ['paid', 'settlement_submitted'].includes(r.status) && (!detail?.balance || r.workflow_version === 1)) {
      actions.push({ key: 'settle', label: 'Submit settlement', primary: true });
    }
    if (owner && ['draft', 'submitted', 'pending_approval', 'sent_back', 'approved'].includes(r.status)) {
      actions.push({ key: 'cancel', label: 'Cancel request', danger: true });
    }
    if (owner && r.workflow_version === 2 && r.status === 'paid' && !cancelPending && !missingCredit && nothingSpent) {
      actions.push({ key: 'cancel', label: 'Cancel request (return cash)', danger: true });
    }
    if (context.caps.canManageRouting && ['submitted', 'pending_approval', 'sent_back'].includes(r.status)) {
      actions.push({ key: 'reassign', label: 'Reassign routing' });
    }
    if (r.request_type === 'reimbursement') actions.length = 0;
  }

  const requestedAmt = r ? Number(r.amount_requested) : 0;
  const paidAmt = r ? Number(r.paid_amount || detail?.wallet?.received || 0) : 0;
  const currentBalance = detail?.balance ?? paidAmt - Number(r?.actual_spent || 0);
  const spentAmt = detail?.wallet?.spent ?? Number(r?.actual_spent || 0);
  const percentSpent = paidAmt > 0 ? Math.min(100, Math.round((spentAmt / paidAmt) * 100)) : 0;
  const status = r?.status || 'draft';
  const canRecordExpense = owner && r?.workflow_version === 2 && ['paid', 'settlement_submitted'].includes(status) && !cancelPending;

  const visionScans = useMemo(() => (detail?.activity || []).filter((a) => a.action === 'vision_ocr_scan'), [detail?.activity]);
  const visionUsage = useMemo(() => {
    if (!visionScans.length) return null;
    const sum = (k: string) => visionScans.reduce((s, a) => s + Number(a.metadata?.[k] || 0), 0);
    const totalTokens = sum('total_tokens');
    return {
      count: visionScans.length,
      totalTokens,
      promptTokens: sum('prompt_tokens'),
      completionTokens: sum('completion_tokens'),
      model: visionScans[0]?.metadata?.model || 'glm-5.3-flash',
      costInr: (totalTokens / 1000) * 0.04,
    };
  }, [visionScans]);

  /** Latest activity of one kind (activity comes oldest → newest or newest → oldest; pick by time). */
  const lastOf = useCallback(
    (...kinds: string[]): PettyCashActivity | undefined =>
      (detail?.activity || [])
        .filter((a) => kinds.includes(a.action))
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))[0],
    [detail?.activity]
  );

  /** Vertical stepper (Figma 02) following the real lifecycle and its branches. */
  const steps: Step[] = useMemo(() => {
    if (!r) return [];
    const allocAct = lastOf('allocate');
    const approveAct = lastOf('approve');
    const payAct = lastOf('pay');
    const settleAct = lastOf('settle');
    const closeAct = lastOf('close');
    const branchKind = ['sent_back', 'rejected', 'cancelled'].includes(status) ? status : '';
    let reached = ORDER.indexOf(status);
    let branchAct: PettyCashActivity | undefined;
    if (branchKind) {
      branchAct = lastOf(branchKind === 'sent_back' ? 'send_back' : branchKind === 'rejected' ? 'reject' : 'cancel');
      const from = branchAct?.from_status && ORDER.includes(branchAct.from_status) ? branchAct.from_status : '';
      reached = from ? ORDER.indexOf(from) : r.allocated_amount ? 2 : branchKind === 'cancelled' ? 0 : 1;
    }
    if (status === 'closed') reached = ORDER.length; // everything done
    const allocatorName = r.assigned_allocator?.full_name || r.assigned_allocator?.email || 'the allocator';
    const approverName = r.assigned_approver?.full_name || r.assigned_approver?.email || 'the approver';
    const subFor = (key: string, state: Step['state']): string | undefined => {
      switch (key) {
        case 'draft':
          return status === 'draft' ? `Saved ${shortDate(r.created_at)} · not submitted` : `Raised ${shortDate(r.created_at)}`;
        case 'submitted':
          if (state === 'done')
            return `Allocated ${formatINR(r.allocated_amount)} of ${formatINR(r.amount_requested)}${allocAct?.actor?.full_name ? ` by ${firstName(allocAct.actor.full_name)}` : ''}`;
          if (state === 'current') return r.assigned_allocator_id === me ? 'Waiting for you' : `With ${allocatorName}`;
          return undefined;
        case 'pending_approval':
          if (state === 'done') return `Approved ${formatINR(r.approved_amount || r.allocated_amount)}${approveAct?.actor?.full_name ? ` by ${firstName(approveAct.actor.full_name)}` : ''}`;
          if (state === 'current') return r.assigned_approver_id === me ? 'Waiting for you' : `With ${approverName}`;
          return undefined;
        case 'approved':
          if (state === 'done') return `Sanctioned ${formatINR(r.approved_amount || r.allocated_amount)}${r.approved_at ? ` · ${shortDate(r.approved_at)}` : ''}`;
          if (state === 'current') return context?.caps.canDisburse && !owner ? 'Ready for you to pay' : 'Waiting for accounts to pay';
          return undefined;
        case 'paid':
          if (state === 'done' || state === 'current')
            return `Cash received · paid by ${payAct?.actor?.full_name || 'accounts'}${r.paid_mode ? ` · ${r.paid_mode}` : ''}${r.payment_date || r.paid_at ? ` · ${shortDate(r.payment_date || r.paid_at)}` : ''}${
              state === 'current' && currentBalance > 0 ? ` · ${formatINR(currentBalance)} left to spend` : ''
            }`;
          return undefined;
        case 'settlement_submitted':
          if (state === 'done') return `Submitted ${shortDate(settleAct?.created_at || r.settled_at)}`;
          if (state === 'current') return 'Accounts is reviewing the bills';
          return undefined;
        case 'closed':
          if (state === 'done') return `Closed${closeAct?.actor?.full_name ? ` by ${firstName(closeAct.actor.full_name)}` : ''}${r.closed_at ? ` · ${shortDate(r.closed_at)}` : ''}`;
          return undefined;
      }
      return undefined;
    };
    const out: Step[] = [];
    ORDER.forEach((key, i) => {
      if (branchKind && i === reached) {
        const by = branchAct?.actor?.full_name ? ` by ${firstName(branchAct.actor.full_name)}` : '';
        const why = branchAct?.remark || r.approval_remarks || r.cancel_reason || r.remarks;
        out.push({
          key: branchKind,
          title: branchKind === 'sent_back' ? 'Sent back' : branchKind === 'rejected' ? 'Rejected' : 'Cancelled',
          sub: `${STEP_TITLE[key]}${by}${why ? ` · “${why}”` : ''}`,
          state: branchKind as Step['state'],
        });
        if (branchKind !== 'sent_back') return; // the request ends here
      }
      if (branchKind && branchKind !== 'sent_back' && i > reached) return;
      const state: Step['state'] = i < reached ? 'done' : i === reached && !branchKind ? (status === 'closed' ? 'done' : 'current') : 'todo';
      out.push({ key, title: STEP_TITLE[key], sub: subFor(key, state), state });
    });
    return out;
  }, [r, status, lastOf, me, owner, context?.caps.canDisburse, currentBalance]);

  const openAction = (key: string) => {
    if (!r) return;
    setAction(key);
    setProofs([]);
    setRemark('');
    setAmount(key === 'allocate' ? String(r.amount_requested ?? '') : key === 'return' ? String((r.workflow_version === 2 ? detail?.balance : detail?.reconciliation?.unaccounted) ?? '') : String(r.amount_requested ?? ''));
    setPurpose(r.purpose || '');
    setPropertyId(context?.properties.some((p) => p.id === r.property_id) ? r.property_id : context?.properties.length === 1 ? context.properties[0].id : '');
    setPaidMode(PC_PAYMENT_MODES[0]);
    setPaymentRef('');
    setPaymentDate(pettyCashToday());
    setBillDate('');
    setVendor('');
    setLegacyAmounts({});
    setReplaces({});
    if (key === 'reassign') {
      setRouting(null);
      setRoutingError('');
      pettyCashService
        .getAssignments(org)
        .then((data) => {
          const rows = data.assignments.filter((row) => row.property_id === r.property_id && row.is_primary && row.user_id !== r.requester_id);
          setRouting(rows);
          setReAllocator(rows.find((row) => row.kind === 'allocator')?.user_id || '');
          setReApprover(rows.find((row) => row.kind === 'approver')?.user_id || '');
        })
        .catch((e) => {
          setRouting([]);
          setRoutingError(friendlyError(e, 'Could not load routing'));
        });
    }
  };

  const remarkRequired = ['send_back', 'reject', 'return'].includes(action) || (action === 'cancel' && r?.status === 'paid');
  const amountMax =
    action === 'allocate'
      ? Number(r?.amount_requested)
      : action === 'return'
        ? Number(r?.workflow_version === 2 ? detail?.balance : detail?.reconciliation?.unaccounted)
        : undefined;
  const legacySettle = action === 'settle' && r?.workflow_version === 1;
  const amountNeeded = ['allocate', 'return', 'resubmit', 'submit'].includes(action);
  const formValid =
    (!remarkRequired || remark.trim().length > 0) &&
    (!amountNeeded || (Number(amount) >= 0.01 && (amountMax === undefined || Number(amount) <= amountMax))) &&
    (!['resubmit', 'submit'].includes(action) || (purpose.trim().length > 0 && (context?.properties.length === 1 || !!propertyId))) &&
    (action !== 'pay' || (/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) && paymentDate <= pettyCashToday())) &&
    (action !== 'reassign' || (!!reAllocator && !!reApprover)) &&
    (!legacySettle || !proofs.length || (!!billDate && !!vendor.trim() && proofs.every((p) => Number(legacyAmounts[p.upload_id]) >= 0.01)));

  const submitAction = async (draft = false) => {
    if (!r || !context) return;
    setBusy(true);
    const body: Record<string, unknown> = { remark: remark.trim(), documents: proofs };
    const finalAction = action === 'submit' && draft ? 'save_draft' : action;
    if (action === 'allocate') body.allocated_amount = amount;
    if (action === 'pay') {
      body.paid_mode = paidMode;
      body.payment_ref = paymentRef;
      body.payment_date = paymentDate;
    }
    if (action === 'return') body.amount_returned = amount;
    if (action === 'resubmit' || action === 'submit') {
      body.amount_requested = amount;
      body.purpose = purpose;
      body.property_id = propertyId || context.properties[0]?.id;
    }
    if (action === 'reassign') {
      body.reassign_allocator_id = reAllocator;
      body.reassign_approver_id = reApprover;
    }
    if (legacySettle) {
      body.documents = proofs.map((p) => ({
        ...p,
        amount: legacyAmounts[p.upload_id],
        bill_date: billDate,
        vendor,
        replaces_document_id: replaces[p.upload_id] || undefined,
      }));
    }
    const money =
      finalAction === 'allocate' || finalAction === 'return'
        ? Number(amount)
        : finalAction === 'approve'
          ? Number(r.allocated_amount || r.amount_requested)
          : finalAction === 'pay'
            ? Number(r.approved_amount || r.allocated_amount || 0)
            : 0;
    try {
      await pettyCashService.applyAction(r, finalAction, body);
      setDone(`${DONE_TEXT[finalAction] || `${r.request_no} updated`}${money > 0 ? ` · ${formatINR(money)}` : ''}`);
      setAction('');
      setProofs([]);
      await refresh();
    } catch (e) {
      toast.error(friendlyError(e, 'Action failed'));
      await refresh();
    } finally {
      setBusy(false);
    }
  };

  const withdrawExpense = (entry: PettyCashExpense) =>
    reason.ask(
      {
        title: `Withdraw ${formatINR(entry.amount)} expense`,
        subtitle: `"${entry.description || entry.vendor}" — its amount goes back to the wallet and must be returned to accounts.`,
        label: 'Reason',
        confirmLabel: 'Withdraw',
        danger: true,
      },
      async (text) => {
        setBusy(true);
        try {
          await pettyCashService.updateExpense(entry.id, { organization_id: org, action: 'withdraw', remark: text });
          setDone('Expense withdrawn');
          await refresh();
        } catch (e) {
          toast.error(friendlyError(e, 'Withdraw failed'));
        } finally {
          setBusy(false);
        }
      }
    );

  const reviewExpense = async (expenseId: string, reviewStatus: 'accepted' | 'rejected', text?: string) => {
    setBusy(true);
    try {
      await pettyCashService.updateExpense(expenseId, { organization_id: org, review_status: reviewStatus, ...(text ? { remark: text } : {}) });
      setDone(reviewStatus === 'accepted' ? 'Expense accepted' : 'Expense rejected');
      await refresh();
    } catch (e) {
      toast.error(friendlyError(e, 'Review failed'));
    } finally {
      setBusy(false);
    }
  };

  const goRecordExpense = (correctionId?: string) =>
    router.push({ pathname: '/petty-cash/record-expense', params: { requestId, ...(correctionId ? { correctionId } : {}) } } as any);

  // ---------------------------------------------------------------- render
  if (!context || !detail || !r) {
    const loading = (ctxQ.isLoading && !context) || (q.isLoading && !detail);
    return (
      <PcPage kicker="Petty cash" title="Request">
        {loading ? (
          <OpsSkeleton variant="detail" style={{ marginTop: 8 }} />
        ) : (
          <OpsState kind={stateKind(q.error || ctxQ.error)} onRetry={() => (context ? q.refetch() : ctxQ.refetch())} />
        )}
      </PcPage>
    );
  }

  const reqExpenses = detail.expenses || [];
  const opTotal = reqExpenses.filter((e) => (e.spend_mode || 'Operation') === 'Operation').reduce((s, e) => s + Number(e.amount || 0), 0);
  const clientTotal = reqExpenses.filter((e) => e.spend_mode === 'Client').reduce((s, e) => s + Number(e.amount || 0), 0);
  const filteredExpenses = reqExpenses
    .filter((e) => modeFilter === 'all' || (e.spend_mode || 'Operation') === modeFilter)
    .map((e) => ({
      ...e,
      documents:
        e.documents && e.documents.length
          ? e.documents
          : (detail.documents || []).filter((d) => d.expense_id === e.id).map((d) => ({ id: d.id, file_name: d.file_name || 'Bill', file_type: d.file_type, superseded_by: d.superseded_by })),
    }));
  const standaloneDocs = (detail.documents || []).filter((d) => !d.expense_id);
  const activity = detail.activity.filter((a) => a.action !== 'vision_ocr_scan' || context.caps.isAdmin);
  const actionLabel = actions.find((a) => a.key === action)?.label || action;
  const rejectedBills = detail.documents.filter((d) => d.stage === 'settlement' && d.review_status === 'rejected' && !d.superseded_by);
  const allocRemark = lastOf('allocate')?.remark;

  // Bottom bar: navy primary + grey send back (Figma 02); everything else in the "…" sheet.
  const addExpenseOk = canRecordExpense && !missingCredit && currentBalance > 0;
  // Accounts collecting unspent cash has no other primary step, so "Confirm returned cash" takes the bar.
  const primary = addExpenseOk ? null : actions.find((a) => a.primary) || actions.find((a) => a.key === 'return');
  const ghost = actions.find((a) => a.key === 'send_back');
  const moreList = actions.filter((a) => !(primary && a.key === primary.key && a.label === primary.label) && !(ghost && a.key === ghost.key));
  const hasBar = !!(primary || ghost || addExpenseOk);
  const statusLabel = r.workflow_version === 1 && r.status === 'submitted' ? 'Needs routing reassignment' : PC_STATUS_META[r.status]?.label || r.status;

  const detailRows: { label: string; value: string; onPress?: () => void; tone?: string }[] = [
    { label: 'Requested', value: formatINR(requestedAmt) },
    ...(r.allocated_amount
      ? [{ label: 'Allocated', value: `${formatINR(r.allocated_amount)}${Number(r.allocated_amount) < requestedAmt ? ` (of ${formatINR(requestedAmt)})` : ''}` }]
      : []),
    ...(allocRemark ? [{ label: 'Allocator remark', value: `“${allocRemark}”` }] : []),
    ...(r.approved_amount ? [{ label: 'Approved', value: formatINR(r.approved_amount) }] : []),
    ...(paidAmt > 0 && funded ? [{ label: 'Paid', value: [formatINR(paidAmt), r.paid_mode, r.payment_ref].filter(Boolean).join(' · ') }] : []),
    { label: 'Property', value: r.property?.name || 'Assigned property' },
    { label: 'Purpose', value: r.purpose || 'No purpose provided' },
    ...(r.department ? [{ label: 'Department', value: r.department }] : []),
    ...(r.category && r.category !== 'Multi-purpose' ? [{ label: 'Category', value: r.category }] : []),
    { label: 'Allocator', value: r.assigned_allocator?.full_name || r.assigned_allocator?.email || 'Not set' },
    { label: 'Approver', value: r.assigned_approver?.full_name || r.assigned_approver?.email || 'Not set' },
    ...(r.recipient_name ? [{ label: 'Cash custodian', value: [r.recipient_name, r.recipient_phone].filter(Boolean).join(' · ') }] : []),
    {
      label: 'Documents',
      value: standaloneDocs.length ? `${standaloneDocs.length} ${standaloneDocs.length === 1 ? 'file' : 'files'} attached` : 'None',
      onPress: standaloneDocs.length === 1 ? () => openPettyCashDocument(org, standaloneDocs[0].id, standaloneDocs[0].file_name) : undefined,
    },
  ];

  return (
    <PcPage
      kicker="Petty cash"
      title="Request"
      right={moreList.length ? { icon: 'ellipsis-horizontal', label: 'More actions', onPress: () => setMoreOpen(true) } : null}
      refreshControl={<ThemedRefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      overlay={<PcToast message={done} onDone={clearDone} />}
      footer={
        hasBar ? (
          <PcBottomBar>
            {ghost ? <PcBarButton tone="ghost" label={ghost.label} disabled={busy} onPress={() => openAction(ghost.key)} /> : null}
            {addExpenseOk ? (
              <PcBarButton label="Add expense" icon="add" flex={1.4} disabled={busy} onPress={() => goRecordExpense()} />
            ) : primary ? (
              <PcBarButton label={primary.label} flex={1.4} disabled={busy} onPress={() => openAction(primary.key)} />
            ) : null}
          </PcBottomBar>
        ) : null
      }
    >
      {/* Receipt (Figma 02) */}
      <View style={s.receipt}>
        <View style={s.receiptTop}>
          <Text style={s.receiptNo} numberOfLines={1}>
            {r.request_no} · {r.request_type === 'reimbursement' ? 'Reimbursement' : 'Request'}
          </Text>
          <StatusPill status={r.status} label={statusLabel} />
        </View>
        <Text style={s.big} adjustsFontSizeToFit numberOfLines={1}>
          {formatINR(r.allocated_amount && status !== 'draft' && status !== 'submitted' ? r.allocated_amount : requestedAmt)}
        </Text>
        <Text style={s.bigSub}>
          {r.allocated_amount && status !== 'draft' && status !== 'submitted' ? `Allocated of ${formatINR(requestedAmt)} requested` : 'Requested'} by{' '}
          {r.requester?.full_name || r.requester?.email || 'requester'} · {shortDate(r.created_at)}
        </Text>
        {r.workflow_version === 1 ? <Text style={s.legacy}>Legacy v1 request</Text> : null}
        <View style={s.tear}>
          <View style={[s.notch, { left: -26 }]} />
          <View style={s.dash} />
          <View style={[s.notch, { right: -26 }]} />
        </View>
        {detailRows.map((row) => (
          <Pressable key={row.label} disabled={!row.onPress} onPress={row.onPress} style={s.kv}>
            <Text style={s.k}>{row.label}</Text>
            <Text style={[s.v, row.onPress && { color: OC.primaryDark }]} numberOfLines={3}>
              {row.value}
            </Text>
          </Pressable>
        ))}
      </View>

      {missingCredit ? (
        <PcNotice tone="error" text="This request is marked Paid, but its wallet credit is missing. Accounts must verify the payment record before you can record spending." />
      ) : null}
      {cancelPending ? (
        <PcNotice
          tone="warning"
          text={`Cancellation pending${r.cancel_reason ? ` (${r.cancel_reason})` : ''}. ${
            owner
              ? `Return ${formatINR(detail.balance || 0)} to accounts. The request is cancelled once accounts confirms the cash.`
              : `Collect ${formatINR(detail.balance || 0)} from the requester and use Confirm returned cash; the request is then cancelled.`
          }`}
        />
      ) : null}

      {/* Cash on this request (paid stages) */}
      {paidAmt > 0 && funded ? (
        <PcCard>
          <PcKicker>Cash on this request</PcKicker>
          <View style={s.cashRow}>
            {(
              [
                ['Paid', paidAmt, OC.text],
                ['Spent', spentAmt, OC.text],
                ['Left', currentBalance, currentBalance > 0 ? OC.successText : OC.text],
              ] as const
            ).map(([label, v, c]) => (
              <View key={label} style={{ flex: 1 }}>
                <Text style={s.cashLabel}>{label}</Text>
                <Text style={[s.cashValue, { color: c }]}>{formatINR(v)}</Text>
              </View>
            ))}
          </View>
          <OBar value={percentSpent} color={OC.primary} style={{ marginTop: 12 }} />
          <Text style={[s.small, { marginTop: 6 }]}>
            {percentSpent}% spent{reqExpenses.length ? ` · Operation ${formatINR(opTotal)} · Client ${formatINR(clientTotal)}` : ''}
          </Text>
        </PcCard>
      ) : null}

      {/* Progress (Figma 02) */}
      <PcCard>
        <PcKicker>Progress</PcKicker>
        {steps.map((st, i) => {
          const last = i === steps.length - 1;
          const doneish = st.state === 'done';
          const branch = st.state === 'sent_back' || st.state === 'rejected' || st.state === 'cancelled';
          const branchColor = st.state === 'rejected' ? OC.error : st.state === 'sent_back' ? OC.warning : OC.textSoft;
          return (
            <View key={`${st.key}-${i}`} style={s.stepRow}>
              <View style={s.rail}>
                {doneish ? (
                  <View style={[s.dot, { backgroundColor: OC.primary, borderColor: OC.primary }]}>
                    <Ionicons name="checkmark" size={14} color="#fff" />
                  </View>
                ) : branch ? (
                  <View style={[s.dot, { backgroundColor: branchColor, borderColor: branchColor }]}>
                    <Ionicons name={st.state === 'sent_back' ? 'arrow-undo' : 'close'} size={13} color="#fff" />
                  </View>
                ) : st.state === 'current' ? (
                  <View style={[s.dot, { borderColor: OC.navy, borderWidth: 4 }]} />
                ) : (
                  <View style={[s.dot, { borderColor: OC.border }]} />
                )}
                {!last ? <View style={[s.line, { backgroundColor: doneish ? OC.primary : OC.border }]} /> : null}
              </View>
              <View style={{ flex: 1, paddingBottom: last ? 0 : 16 }}>
                <Text style={[s.stepTitle, st.state === 'todo' && { color: OC.textSoft }, branch && { color: st.state === 'rejected' ? OC.errorText : st.state === 'sent_back' ? OC.warningText : OC.textMuted }]}>
                  {st.title}
                </Text>
                {st.sub ? <Text style={s.stepSub}>{st.sub}</Text> : null}
              </View>
            </View>
          );
        })}
      </PcCard>

      {/* Vision AI usage (org admins) */}
      {context.caps.isAdmin && visionUsage ? (
        <PcCard>
          <Pressable onPress={() => setShowVision((v) => !v)} style={s.visionHead}>
            <Ionicons name="sparkles" size={16} color={OC.primaryDark} />
            <Text style={[s.small, { flex: 1, color: OC.text }]}>Vision model usage · {visionUsage.model}</Text>
            <Ionicons name={showVision ? 'chevron-up' : 'chevron-down'} size={16} color={OC.textMuted} />
          </Pressable>
          <Text style={s.small}>
            {visionUsage.count} scans · {visionUsage.totalTokens.toLocaleString()} tokens (prompt {visionUsage.promptTokens.toLocaleString()}, completion{' '}
            {visionUsage.completionTokens.toLocaleString()}) · Est. ₹{visionUsage.costInr.toFixed(3)}
          </Text>
          {showVision
            ? visionScans.map((sc, i) => (
                <Text key={sc.id || i} style={s.small}>
                  {sc.metadata?.file_name || 'Receipt image'}
                  {sc.metadata?.extracted_amount ? ` · ₹${sc.metadata.extracted_amount}` : ''} · {sc.metadata?.total_tokens || 0} tokens · {sc.metadata?.confidence || 80}% conf
                </Text>
              ))
            : null}
        </PcCard>
      ) : null}

      {/* Expenses */}
      {funded || reqExpenses.length ? (
        <View style={{ marginBottom: 12 }}>
          <View style={s.secHead}>
            <PcKicker style={{ marginBottom: 0, flex: 1 }}>
              Expenses · {reqExpenses.length}
            </PcKicker>
            {canRecordExpense ? (
              <Pressable onPress={() => goRecordExpense()} disabled={busy || missingCredit || currentBalance <= 0} hitSlop={8}>
                <Text style={[s.link, (missingCredit || currentBalance <= 0) && { color: OC.textSoft }]}>+ Add expense</Text>
              </Pressable>
            ) : null}
          </View>
          {reqExpenses.length ? (
            <View style={{ marginBottom: 10 }}>
              <ChipRow<'all' | 'Operation' | 'Client'> options={['all', 'Operation', 'Client']} labels={{ all: 'All', Operation: 'Operation', Client: 'Client' }} value={modeFilter} onChange={setModeFilter} />
            </View>
          ) : null}
          {!filteredExpenses.length ? (
            <EmptyState compact icon="receipt-outline" title="No expenses recorded" message="Record any amount up to the cash left. Add bills or receipts if available." />
          ) : (
            filteredExpenses.map((e) => (
              <ExpenseCard
                key={e.id}
                expense={e}
                org={org}
                busy={busy}
                onCorrect={owner ? (entry) => goRecordExpense(entry.id) : undefined}
                onWithdraw={(owner || finance) && r.status !== 'closed' ? withdrawExpense : undefined}
                onReview={
                  finance && r.status !== 'closed'
                    ? (expenseId, reviewStatus) => {
                        if (reviewStatus === 'rejected') {
                          reason.ask({ title: 'Reject proof', label: 'Reason for rejecting proof', confirmLabel: 'Reject', danger: true }, (text) =>
                            void reviewExpense(expenseId, 'rejected', text)
                          );
                        } else {
                          void reviewExpense(expenseId, 'accepted');
                        }
                      }
                    : undefined
                }
              />
            ))
          )}
        </View>
      ) : null}

      {standaloneDocs.length ? (
        <PcCard>
          <PcKicker>Documents and payment proofs</PcKicker>
          {standaloneDocs.map((d) => (
            <View key={d.id} style={{ marginBottom: 4 }}>
              <Pressable style={s.docRow} onPress={() => openPettyCashDocument(org, d.id, d.file_name)}>
                <View style={s.docIcon}>
                  <Ionicons name="document-attach-outline" size={18} color={OC.text} />
                </View>
                <Text style={s.docText} numberOfLines={1}>
                  {d.file_name}
                </Text>
                <Text style={s.small}>{d.stage}</Text>
              </Pressable>
              {r.workflow_version === 1 && d.stage === 'settlement' ? (
                <Text style={s.small}>
                  {formatINR(d.amount)} · {d.superseded_by ? 'Superseded' : d.review_status} {d.review_remarks || ''}
                </Text>
              ) : null}
            </View>
          ))}
        </PcCard>
      ) : null}

      {/* Activity timeline */}
      <PcCard>
        <PcKicker>Activity</PcKicker>
        {!activity.length ? <Text style={s.small}>No activity yet.</Text> : null}
        {activity.map((a, idx) => {
          const amt =
            a.action === 'allocate'
              ? a.metadata?.after?.allocated_amount
              : a.action === 'approve'
                ? a.metadata?.after?.approved_amount
                : a.action === 'pay'
                  ? a.metadata?.after?.paid_amount
                  : undefined;
          const lastRow = idx === activity.length - 1;
          return (
            <View key={a.id || idx} style={s.stepRow}>
              <View style={s.rail}>
                <View style={[s.tlDot, { backgroundColor: a.action === 'vision_ocr_scan' ? '#7C3AED' : a.action === 'reject' ? OC.error : a.action === 'send_back' ? OC.warning : OC.primary }]} />
                {!lastRow ? <View style={[s.line, { backgroundColor: OC.hairline }]} /> : null}
              </View>
              <View style={{ flex: 1, paddingBottom: lastRow ? 0 : 14 }}>
                <Text style={s.tlTitle}>
                  {a.action === 'vision_ocr_scan' ? 'Vision AI receipt read' : a.action === 'pay' ? 'Cash received (paid)' : a.action.replace(/_/g, ' ')}
                  {amt != null ? `  ${formatINR(amt)}` : ''}
                  {a.action === 'vision_ocr_scan' ? `  · ${a.metadata?.total_tokens || 0} tokens` : ''}
                </Text>
                <Text style={s.small}>
                  {a.actor?.full_name || 'System'} · {new Date(a.created_at).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}
                </Text>
                {a.remark ? <Text style={[s.small, { color: OC.text }]}>“{a.remark}”</Text> : null}
              </View>
            </View>
          );
        })}
      </PcCard>

      {/* More actions ("…", web gates only) */}
      <OpsSheet visible={moreOpen} onClose={() => setMoreOpen(false)} title="More actions">
        <ScrollView contentContainerStyle={{ gap: 4, paddingBottom: 6 }}>
          {moreList.map((a) => (
            <Pressable
              key={`${a.key}-${a.label}`}
              disabled={busy}
              onPress={() => {
                setMoreOpen(false);
                openAction(a.key);
              }}
              style={s.moreRow}
            >
              <View style={[s.moreIcon, a.danger && { backgroundColor: '#FDECEC' }]}>
                <Ionicons name={MORE_ICON[a.key] || 'ellipsis-horizontal'} size={20} color={a.danger ? OC.errorText : OC.text} />
              </View>
              <Text style={[s.moreText, a.danger && { color: OC.errorText }]}>{a.label}</Text>
              <Ionicons name="chevron-forward" size={18} color={OC.textSoft} />
            </Pressable>
          ))}
        </ScrollView>
      </OpsSheet>

      {/* Action form */}
      <AppSheet
        visible={!!action}
        onClose={() => !busy && !uploading && setAction('')}
        dismissible={!busy && !uploading}
        title={actionLabel}
        subtitle={r.request_no}
        footer={
          <View style={s.footer}>
            <PcButton tone="secondary" label="Back" disabled={busy} onPress={() => setAction('')} style={{ flex: 1 }} />
            {action === 'submit' ? <PcButton tone="secondary" label="Save draft" disabled={busy || uploading} onPress={() => void submitAction(true)} style={{ flex: 1 }} /> : null}
            <PcButton
              tone={['reject', 'cancel'].includes(action) ? 'danger' : 'primary'}
              label={busy ? 'Processing…' : actionLabel}
              busy={busy}
              disabled={busy || uploading || !formValid || (action === 'submit' && !context.wallet.can_request)}
              onPress={() => {
                if (action === 'reject' || action === 'cancel') {
                  Alert.alert(`${actionLabel}?`, r.request_no, [
                    { text: 'Back', style: 'cancel' },
                    { text: actionLabel, style: 'destructive', onPress: () => void submitAction() },
                  ]);
                } else {
                  void submitAction();
                }
              }}
              style={{ flex: 1.4 }}
            />
          </View>
        }
      >
        {action === 'allocate' ? (
          <PcNotice text={`Requested ${formatINR(requestedAmt)} by ${r.requester?.full_name || 'the requester'}. You can allocate up to that amount; allocation moves no money — the wallet is credited only when accounts pays.`} />
        ) : null}
        {amountNeeded ? (
          <PcField label="Amount (₹)" required value={amount} onChangeText={setAmount} keyboardType="decimal-pad" hint={amountMax !== undefined ? `Up to ${formatINR(amountMax)}` : undefined} />
        ) : null}
        {action === 'resubmit' || action === 'submit' ? (
          <>
            <PcField label="Purpose" required value={purpose} onChangeText={setPurpose} multiline maxLength={2000} />
            {context.properties.length === 1 ? (
              <Text style={[s.small, { marginBottom: 12 }]}>
                Property: <Text style={{ color: OC.text }}>{context.properties[0].name}</Text>
              </Text>
            ) : (
              <View style={{ marginBottom: 12 }}>
                <PcLabel required>Property</PcLabel>
                <DropdownPicker value={propertyId} options={context.properties.map((p) => ({ id: p.id, name: p.name }))} onSelect={setPropertyId} placeholder="Select assigned property" modalTitle="Property" />
              </View>
            )}
            <ProofPicker org={org} value={proofs} onChange={setProofs} disabled={busy} onBusyChange={setUploading} />
            {action === 'submit' && context.wallet.blocker ? <PcNotice tone="warning" text={`Submission unavailable: ${context.wallet.blocker}. You can save a draft.`} /> : null}
          </>
        ) : null}
        {action === 'reassign' ? (
          routing === null ? (
            <Text style={s.small}>Loading configured actors…</Text>
          ) : (
            <>
              <Text style={[s.small, { marginBottom: 10 }]}>Assign the configured allocator and approver. This restarts allocation and keeps earlier decisions in the timeline.</Text>
              {routingError ? <PcNotice tone="error" text={routingError} /> : null}
              <PcLabel required>Assigned allocator</PcLabel>
              <DropdownPicker
                value={reAllocator}
                options={routing.filter((x) => x.kind === 'allocator').map((x) => ({ id: x.user_id, name: x.user?.full_name || x.user?.email || x.user_id }))}
                onSelect={setReAllocator}
                placeholder="Select configured allocator"
                modalTitle="Allocator"
              />
              <View style={{ height: 12 }} />
              <PcLabel required>Assigned approver</PcLabel>
              <DropdownPicker
                value={reApprover}
                options={routing.filter((x) => x.kind === 'approver').map((x) => ({ id: x.user_id, name: x.user?.full_name || x.user?.email || x.user_id }))}
                onSelect={setReApprover}
                placeholder="Select configured approver"
                modalTitle="Approver"
              />
              <View style={{ height: 12 }} />
            </>
          )
        ) : null}
        {action === 'approve' ? (
          <PcNotice
            text={`Approve the allocated ${formatINR(r.workflow_version === 2 ? r.allocated_amount : r.amount_requested)} (requested ${formatINR(requestedAmt)}). The amount cannot be changed here — use Send back to ask the allocator to change it.`}
          />
        ) : null}
        {action === 'pay' ? (
          <>
            <PcNotice text={`Confirm that ${formatINR(r.approved_amount)} has already been paid to ${r.requester?.full_name || 'the requester'}. This credits their petty cash wallet.`} />
            <PcField label="Payment date" required value={paymentDate} onChangeText={setPaymentDate} date={{ max: pettyCashToday() }} />
            <PcLabel>Payment mode</PcLabel>
            <ChipRow options={PC_PAYMENT_MODES} value={paidMode} onChange={setPaidMode} />
            <View style={{ height: 12 }} />
            <PcField
              label="Payment reference / UTR"
              value={paymentRef}
              onChangeText={setPaymentRef}
              placeholder="e.g. UPI ref / cheque no / voucher ID"
            />
            <ProofPicker org={org} value={proofs} onChange={setProofs} disabled={busy} onBusyChange={setUploading} label="Payment receipt / proof (optional)" />
          </>
        ) : null}
        {action === 'close' ? (
          <PcNotice text="Accept or reject each expense above before closing. Closing needs every bill reviewed and any cash left confirmed as returned." />
        ) : null}
        {legacySettle ? (
          <>
            <PcField label="Bill date" required={!!proofs.length} value={billDate} onChangeText={setBillDate} date={{ max: pettyCashToday() }} />
            <PcField label="Vendor" required={!!proofs.length} value={vendor} onChangeText={setVendor} />
            <ProofPicker org={org} value={proofs} onChange={setProofs} disabled={busy} onBusyChange={setUploading} />
            {proofs.map((p) => (
              <View key={p.upload_id}>
                <PcField
                  label={`${p.file_name}: bill amount (₹)`}
                  required
                  value={legacyAmounts[p.upload_id] || ''}
                  onChangeText={(v) => setLegacyAmounts((prev) => ({ ...prev, [p.upload_id]: v }))}
                  keyboardType="decimal-pad"
                />
                {rejectedBills.length ? (
                  <View style={{ marginBottom: 12 }}>
                    <PcLabel>Replaces rejected bill (optional)</PcLabel>
                    <DropdownPicker
                      value={replaces[p.upload_id] || ''}
                      options={rejectedBills.map((d) => ({ id: d.id, name: `${d.file_name} — ${formatINR(d.amount)}` }))}
                      onSelect={(v) => setReplaces((prev) => ({ ...prev, [p.upload_id]: v }))}
                      allOptionLabel="New bill"
                      allOptionValue=""
                      modalTitle="Replaces"
                    />
                  </View>
                ) : null}
              </View>
            ))}
          </>
        ) : null}
        <PcField
          label={remarkRequired ? 'Reason' : 'Remarks'}
          required={remarkRequired}
          value={remark}
          onChangeText={setRemark}
          multiline
          maxLength={2000}
          placeholder={remarkRequired ? 'Tell them why' : 'Add any notes or justification…'}
        />
      </AppSheet>
      {reason.sheet}
    </PcPage>
  );
}

const s = StyleSheet.create({
  receipt: { backgroundColor: '#fff', borderRadius: 24, padding: 18, marginBottom: 12, overflow: 'hidden', ...shadowCard },
  receiptTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  receiptNo: { flex: 1, fontFamily: OF.display, fontSize: 12, letterSpacing: 1, color: '#8A9BB0', textTransform: 'uppercase' },
  big: { fontFamily: OF.display, fontSize: 44, lineHeight: 54, color: OC.text, textAlign: 'center', marginTop: 18 },
  bigSub: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted, textAlign: 'center', marginTop: 4 },
  legacy: { fontFamily: OF.display, fontSize: 12, color: OC.warningText, textAlign: 'center', marginTop: 6 },
  tear: { height: 28, justifyContent: 'center', marginVertical: 8 },
  notch: { position: 'absolute', width: 18, height: 18, borderRadius: 9, backgroundColor: OC.bg },
  dash: { borderTopWidth: 2, borderStyle: 'dashed', borderColor: '#DDE4E9', marginHorizontal: 0 },
  kv: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16, paddingVertical: 9 },
  k: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted },
  v: { flex: 1, fontFamily: OF.display, fontSize: 15, color: OC.text, textAlign: 'right' },
  cashRow: { flexDirection: 'row', gap: 8 },
  cashLabel: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  cashValue: { fontFamily: OF.display, fontSize: 17, marginTop: 2 },
  small: { fontFamily: OF.body, fontSize: 13, lineHeight: 17, color: OC.textMuted, marginTop: 2 },
  stepRow: { flexDirection: 'row', gap: 14 },
  rail: { width: 24, alignItems: 'center' },
  dot: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  line: { width: 2, flex: 1, marginTop: 2, borderRadius: 1 },
  stepTitle: { fontFamily: OF.display, fontSize: 16, color: OC.text, lineHeight: 22 },
  stepSub: { fontFamily: OF.body, fontSize: 13, lineHeight: 17, color: OC.textMuted, marginTop: 1 },
  visionHead: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36 },
  secHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 10, paddingHorizontal: 4 },
  link: { fontFamily: OF.display, fontSize: 14, color: OC.primaryDark },
  docRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  docIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: '#F1F4F6', alignItems: 'center', justifyContent: 'center' },
  docText: { flex: 1, fontFamily: OF.display, fontSize: 14, color: OC.primaryDark },
  tlDot: { width: 10, height: 10, borderRadius: 5, marginTop: 6 },
  tlTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text, textTransform: 'capitalize' },
  moreRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10 },
  moreIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: '#F4F7F8', alignItems: 'center', justifyContent: 'center' },
  moreText: { flex: 1, marginLeft: 14, fontFamily: OF.display, fontSize: 15, color: OC.text },
  footer: { flexDirection: 'row', gap: 8 },
});
