/**
 * Vendors tab — port of web VendorManagement.tsx for the current property:
 * list the maintenance vendors assigned to the property (search, KYC status,
 * PPM task counts), register a vendor, edit contact details, activate /
 * deactivate, and review KYC (verify / reject with a reason).
 *
 * "Properties" assigns the vendor to other properties of the organization
 * (web togglePropertyAssignment) — limited to properties the caller can manage.
 *
 * Not ported: web creates a vendor login account (temp password over
 * WhatsApp) when an email is given — that stays on web. A vendor added here
 * is assigned to this property only.
 */

import React, { useMemo, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  RefreshControl,
  TouchableOpacity,
  Modal,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
} from 'react-native';
import { Plus, Search, Phone, Mail, ChevronDown, ChevronUp, Building2, ExternalLink, MapPin } from 'lucide-react-native';
import { useQueryClient } from '@tanstack/react-query';
import { ppmService, type ManagedVendor, type VendorInput } from '@/services/ppmService';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { openDocumentUrl } from './pickDocument';
import { Field, FieldLabel, Chip, Button, EmptyState, Loading, panelStyles, type PPMColors } from './ui';
import { toast } from '@/lib/toast';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import AppSheet from '@/components/ui/AppSheet';
import { ErrorState } from '@/components/ui/StateViews';
import { useQuery } from '@tanstack/react-query';
import { fetchVendorProperties, setVendorPropertyAssigned, type VendorPropertyOption } from './vendorPropertiesApi';

const SPECIALIZATIONS = ['electrical', 'hvac', 'fire', 'ups', 'civil', 'it', 'plumbing', 'all'];
const KYC_COLORS: Record<string, string> = {
  pending: '#EAB308',
  submitted: '#3B82F6',
  verified: '#10B981',
  rejected: '#EF4444',
};

interface VendorForm {
  company_name: string;
  contact_person: string;
  phone: string;
  email: string;
  whatsapp_number: string;
  specialization: string[];
}
const emptyForm: VendorForm = {
  company_name: '',
  contact_person: '',
  phone: '',
  email: '',
  whatsapp_number: '',
  specialization: [],
};

export default function PPMVendorsPanel({
  propertyId,
  colors,
  canManage,
}: {
  propertyId: string;
  colors: PPMColors;
  canManage: boolean;
}) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<ManagedVendor | null>(null);
  const [form, setForm] = useState<VendorForm>(emptyForm);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const [rejecting, setRejecting] = useState<ManagedVendor | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  // Assign to other properties (web togglePropertyAssignment)
  const [assigning, setAssigning] = useState<ManagedVendor | null>(null);
  const [togglingPropId, setTogglingPropId] = useState<string | null>(null);
  const togglingRef = React.useRef(false);
  const assignKey = ['ppm', propertyId, 'vendors', assigning?.id ?? '', 'properties'];
  const assignQuery = useQuery({
    queryKey: assignKey,
    queryFn: () => fetchVendorProperties(propertyId, assigning!.id),
    enabled: !!assigning,
    staleTime: 0,
  });

  const toggleAssignment = async (p: VendorPropertyOption) => {
    if (!assigning || togglingRef.current) return;
    togglingRef.current = true;
    setTogglingPropId(p.id);
    try {
      await setVendorPropertyAssigned(propertyId, assigning.id, p.id, !p.assigned);
      queryClient.setQueryData(assignKey, (prev: VendorPropertyOption[] | undefined) =>
        (prev || []).map((x) => (x.id === p.id ? { ...x, assigned: !p.assigned } : x)),
      );
      toast.success(p.assigned ? `Removed from ${p.name}` : `Assigned to ${p.name}`);
    } catch (e: any) {
      toast.fromError(e, "Couldn't update the assignment.");
    } finally {
      togglingRef.current = false;
      setTogglingPropId(null);
    }
  };

  const vendorsKey = ['ppm', propertyId, 'vendors'];
  const vendorsQuery = useServerQuery<ManagedVendor[]>(vendorsKey, async () => {
    const res = await ppmService.fetchManagedVendors(propertyId);
    if (!res.success) throw new Error(String(res.error || 'Failed to load vendors'));
    return res.data || [];
  });
  const vendors = vendorsQuery.data ?? [];
  const loading = vendorsQuery.isLoading;
  const error = vendorsQuery.error ? vendorsQuery.error.message || 'Failed to load vendors' : '';
  const { refreshing, onRefresh } = usePullToRefresh(vendorsQuery.refetch);

  // Local cache edit (kept from the old setVendors merges) + background reconcile with the server.
  const setVendors = (updater: (prev: ManagedVendor[]) => ManagedVendor[]) => {
    queryClient.setQueryData(vendorsKey, (prev: ManagedVendor[] | undefined) => updater(prev || []));
    queryClient.invalidateQueries({ queryKey: vendorsKey });
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return vendors;
    return vendors.filter(
      (v) =>
        String(v.company_name || '').toLowerCase().includes(q) ||
        String(v.contact_person || '').toLowerCase().includes(q),
    );
  }, [vendors, search]);

  const pendingKyc = vendors.filter((v) => v.kyc_status === 'submitted').length;

  const mergeVendor = (updated: Partial<ManagedVendor> & { id: string }) =>
    setVendors((prev) => prev.map((v) => (v.id === updated.id ? { ...v, ...updated, task_counts: v.task_counts } : v)));

  const openAdd = () => {
    setEditing(null);
    setForm(emptyForm);
    setFormError('');
    setShowForm(true);
  };

  const openEdit = (v: ManagedVendor) => {
    setEditing(v);
    setForm({
      company_name: v.company_name || '',
      contact_person: v.contact_person || '',
      phone: v.phone || '',
      email: v.email || '',
      whatsapp_number: v.whatsapp_number || '',
      specialization: Array.isArray(v.specialization) ? v.specialization : [],
    });
    setFormError('');
    setShowForm(true);
  };

  const handleSave = async () => {
    if (!form.company_name.trim() || !form.contact_person.trim() || !form.phone.trim()) {
      setFormError('Company name, contact person and phone are required.');
      return;
    }
    const payload: VendorInput = {
      company_name: form.company_name.trim(),
      contact_person: form.contact_person.trim(),
      phone: form.phone.trim(),
      email: form.email.trim() || null,
      whatsapp_number: form.whatsapp_number.trim() || null,
      specialization: form.specialization,
    };
    setSaving(true);
    setFormError('');
    const res = editing
      ? await ppmService.updateVendor(propertyId, editing.id, payload)
      : await ppmService.createVendor(propertyId, payload);
    setSaving(false);
    if (!res.success || !res.data) {
      setFormError(String(res.error || 'Save failed'));
      return;
    }
    if (editing) mergeVendor(res.data);
    else setVendors((prev) => [{ ...res.data, task_counts: res.data.task_counts || { total: 0, pending: 0, done: 0 } }, ...prev]);
    setShowForm(false);
  };

  const toggleActive = async (v: ManagedVendor) => {
    setBusyId(v.id);
    const res = v.is_active
      ? await ppmService.deactivateVendor(propertyId, v.id)
      : await ppmService.updateVendor(propertyId, v.id, { is_active: true });
    setBusyId(null);
    if (!res.success) {
      toast.fromError(res.error, "Couldn't update the vendor.");
      return;
    }
    mergeVendor({ id: v.id, is_active: !v.is_active });
  };

  const kycAction = async (v: ManagedVendor, action: 'verified' | 'rejected', reason?: string) => {
    setBusyId(v.id);
    const body: VendorInput = { kyc_status: action };
    if (action === 'rejected' && reason) body.kyc_rejection_reason = reason;
    const res = await ppmService.updateVendor(propertyId, v.id, body);
    setBusyId(null);
    if (!res.success || !res.data) {
      toast.fromError(res.error, "Couldn't update KYC.");
      return;
    }
    mergeVendor(res.data);
    setRejecting(null);
    setRejectReason('');
  };

  const toggleSpec = (s: string) =>
    setForm((f) => ({
      ...f,
      specialization: f.specialization.includes(s) ? f.specialization.filter((x) => x !== s) : [...f.specialization, s],
    }));

  const kycDocs = (v: ManagedVendor) =>
    [
      { label: 'GST', url: v.gst_doc_url, number: v.gst_number },
      { label: 'PAN', url: v.pan_doc_url, number: v.pan_number },
      { label: 'MSME', url: v.msme_doc_url, number: v.msme_number },
      { label: 'Cancelled Cheque', url: v.cancelled_cheque_url, number: null },
    ].filter((d) => d.url || d.number);

  return (
    <>
      <ScrollView
        contentContainerStyle={panelStyles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.primary} />}
        keyboardShouldPersistTaps="handled"
      >
        <View style={st.header}>
          <View style={{ flex: 1 }}>
            <Text style={[st.title, { color: colors.text }]}>Vendor Management</Text>
            <Text style={[st.sub, { color: colors.textTertiary }]}>
              {vendors.length} vendor{vendors.length === 1 ? '' : 's'}
              {pendingKyc > 0 ? ` · ${pendingKyc} KYC pending review` : ''}
            </Text>
          </View>
          {canManage ? (
            <Button colors={colors} label="Add" onPress={openAdd} icon={<Plus size={14} color="#FFFFFF" />} style={{ paddingVertical: 8 }} />
          ) : null}
        </View>

        <View style={st.searchRow}>
          <Search size={16} color={colors.textTertiary} />
          <Field colors={colors} value={search} onChangeText={setSearch} placeholder="Search vendors..." style={{ flex: 1 }} />
        </View>

        {error ? <Text style={{ color: colors.error, fontFamily: 'Urbanist-Medium' }}>{error}</Text> : null}
        {loading ? <Loading colors={colors} /> : null}
        {!loading && !error && filtered.length === 0 ? (
          <EmptyState colors={colors} icon={<Building2 size={40} color={colors.textTertiary} />} title="No vendors found." />
        ) : null}

        {filtered.map((v) => {
          const isOpen = expanded === v.id;
          const kyc = String(v.kyc_status || 'pending');
          const kycColor = KYC_COLORS[kyc] || colors.textTertiary;
          const docs = kycDocs(v);
          return (
            <View
              key={v.id}
              style={[
                st.card,
                {
                  backgroundColor: colors.card,
                  borderColor: kyc === 'submitted' ? '#3B82F655' : colors.border,
                  opacity: v.is_active === false ? 0.65 : 1,
                },
              ]}
            >
              <TouchableOpacity onPress={() => setExpanded(isOpen ? null : v.id)} activeOpacity={0.8} style={st.cardHead}>
                <View style={{ flex: 1 }}>
                  <View style={st.titleRow}>
                    <Text style={[st.cardTitle, { color: colors.text }]} numberOfLines={1}>
                      {v.company_name}
                    </Text>
                    <View style={[st.pill, { backgroundColor: kycColor + '22' }]}>
                      <Text style={[st.pillText, { color: kycColor }]}>KYC {kyc}</Text>
                    </View>
                    {v.is_active === false ? (
                      <View style={[st.pill, { backgroundColor: colors.border }]}>
                        <Text style={[st.pillText, { color: colors.textSecondary }]}>Inactive</Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={[st.meta, { color: colors.textSecondary }]}>
                    {v.contact_person} · {v.phone}
                  </Text>
                  <Text style={[st.meta, { color: colors.textTertiary }]}>
                    Tasks: {v.task_counts?.total ?? 0} · Done {v.task_counts?.done ?? 0} · Pending {v.task_counts?.pending ?? 0}
                  </Text>
                </View>
                {isOpen ? <ChevronUp size={18} color={colors.textTertiary} /> : <ChevronDown size={18} color={colors.textTertiary} />}
              </TouchableOpacity>

              {isOpen ? (
                <View style={[st.detail, { borderTopColor: colors.border }]}>
                  {v.email ? (
                    <View style={st.infoRow}>
                      <Mail size={13} color={colors.textTertiary} />
                      <Text style={[st.infoText, { color: colors.text }]}>{v.email}</Text>
                    </View>
                  ) : null}
                  {v.whatsapp_number ? (
                    <View style={st.infoRow}>
                      <Phone size={13} color={colors.textTertiary} />
                      <Text style={[st.infoText, { color: colors.text }]}>WhatsApp {v.whatsapp_number}</Text>
                    </View>
                  ) : null}
                  {Array.isArray(v.specialization) && v.specialization.length > 0 ? (
                    <View style={[st.chips, { marginTop: 6 }]}>
                      {v.specialization.map((s) => (
                        <Chip key={s} colors={colors} label={s.toUpperCase()} />
                      ))}
                    </View>
                  ) : null}

                  {docs.length > 0 ? (
                    <View style={{ marginTop: 10 }}>
                      <Text style={[st.docsTitle, { color: colors.textSecondary }]}>KYC DOCUMENTS</Text>
                      {docs.map((d) => (
                        <TouchableOpacity
                          key={d.label}
                          disabled={!d.url}
                          onPress={() => d.url && openDocumentUrl(d.url)}
                          style={st.infoRow}
                        >
                          <Text style={[st.infoText, { color: colors.text }]}>
                            {d.label}
                            {d.number ? `: ${d.number}` : ''}
                          </Text>
                          {d.url ? <ExternalLink size={13} color={colors.primary} /> : null}
                        </TouchableOpacity>
                      ))}
                    </View>
                  ) : null}
                  {kyc === 'rejected' && v.kyc_rejection_reason ? (
                    <Text style={[st.meta, { color: colors.error }]}>Rejected: {v.kyc_rejection_reason}</Text>
                  ) : null}

                  {canManage ? (
                    <View style={st.actions}>
                      {kyc === 'submitted' ? (
                        <>
                          <Button
                            colors={colors}
                            label="Verify KYC"
                            variant="success"
                            onPress={() => kycAction(v, 'verified')}
                            loading={busyId === v.id}
                            style={st.actionBtn}
                          />
                          <Button
                            colors={colors}
                            label="Reject KYC"
                            variant="danger"
                            onPress={() => {
                              setRejecting(v);
                              setRejectReason('');
                            }}
                            disabled={busyId === v.id}
                            style={st.actionBtn}
                          />
                        </>
                      ) : null}
                      <Button colors={colors} label="Edit" variant="outline" onPress={() => openEdit(v)} style={st.actionBtn} />
                      <Button
                        colors={colors}
                        label="Properties"
                        variant="outline"
                        icon={<MapPin size={14} color={colors.primary} />}
                        onPress={() => setAssigning(v)}
                        style={st.actionBtn}
                      />
                      <Button
                        colors={colors}
                        label={v.is_active === false ? 'Activate' : 'Deactivate'}
                        variant={v.is_active === false ? 'outline' : 'danger'}
                        onPress={() => toggleActive(v)}
                        loading={busyId === v.id && kyc !== 'submitted'}
                        style={st.actionBtn}
                      />
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>

      {/* Add / edit vendor */}
      <Modal visible={showForm} animationType="slide" transparent onRequestClose={() => setShowForm(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={st.overlay}>
          <TouchableOpacity style={{ flex: 1 }} onPress={() => setShowForm(false)} />
          <View style={[st.sheet, { backgroundColor: colors.card }]}>
            <View style={st.sheetHead}>
              <Text style={[st.title, { color: colors.text, flex: 1 }]}>{editing ? 'Edit Vendor' : 'Register New Vendor'}</Text>
              <IconButton accessibilityLabel="Close" onPress={() => setShowForm(false)} size={20} color={colors.textSecondary} style={{ marginRight: -10 }} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 24 }}>
              <FieldLabel colors={colors}>Company Name *</FieldLabel>
              <Field colors={colors} value={form.company_name} onChangeText={(t) => setForm((f) => ({ ...f, company_name: t }))} />
              <FieldLabel colors={colors}>Contact Person *</FieldLabel>
              <Field colors={colors} value={form.contact_person} onChangeText={(t) => setForm((f) => ({ ...f, contact_person: t }))} />
              <FieldLabel colors={colors}>Phone *</FieldLabel>
              <Field
                colors={colors}
                value={form.phone}
                onChangeText={(t) => setForm((f) => ({ ...f, phone: t }))}
                keyboardType="phone-pad"
              />
              <FieldLabel colors={colors}>Email</FieldLabel>
              <Field
                colors={colors}
                value={form.email}
                onChangeText={(t) => setForm((f) => ({ ...f, email: t }))}
                keyboardType="email-address"
                autoCapitalize="none"
              />
              {!editing ? (
                <Text style={[st.hint, { color: colors.textTertiary }]}>
                  Vendor app login accounts are created from the web app.
                </Text>
              ) : null}
              <FieldLabel colors={colors}>WhatsApp Number</FieldLabel>
              <Field
                colors={colors}
                value={form.whatsapp_number}
                onChangeText={(t) => setForm((f) => ({ ...f, whatsapp_number: t }))}
                keyboardType="phone-pad"
                placeholder="Defaults to phone"
              />
              <FieldLabel colors={colors}>Specialization</FieldLabel>
              <View style={st.chips}>
                {SPECIALIZATIONS.map((s) => (
                  <Chip
                    key={s}
                    colors={colors}
                    label={s.toUpperCase()}
                    active={form.specialization.includes(s)}
                    onPress={() => toggleSpec(s)}
                  />
                ))}
              </View>
              {formError ? <Text style={[st.error, { color: colors.error }]}>{formError}</Text> : null}
              <Button
                colors={colors}
                label={editing ? 'Save Changes' : 'Register Vendor'}
                onPress={handleSave}
                loading={saving}
                style={{ marginTop: 16 }}
              />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Assign vendor to other properties (web togglePropertyAssignment) */}
      <AppSheet
        visible={!!assigning}
        onClose={() => setAssigning(null)}
        title="Assigned Properties"
        subtitle={assigning?.company_name}
      >
        {assignQuery.isLoading ? <Loading colors={colors} /> : null}
        {assignQuery.isError ? (
          <ErrorState
            compact
            error={assignQuery.error}
            fallback="Couldn't load properties."
            onRetry={() => assignQuery.refetch()}
            retrying={assignQuery.isFetching}
          />
        ) : null}
        {assignQuery.data && assignQuery.data.length === 0 ? (
          <Text style={[st.hint, { color: colors.textSecondary }]}>No properties you can manage.</Text>
        ) : null}
        {assignQuery.data && assignQuery.data.length > 0 ? (
          <>
            <Text style={[st.hint, { color: colors.textSecondary, marginTop: 0, marginBottom: 10 }]}>
              Tap a property to assign or remove this vendor.
            </Text>
            <View style={st.chips}>
              {assignQuery.data.map((p) => {
                const isCurrent = p.id === propertyId;
                return (
                  <Chip
                    key={p.id}
                    colors={colors}
                    label={
                      togglingPropId === p.id
                        ? `${p.name} …`
                        : isCurrent
                          ? `${p.name} (this property)`
                          : p.name
                    }
                    active={p.assigned}
                    // Removing the current property would drop the vendor from this list; do that from web.
                    onPress={isCurrent || togglingPropId ? undefined : () => toggleAssignment(p)}
                  />
                );
              })}
            </View>
          </>
        ) : null}
      </AppSheet>

      {/* KYC rejection reason */}
      <Modal visible={!!rejecting} animationType="fade" transparent onRequestClose={() => setRejecting(null)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={st.centerOverlay}>
          <View style={[st.dialog, { backgroundColor: colors.card }]}>
            <Text style={[st.title, { color: colors.text }]}>Reject KYC</Text>
            <Text style={[st.hint, { color: colors.textSecondary }]}>
              Provide a reason for rejection. The vendor will see it.
            </Text>
            <Field colors={colors} value={rejectReason} onChangeText={setRejectReason} multiline style={{ marginTop: 10 }} />
            <View style={[st.actions, { marginTop: 14 }]}>
              <Button colors={colors} label="Cancel" variant="outline" onPress={() => setRejecting(null)} style={st.actionBtn} />
              <Button
                colors={colors}
                label="Reject"
                variant="danger"
                disabled={!rejectReason.trim()}
                loading={!!rejecting && busyId === rejecting.id}
                onPress={() => rejecting && kycAction(rejecting, 'rejected', rejectReason.trim())}
                style={st.actionBtn}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
        <AppToast />
      </Modal>
    </>
  );
}

const st = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 17, fontFamily: 'Poppins-SemiBold' },
  sub: { fontSize: 12, fontFamily: 'Urbanist-Medium' },
  searchRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  card: { borderRadius: 16, borderWidth: 1, padding: 14 },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  cardTitle: { fontSize: 15, fontFamily: 'Urbanist-Bold', flexShrink: 1 },
  meta: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginTop: 3 },
  pill: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'capitalize' },
  detail: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 12, paddingTop: 10 },
  infoRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 3 },
  infoText: { fontSize: 13, fontFamily: 'Urbanist-Medium' },
  docsTitle: { fontSize: 11, fontFamily: 'Urbanist-Bold', letterSpacing: 0.8, marginBottom: 4 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  actionBtn: { flexGrow: 1, paddingVertical: 9 },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  centerOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 24 },
  dialog: { borderRadius: 18, padding: 18 },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 20, paddingTop: 16, maxHeight: '90%' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  hint: { fontSize: 11, fontFamily: 'Urbanist-Medium', marginTop: 6 },
  error: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginTop: 12 },
});
