/**
 * Zoho Books connection — port of web components/accounts/ZohoConfigModal.tsx.
 * Loads GET /api/accounts/zoho-config, saves with PUT (numeric Zoho Organization ID + auto-sync
 * toggle) and "Save & sync" / "Sync now" call POST /api/accounts/pos/sync.
 *
 *   <ZohoConfigSheet visible={showZoho} orgId={orgId} onClose={...} onSynced={refetch} />
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Sheet, Field, Btn, toneText } from '@/components/procurement/CatalogUi';
import { FinanceError } from '@/services/financeApi';
import { getZohoConfig, saveZohoConfig, syncZohoPos } from '@/services/accountsService';
import { useTrackerTheme, CheckRow, SummaryBox, SummaryRow, EMERALD } from './TrackerUi';

const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '—');

export default function ZohoConfigSheet({ visible, orgId, onClose, onSynced }: { visible: boolean; orgId?: string; onClose: () => void; onSynced?: () => void }) {
  const t = useTrackerTheme();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const busy = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [credsPresent, setCredsPresent] = useState(false);
  const [zohoOrgId, setZohoOrgId] = useState('');
  const [active, setActive] = useState(true);
  const [cfg, setCfg] = useState<any | null>(null);

  useEffect(() => {
    if (!visible) return;
    let alive = true;
    setLoading(true); setError(null); setMsg(null);
    getZohoConfig(orgId)
      .then((d) => {
        if (!alive) return;
        setCfg(d.config);
        setZohoOrgId(d.config?.zoho_organization_id || '');
        setActive(d.config?.is_active !== false);
        setCredsPresent(!!d.creds_present);
      })
      .catch((e) => { if (alive) setError(e instanceof Error ? e.message : 'Failed to load'); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [visible, orgId]);

  const runSync = async () => {
    setSyncing(true); setMsg(null); setError(null);
    try {
      const d = await syncZohoPos(orgId);
      if (d?.error) setError(`Sync: ${d.error}`);
      else { setMsg(`Synced ${d?.synced} PO(s) from Zoho.`); onSynced?.(); }
    } catch (e) {
      // Web reads { error } from any status; a body without one is "Sync failed".
      const bodyErr = e instanceof FinanceError ? e.body?.error : null;
      setError(bodyErr ? `Sync: ${bodyErr}` : 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const save = async (thenSync = false) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true); setError(null); setMsg(null);
    try {
      const d = await saveZohoConfig(orgId, { zoho_organization_id: zohoOrgId.trim(), is_active: active });
      setCfg(d.config);
      setMsg('Saved.');
      if (thenSync) await runSync();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to save');
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const syncNow = async () => {
    if (busy.current) return;
    busy.current = true;
    try { await runSync(); } finally { busy.current = false; }
  };

  const ok = toneText(EMERALD, t.isDark);
  const warn = toneText('#F59E0B', t.isDark);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Zoho Books connection"
      footer={(
        <>
          <Btn label="Sync now" outline icon="sync-outline" color={t.subtext} onPress={syncNow} disabled={syncing || saving || !zohoOrgId.trim()} style={{ flex: 1 }} />
          <Btn label="Save & sync" color={t.primaryFill} onPress={() => save(true)} disabled={saving || syncing} loading={saving || syncing} style={{ flex: 1 }} />
        </>
      )}
    >
      {loading ? (
        <View style={{ paddingVertical: 40, alignItems: 'center' }}><ActivityIndicator color={t.subtext} /></View>
      ) : (
        <View>
          {credsPresent ? (
            <View style={{ flexDirection: 'row', borderRadius: 12, padding: 12, backgroundColor: EMERALD + '1A', marginBottom: 14 }}>
              <Ionicons name="checkmark-circle" size={16} color={ok} style={{ marginRight: 8, marginTop: 1 }} />
              <Text style={{ color: ok, fontSize: 13, flex: 1 }}>Server credentials detected. Enter your Zoho Organization ID and sync.</Text>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', borderRadius: 12, padding: 12, backgroundColor: '#F59E0B1A', marginBottom: 14 }}>
              <Ionicons name="warning" size={16} color={warn} style={{ marginRight: 8, marginTop: 1 }} />
              <Text style={{ color: warn, fontSize: 13, flex: 1 }}>
                Server is missing Zoho credentials. Set <Text style={{ fontFamily: 'monospace', fontSize: 12 }}>ZOHO_CLIENT_ID</Text>, <Text style={{ fontFamily: 'monospace', fontSize: 12 }}>ZOHO_CLIENT_SECRET</Text> and <Text style={{ fontFamily: 'monospace', fontSize: 12 }}>ZOHO_REFRESH_TOKEN</Text> in the environment, then sync.
              </Text>
            </View>
          )}

          <Field
            label="Zoho Organization ID"
            value={zohoOrgId}
            onChangeText={setZohoOrgId}
            placeholder="e.g. 807372318"
            keyboardType="number-pad"
            hint="Zoho Books → Settings → Organizations. All-numeric."
          />

          <CheckRow checked={active} onToggle={() => setActive((v) => !v)} title="Sync this organization automatically (every 2 hours)" style={{ marginBottom: 14 }} />

          <SummaryBox>
            <SummaryRow label="Last synced" value={fmt(cfg?.last_synced_at)} />
            <SummaryRow label="Last status" value={cfg?.last_sync_status || '—'} />
          </SummaryBox>

          {msg ? <Text style={{ color: ok, fontSize: 13 }}>{msg}</Text> : null}
          {error ? <Text style={{ color: toneText('#EF4444', t.isDark), fontSize: 13 }}>{error}</Text> : null}
        </View>
      )}
    </Sheet>
  );
}
