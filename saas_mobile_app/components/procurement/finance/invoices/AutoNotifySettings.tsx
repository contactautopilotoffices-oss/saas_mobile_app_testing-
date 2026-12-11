// @ts-nocheck
/**
 * The switch for "approved in Zoho, so WhatsApp the vendor". Off does nothing. Test sends to the
 * test number. Live sends to the vendor's own number. Super admins only. Port of web
 * AutoNotifySettings.tsx (rendered inside the Policy tab).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { Field, usePalette } from '@/components/procurement/CatalogUi';
import { getApprovalSettings, putApprovalSettings } from '@/services/invoiceService';
import { shortDate, dateTime } from './invoiceLogic';
import { ErrorLine, SmallBtn, SectionTitle, Loading, errText, ACCENT, DANGER } from './invoiceUi';

const MODES: { key: 'off' | 'test' | 'live'; title: string; text: string }[] = [
  { key: 'off', title: 'Off', text: 'Nothing is sent. The job does not run.' },
  { key: 'test', title: 'Test', text: 'Real approvals trigger the message, but it goes to the test number only.' },
  { key: 'live', title: 'Live', text: "Real approvals message the vendor's own WhatsApp number." },
];

export default function AutoNotifySettings({ orgId, canEdit }: { orgId: string; canEdit: boolean }) {
  const p = usePalette();
  const [st, setS] = useState<any>(null);
  const [phone, setPhone] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try { setS(await getApprovalSettings(orgId)); setError(null); } catch (e) { setError(errText(e)); }
  }, [orgId]);
  useEffect(() => { load(); }, [load]);

  const put = async (body: Record<string, unknown>) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await putApprovalSettings(orgId, body); setPhone(''); await load(); } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };

  if (!st) return error ? <ErrorLine message={error} /> : <Loading />;
  const run = st.last_run_summary;
  return (
    <View style={{ marginBottom: 18 }}>
      <SectionTitle>Vendor WhatsApp when the founder approves a PO</SectionTitle>
      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 10 }}>A check runs every 10 minutes. When a PO that was waiting for approval is approved in Zoho, the vendor gets the approved PO on WhatsApp, once. POs already approved before you turn this on are never messaged.</Text>
      {MODES.map((m) => {
        const on = st.auto_mode === m.key;
        const c = m.key === 'live' ? DANGER : ACCENT;
        return (
          <TouchableOpacity key={m.key} disabled={!canEdit || busy} onPress={() => put({ auto_mode: m.key })} activeOpacity={0.8}
            style={{ borderWidth: 1, borderRadius: 12, padding: 10, marginBottom: 8, borderColor: on ? c : p.border, backgroundColor: on ? c + '1A' : 'transparent', opacity: canEdit ? 1 : 0.7 }}>
            <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{m.title}{on ? ' · on' : ''}</Text>
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 2 }}>{m.text}</Text>
          </TouchableOpacity>
        );
      })}
      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginVertical: 6 }}>Test number: {st.has_phone ? <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text }}>ending {st.last4}</Text> : 'not set'}</Text>
      {canEdit && (
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <Field style={{ flex: 1, marginBottom: 8 }} keyboardType="phone-pad" placeholder="91 98123 45678" value={phone} onChangeText={setPhone} />
          <SmallBtn label="Save number" disabled={busy || phone.trim().length < 10} onPress={() => put({ test_phone: phone })} style={{ paddingVertical: 11 }} />
        </View>
      )}
      <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11, marginBottom: 8 }}>
        {st.auto_mode === 'off' ? 'Switched off.' : `On since ${shortDate(st.auto_since)}. ${st.last_run_at
          ? `Last check ${dateTime(st.last_run_at)}${run ? ` · ${run.pendingSeen ?? 0} waiting, ${run.notified ?? 0} sent, ${run.noPhone ?? 0} without a number, ${run.failed ?? 0} failed` : ''}${run?.error ? ` · ${run.error}` : ''}`
          : 'No check has run yet.'}`}
      </Text>
      <ErrorLine message={error} />
      {!canEdit && <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>Only super admins can change this.</Text>}
    </View>
  );
}
