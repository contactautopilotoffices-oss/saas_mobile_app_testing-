/**
 * New petty cash request — Figma 07 Petty cash / 03 "New request" (light Ops design), replacing the old form.
 * Logic is the web port of saas_one components/pettyCash/NewRequestModal.tsx.
 *
 * Web rule sources (GET /api/petty-cash/context, POST /api/petty-cash):
 *   - Property: the user's assigned properties (context.properties); a picker appears only when there is more than one.
 *   - Routing preview: allocator + approver configured for that property (context.routes). Submit needs both;
 *     otherwise an org / ops super admin must configure routing (Property routing tab).
 *   - Wallet gate: submit needs context.wallet.can_request; the blocker text is shown and only a draft can be saved.
 *   - Save draft needs a property, amount and purpose (web "Prepare draft").
 *   - Payload as web: category 'Multi-purpose', payment_mode 'Cash', department from PC_DEPARTMENTS (web roles.ts),
 *     optional quotation documents, save_draft. Custodian name / phone are the app's existing optional extras.
 *   - No bills at request time — bills are added as expenses after accounts pays.
 * Figma → real data: "Tower A, Andheri" is the chosen assigned property; department chips are web PC_DEPARTMENTS.
 */
import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, TextInput, Pressable, ScrollView, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import { ErrorState } from '@/components/ui/StateViews';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { Initials } from '@/components/ops/DetailParts';
import { OpsSheet } from '@/components/ops/Sheets';
import PcPage, { PcBottomBar, PcBarButton } from '@/components/petty-cash/PcPage';
import { ChipRow, PcFieldGroup, PcInlineField, PcKicker, PcNotice, PcPickRow } from '@/components/petty-cash/PcBits';
import ProofPicker from '@/components/petty-cash/ProofPicker';
import { PC_KEYS, usePettyCashContext } from '@/components/petty-cash/usePettyCash';
import { pettyCashService, PC_DEPARTMENTS, type PettyCashUpload } from '@/services/pettyCashService';

export default function NewPettyCashRequestScreen() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const ctxQ = usePettyCashContext();
  const context = ctxQ.data;
  const properties = context?.properties || [];
  const [property, setProperty] = useState('');
  const effectiveProperty = property || (properties.length === 1 ? properties[0].id : '');
  const [amount, setAmount] = useState('');
  const [purpose, setPurpose] = useState('');
  const [department, setDepartment] = useState(PC_DEPARTMENTS[0]);
  const [recipientName, setRecipientName] = useState('');
  const [recipientPhone, setRecipientPhone] = useState('');
  const [proofs, setProofs] = useState<PettyCashUpload[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pickOpen, setPickOpen] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState('');

  if (!context) {
    return (
      <PcPage kicker="Petty cash" title="New request" backIcon="close">
        {ctxQ.isLoading ? (
          <ActivityIndicator color={OC.primary} style={{ marginTop: 60 }} />
        ) : (
          <ErrorState error={ctxQ.error} fallback="Could not load wallet and permissions" onRetry={() => ctxQ.refetch()} />
        )}
      </PcPage>
    );
  }

  const actors = context.routes.filter((r) => r.property_id === effectiveProperty);
  const allocator = actors.find((r) => r.kind === 'allocator');
  const approver = actors.find((r) => r.kind === 'approver');
  const configured = !!allocator && !!approver;
  const validAmount = Number(amount) >= 0.01;
  const validPurpose = purpose.trim().length > 0;
  const propertyName = properties.find((p) => p.id === effectiveProperty)?.name;

  const save = async (saveDraft: boolean) => {
    if (saving.current) return;
    saving.current = true;
    setBusy(true);
    setError('');
    try {
      const { request } = await pettyCashService.createRequest({
        organization_id: context.organization_id,
        property_id: effectiveProperty,
        amount_requested: amount,
        purpose,
        department,
        category: 'Multi-purpose',
        payment_mode: 'Cash',
        documents: proofs,
        save_draft: saveDraft,
        ...(recipientName.trim() ? { recipient_name: recipientName.trim() } : {}),
        ...(recipientPhone.trim() ? { recipient_phone: recipientPhone.trim() } : {}),
      });
      await queryClient.invalidateQueries({ queryKey: PC_KEYS.all });
      toast.success(saveDraft ? 'Draft saved' : 'Request submitted', request?.request_no);
      if (request?.id) router.replace({ pathname: '/petty-cash/[id]', params: { id: request.id } } as any);
      else router.back();
    } catch (e) {
      setError(friendlyError(e, 'Request failed'));
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };

  const canDraft = !busy && !uploading && !!effectiveProperty && validAmount && validPurpose;
  const canSubmit = canDraft && configured && context.wallet.can_request;

  return (
    <PcPage
      kicker="Petty cash"
      title="New request"
      backIcon="close"
      footer={
        <PcBottomBar>
          <PcBarButton tone="ghost" label="Save draft" disabled={!canDraft} busy={busy} onPress={() => void save(true)} />
          <PcBarButton label="Submit request" flex={1.4} disabled={!canSubmit} busy={busy} onPress={() => void save(false)} />
        </PcBottomBar>
      }
    >
      {/* Amount (Figma 03) */}
      <View style={s.amountCard}>
        <Text style={s.amountLabel}>Amount (₹)</Text>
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
      </View>

      {!properties.length ? <PcNotice tone="error" text="An active property assignment is needed to request cash." /> : null}

      <PcFieldGroup>
        <PcPickRow
          label="Property"
          required
          value={propertyName}
          placeholder="Select assigned property"
          onPress={properties.length > 1 ? () => setPickOpen(true) : undefined}
        />
        <PcInlineField label="Purpose" required value={purpose} onChangeText={setPurpose} multiline maxLength={2000} placeholder="What is the cash for?" />
      </PcFieldGroup>

      {/* Routing preview (web NewRequestModal) */}
      {effectiveProperty ? (
        <View style={s.routeCard}>
          <PcKicker>Goes to</PcKicker>
          {[
            { kind: 'Allocator', who: allocator, sub: 'Sets the amount' },
            { kind: 'Approver', who: approver, sub: 'Approves the allocated amount' },
          ].map((x) => {
            const name = x.who?.user?.full_name || x.who?.user?.email;
            return (
              <View key={x.kind} style={s.routeRow}>
                {name ? <Initials name={name} size={36} /> : <View style={s.routeMissing}><Ionicons name="alert" size={18} color={OC.errorText} /></View>}
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={s.routeName}>{name || 'Not configured'}</Text>
                  <Text style={s.routeSub}>
                    {x.kind} · {x.sub}
                  </Text>
                </View>
              </View>
            );
          })}
          <View style={s.routeRow}>
            <View style={[s.routeMissing, { backgroundColor: '#EEF2F4' }]}>
              <Ionicons name="cash-outline" size={18} color={OC.text} />
            </View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={s.routeName}>Accounts</Text>
              <Text style={s.routeSub}>Pays you · the wallet is credited only then</Text>
            </View>
          </View>
          {!configured ? <Text style={[s.routeSub, { color: OC.errorText, marginTop: 6 }]}>Ask an org or ops super admin to configure routing for this property.</Text> : null}
        </View>
      ) : null}

      <PcKicker style={{ marginLeft: 4 }}>Department</PcKicker>
      <ChipRow options={PC_DEPARTMENTS} value={department} onChange={setDepartment} disabled={busy} />
      <View style={{ height: 16 }} />

      <PcFieldGroup>
        <PcInlineField label="Cash custodian (optional)" value={recipientName} onChangeText={setRecipientName} placeholder="Who physically receives the cash" />
        <PcInlineField label="Custodian phone (optional)" value={recipientPhone} onChangeText={setRecipientPhone} keyboardType="phone-pad" placeholder="10-digit mobile" />
      </PcFieldGroup>

      {/* Quotation (Figma 03 dashed card) */}
      <View style={s.dashed}>
        <View style={s.dashedHead}>
          <View style={s.uploadIcon}>
            <Ionicons name="cloud-upload-outline" size={22} color={OC.text} />
          </View>
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={s.routeName}>Supporting quotation / estimate</Text>
            <Text style={s.routeSub}>Optional · no bills needed now — add them as expenses after you are paid</Text>
          </View>
        </View>
        <ProofPicker org={context.organization_id} value={proofs} onChange={setProofs} disabled={busy} onBusyChange={setUploading} label="Attach quotation / estimate" />
      </View>

      {error ? <PcNotice tone="error" text={error} /> : null}
      {context.wallet.blocker ? <PcNotice tone="warning" text={`Submission unavailable: ${context.wallet.blocker}. You can save a draft.`} /> : null}

      <OpsSheet visible={pickOpen} onClose={() => setPickOpen(false)} title="Property">
        <ScrollView contentContainerStyle={{ gap: 8, paddingBottom: 8 }}>
          {properties.map((p) => {
            const on = p.id === effectiveProperty;
            return (
              <Pressable
                key={p.id}
                onPress={() => {
                  setProperty(p.id);
                  setPickOpen(false);
                }}
                style={[s.pickRow, on && { borderColor: OC.primary, backgroundColor: '#F4F7F8' }]}
              >
                <Initials name={p.name} size={36} />
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={s.routeName}>{p.name}</Text>
                  {p.code ? <Text style={s.routeSub}>{p.code}</Text> : null}
                </View>
                {on ? <Ionicons name="checkmark-circle" size={22} color={OC.primaryDark} /> : null}
              </Pressable>
            );
          })}
        </ScrollView>
      </OpsSheet>
    </PcPage>
  );
}

const s = StyleSheet.create({
  amountCard: { backgroundColor: '#fff', borderRadius: 24, paddingVertical: 24, paddingHorizontal: 16, alignItems: 'center', marginBottom: 14, ...shadowCard },
  amountLabel: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted },
  amountRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  amountText: { fontFamily: OF.display, fontSize: 48, lineHeight: 60, color: OC.text },
  amountInput: { fontFamily: OF.display, fontSize: 48, lineHeight: 60, color: OC.text, minWidth: 60, paddingVertical: 0, paddingHorizontal: 0 },
  routeCard: { backgroundColor: '#fff', borderRadius: 20, padding: 16, marginBottom: 16, ...shadowCard },
  routeRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  routeMissing: { width: 36, height: 36, borderRadius: 18, backgroundColor: '#FDECEC', alignItems: 'center', justifyContent: 'center' },
  routeName: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  routeSub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 1 },
  dashed: { borderWidth: 1.5, borderStyle: 'dashed', borderColor: '#CBD5DC', borderRadius: 20, padding: 14, backgroundColor: '#fff', marginBottom: 14 },
  dashedHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  uploadIcon: { width: 48, height: 48, borderRadius: 14, backgroundColor: '#F1F4F6', alignItems: 'center', justifyContent: 'center' },
  pickRow: { flexDirection: 'row', alignItems: 'center', padding: 10, borderRadius: 16, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff' },
});
