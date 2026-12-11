/**
 * Approve / reject from the Ops screens (Figma 02_13, 02_15, 02_20 – 02_22), through the app's existing
 * endpoints so the same rules apply as everywhere else:
 *  - PO:          POST /api/po-approver/decide              (services/poService.decideApproverPo)
 *  - Petty cash:  PATCH /api/petty-cash/[id] approve|reject (services/pettyCashService.applyAction, current version)
 *  - Material:    PATCH /api/procurement/requests/[id]/comparatives { comparative_id, status, approver_comment }
 */
import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet, TextInput, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { decideApproverPo } from '@/services/poService';
import pettyCashService from '@/services/pettyCashService';
import { apiFetch } from '@/utils/api/mobileApi';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/lib/toast';
import { OpsSheet } from './Sheets';
import { OC, OF, formatINR } from './theme';
import type { ApprovalItem } from './detailTypes';
import Tap from '@/components/ui/Tap';

export type Decision = 'approve' | 'reject';

async function decide(orgId: string, item: ApprovalItem, decision: Decision, comment: string) {
  if (item.kind === 'po') {
    const res = await decideApproverPo(orgId, item.id, decision, comment);
    if (res && res.ok === false) throw new Error(res.message || 'Zoho did not accept the decision');
    return;
  }
  if (item.kind === 'petty_cash') {
    const detail = await pettyCashService.getRequest(item.id, item.organizationId ?? orgId);
    await pettyCashService.applyAction(detail.request, decision, comment ? { remark: comment } : {});
    return;
  }
  if (item.kind === 'requisition') {
    // Web: one requisition at a time, PATCH /api/procurement/requisitions/[id]/approve (reject needs a reason).
    await apiFetch(`/api/procurement/requisitions/${item.id}/approve`, {
      method: 'PATCH',
      body: JSON.stringify({ action: decision, remarks: comment || '' }),
    });
    return;
  }
  if (!item.actionId) throw new Error('This request has no comparative to decide yet.');
  await apiFetch(`/api/procurement/requests/${item.id}/comparatives`, {
    method: 'PATCH',
    body: JSON.stringify({ comparative_id: item.actionId, status: decision === 'approve' ? 'approved' : 'rejected', approver_comment: comment || undefined }),
  });
}

/**
 * State + sheet for one approval at a time. `onDone(message)` runs after a successful decision
 * (screens show the green banner and refresh).
 */
export function useApprovalFlow(onDone: (message: string) => void) {
  const router = useRouter();
  const { membership } = useAuth();
  const orgId = membership?.org_id ?? '';
  const [pending, setPending] = useState<{ item: ApprovalItem; decision: Decision } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const start = (item: ApprovalItem, decision: Decision) => {
    // Petty cash allocations need an amount and routing: they are done in the petty cash screen.
    if (item.kind === 'petty_cash' && item.status === 'submitted') {
      router.push(`/petty-cash/${item.id}` as any);
      return;
    }
    setPending({ item, decision });
  };

  const confirm = async (comment: string) => {
    if (!pending) return;
    const { item, decision } = pending;
    // The PO approver endpoint needs a reason of 5+ characters to reject (po-approver/decide).
    const minReason = item.kind === 'po' ? 5 : 1;
    if (decision === 'reject' && comment.trim().length < minReason) {
      toast.warning('Add a reason', item.kind === 'po' ? 'Write at least 5 characters on why you are rejecting it.' : 'Say why you are rejecting it.');
      return;
    }
    setBusyId(item.id);
    try {
      await decide(orgId, item, decision, comment.trim());
      setPending(null);
      const what = item.kind === 'po' ? item.ref : item.kind === 'material' ? item.ref : item.title;
      onDone(
        decision === 'approve'
          ? `${what} approved. ${item.kind === 'po' ? 'Accounts notified.' : 'Requester notified.'}`
          : `${what} rejected.`,
      );
    } catch (e) {
      toast.fromError(e, decision === 'approve' ? 'Could not approve.' : 'Could not reject.');
    } finally {
      setBusyId(null);
    }
  };

  const sheet = (
    <ApproveSheet
      visible={!!pending}
      item={pending?.item ?? null}
      decision={pending?.decision ?? 'approve'}
      busy={!!busyId}
      onCancel={() => setPending(null)}
      onConfirm={confirm}
    />
  );

  return { start, sheet, busyId };
}

/** Figma 02_21 · "Approve PO-1182?" sheet with the key facts and an optional comment. */
function ApproveSheet({
  visible,
  item,
  decision,
  busy,
  onCancel,
  onConfirm,
}: {
  visible: boolean;
  item: ApprovalItem | null;
  decision: Decision;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (comment: string) => void;
}) {
  const [comment, setComment] = useState('');
  if (!item) return null;
  const approve = decision === 'approve';
  const rows: [string, string][] = [
    [item.kind === 'petty_cash' ? 'Requested by' : item.kind === 'requisition' ? 'Sent by' : 'Vendor', item.party ?? '—'],
    ['Property', item.propertyName ?? '—'],
    ['Amount', item.amount != null ? `${formatINR(item.amount, { compact: false })}${item.kind === 'po' ? ' incl. GST' : ''}` : '—'],
  ];
  if (item.meta) rows.push(['Details', item.meta]);
  const close = () => {
    setComment('');
    onCancel();
  };
  return (
    <OpsSheet visible={visible} onClose={close} title={`${approve ? 'Approve' : 'Reject'} ${item.kind === 'petty_cash' ? item.title : item.ref}?`}>
      <View style={s.facts}>
        {rows.map(([k, v], i) => (
          <View key={k} style={[s.fact, i > 0 && s.factSep]}>
            <Text style={s.factKey}>{k}</Text>
            <Text style={s.factVal} numberOfLines={1}>
              {v}
            </Text>
          </View>
        ))}
      </View>
      <Text style={s.label}>{approve ? 'Comment (optional)' : 'Reason'}</Text>
      <TextInput
        value={comment}
        onChangeText={setComment}
        placeholder={approve ? (item.kind === 'po' ? 'Add a note for accounts' : 'Add a note') : 'Why is this rejected?'}
        placeholderTextColor={OC.textSoft}
        style={s.input}
        multiline
      />
      <View style={{ flexDirection: 'row', gap: 12, marginTop: 16 }}>
        <Tap onPress={close} style={[s.btn, s.ghost]} disabled={busy}>
          <Text style={[s.btnText, { color: OC.text }]}>Cancel</Text>
        </Tap>
        <Tap
          onPress={() => {
            onConfirm(comment);
          }}
          style={[s.btn, { backgroundColor: approve ? OC.success : OC.error }, busy && { opacity: 0.6 }]}
          disabled={busy}
        >
          {busy ? (
            <ActivityIndicator color="#fff" />
          ) : (
            <Text style={[s.btnText, { color: '#fff' }]} numberOfLines={1}>
              {approve ? `Approve${item.amount != null ? ` ${formatINR(item.amount, { compact: false })}` : ''}` : 'Reject'}
            </Text>
          )}
        </Tap>
      </View>
    </OpsSheet>
  );
}

const s = StyleSheet.create({
  facts: { borderWidth: 1, borderColor: OC.hairline, borderRadius: 18, paddingHorizontal: 14 },
  fact: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 13 },
  factSep: { borderTopWidth: 1, borderTopColor: OC.hairline },
  factKey: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted },
  factVal: { fontFamily: OF.display, fontSize: 14, color: OC.text, maxWidth: '62%', textAlign: 'right' },
  label: { fontFamily: OF.display, fontSize: 13, color: OC.textMuted, marginTop: 16, marginBottom: 8 },
  input: { minHeight: 52, borderWidth: 1, borderColor: OC.border, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12, fontFamily: OF.body, fontSize: 14, color: OC.text },
  btn: { flex: 1, height: 54, borderRadius: 18, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  ghost: { borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff' },
  btnText: { fontFamily: OF.display, fontSize: 15 },
});
