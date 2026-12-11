// @ts-nocheck
/**
 * Invoice policy (super admins edit; others read). Port of web InvoicePolicy.tsx: fast-track
 * approver / escalation roles, approval limit, evidence rule, document deadline, matching
 * tolerances, vendor-link expiry and file size, plus the auto-notify switch. Each save creates a
 * new policy version (server side).
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, Switch, RefreshControl } from 'react-native';
import { Field, Btn, Chip, usePalette } from '@/components/procurement/CatalogUi';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { getInvoiceSettings, saveInvoiceSettings } from '@/services/invoiceService';
import { ErrorLine, SectionTitle, Loading, errText, ACCENT, s } from './invoiceUi';
import AutoNotifySettings from './AutoNotifySettings';

const ROLE_NAMES: Record<string, string> = { org_super_admin: 'Org super admin', master_admin: 'Master admin', org_admin: 'Org admin', accounts: 'Accounts', purchase_manager: 'Purchase manager' };
const NUMERIC = ['link_expiry_hours', 'max_file_mb', 'amount_tolerance', 'rate_tolerance_pct', 'qty_tolerance_pct', 'min_confidence', 'approval_limit', 'doc_deadline_days'];

function RoleBox({ k, title, hint, roles, choices, canEdit, onToggle }) {
  const p = usePalette();
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>{title}</Text>
      <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11, marginBottom: 6 }}>{hint}</Text>
      <View style={s.row}>
        {choices.map((r) => <Chip key={r} small label={ROLE_NAMES[r] ?? r} active={roles.includes(r)} disabled={!canEdit} onPress={() => onToggle(k, r)} />)}
      </View>
    </View>
  );
}

export default function InvoicePolicy({ orgId, canEdit, onSaved, header }: { orgId: string; canEdit: boolean; onSaved: () => void; header?: React.ReactElement }) {
  const p = usePalette();
  const [st, setS] = useState<any>(null);
  const [choices, setChoices] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  const load = async () => {
    try { const d = await getInvoiceSettings(orgId); setS(d.settings); setChoices(d.role_choices || []); setError(null); } catch (e) { setError(errText(e)); }
  };
  useEffect(() => { load(); }, [orgId]); // eslint-disable-line react-hooks/exhaustive-deps
  const pull = usePullToRefresh(async () => { await load(); setReloadKey((k) => k + 1); });

  const set = (k, v) => { setS({ ...st, [k]: v }); setSaved(false); };
  const toggleRole = (k, r) => set(k, st[k].includes(r) ? st[k].filter((x) => x !== r) : [...st[k], r]);
  // Keep what was typed while editing; numbers go out as numbers (web: Number(e.target.value)).
  const num = (k) => ({ value: st[k] == null ? '' : String(st[k]), onChangeText: (v) => set(k, v), keyboardType: 'decimal-pad', editable: canEdit });

  const save = async () => {
    if (busyRef.current) return;
    busyRef.current = true; setBusy(true); setError(null);
    try {
      const body = { ...st };
      for (const k of NUMERIC) if (typeof body[k] === 'string') body[k] = Number(body[k]);
      const d = await saveInvoiceSettings(orgId, body);
      setS(d.settings); setSaved(true); onSaved();
    } catch (e) { setError(errText(e)); } finally { busyRef.current = false; setBusy(false); }
  };

  return (
    <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl {...pull} />}>
      {header}
      {!st ? (error ? <ErrorLine message={error} /> : <Loading />) : (
        <View>
          <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 14 }}>These rules apply to every new check and decision. Each save creates a new policy version, and every decision records the version it was made under. Version now: <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text }}>{st.policy_version}</Text>.</Text>

          <SectionTitle>Fast-track approval</SectionTitle>
          <RoleBox k="approver_roles" title="Who can decide a request" hint="Nobody can ever decide a request they raised themselves." roles={st.approver_roles} choices={choices} canEdit={canEdit} onToggle={toggleRole} />
          <Field label="Approval limit (₹)" hint="Above this, only the escalation roles below can approve." {...num('approval_limit')} />
          <RoleBox k="escalation_roles" title="Who can approve above the limit, and waive an invoice by policy" hint="Keep this to your most senior roles." roles={st.escalation_roles} choices={choices} canEdit={canEdit} onToggle={toggleRole} />
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
            <Switch value={!!st.evidence_required} disabled={!canEdit} onValueChange={(v) => set('evidence_required', v)} trackColor={{ true: ACCENT }} />
            <Text style={{ color: p.text, fontFamily: 'Urbanist-Regular', fontSize: 13, marginLeft: 8, flex: 1 }}>Require evidence with every request</Text>
          </View>
          <Field label="Days to receive the invoice after a fast-track payment" {...num('doc_deadline_days')} />

          <SectionTitle style={{ marginTop: 8 }}>Matching tolerances</SectionTitle>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -4 }}>
            <View style={{ width: '50%', paddingHorizontal: 4 }}><Field label="Rounding allowance (₹)" {...num('amount_tolerance')} /></View>
            <View style={{ width: '50%', paddingHorizontal: 4 }}><Field label="Rate tolerance (%)" {...num('rate_tolerance_pct')} /></View>
            <View style={{ width: '50%', paddingHorizontal: 4 }}><Field label="Quantity tolerance (%)" {...num('qty_tolerance_pct')} /></View>
            <View style={{ width: '50%', paddingHorizontal: 4 }}><Field label="Minimum read confidence (%)" {...num('min_confidence')} /></View>
          </View>

          <SectionTitle style={{ marginTop: 8 }}>Vendor upload links</SectionTitle>
          <View style={{ flexDirection: 'row', marginHorizontal: -4 }}>
            <View style={{ width: '50%', paddingHorizontal: 4 }}><Field label="Default expiry (hours)" {...num('link_expiry_hours')} /></View>
            <View style={{ width: '50%', paddingHorizontal: 4 }}><Field label="Largest file (MB)" {...num('max_file_mb')} /></View>
          </View>

          <AutoNotifySettings key={reloadKey} orgId={orgId} canEdit={canEdit} />

          <ErrorLine message={error} />
          {canEdit
            ? <Btn label={busy ? 'Saving…' : saved ? 'Saved' : 'Save policy'} onPress={save} disabled={busy} loading={busy} />
            : <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>Only super admins can change this policy.</Text>}
        </View>
      )}
    </ScrollView>
  );
}
