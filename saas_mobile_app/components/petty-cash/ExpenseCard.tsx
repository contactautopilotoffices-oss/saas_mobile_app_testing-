/**
 * ExpenseCard — one row of web components/pettyCash/ExpenseTable.tsx as a card.
 * Buttons appear exactly when web shows them:
 *   onReview  (accounts, request not closed, expense not withdrawn) → Accept / Reject proof (or expense / declaration)
 *   onCorrect (requester, review_status 'rejected')                  → Replace proof
 *   onWithdraw(requester or accounts, request not closed, 'rejected')→ Withdraw expense
 * A no-bill expense (no_bill_reason set, web 7789010e) shows a "Chat / Approval Proof" or "No Bill Declared" tag
 * plus its reason, whether or not a chat screenshot is attached.
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import PressableScale from '@/components/ui/PressableScale';
import { PcButton, PcCard } from './PcBits';
import { openPettyCashDocument } from './usePettyCash';
import { formatINR, pettyCashDate, type PettyCashExpense } from '@/services/pettyCashService';

const REVIEW_COLORS: Record<string, string> = {
  accepted: '#22C55E',
  rejected: '#EF4444',
  withdrawn: '#94A3B8',
  pending: '#F59E0B',
  pending_review: '#F59E0B',
};

export default function ExpenseCard({
  expense,
  org,
  showRequest,
  busy,
  onOpen,
  onReview,
  onCorrect,
  onWithdraw,
}: {
  expense: PettyCashExpense;
  org: string;
  showRequest?: boolean;
  busy?: boolean;
  onOpen?: (requestId: string) => void;
  onReview?: (id: string, status: 'accepted' | 'rejected') => void;
  onCorrect?: (expense: PettyCashExpense) => void;
  onWithdraw?: (expense: PettyCashExpense) => void;
}) {
  const { colors } = useTheme();
  const mode = expense.spend_mode || 'Operation';
  const reviewColor = REVIEW_COLORS[expense.review_status] || colors.textSecondary;
  const hasBills = !!expense.documents?.length;
  return (
    <PcCard>
      <View style={styles.top}>
        <View style={{ flex: 1 }}>
          <Text style={[styles.vendor, { color: colors.textPrimary }]}>{expense.vendor}</Text>
          {expense.description ? (
            <Text style={[styles.desc, { color: colors.textSecondary }]} numberOfLines={2}>
              {expense.description}
            </Text>
          ) : null}
          <Text style={[styles.meta, { color: colors.textSecondary }]}>
            {pettyCashDate(expense.expense_date)} • {expense.category}
            {showRequest ? ` • ${expense.request?.request_no || '—'} • ${expense.property?.name || '—'}` : ''}
          </Text>
        </View>
        <Text style={[styles.amount, { color: colors.textPrimary }]}>{formatINR(expense.amount)}</Text>
      </View>
      <View style={styles.badges}>
        <View style={[styles.badge, { backgroundColor: mode === 'Client' ? 'rgba(217,119,6,0.12)' : 'rgba(79,70,229,0.12)' }]}>
          <Text style={[styles.badgeText, { color: mode === 'Client' ? '#D97706' : '#4F46E5' }]}>{mode}</Text>
        </View>
        <View style={[styles.badge, { backgroundColor: colors.background }]}>
          <Text style={[styles.badgeText, { color: colors.textSecondary }]}>
            {expense.payment_mode}
            {expense.payment_ref ? ` • ${expense.payment_ref}` : ''}
          </Text>
        </View>
        <View style={[styles.badge, { backgroundColor: `${reviewColor}22` }]}>
          <Text style={[styles.badgeText, { color: reviewColor }]}>{expense.review_status.replace(/_/g, ' ')}</Text>
        </View>
      </View>
      {expense.review_remarks ? <Text style={[styles.meta, { color: colors.textSecondary }]}>“{expense.review_remarks}”</Text> : null}
      <View style={styles.bills}>
        {expense.no_bill_reason ? (
          <View style={[styles.badge, styles.noBillTag, { backgroundColor: hasBills ? `${colors.warning}1A` : colors.background }]}>
            <Ionicons name="chatbox-ellipses-outline" size={12} color={hasBills ? colors.warning : colors.textSecondary} />
            <Text style={[styles.badgeText, { color: hasBills ? colors.warning : colors.textSecondary, textTransform: 'none' }]}>
              {hasBills ? 'Chat / Approval Proof' : 'No Bill Declared'}
            </Text>
          </View>
        ) : null}
        {hasBills ? (
          expense.documents!.map((bill) => (
            <PressableScale key={bill.id} haptic="select" style={styles.bill} onPress={() => openPettyCashDocument(org, bill.id, bill.file_name)}>
              <Ionicons
                name={expense.no_bill_reason ? 'chatbox-ellipses-outline' : 'document-text-outline'}
                size={15}
                color={expense.no_bill_reason ? colors.warning : colors.primary}
              />
              <Text style={[styles.billText, { color: colors.primary }]} numberOfLines={1}>
                {bill.file_name}
                {bill.superseded_by ? ' (replaced)' : ''}
              </Text>
            </PressableScale>
          ))
        ) : !expense.no_bill_reason ? (
          <Text style={[styles.meta, { color: colors.textTertiary }]}>No bill attached</Text>
        ) : null}
        {expense.no_bill_reason ? (
          <Text style={[styles.meta, { color: colors.textSecondary, fontStyle: 'italic' }]}>Reason: {expense.no_bill_reason}</Text>
        ) : null}
      </View>
      <View style={styles.actions}>
        {onReview && expense.review_status !== 'withdrawn' ? (
          <>
            <PcButton compact icon="checkmark" label={expense.no_bill_reason ? (hasBills ? 'Accept proof' : 'Accept declaration') : hasBills ? 'Accept bill' : 'Accept expense'} disabled={busy} onPress={() => onReview(expense.id, 'accepted')} />
            <PcButton compact tone="danger" icon="close" label={hasBills ? 'Reject proof' : 'Reject expense'} disabled={busy} onPress={() => onReview(expense.id, 'rejected')} />
          </>
        ) : null}
        {onCorrect && expense.review_status === 'rejected' ? (
          <PcButton compact tone="secondary" icon="refresh" label="Replace proof" disabled={busy} onPress={() => onCorrect(expense)} />
        ) : null}
        {onWithdraw && expense.review_status === 'rejected' ? (
          <PcButton compact tone="warning" icon="arrow-undo-outline" label="Withdraw expense" disabled={busy} onPress={() => onWithdraw(expense)} />
        ) : null}
        {onOpen ? (
          <PcButton compact tone="secondary" icon="eye-outline" label="View request" disabled={busy} onPress={() => onOpen(expense.request_id)} />
        ) : null}
      </View>
    </PcCard>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', gap: 10 },
  vendor: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  desc: { fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 2 },
  meta: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 4 },
  amount: { fontFamily: 'Urbanist-Bold', fontSize: 16 },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  badge: { borderRadius: 999, paddingHorizontal: 9, paddingVertical: 3 },
  badgeText: { fontFamily: 'Urbanist-Bold', fontSize: 11, textTransform: 'capitalize' },
  bills: { marginTop: 8, gap: 4 },
  noBillTag: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' },
  bill: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
  billText: { fontFamily: 'Urbanist-Regular', fontSize: 13, flex: 1 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 },
});
