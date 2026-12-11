/**
 * Add / correct an expense — Figma 07 Petty cash / 04 "Add expense (settlement)" (light Ops design), replacing the old
 * form. Logic is the web port of saas_one components/pettyCash/ExpenseForm.tsx.
 *
 * Params: requestId (required), correctionId (optional: replace the proof of a rejected expense).
 * Web rules kept:
 *   - only after the request is paid; amount ≤ cash left on the request (paise-exact)
 *   - bill mandatory above the property's petty_cash_proof_threshold (default ₹500); otherwise a no-bill reason
 *     (≥ 10 chars) when nothing is attached, or the "No bill" mode (web 7789010e) where a chat / WhatsApp approval
 *     screenshot is attached as proof and the reason is kept (has_no_bill: true)
 *   - bill date between the request date and today; description ≥ 3 chars; vendor required
 *   - spend type Operation / Client; web PC categories + custom category
 *   - payment reference required unless Cash (server rule; checked here too); duplicate reference blocked
 *     (Fraud Guard: exact UTR reuse in this request blocks client-side, org-wide duplicates are flagged by the
 *     server OCR / save; same amount/date/vendor only warns)
 *   - Vision AI OCR receipt read prefills amount, vendor, mode, reference, date, category, description
 *   - one idempotency key per form
 * Saves with POST /api/petty-cash/[id]/expenses, or PATCH /expenses/[expenseId] { action: 'correct' }.
 * Figma → real data: "SETTLE PC-0412 · ₹10,000 ALLOCATED" → request number + cash left (money comes from payment,
 * not allocation); categories are web PC categories ("Food & Beverages", not "Food and beverages").
 */
import React, { useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, TextInput, Pressable, ScrollView, ActivityIndicator } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import * as Crypto from 'expo-crypto';
import { useServerQuery } from '@/hooks/useServerQuery';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import { ErrorState } from '@/components/ui/StateViews';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { OpsSheet } from '@/components/ops/Sheets';
import PcPage, { PcBottomBar, PcBarButton } from '@/components/petty-cash/PcPage';
import { ChipRow, PcButton, PcCard, PcFieldGroup, PcInlineField, PcKicker, PcNotice, PcPickRow } from '@/components/petty-cash/PcBits';
import ProofPicker from '@/components/petty-cash/ProofPicker';
import { PC_KEYS, usePettyCashContext } from '@/components/petty-cash/usePettyCash';
import {
  pettyCashService,
  formatINR,
  pettyCashDate,
  pettyCashToday,
  requestDateIst,
  PC_CATEGORIES,
  PC_PAYMENT_MODES,
  type PettyCashExpense,
  type PettyCashOcrData,
  type PettyCashUpload,
} from '@/services/pettyCashService';

// Exact UTR reuse blocks; a same amount/date/vendor match only warns (two auto rides can cost the same). (web)
function findClientDuplicates(
  existingExpenses: PettyCashExpense[] | undefined,
  correction: PettyCashExpense | undefined,
  paymentRef: string,
  paymentMode: string,
  amount: string,
  vendor: string,
  expenseDate: string
): { clientDuplicate: string | null; clientSimilar: string | null } {
  const normRef = paymentRef.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const isNonCash = paymentMode !== 'Cash';
  let similar: string | null = null;
  for (const exp of existingExpenses || []) {
    if (correction && exp.id === correction.id) continue;
    if (exp.review_status === 'rejected' || exp.review_status === 'withdrawn') continue;
    const expNorm = (exp.payment_ref || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    if (isNonCash && exp.payment_mode !== 'Cash' && normRef && expNorm && normRef === expNorm) {
      return { clientDuplicate: `UTR '${paymentRef}' is already claimed in this request for ₹${exp.amount} (${exp.vendor}).`, clientSimilar: null };
    }
    if (!similar && amount && Number(amount) === Number(exp.amount) && expenseDate === exp.expense_date?.slice(0, 10)) {
      const normVendor = vendor.trim().toLowerCase();
      const expVendor = (exp.vendor || '').trim().toLowerCase();
      if (normVendor && expVendor && (normVendor === expVendor || normVendor.includes(expVendor) || expVendor.includes(normVendor))) {
        similar = `An expense of ₹${amount} for '${exp.vendor}' on ${expenseDate} is already recorded in this request. Save only if this is a separate purchase.`;
      }
    }
  }
  return { clientDuplicate: null, clientSimilar: similar };
}

// Web ExpenseForm "Quick reason" chips for the no-bill mode.
const NO_BILL_QUICK_REASONS = [
  { label: 'Auto / Cab', text: 'Auto / cab fare — unmetered driver gives no printed bill' },
  { label: 'Daily wage labour', text: 'Daily wage coolie / loading labor payment' },
  { label: 'Tea and refreshment', text: 'Tea and pantry refreshments from local tea stall' },
  { label: 'Local small vendor', text: 'Emergency local hardware / stationery from unorganized shop' },
];

export default function RecordExpenseScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{ requestId: string; correctionId?: string }>();
  const requestId = String(params.requestId || '');
  const ctxQ = usePettyCashContext();
  const context = ctxQ.data;
  const org = context?.organization_id || '';
  const q = useServerQuery(PC_KEYS.detail(org, requestId), () => pettyCashService.getRequest(requestId, org), {
    enabled: !!org && !!requestId,
  });
  const detail = q.data;
  const correction = params.correctionId ? detail?.expenses.find((e) => e.id === params.correctionId) : undefined;

  if (!context || !detail || (params.correctionId && !correction)) {
    const loading = (ctxQ.isLoading && !context) || (q.isLoading && !detail);
    return (
      <PcPage kicker="Petty cash" title="Add expense" backIcon="close">
        {loading ? (
          <ActivityIndicator color={OC.primary} style={{ marginTop: 60 }} />
        ) : (
          <ErrorState error={q.error || ctxQ.error} fallback="Could not load this request" onRetry={() => q.refetch()} />
        )}
      </PcPage>
    );
  }
  const threshold = context.properties.find((p) => p.id === detail.request.property_id)?.petty_cash_proof_threshold ?? 500;
  return (
    <ExpenseForm
      key={correction?.id || 'new'}
      org={org}
      requestId={requestId}
      requestNo={detail.request.request_no}
      balance={detail.balance}
      correction={correction}
      existingExpenses={detail.expenses}
      proofThreshold={threshold}
      requestDate={requestDateIst(detail.request.created_at)}
      onSaved={async () => {
        await queryClient.invalidateQueries({ queryKey: PC_KEYS.all });
        router.back();
      }}
    />
  );
}

function ExpenseForm({
  org,
  requestId,
  requestNo,
  balance,
  correction,
  existingExpenses,
  proofThreshold,
  requestDate,
  onSaved,
}: {
  org: string;
  requestId: string;
  requestNo: string;
  balance: number;
  correction?: PettyCashExpense;
  existingExpenses?: PettyCashExpense[];
  proofThreshold: number;
  requestDate?: string;
  onSaved: () => void;
}) {
  const [proofs, setProofs] = useState<PettyCashUpload[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState('');
  const [key] = useState(() => Crypto.randomUUID());
  const [amount, setAmount] = useState('');
  const [spendMode, setSpendMode] = useState<'Operation' | 'Client'>(correction?.spend_mode || 'Operation');
  const [selectedCategory, setSelectedCategory] = useState(correction?.category || PC_CATEGORIES[0] || 'Travel');
  const [customCategory, setCustomCategory] = useState('');
  const [vendor, setVendor] = useState(correction?.vendor || '');
  const [expenseDate, setExpenseDate] = useState(correction?.expense_date?.slice(0, 10) || pettyCashToday());
  const [paymentMode, setPaymentMode] = useState(correction?.payment_mode || PC_PAYMENT_MODES[0] || 'Cash');
  const [paymentRef, setPaymentRef] = useState(correction?.payment_ref || '');
  const [description, setDescription] = useState(correction?.description || '');
  const [noBillReason, setNoBillReason] = useState('');
  const [noBillMode, setNoBillMode] = useState(false);
  const [ocrData, setOcrData] = useState<PettyCashOcrData | null>(null);
  const [catOpen, setCatOpen] = useState(false);

  const effectiveThreshold = proofThreshold ?? 500;
  const spendAmount = Number(amount) || 0;
  const requiresProof = !correction && spendAmount > effectiveThreshold;
  const missingProof = requiresProof && proofs.length === 0;
  const isNoBillActive = !correction && !requiresProof && noBillMode;
  const needsNoBillReason = !correction && !requiresProof && (noBillMode || proofs.length === 0);
  const missingNoBillReason = needsNoBillReason && noBillReason.trim().length < 10;
  const billBeforeRequest = !correction && !!requestDate && !!expenseDate && expenseDate < requestDate;
  const badDate = !correction && (!/^\d{4}-\d{2}-\d{2}$/.test(expenseDate) || expenseDate > pettyCashToday());
  const missingRef = !correction && paymentMode !== 'Cash' && !paymentRef.trim();
  const spendCents = Math.round(Number(amount) * 100);
  const validAmount = !!amount && Number.isFinite(spendCents) && Number(amount) === spendCents / 100 && spendCents > 0 && spendCents <= Math.round(balance * 100);
  const overBalance = !!amount && spendCents > Math.round(balance * 100);
  const remaining = (Math.round(balance * 100) - spendCents) / 100;
  const { clientDuplicate, clientSimilar } = useMemo(
    () => findClientDuplicates(existingExpenses, correction, paymentRef, paymentMode, amount, vendor, expenseDate),
    [existingExpenses, correction, paymentRef, paymentMode, amount, vendor, expenseDate]
  );
  const isBlockedDuplicate = Boolean(ocrData?.is_duplicate_ref || clientDuplicate);
  const duplicateMessage = ocrData?.is_duplicate_ref ? ocrData.duplicate_warning : clientDuplicate;
  const similarWarning = !isBlockedDuplicate ? ocrData?.duplicate_warning || clientSimilar : null;

  const handleOcrExtracted = (ocr: PettyCashOcrData) => {
    setOcrData(ocr);
    setError('');
    if (ocr.amount !== null && ocr.amount > 0) setAmount(String(ocr.amount));
    if (ocr.vendor) setVendor(ocr.vendor);
    if (ocr.payment_mode) setPaymentMode(ocr.payment_mode);
    if (ocr.payment_ref) setPaymentRef(ocr.payment_ref);
    if (ocr.date) setExpenseDate(ocr.date);
    if (ocr.category_hint) {
      const matched = PC_CATEGORIES.find((c) => c.toLowerCase() === ocr.category_hint?.toLowerCase());
      if (matched) setSelectedCategory(matched);
    }
    if (ocr.summary) setDescription(ocr.summary);
  };

  const disabled =
    busy ||
    uploading ||
    (!!correction && !proofs.length) ||
    (!correction && !validAmount) ||
    missingProof ||
    missingNoBillReason ||
    billBeforeRequest ||
    badDate ||
    missingRef ||
    description.trim().length < 3 ||
    isBlockedDuplicate ||
    (!correction && !vendor.trim()) ||
    (selectedCategory === 'custom' && !customCategory.trim());

  const save = async () => {
    if (disabled || saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    const custom = customCategory.trim();
    const category =
      (selectedCategory === 'custom' || selectedCategory === 'Other') && custom ? custom : selectedCategory === 'custom' ? 'Other' : selectedCategory || 'General';
    try {
      if (correction) {
        await pettyCashService.updateExpense(correction.id, { organization_id: org, action: 'correct', documents: proofs, remark: description });
        toast.success('Corrected proof submitted');
      } else {
        const isNoBillSubmit = !correction && !requiresProof && (noBillMode || proofs.length === 0);
        const res = await pettyCashService.recordExpense(requestId, {
          organization_id: org,
          amount,
          description,
          category,
          vendor,
          expense_date: expenseDate,
          payment_mode: paymentMode,
          payment_ref: paymentRef,
          spend_mode: spendMode,
          documents: proofs,
          has_no_bill: isNoBillSubmit,
          ...(isNoBillSubmit || noBillReason.trim() ? { no_bill_reason: noBillReason.trim() } : {}),
          idempotency_key: key,
        });
        if (res.warning) toast.warning('Saved with a Fraud Guard note', res.warning);
        else toast.success(`${formatINR(Number(amount))} logged against ${requestNo}`);
      }
      onSaved();
    } catch (e) {
      setError(friendlyError(e, 'Expense failed'));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const ocrMatches = ocrData?.amount !== null && ocrData?.amount !== undefined && Number(amount) === ocrData.amount;
  const categoryLabel = selectedCategory === 'custom' ? 'Other / custom…' : selectedCategory;

  const proofPicker = (label: string, withOcr: boolean) => (
    <ProofPicker
      org={org}
      requestId={requestId}
      value={proofs}
      onChange={(next) => {
        setProofs(next);
        if (next.length === 0) {
          setOcrData(null);
          setError('');
        }
      }}
      disabled={busy}
      onBusyChange={setUploading}
      onOcrExtracted={withOcr ? handleOcrExtracted : undefined}
      label={label}
    />
  );

  return (
    <PcPage
      kicker={`${correction ? 'Correct' : 'Settle'} ${requestNo} · ${formatINR(balance)} left`}
      title={correction ? 'Correct proof' : 'Add expense'}
      backIcon="close"
      footer={
        <PcBottomBar>
          <PcBarButton label={correction ? 'Submit corrected proof' : 'Save expense'} busy={busy} disabled={disabled} onPress={save} />
        </PcBottomBar>
      }
    >
      {correction ? (
        <>
          <PcNotice text={`${formatINR(correction.amount)}: ${correction.description || correction.vendor}. Replacing proof does not deduct cash again.`} />
          <PcCard>{proofPicker('Replacement bills / receipts', false)}</PcCard>
          <PcFieldGroup>
            <PcInlineField label="Correction note" required value={description} onChangeText={setDescription} multiline maxLength={2000} placeholder="What changed" />
          </PcFieldGroup>
        </>
      ) : (
        <>
          {/* Receipt + amount (Figma 04) */}
          <View style={s.topRow}>
            <View style={[s.receiptTile, proofs.length ? null : s.receiptTileEmpty]}>
              <Ionicons name={proofs.length ? 'receipt' : 'scan-outline'} size={40} color={proofs.length ? '#5B4E3A' : OC.textMuted} />
              <Text style={s.receiptTileText}>{proofs.length ? `${proofs.length} attached` : 'No receipt'}</Text>
            </View>
            <View style={s.amountCard}>
              <Text style={s.fieldLabel}>Amount (₹)</Text>
              <View style={s.amountRow}>
                <Text style={[s.amountText, !amount && { color: OC.textSoft }]}>₹</Text>
                <TextInput
                  value={amount}
                  onChangeText={(v) => setAmount(v.replace(/[^0-9.]/g, ''))}
                  keyboardType="decimal-pad"
                  placeholder="0"
                  placeholderTextColor={OC.textSoft}
                  style={s.amountInput}
                  accessibilityLabel="Amount in rupees"
                  maxLength={12}
                />
              </View>
              <Text style={[s.fieldHint, overBalance && { color: OC.errorText }]} numberOfLines={2}>
                {overBalance
                  ? `More than the ${formatINR(balance)} left`
                  : validAmount
                    ? `${formatINR(remaining)} left after this`
                    : ocrData
                      ? 'Read from the receipt · check it'
                      : 'Add a receipt below to fill this in'}
              </Text>
            </View>
          </View>

          {ocrData ? (
            <View style={[s.ocr, { borderColor: ocrData.status === 'FAILED' ? OC.error : ocrMatches ? OC.success : OC.warning }]}>
              <Text style={s.ocrTitle}>
                Vision AI receipt read · {ocrData.confidence}% confidence{ocrData.payment_mode ? ` · ${ocrData.payment_mode}` : ''}
              </Text>
              {ocrData.summary ? <Text style={s.small}>{ocrData.summary}</Text> : null}
              {ocrData.amount !== null ? (
                <View style={s.ocrRow}>
                  <Text style={[s.small, { color: OC.text, flex: 1 }]}>
                    Receipt value ₹{ocrData.amount} · {ocrMatches ? 'matches the amount' : `entered ₹${amount || 0}`}
                  </Text>
                  {!ocrMatches ? <PcButton compact tone="secondary" label={`Use ₹${ocrData.amount}`} onPress={() => setAmount(String(ocrData.amount))} /> : null}
                </View>
              ) : null}
              {ocrData.status === 'FAILED' ? <Text style={[s.small, { color: OC.errorText }]}>This payment screenshot looks FAILED or DECLINED.</Text> : null}
              {ocrData.amount !== null && ocrData.amount > balance ? (
                <Text style={[s.small, { color: OC.errorText }]}>
                  Receipt amount (₹{ocrData.amount}) is more than the cash left (₹{balance}).
                </Text>
              ) : null}
            </View>
          ) : null}

          <PcFieldGroup>
            <PcInlineField
              label="Date"
              required
              value={expenseDate}
              onChangeText={setExpenseDate}
              date={{ min: requestDate ? String(requestDate).slice(0, 10) : undefined, max: pettyCashToday() }}
              error={billBeforeRequest || badDate}
              hint={
                billBeforeRequest
                  ? `Cannot be before the request date (${pettyCashDate(requestDate)})`
                  : badDate
                    ? `Use a date up to today (${pettyCashToday()})`
                    : requestDate
                      ? `Between ${pettyCashDate(requestDate)} and today`
                      : undefined
              }
            />
            <PcInlineField label="Vendor / payee" required value={vendor} onChangeText={setVendor} maxLength={200} placeholder="e.g. Stationery Mart, Uber" />
            <PcPickRow label="Category" value={categoryLabel} onPress={() => setCatOpen(true)} />
            {selectedCategory === 'custom' ? (
              <PcInlineField label="Custom category" required value={customCategory} onChangeText={setCustomCategory} placeholder="Type a category name" />
            ) : null}
          </PcFieldGroup>

          <PcKicker style={s.kick}>Spend type</PcKicker>
          <ChipRow<'Operation' | 'Client'> options={['Operation', 'Client']} labels={{ Operation: 'Operational spend', Client: 'Client spend' }} value={spendMode} onChange={setSpendMode} />

          <PcKicker style={[s.kick, { marginTop: 16 }]}>Payment mode</PcKicker>
          <ChipRow options={PC_PAYMENT_MODES} value={paymentMode} onChange={setPaymentMode} />
          <View style={{ height: 14 }} />

          <PcFieldGroup>
            <PcInlineField
              label={paymentMode === 'Cash' ? 'Payment reference (optional for cash)' : 'Payment reference'}
              required={paymentMode !== 'Cash'}
              value={paymentRef}
              onChangeText={setPaymentRef}
              placeholder="UPI ref / UTR / transaction ID"
              autoCapitalize="characters"
              error={missingRef || !!clientDuplicate}
              hint={missingRef ? `Needed for ${paymentMode} payments` : undefined}
            />
            <PcInlineField label="Description" required value={description} onChangeText={setDescription} multiline maxLength={2000} placeholder="What was bought and why" />
          </PcFieldGroup>

          {/* Bill / proof */}
          {spendAmount > 0 ? (
            <PcNotice
              tone={requiresProof ? 'warning' : 'info'}
              text={
                requiresProof
                  ? `Bill required: amounts above ₹${effectiveThreshold} need a bill or receipt (property rule).`
                  : `No bill needed up to ₹${effectiveThreshold}. If you have no bill, give the reason.`
              }
            />
          ) : null}

          {isNoBillActive ? (
            <View style={s.noBill}>
              <Text style={s.ocrTitle}>No-bill expense</Text>
              <Text style={[s.small, { marginBottom: 10 }]}>
                If the vendor gave no bill, attach a WhatsApp chat approval, supervisor message or photo as proof (optional). A reason is required.
              </Text>
              {proofPicker('Approval screenshot or photo (optional)', false)}
              <PcFieldGroup style={{ marginBottom: 8 }}>
                <PcInlineField
                  label="Reason there is no bill"
                  required
                  value={noBillReason}
                  onChangeText={setNoBillReason}
                  multiline
                  maxLength={500}
                  placeholder="e.g. Auto rickshaw fare, driver gives no receipt"
                  hint={`At least 10 characters (${noBillReason.trim().length}/10)`}
                  error={missingNoBillReason && noBillReason.length > 0}
                />
              </PcFieldGroup>
              <View style={s.quickRow}>
                {NO_BILL_QUICK_REASONS.map((chip) => (
                  <PcButton key={chip.label} compact tone="warning" label={`+ ${chip.label}`} disabled={busy} onPress={() => setNoBillReason(chip.text)} />
                ))}
              </View>
            </View>
          ) : (
            <>
              <PcCard>{proofPicker(requiresProof ? 'Bill / receipt / payment screenshot (required)' : 'Bill / receipt / payment screenshot', true)}</PcCard>
              {needsNoBillReason ? (
                <PcFieldGroup>
                  <PcInlineField
                    label="Reason there is no bill"
                    required
                    value={noBillReason}
                    onChangeText={setNoBillReason}
                    multiline
                    maxLength={500}
                    placeholder="e.g. Auto rickshaw fare, driver gives no receipt"
                    hint={`At least 10 characters (${noBillReason.trim().length}/10)`}
                    error={missingNoBillReason && noBillReason.length > 0}
                  />
                </PcFieldGroup>
              ) : null}
            </>
          )}

          {/* Figma 04: "No bill for this expense?  No-bill expense ›" */}
          {spendAmount > 0 && !requiresProof ? (
            <View style={s.noBillLink}>
              <Text style={s.small}>{isNoBillActive ? 'Have a bill after all?' : 'No bill for this expense?'}</Text>
              <Pressable
                disabled={busy}
                hitSlop={8}
                onPress={() => {
                  if (isNoBillActive) setNoBillMode(false);
                  else {
                    setNoBillMode(true);
                    setOcrData(null);
                  }
                }}
              >
                <Text style={s.link}>{isNoBillActive ? 'Upload a bill ›' : 'No-bill expense ›'}</Text>
              </Pressable>
            </View>
          ) : null}
        </>
      )}

      {similarWarning ? <PcNotice tone="warning" text={`Possible duplicate: ${similarWarning} Accounts will see this note.`} /> : null}
      {isBlockedDuplicate ? (
        <PcNotice tone="error" text={`Duplicate claim blocked. ${duplicateMessage || ''} The same transaction cannot be claimed twice.`} />
      ) : null}
      {missingProof ? <PcNotice tone="error" text={`Attach a bill or receipt before saving (amount is above ₹${effectiveThreshold}).`} /> : null}
      {error ? <PcNotice tone="error" text={error} /> : null}

      <OpsSheet visible={catOpen} onClose={() => setCatOpen(false)} title="Category">
        <ScrollView contentContainerStyle={{ gap: 6, paddingBottom: 8 }}>
          {[...PC_CATEGORIES, 'custom'].map((c) => {
            const on = c === selectedCategory;
            return (
              <Pressable
                key={c}
                onPress={() => {
                  setSelectedCategory(c);
                  setCatOpen(false);
                }}
                style={[s.catRow, on && { borderColor: OC.primary, backgroundColor: '#F4F7F8' }]}
              >
                <Text style={s.catText}>{c === 'custom' ? 'Other / custom…' : c}</Text>
                {on ? <Ionicons name="checkmark-circle" size={20} color={OC.primaryDark} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </OpsSheet>
    </PcPage>
  );
}

const s = StyleSheet.create({
  topRow: { flexDirection: 'row', gap: 12, marginBottom: 14 },
  receiptTile: { width: 104, borderRadius: 20, backgroundColor: '#DCD3C3', alignItems: 'center', justifyContent: 'center', paddingVertical: 14 },
  receiptTileEmpty: { backgroundColor: '#fff', borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#CBD5DC' },
  receiptTileText: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 6 },
  amountCard: { flex: 1, backgroundColor: '#fff', borderRadius: 20, padding: 16, ...shadowCard },
  fieldLabel: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  fieldHint: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, marginTop: 2 },
  amountRow: { flexDirection: 'row', alignItems: 'center', marginTop: 2 },
  amountText: { fontFamily: OF.display, fontSize: 34, lineHeight: 44, color: OC.text },
  amountInput: { flex: 1, fontFamily: OF.display, fontSize: 34, lineHeight: 44, color: OC.text, paddingVertical: 0, paddingHorizontal: 0 },
  ocr: { backgroundColor: '#fff', borderRadius: 18, borderWidth: 1.5, padding: 14, marginBottom: 14 },
  ocrTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  ocrRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  small: { fontFamily: OF.body, fontSize: 13, lineHeight: 17, color: OC.textMuted, marginTop: 3 },
  kick: { marginLeft: 4 },
  noBill: { backgroundColor: '#FEF6E4', borderRadius: 20, padding: 14, marginBottom: 12 },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  noBillLink: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 4, marginBottom: 14 },
  link: { fontFamily: OF.display, fontSize: 14, color: OC.primary },
  catRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff' },
  catText: { fontFamily: OF.display, fontSize: 15, color: OC.text },
});
