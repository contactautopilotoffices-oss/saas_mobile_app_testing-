/**
 * "Property Routing" tab — web components/pettyCash/PropertyRoutingSettings.tsx.
 * Pick a property, its allocator and approver (eligible users from GET /api/petty-cash/candidates; current
 * primaries from GET /api/petty-cash/assignments) and the proof-required limit, then PUT /assignments.
 * Allocator and approver must differ. Also shows the last notification deliveries (web admin panel).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import { useTheme } from '@/context';
import { useServerQuery } from '@/hooks/useServerQuery';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import DropdownPicker from '@/components/ui/DropdownPicker';
import { EmptyState } from '@/components/ui/StateViews';
import { PcButton, PcCard, PcField, PcLabel, PcNotice } from './PcBits';
import { pettyCashService, type PettyCashCandidate, type PettyCashContext } from '@/services/pettyCashService';

export default function RoutingSettings({ context, onSaved }: { context: PettyCashContext; onSaved: () => void }) {
  const { colors } = useTheme();
  const org = context.organization_id;
  const [property, setProperty] = useState(context.configuration_properties[0]?.id || '');
  const [users, setUsers] = useState<PettyCashCandidate[]>([]);
  const [allocator, setAllocator] = useState('');
  const [approver, setApprover] = useState('');
  const [proofThreshold, setProofThreshold] = useState('500');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setUsers([]);
    setAllocator('');
    setApprover('');
    setMessage('');
    setError('');
    if (!property) {
      setLoading(false);
      return;
    }
    const initialThreshold = context.configuration_properties.find((p) => p.id === property)?.petty_cash_proof_threshold;
    if (initialThreshold !== undefined && initialThreshold !== null) setProofThreshold(String(initialThreshold));
    Promise.all([pettyCashService.getCandidates(org, property), pettyCashService.getAssignments(org)])
      .then(([candidates, config]) => {
        if (!active) return;
        setUsers(candidates.users);
        const rows = config.assignments.filter((row) => row.property_id === property && row.is_primary);
        setAllocator(rows.find((row) => row.kind === 'allocator')?.user_id || '');
        setApprover(rows.find((row) => row.kind === 'approver')?.user_id || '');
        const threshold = rows[0]?.property?.petty_cash_proof_threshold;
        if (threshold !== undefined && threshold !== null) setProofThreshold(String(threshold));
      })
      .catch((reason) => {
        if (active) setError(friendlyError(reason, 'Could not load routing'));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [property, org, context.configuration_properties, retry]);

  const options = useMemo(
    () => users.map((u) => ({ id: u.id, name: u.full_name || u.email, subtitle: [u.email, u.property_association].filter(Boolean).join(' • ') })),
    [users]
  );
  const unavailable =
    (!loading && !!allocator && !users.some((u) => u.id === allocator)) || (!loading && !!approver && !users.some((u) => u.id === approver));
  const ready = !loading && !error && !busy && !!property && !!allocator && !!approver && allocator !== approver && !unavailable;

  const deliveries = useServerQuery(['petty-cash', 'deliveries', org], () => pettyCashService.getNotificationDeliveries(org), { retry: 0 });

  const save = async () => {
    if (!ready) return;
    setBusy(true);
    setMessage('');
    setError('');
    try {
      await pettyCashService.saveRouting({
        organization_id: org,
        property_id: property,
        allocator_id: allocator,
        approver_id: approver,
        allocator_backups: [],
        approver_backups: [],
        proof_threshold: Number(proofThreshold) >= 0 ? Number(proofThreshold) : 500,
      });
      setMessage('Routing and proof threshold saved. New requests and expenses will use these rules.');
      toast.success('Routing saved');
      onSaved();
    } catch (reason) {
      setError(friendlyError(reason, 'Save failed'));
    } finally {
      setBusy(false);
    }
  };

  if (!context.configuration_properties.length) {
    return <EmptyState icon="business-outline" title="No properties available" message="Add a property to configure its petty cash routing." />;
  }

  return (
    <View>
      <PcCard>
        <Text style={[styles.title, { color: colors.textPrimary }]}>Property Routing & Rules</Text>
        <Text style={[styles.sub, { color: colors.textSecondary }]}>
          Configure dedicated allocator and approver routing and proof requirements for each managed property.
        </Text>
        <PcLabel>Property</PcLabel>
        <DropdownPicker
          value={property}
          options={context.configuration_properties.map((p) => ({ id: p.id, name: p.name, subtitle: p.code }))}
          onSelect={setProperty}
          modalTitle="Property"
          disabled={busy}
        />
        <View style={{ height: 12 }} />
        <PcField
          label="Proof Required Limit (₹)"
          value={proofThreshold}
          onChangeText={setProofThreshold}
          keyboardType="number-pad"
          editable={!busy && !loading}
          hint="Expenses exceeding this amount require bills/receipts. Expenses up to this amount only require purpose."
        />
        <PcLabel>1 · Allocation — Allocator</PcLabel>
        <DropdownPicker
          value={allocator}
          options={options}
          onSelect={(v) => {
            setAllocator(v);
            if (v === approver) setApprover('');
          }}
          placeholder="Select allocator"
          modalTitle="Allocator"
          searchPlaceholder="Search name, email"
          disabled={busy || loading || !!error}
        />
        <Text style={[styles.hint, { color: colors.textTertiary }]}>Reviews the request and decides the cash amount.</Text>
        <PcLabel>2 · Approval — Approver</PcLabel>
        <DropdownPicker
          value={approver}
          options={options.filter((o) => o.id !== allocator)}
          onSelect={setApprover}
          placeholder="Select approver"
          modalTitle="Approver"
          searchPlaceholder="Search name, email"
          disabled={busy || loading || !!error}
        />
        <Text style={[styles.hint, { color: colors.textTertiary }]}>Approves the allocation before Accounts makes payment.</Text>
        {loading ? <ActivityIndicator color={colors.primary} style={{ marginVertical: 8 }} /> : null}
        {!loading && !error && !users.length ? (
          <PcNotice tone="warning" text="No eligible internal users are available for this property. Check their active property or organization memberships." />
        ) : null}
        {unavailable ? <PcNotice tone="error" text="A configured user is no longer eligible. Select an active allocator and approver before saving." /> : null}
        {error ? (
          <>
            <PcNotice tone="error" text={error} />
            <PcButton compact tone="secondary" label="Retry" onPress={() => setRetry((v) => v + 1)} style={{ alignSelf: 'flex-start', marginBottom: 10 }} />
          </>
        ) : null}
        {message ? <PcNotice tone="success" text={message} /> : null}
        <Text style={[styles.hint, { color: colors.textTertiary }]}>
          The allocator and approver must be different people. Changes apply to new requests; existing requests keep their assigned users.
        </Text>
        <PcButton icon="save-outline" label={busy ? 'Saving…' : 'Save routing'} disabled={!ready} busy={busy} onPress={save} style={{ marginTop: 10 }} />
      </PcCard>

      <PcCard>
        <Text style={[styles.title, { color: colors.textPrimary }]}>Notification deliveries</Text>
        {deliveries.isError ? (
          <Text style={[styles.sub, { color: colors.textSecondary }]}>{friendlyError(deliveries.error, 'Delivery status is unavailable.')}</Text>
        ) : !deliveries.data?.deliveries?.length ? (
          <Text style={[styles.sub, { color: colors.textSecondary }]}>{deliveries.isLoading ? 'Loading…' : 'No deliveries yet.'}</Text>
        ) : (
          deliveries.data.deliveries.map((d) => (
            <Text key={d.id} style={[styles.hint, { color: d.status === 'failed' ? colors.error : colors.textSecondary }]}>
              {new Date(d.created_at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })} • {d.channel} • {d.status}
              {d.attempt_count > 1 ? ` (${d.attempt_count} attempts)` : ''}
              {d.last_error ? ` — ${d.last_error}` : ''}
            </Text>
          ))
        )}
      </PcCard>
    </View>
  );
}

const styles = StyleSheet.create({
  title: { fontFamily: 'Urbanist-Bold', fontSize: 16 },
  sub: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 4, marginBottom: 12 },
  hint: { fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4, marginBottom: 10, lineHeight: 16 },
});
