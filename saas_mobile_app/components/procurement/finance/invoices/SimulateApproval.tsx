// @ts-nocheck
/**
 * Simulate a PO's approval, or resend the approved-PO WhatsApp. Port of web SimulateApproval.tsx.
 * Zoho is untouched. The approval is recorded here, labelled SIMULATED, and the approved-PO
 * WhatsApp goes to the TEST number only (a resend with the switch on Live goes to the vendor).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View, Text } from 'react-native';
import { Sheet, Field, Btn, usePalette, toneText } from '@/components/procurement/CatalogUi';
import { getApprovalSettings, putApprovalSettings, sendPoApproval } from '@/services/invoiceService';
import { shortDate } from './invoiceLogic';
import { ErrorLine, Note, SmallBtn, errText, DANGER, WARN, s } from './invoiceUi';

export default function SimulateApproval({ orgId, po, resend, onClose, onDone, canConfigure = false }: {
  orgId: string; po: { id: string; po_number: string; vendor_name: string | null; po_amount: number | null; po_date: string | null } | null;
  resend?: boolean; onClose: () => void; onDone: () => void; canConfigure?: boolean;
}) {
  const p = usePalette();
  const last = useRef(null);
  if (po) last.current = { po, resend };
  const cur = po || last.current?.po;
  const isResend = po ? !!resend : !!last.current?.resend;

  const [phone, setPhone] = useState<{ has_phone: boolean; last4: string | null; auto_mode?: string } | null>(null);
  const [newPhone, setNewPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<any>(null);

  const loadPhone = useCallback(async () => {
    try { setPhone(await getApprovalSettings(orgId)); } catch (e) { setError(errText(e)); }
  }, [orgId]);
  useEffect(() => {
    if (!po) return;
    setPhone(null); setNewPhone(''); setError(null); setResult(null);
    loadPhone();
  }, [po?.id, resend]); // eslint-disable-line react-hooks/exhaustive-deps

  const savePhone = async () => {
    setBusy(true); setError(null);
    try { setPhone(await putApprovalSettings(orgId, { test_phone: newPhone })); setNewPhone(''); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };

  const go = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(null);
    try { const r = await sendPoApproval(orgId, cur.id, isResend ? 'resend' : 'simulate'); setResult(r); onDone(); } catch (e) { setError(errText(e)); } finally { busyRef.current = false; setBusy(false); }
  };

  // A resend follows the switch: Live sends to the vendor's own number, anything else to the test number.
  const toVendor = isResend && phone?.auto_mode === 'live';
  const value = cur?.po_amount == null ? '—' : Math.round(cur.po_amount).toLocaleString('en-IN');
  const date = cur?.po_date ? cur.po_date.split('-').reverse().join('-') : '—';
  const bold = { fontFamily: 'Urbanist-Bold', color: p.text };

  return (
    <Sheet visible={!!po} title={cur ? `${isResend ? 'Resend WhatsApp' : 'Simulate approval'} · ${cur.po_number}` : ''} onClose={onClose}>
      {cur && !result && (
        <View>
          <View style={{ borderWidth: 1, borderColor: p.border, backgroundColor: p.input, borderRadius: 12, padding: 12, marginBottom: 12 }}>
            <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 19 }}>
              {`Hello ${cur.vendor_name ?? 'Vendor'},\n\nYour Purchase Order has been approved and the approved copy is attached above.\n\nPO Details:\nPO Number: ${cur.po_number}\nPO Date: ${date}\nPO Value: ₹${value}\n\nPlease keep your invoice ready within 48 hours of PO approval to ensure timely submission and processing.`}
            </Text>
            <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 8 }}>With the PO PDF attached. Template: po_approved_vendor_notification</Text>
          </View>
          {!isResend && (
            <View style={{ marginBottom: 12 }}>
              <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 4 }}>• This records the approval <Text style={bold}>in this app only</Text>, labelled SIMULATED. Zoho is not changed.</Text>
              <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>• Invoice Control and the payment plan will treat the PO as approved, and the 48-hour invoice clock starts.</Text>
            </View>
          )}

          {toVendor ? (
            <Note tone="red">
              <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13 }}><Text style={bold}>This goes to {cur.vendor_name ?? 'the vendor'}'s own WhatsApp number</Text> (the switch is Live). If the vendor has no number on file, nothing is sent and the row says so.</Text>
            </Note>
          ) : (
            <Note tone="amber">
              <Text style={{ color: toneText(WARN, p.isDark), fontFamily: 'Urbanist-Bold', fontSize: 12, marginBottom: 6 }}>Goes to your test number only, never to {cur.vendor_name ?? 'the vendor'}</Text>
              {phone?.has_phone
                ? <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>Test number ending <Text style={bold}>{phone.last4}</Text></Text>
                : <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>No test number is set yet.</Text>}
              {canConfigure ? (
                <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 8 }}>
                  <Field style={{ flex: 1, marginBottom: 0 }} keyboardType="phone-pad" placeholder={phone?.has_phone ? 'Change the number (with country code)' : '91 98123 45678'} value={newPhone} onChangeText={setNewPhone} />
                  <SmallBtn label="Save" disabled={busy || newPhone.trim().length < 10} onPress={savePhone} style={{ paddingVertical: 11 }} />
                </View>
              ) : !phone?.has_phone && <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 6 }}>Ask a super admin to set the test number.</Text>}
            </Note>
          )}

          <ErrorLine message={error} />
          <View style={{ gap: 8 }}>
            <Btn color={toVendor ? DANGER : undefined} disabled={busy || (!toVendor && !phone?.has_phone)} loading={busy} onPress={go}
              label={busy ? 'Sending…' : isResend ? (toVendor ? 'Send to the vendor' : 'Resend to my test number') : 'Simulate approval and send WhatsApp'} />
            <SmallBtn label="Cancel" onPress={onClose} />
          </View>
        </View>
      )}

      {cur && result && (
        <View>
          {result.invoice_due_at ? <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 10 }}>Approval simulated. Invoice due by <Text style={bold}>{shortDate(result.invoice_due_at)}</Text>.</Text> : null}
          {result.whatsapp?.ok
            ? <Note tone="green">{`WhatsApp sent to the number ending ${result.whatsapp.to_last4}, with the PO PDF.`}</Note>
            : <ErrorLine message={`The approval is recorded, but the WhatsApp did not send: ${result.whatsapp?.error}`} />}
          {result.whatsapp?.params ? <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11, marginBottom: 10 }}>Values sent: {result.whatsapp.params.join(' · ')}</Text> : null}
          <Btn label="Done" onPress={onClose} />
        </View>
      )}
    </Sheet>
  );
}
