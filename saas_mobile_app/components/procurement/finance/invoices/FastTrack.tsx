// @ts-nocheck
/**
 * Fast-track payment requests (Fast-track requests / To align / Outstanding documents / Exception
 * review). Port of web FastTrack.tsx: same list views, page size 25, statuses, empty texts, the
 * New request form (PO search, amount, reason >= 10 chars, up to 5 evidence files through upload
 * slots, Idempotency-Key) and the request sheet (approve / ask for information / reject with the
 * approval limit, resubmit, align with the over-commit question, close / waive documentation,
 * cancel). Caps come from the Invoice Control summary, as on web.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text, FlatList, RefreshControl, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as WebBrowser from 'expo-web-browser';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { Sheet, Field, Btn, usePalette, toneText } from '@/components/procurement/CatalogUi';
import { FinanceError } from '@/services/financeApi';
import {
  getFastTrackList, createFastTrack, getFastTrack, patchFastTrack, fastTrackAction, getPoStatus, uploadToSlot, newKey,
  type FastTrackView,
} from '@/services/invoiceService';
import { inr, shortDate, label, ftTone, docTone } from './invoiceLogic';
import {
  Pill, ErrorLine, Empty, Pager, Card, SmallBtn, LinkText, Info, Loading, SearchBox, errText, ask, chooseInvoiceFile, s,
  ACCENT, DANGER,
} from './invoiceUi';

interface Caps { can_raise_fast_track: boolean; can_decide: boolean; can_decide_above_limit: boolean; can_align: boolean; can_accept: boolean }

const EMPTY: Record<FastTrackView, string> = {
  all: 'No fast-track requests yet.', pending: 'Nothing is waiting for a decision.', to_align: 'No approved requests are waiting for alignment.',
  invoice_pending: 'No payments are waiting on an invoice.', mine: 'You have not raised any fast-track requests.',
};

export default function FastTrack({ orgId, view, caps, approvalLimit, refreshKey, onChanged, header }: {
  orgId: string; view: FastTrackView; caps: Caps; approvalLimit: number; refreshKey: number; onChanged: () => void; header?: React.ReactElement;
}) {
  const p = usePalette();
  const [items, setItems] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const d = await getFastTrackList({ orgId, view, page });
      setItems(d.items || []); setTotalPages(d.pagination?.total_pages || 1);
    } catch (e) { setError(errText(e)); } finally { setLoading(false); }
  }, [orgId, view, page]);
  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => { setPage(1); }, [view]);
  const pull = usePullToRefresh(load);

  const changed = () => { load(); onChanged(); };

  return (
    <>
      <FlatList
        data={items}
        keyExtractor={(r) => r.id}
        contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
        refreshControl={<RefreshControl {...pull} />}
        ListHeaderComponent={
          <View>
            {header}
            <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 10 }}>
              A fast-track request lets a payment be lined up before the invoice arrives. Approval allows <Text style={{ fontFamily: 'Urbanist-Bold' }}>alignment only</Text>. It does not verify any invoice, and the invoice stays pending until one is received and accepted.
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
              {caps.can_raise_fast_track && <Btn icon="add" label="New request" onPress={() => setCreating(true)} style={{ flex: 1 }} />}
              <SmallBtn icon={loading ? 'hourglass-outline' : 'refresh'} onPress={load} />
            </View>
            <ErrorLine message={error} />
          </View>
        }
        ListEmptyComponent={!loading ? <Empty>{EMPTY[view]}</Empty> : null}
        ListFooterComponent={<Pager page={page} totalPages={totalPages} onPage={setPage} />}
        renderItem={({ item: r }) => (
          <Card onPress={() => setOpenId(r.id)}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <View style={{ flex: 1, paddingRight: 8 }}>
                <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 14 }}>{r.po?.po_number}</Text>
                <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11 }} numberOfLines={1}>{r.po?.vendor_name}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 14 }}>{inr(r.approved_amount ?? r.requested_amount)}</Text>
                {r.approved_amount != null && r.approved_amount !== r.requested_amount && <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>asked {inr(r.requested_amount)}</Text>}
              </View>
            </View>
            <View style={[s.row, { marginTop: 8 }]}>
              <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11, marginRight: 6, marginBottom: 4 }}>Payment exception</Text>
              <Pill tone={ftTone(r.effective_status)}>{label(r.effective_status)}</Pill>
            </View>
            <View style={s.row}>
              <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11, marginRight: 6, marginBottom: 4 }}>Invoice</Text>
              <Pill tone={docTone(r.documentation_state, r.doc_overdue)}>{r.doc_overdue ? 'Overdue' : label(r.documentation_state)}</Pill>
              {r.invoice_pending && <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11, marginBottom: 4 }}>Due {shortDate(r.doc_due_at)}</Text>}
            </View>
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 2 }}>Asked by {r.requester?.full_name ?? '—'}{r.is_mine ? ' (you)' : ''} · {shortDate(r.created_at)}</Text>
          </Card>
        )}
      />

      <CreateSheet orgId={orgId} visible={creating} onClose={() => setCreating(false)} onDone={() => { setCreating(false); changed(); }} />
      <DetailSheet orgId={orgId} id={openId} caps={caps} approvalLimit={approvalLimit} onClose={() => setOpenId(null)} onChanged={changed} />
    </>
  );
}

// --- new request ---------------------------------------------------------------

function CreateSheet({ orgId, visible, onClose, onDone }: { orgId: string; visible: boolean; onClose: () => void; onDone: () => void }) {
  const p = usePalette();
  const [q, setQ] = useState('');
  const [pos, setPos] = useState<any[]>([]);
  const [po, setPo] = useState<any>(null);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [files, setFiles] = useState<any[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newKey());

  // A fresh form (and a fresh idempotency key) each time it opens.
  useEffect(() => {
    if (!visible) return;
    setQ(''); setPos([]); setPo(null); setAmount(''); setReason(''); setFiles([]); setError(null); key.current = newKey();
  }, [visible]);

  useEffect(() => {
    if (po || q.trim().length < 2) { setPos([]); return; }
    const t = setTimeout(async () => {
      try { const d = await getPoStatus({ orgId, search: q, pageSize: 8 }); setPos(d.pos || []); } catch { setPos([]); }
    }, 300);
    return () => clearTimeout(t);
  }, [q, po, orgId]);

  const addFile = async () => {
    try {
      const f = await chooseInvoiceFile('Add evidence');
      if (f) setFiles((fs) => [...fs, f].slice(0, 5));
    } catch (e) { setError(errText(e)); }
  };

  const submit = async () => {
    if (!po) { setError('Choose the PO.'); return; }
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(null);
    try {
      const evidence: { upload_id: string; filename: string; purpose: string }[] = [];
      for (const f of files) {
        const uploadId = await uploadToSlot(orgId, 'evidence', f);
        evidence.push({ upload_id: uploadId, filename: f.name, purpose: 'supporting' });
      }
      await createFastTrack({ org_id: orgId, po_id: po.id, requested_amount: Number(amount), urgency_reason: reason, evidence }, key.current);
      onDone();
    } catch (e) { setError(errText(e)); } finally { busyRef.current = false; setBusy(false); }
  };

  return (
    <Sheet
      visible={visible}
      title="Fast-track payment request"
      onClose={onClose}
      footer={<Btn label={busy ? 'Submitting…' : 'Submit for approval'} onPress={submit} disabled={busy || !po || !amount || reason.trim().length < 10} loading={busy} style={{ flex: 1 }} />}
    >
      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 12 }}>Use this when a vendor must be paid before the invoice reaches us. An approver other than you decides it, and the invoice stays on the chase list until it arrives.</Text>
      {!po ? (
        <View style={{ marginBottom: 12 }}>
          <SearchBox value={q} onChangeText={setQ} placeholder="Search PO number or vendor" />
          {pos.map((x) => (
            <TouchableOpacity key={x.id} onPress={() => { setPo(x); setAmount(x.po_amount ? String(x.po_amount) : ''); }} style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: p.border }}>
              <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13 }}><Text style={{ fontFamily: 'Urbanist-Bold' }}>{x.po_number}</Text> · {x.vendor_name} · {inr(x.po_amount)}</Text>
            </TouchableOpacity>
          ))}
        </View>
      ) : (
        <View style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: p.border, borderRadius: 12, padding: 10, marginBottom: 12 }}>
          <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13, flex: 1 }}><Text style={{ fontFamily: 'Urbanist-Bold' }}>{po.po_number}</Text> · {po.vendor_name} · PO {inr(po.po_amount)}</Text>
          <LinkText label="Change" onPress={() => setPo(null)} />
        </View>
      )}
      <Field label="Amount to pay now (₹)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
      <Field label="Why can this not wait?" hint="At least 10 characters. Approvers read this." multiline value={reason} onChangeText={setReason} />
      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>Evidence (delivery proof, site message, photo)</Text>
      {files.map((f, i) => (
        <View key={i} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
          <Ionicons name="document-attach-outline" size={14} color={p.subtext} />
          <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13, flex: 1, marginLeft: 6 }} numberOfLines={1}>{f.name}</Text>
          <SmallBtn icon="close" color={DANGER} onPress={() => setFiles((fs) => fs.filter((_, j) => j !== i))} />
        </View>
      ))}
      {files.length < 5 && <SmallBtn icon="attach" label="Add a file" onPress={addFile} style={{ alignSelf: 'flex-start' }} />}
      <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4, marginBottom: 12 }}>PDF, JPEG or PNG, up to 5 files.</Text>
      <ErrorLine message={error} />
    </Sheet>
  );
}

// --- one request ---------------------------------------------------------------

function DetailSheet({ orgId, id, caps, approvalLimit, onClose, onChanged }: {
  orgId: string; id: string | null; caps: Caps; approvalLimit: number; onClose: () => void; onChanged: () => void;
}) {
  const p = usePalette();
  const lastId = useRef<string | null>(null);
  if (id) lastId.current = id;
  const rid = id || lastId.current;

  const [d, setD] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [mode, setMode] = useState<null | 'approved' | 'rejected' | 'needs_information' | 'close' | 'waive' | 'cancel'>(null);

  const load = useCallback(async () => {
    if (!rid) return;
    try { const x = await getFastTrack(orgId, rid); setD(x); setAmount(String(x.request.requested_amount)); setError(null); } catch (e) { setError(errText(e)); }
  }, [rid, orgId]);
  useEffect(() => {
    if (!id) return;
    setD(null); setError(null); setMode(null); setReason('');
    load();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const act = async (fn: () => Promise<unknown>) => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(null);
    try { await fn(); setMode(null); setReason(''); await load(); onChanged(); } catch (e) { setError(errText(e)); } finally { busyRef.current = false; setBusy(false); }
  };
  const post = (path: 'decision' | 'align' | 'documentation', body: Record<string, unknown>) => fastTrackAction(orgId, rid, path, body);

  const r = d?.request;
  const title = r ? `Fast-track · PO ${r.po?.po_number}` : 'Fast-track request';
  const border = { borderTopWidth: 1, borderTopColor: p.border, paddingTop: 14, marginTop: 12 };

  let body = null;
  if (!d) body = error ? <ErrorLine message={error} /> : <Loading />;
  else {
    const canDecideThis = caps.can_decide && !r.is_mine && r.status === 'pending_approval';
    const aboveLimit = Number(amount) > approvalLimit;
    const blockedByLimit = mode === 'approved' && aboveLimit && !caps.can_decide_above_limit;
    const docOpen = !['closed', 'waived_by_policy'].includes(r.documentation_state) && !['rejected', 'cancelled'].includes(r.status);
    const H = ({ children }) => <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 12, marginBottom: 4 }}>{children}</Text>;

    body = (
      <View>
        <View style={[s.row, { marginBottom: 10 }]}>
          <Pill tone={ftTone(r.effective_status)}>{label(r.effective_status)}</Pill>
          <Pill tone={docTone(r.documentation_state, r.doc_overdue)}>{r.doc_overdue ? 'Invoice overdue' : `Invoice: ${label(r.documentation_state).toLowerCase()}`}</Pill>
          {r.invoice_pending && <Pill tone="amber">Invoice still pending</Pill>}
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          <Info l="Vendor" v={r.po?.vendor_name} /><Info l="PO value" v={inr(r.po?.po_amount)} /><Info l="Asked" v={inr(r.requested_amount)} />
          <Info l="Approved" v={r.approved_amount != null ? inr(r.approved_amount) : '—'} /><Info l="Asked by" v={r.requester?.full_name} /><Info l="On" v={shortDate(r.created_at)} />
          <Info l="Invoice due by" v={shortDate(r.doc_due_at)} /><Info l="Site" v={r.po?.project_name} />
        </View>
        <View style={{ marginBottom: 10 }}><H>Why it cannot wait</H><Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>{r.urgency_reason}</Text></View>
        {r.evidence?.length > 0 && (
          <View style={{ marginBottom: 10 }}>
            <H>Evidence</H>
            {r.evidence.map((e, i) => e.signed_url
              ? <LinkText key={i} label={`📎 ${e.filename}`} onPress={() => WebBrowser.openBrowserAsync(e.signed_url).catch(() => {})} style={{ fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 4 }} />
              : <Text key={i} style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>{e.filename} (unavailable)</Text>)}
          </View>
        )}
        {d.related?.length > 0 && (
          <View style={{ marginBottom: 10 }}>
            <H>Other requests on this PO</H>
            {d.related.map((x) => <Text key={x.id} style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>{shortDate(x.created_at)} · {inr(x.approved_amount ?? x.requested_amount)} · {label(x.status)}</Text>)}
          </View>
        )}
        {d.decisions?.length > 0 && (
          <View style={{ marginBottom: 10 }}>
            <H>Decisions</H>
            {d.decisions.map((x) => <Text key={x.id} style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 2 }}><Text style={{ fontFamily: 'Urbanist-Bold' }}>{label(x.decision)}</Text> by {x.approver?.full_name ?? '—'} on {shortDate(x.decided_at)}{x.approved_amount != null ? ` · ${inr(x.approved_amount)}` : ''} — {x.reason}</Text>)}
          </View>
        )}
        {r.doc_close_reason ? <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 8 }}>Documentation closed: {r.doc_close_reason}</Text> : null}
        <ErrorLine message={error} />

        {/* approver */}
        {canDecideThis && (
          <View style={border}>
            {!mode || !['approved', 'rejected', 'needs_information'].includes(mode) ? (
              <View style={{ gap: 8 }}>
                <Btn label="Approve" onPress={() => setMode('approved')} />
                <SmallBtn label="Ask for more information" onPress={() => setMode('needs_information')} />
                <Btn label="Reject" color={DANGER} onPress={() => setMode('rejected')} />
              </View>
            ) : (
              <View>
                {mode === 'approved' && <Field label="Approve up to (₹)" keyboardType="decimal-pad" hint={`Your limit is ${inr(approvalLimit)}.${aboveLimit ? ' This is above it and needs a super admin.' : ''}`} value={amount} onChangeText={setAmount} />}
                <Field label="Reason (recorded with your decision)" value={reason} onChangeText={setReason} />
                {blockedByLimit && <ErrorLine message="This amount is above your approval limit. Reduce it, or ask a super admin to decide." />}
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Btn color={mode === 'rejected' ? DANGER : ACCENT} label={`Confirm ${mode === 'approved' ? 'approval' : mode === 'rejected' ? 'rejection' : ''}`.trim()} loading={busy}
                    disabled={busy || reason.trim().length < 3 || blockedByLimit} style={{ flex: 1 }}
                    onPress={() => act(() => post('decision', { decision: mode, approved_amount: mode === 'approved' ? Number(amount) : undefined, reason }))} />
                  <SmallBtn label="Back" onPress={() => setMode(null)} />
                </View>
              </View>
            )}
          </View>
        )}
        {caps.can_decide && r.is_mine && r.status === 'pending_approval' && <Text style={[border, { color: p.muted, fontSize: 12 }]}>You raised this request, so someone else must decide it.</Text>}

        {/* the asker */}
        {r.is_mine && r.status === 'needs_information' && (
          <View style={border}>
            <Field label="Your answer to the approver (updates the reason)" multiline value={reason} onChangeText={setReason} />
            <Btn label="Send back for approval" disabled={busy || reason.trim().length < 10} loading={busy}
              onPress={() => act(() => patchFastTrack(orgId, rid, { action: 'resubmit', urgency_reason: reason }))} />
          </View>
        )}

        {/* accounts */}
        {r.status === 'approved' && caps.can_align && (
          <View style={border}>
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 10 }}>Approved for <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text }}>{inr(r.approved_amount)}</Text>. Aligning creates the payment tranche in the Payment Tracker. It does not mark any invoice verified.</Text>
            <Btn label="Align payment" disabled={busy} loading={busy} onPress={() => act(async () => {
              try { await post('align', {}); } catch (e) {
                if (e instanceof FinanceError && e.body?.error === 'payment_exceeds_po' && (await ask(`${e.message}\n\nAlign anyway?`, 'Align anyway'))) await post('align', { acknowledge_over_commit: true });
                else throw e;
              }
            })} />
          </View>
        )}
        {r.status === 'aligned' && <Text style={[border, { color: p.subtext, fontSize: 13 }]}>Aligned in the Payment Tracker{r.effective_status === 'payment_recorded' ? ', and payment is recorded there.' : '. Payment is recorded there once Accounts completes it with a UTR.'}</Text>}

        {/* documentation */}
        {docOpen && (caps.can_accept || caps.can_decide_above_limit) && ['approved', 'alignment_in_progress', 'aligned'].includes(r.status) && (
          <View style={border}>
            {mode === 'close' || mode === 'waive' ? (
              <>
                <Field label={mode === 'waive' ? 'Why is the invoice being waived? (required)' : 'Note (optional)'} value={reason} onChangeText={setReason} />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Btn label={mode === 'waive' ? 'Waive by policy' : 'Close documentation'} disabled={busy || (mode === 'waive' && reason.trim().length < 10)} loading={busy} style={{ flex: 1 }}
                    onPress={() => act(() => post('documentation', { mode, reason }))} />
                  <SmallBtn label="Back" onPress={() => setMode(null)} />
                </View>
              </>
            ) : (
              <View style={{ gap: 8 }}>
                {caps.can_accept && r.documentation_state === 'reconciled' && <Btn label="Close documentation" onPress={() => setMode('close')} />}
                {caps.can_decide_above_limit && <SmallBtn label="Waive invoice by policy…" onPress={() => setMode('waive')} />}
              </View>
            )}
          </View>
        )}

        {['pending_approval', 'needs_information', 'approved'].includes(r.status) && (r.is_mine || caps.can_decide_above_limit) && (
          <View style={border}>
            {mode === 'cancel' ? (
              <View>
                <Field placeholder="Reason" value={reason} onChangeText={setReason} />
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Btn color={DANGER} label="Cancel request" disabled={busy} loading={busy} style={{ flex: 1 }}
                    onPress={() => act(() => patchFastTrack(orgId, rid, { action: 'cancel', reason }))} />
                  <SmallBtn label="Back" onPress={() => setMode(null)} />
                </View>
              </View>
            ) : <LinkText label="Cancel this request" color={DANGER} onPress={() => setMode('cancel')} />}
          </View>
        )}
      </View>
    );
  }

  return <Sheet visible={!!id} title={title} onClose={onClose}>{body}</Sheet>;
}
