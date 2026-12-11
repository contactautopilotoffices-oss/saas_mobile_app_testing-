/**
 * AMC tab — port of web AMCContracts.tsx: contract list (expand for details
 * and documents), add / edit / delete contracts, and upload / delete
 * contract documents (contract, invoice, renewal, certificate).
 * Writes go through /api/amc/contracts/** (server gate: property access and
 * not a read-only role); read-only roles get the list only.
 */

import React, { useState } from 'react';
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
  Alert,
  ActivityIndicator,
} from 'react-native';
import { toast } from '@/lib/toast';
import IconButton from '@/components/ui/IconButton';
import { Plus, FileText, Trash2, Edit3, Upload, ExternalLink, X, ChevronDown, ChevronUp } from 'lucide-react-native';
import { ppmService, type AMCContract, type AMCContractInput } from '@/services/ppmService';
import { pickDocument, openDocumentUrl } from './pickDocument';
import { DateField } from '@/components/ops/Select';
import {
  Field,
  FieldLabel,
  Chip,
  Button,
  EmptyState,
  formatDateIN,
  isIsoDate,
  todayISTStr,
  panelStyles,
  type PPMColors,
} from './ui';

const STATUS_CONFIG: Record<string, { label: string; color: string }> = {
  active: { label: 'Active', color: '#10B981' },
  expiring_soon: { label: 'Expiring Soon', color: '#F59E0B' },
  expired: { label: 'Expired', color: '#F43F5E' },
  renewed: { label: 'Renewed', color: '#3B82F6' },
};

const DOC_TYPES = ['contract', 'invoice', 'renewal', 'certificate'] as const;
const DOC_TYPE_LABELS: Record<string, string> = {
  contract: 'Contract',
  invoice: 'Invoice',
  renewal: 'Renewal',
  certificate: 'Certificate',
};
const PAYMENT_TERMS: { value: string; label: string }[] = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'quarterly', label: 'Quarterly' },
  { value: 'annual', label: 'Annual' },
  { value: 'one_time', label: 'One-time' },
];

interface ContractForm {
  system_name: string;
  vendor_name: string;
  vendor_contact: string;
  contract_start_date: string;
  contract_end_date: string;
  contract_value: string;
  payment_terms: string;
  scope_of_work: string;
  notes: string;
}
const emptyForm: ContractForm = {
  system_name: '',
  vendor_name: '',
  vendor_contact: '',
  contract_start_date: '',
  contract_end_date: '',
  contract_value: '',
  payment_terms: '',
  scope_of_work: '',
  notes: '',
};

function daysUntil(endDate: string): number {
  const end = Date.parse(String(endDate).slice(0, 10) + 'T00:00:00Z');
  const today = Date.parse(todayISTStr() + 'T00:00:00Z');
  return Math.round((end - today) / 86400000);
}

export default function AMCContractsPanel({
  propertyId,
  contracts,
  colors,
  readOnly,
  refreshing,
  onRefresh,
}: {
  propertyId: string;
  contracts: AMCContract[];
  colors: PPMColors;
  readOnly: boolean;
  refreshing: boolean;
  onRefresh: () => Promise<unknown> | void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<AMCContract | null>(null);
  const [form, setForm] = useState<ContractForm>(emptyForm);
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [uploadingFor, setUploadingFor] = useState<string | null>(null);

  const set = (k: keyof ContractForm) => (v: string) => setForm((f) => ({ ...f, [k]: v }));

  const openAdd = () => {
    setEditing(null);
    setForm(emptyForm);
    setFormError('');
    setShowForm(true);
  };

  const openEdit = (c: AMCContract) => {
    setEditing(c);
    setForm({
      system_name: c.system_name || '',
      vendor_name: c.vendor_name || '',
      vendor_contact: c.vendor_contact || '',
      contract_start_date: c.contract_start_date || '',
      contract_end_date: c.contract_end_date || '',
      contract_value: c.contract_value != null ? String(c.contract_value) : '',
      payment_terms: c.payment_terms || '',
      scope_of_work: c.scope_of_work || '',
      notes: c.notes || '',
    });
    setFormError('');
    setShowForm(true);
  };

  const handleSave = async () => {
    if (!form.system_name.trim() || !form.vendor_name.trim() || !form.contract_start_date || !form.contract_end_date) {
      setFormError('System name, vendor name, start date, and end date are required.');
      return;
    }
    if (!isIsoDate(form.contract_start_date) || !isIsoDate(form.contract_end_date)) {
      setFormError('Dates must be YYYY-MM-DD.');
      return;
    }
    const value = form.contract_value.trim() ? parseFloat(form.contract_value) : null;
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
      setFormError('Contract value must be a number.');
      return;
    }
    const payload: AMCContractInput = {
      system_name: form.system_name.trim(),
      vendor_name: form.vendor_name.trim(),
      vendor_contact: form.vendor_contact.trim() || null,
      contract_start_date: form.contract_start_date,
      contract_end_date: form.contract_end_date,
      contract_value: value,
      payment_terms: form.payment_terms || null,
      scope_of_work: form.scope_of_work.trim() || null,
      notes: form.notes.trim() || null,
    };
    setSaving(true);
    setFormError('');
    const res = editing
      ? await ppmService.updateContract(editing.id, payload)
      : await ppmService.createContract(propertyId, payload);
    setSaving(false);
    if (!res.success) {
      setFormError(String(res.error || 'Save failed'));
      return;
    }
    setShowForm(false);
    await onRefresh();
  };

  const handleDelete = (c: AMCContract) => {
    Alert.alert('Delete contract', 'Delete this Annual Maintenance Contract? This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          const res = await ppmService.deleteContract(c.id);
          if (!res.success) {
            toast.fromError(res.error, "Couldn't delete the contract.");
            return;
          }
          if (expanded === c.id) setExpanded(null);
          await onRefresh();
        },
      },
    ]);
  };

  const handleDocUpload = async (c: AMCContract, docType: (typeof DOC_TYPES)[number]) => {
    try {
      // Web accepts .pdf,.doc,.docx,.jpg,.jpeg,.png
      const file = await pickDocument({
        extensions: ['pdf', 'doc', 'docx', 'jpg', 'jpeg', 'png'],
        maxBytes: 25 * 1024 * 1024,
      });
      if (!file) return;
      setUploadingFor(c.id);
      const res = await ppmService.uploadContractDocument(c.id, file, docType);
      if (!res.success) throw new Error(String(res.error || 'Upload failed'));
      await onRefresh();
    } catch (err: any) {
      toast.fromError(err, "Couldn't upload the document.");
    } finally {
      setUploadingFor(null);
    }
  };

  const handleDocDelete = (c: AMCContract, docId: string, name: string) => {
    Alert.alert('Remove document', `Remove "${name}"?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          const res = await ppmService.deleteContractDocument(c.id, docId);
          if (!res.success) {
            toast.fromError(res.error, "Couldn't remove the document.");
            return;
          }
          await onRefresh();
        },
      },
    ]);
  };

  return (
    <>
      <ScrollView
        contentContainerStyle={panelStyles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => onRefresh()} tintColor={colors.primary} />}
      >
        <View style={st.header}>
          <View style={{ flex: 1 }}>
            <Text style={[st.title, { color: colors.text }]}>Annual Maintenance Contracts</Text>
            <Text style={[st.sub, { color: colors.textTertiary }]}>Full contract lifecycle management</Text>
          </View>
          {!readOnly ? (
            <Button
              colors={colors}
              label="Add"
              onPress={openAdd}
              icon={<Plus size={14} color="#FFFFFF" />}
              style={{ paddingVertical: 8 }}
            />
          ) : null}
        </View>

        {contracts.length === 0 ? (
          <EmptyState
            colors={colors}
            icon={<FileText size={40} color={colors.textTertiary} />}
            title="No maintenance contracts found"
            sub={readOnly ? undefined : 'Add your first contract to get started'}
          />
        ) : null}

        {contracts.map((c) => {
          const cfg = STATUS_CONFIG[c.status] || STATUS_CONFIG.active;
          const days = daysUntil(c.contract_end_date);
          const isOpen = expanded === c.id;
          const daysColor = days <= 7 ? '#F43F5E' : days <= 30 ? '#F59E0B' : '#10B981';
          const docs = c.amc_documents || [];
          return (
            <View key={c.id} style={[st.card, { backgroundColor: colors.card, borderColor: cfg.color + '55' }]}>
              <TouchableOpacity onPress={() => setExpanded(isOpen ? null : c.id)} activeOpacity={0.8}>
                <View style={st.cardHead}>
                  <View style={{ flex: 1 }}>
                    <View style={st.titleRow}>
                      <Text style={[st.cardTitle, { color: colors.text }]} numberOfLines={2}>
                        {c.system_name}
                      </Text>
                      <View style={[st.pill, { backgroundColor: cfg.color + '22' }]}>
                        <Text style={[st.pillText, { color: cfg.color }]}>{cfg.label}</Text>
                      </View>
                    </View>
                    <Text style={[st.vendor, { color: colors.textSecondary }]}>{c.vendor_name}</Text>
                    <Text style={[st.meta, { color: colors.textTertiary }]}>
                      Start: {formatDateIN(c.contract_start_date)} · Expiry: {formatDateIN(c.contract_end_date)}
                      {c.contract_value ? ` · ₹${Number(c.contract_value).toLocaleString('en-IN')}` : ''}
                    </Text>
                  </View>
                  {isOpen ? (
                    <ChevronUp size={18} color={colors.textTertiary} />
                  ) : (
                    <ChevronDown size={18} color={colors.textTertiary} />
                  )}
                </View>
                <View style={st.actionsRow}>
                  <View style={[st.daysPill, { backgroundColor: daysColor + '22' }]}>
                    <Text style={[st.pillText, { color: daysColor }]}>
                      {days < 0 ? `Expired ${Math.abs(days)}d ago` : `${days}d left`}
                    </Text>
                  </View>
                  {!readOnly ? (
                    <View style={{ flexDirection: 'row', marginLeft: 'auto', gap: 4 }}>
                      <TouchableOpacity onPress={() => openEdit(c)} style={st.iconBtn}>
                        <Edit3 size={16} color={colors.textSecondary} />
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => handleDelete(c)} style={st.iconBtn}>
                        <Trash2 size={16} color={colors.error} />
                      </TouchableOpacity>
                    </View>
                  ) : null}
                </View>
              </TouchableOpacity>

              {isOpen ? (
                <View style={[st.detail, { borderTopColor: colors.border }]}>
                  {c.vendor_contact ? <Detail colors={colors} label="Contact" value={c.vendor_contact} /> : null}
                  {c.payment_terms ? (
                    <Detail
                      colors={colors}
                      label="Payment Terms"
                      value={PAYMENT_TERMS.find((p) => p.value === c.payment_terms)?.label || c.payment_terms.replace('_', ' ')}
                    />
                  ) : null}
                  {c.scope_of_work ? <Detail colors={colors} label="Scope of Work" value={c.scope_of_work} /> : null}
                  {c.notes ? <Detail colors={colors} label="Notes" value={c.notes} /> : null}

                  <Text style={[st.docsTitle, { color: colors.textSecondary }]}>DOCUMENTS</Text>
                  {docs.length === 0 ? (
                    <Text style={[st.meta, { color: colors.textTertiary }]}>No documents uploaded</Text>
                  ) : null}
                  {docs.map((doc) => (
                    <View key={doc.id} style={[st.docRow, { backgroundColor: colors.surface }]}>
                      <FileText size={14} color={colors.textTertiary} />
                      <Text style={[st.docType, { color: colors.textSecondary }]}>
                        {DOC_TYPE_LABELS[doc.doc_type] || doc.doc_type}
                      </Text>
                      <Text style={[st.docName, { color: colors.textTertiary }]} numberOfLines={1}>
                        {doc.file_name}
                      </Text>
                      <TouchableOpacity onPress={() => openDocumentUrl(doc.file_url)} style={st.iconBtn}>
                        <ExternalLink size={15} color={colors.primary} />
                      </TouchableOpacity>
                      {!readOnly ? (
                        <TouchableOpacity onPress={() => handleDocDelete(c, doc.id, doc.file_name)} style={st.iconBtn}>
                          <X size={15} color={colors.error} />
                        </TouchableOpacity>
                      ) : null}
                    </View>
                  ))}
                  {!readOnly ? (
                    <View style={st.uploadRow}>
                      {uploadingFor === c.id ? (
                        <ActivityIndicator size="small" color={colors.primary} />
                      ) : (
                        DOC_TYPES.map((t) => (
                          <TouchableOpacity
                            key={t}
                            onPress={() => handleDocUpload(c, t)}
                            disabled={!!uploadingFor}
                            style={[st.uploadBtn, { borderColor: colors.primary + '55' }]}
                          >
                            <Upload size={12} color={colors.primary} />
                            <Text style={[st.uploadText, { color: colors.primary }]}>+ {DOC_TYPE_LABELS[t]}</Text>
                          </TouchableOpacity>
                        ))
                      )}
                    </View>
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })}
      </ScrollView>

      <Modal visible={showForm} animationType="slide" transparent onRequestClose={() => setShowForm(false)}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={st.overlay}>
          <TouchableOpacity style={{ flex: 1 }} onPress={() => setShowForm(false)} />
          <View style={[st.sheet, { backgroundColor: colors.card }]}>
            <View style={st.sheetHead}>
              <View style={{ flex: 1 }}>
                <Text style={[st.sheetKicker, { color: colors.textTertiary }]}>
                  {editing ? 'EDIT' : 'NEW'} ANNUAL MAINTENANCE CONTRACT
                </Text>
                <Text style={[st.title, { color: colors.text }]} numberOfLines={1}>
                  {editing ? editing.system_name : 'Add Contract'}
                </Text>
              </View>
              <IconButton accessibilityLabel="Close" onPress={() => setShowForm(false)} size={20} color={colors.textSecondary} style={{ marginRight: -10 }} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 24 }}>
              <FieldLabel colors={colors}>System Name *</FieldLabel>
              <Field colors={colors} value={form.system_name} onChangeText={set('system_name')} placeholder="e.g. DG Set" />
              <FieldLabel colors={colors}>Vendor Name *</FieldLabel>
              <Field colors={colors} value={form.vendor_name} onChangeText={set('vendor_name')} placeholder="Vendor company" />
              <FieldLabel colors={colors}>Vendor Contact</FieldLabel>
              <Field colors={colors} value={form.vendor_contact} onChangeText={set('vendor_contact')} placeholder="Name / phone" />
              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <FieldLabel colors={colors}>Start Date *</FieldLabel>
                  <DateField value={form.contract_start_date} onChange={set('contract_start_date')} style={{ marginBottom: 0 }} />
                </View>
                <View style={{ flex: 1 }}>
                  <FieldLabel colors={colors}>End Date *</FieldLabel>
                  <DateField value={form.contract_end_date} onChange={set('contract_end_date')} style={{ marginBottom: 0 }} />
                </View>
              </View>
              <FieldLabel colors={colors}>Contract Value (₹)</FieldLabel>
              <Field
                colors={colors}
                value={form.contract_value}
                onChangeText={set('contract_value')}
                placeholder="0"
                keyboardType="decimal-pad"
              />
              <FieldLabel colors={colors}>Payment Terms</FieldLabel>
              <View style={st.chips}>
                {PAYMENT_TERMS.map((p) => (
                  <Chip
                    key={p.value}
                    colors={colors}
                    label={p.label}
                    active={form.payment_terms === p.value}
                    onPress={() => set('payment_terms')(form.payment_terms === p.value ? '' : p.value)}
                  />
                ))}
              </View>
              <FieldLabel colors={colors}>Scope of Work</FieldLabel>
              <Field colors={colors} value={form.scope_of_work} onChangeText={set('scope_of_work')} multiline />
              <FieldLabel colors={colors}>Notes</FieldLabel>
              <Field colors={colors} value={form.notes} onChangeText={set('notes')} multiline />
              {formError ? <Text style={[st.error, { color: colors.error }]}>{formError}</Text> : null}
              <Button
                colors={colors}
                label={editing ? 'Save Changes' : 'Add Contract'}
                onPress={handleSave}
                loading={saving}
                style={{ marginTop: 16 }}
              />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </>
  );
}

function Detail({ colors, label, value }: { colors: PPMColors; label: string; value: string }) {
  return (
    <View style={{ marginBottom: 8 }}>
      <Text style={[st.detailLabel, { color: colors.textTertiary }]}>{label.toUpperCase()}</Text>
      <Text style={[st.detailValue, { color: colors.text }]}>{value}</Text>
    </View>
  );
}

const st = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 17, fontFamily: 'Poppins-SemiBold' },
  sub: { fontSize: 12, fontFamily: 'Urbanist-Medium' },
  card: { borderRadius: 16, borderWidth: 1, padding: 14 },
  cardHead: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  titleRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  cardTitle: { fontSize: 15, fontFamily: 'Urbanist-Bold', flexShrink: 1 },
  vendor: { fontSize: 13, fontFamily: 'Urbanist-Medium', marginTop: 2 },
  meta: { fontSize: 11, fontFamily: 'Urbanist-Medium', marginTop: 4 },
  pill: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 2 },
  pillText: { fontSize: 10, fontFamily: 'Urbanist-Bold' },
  actionsRow: { flexDirection: 'row', alignItems: 'center', marginTop: 10 },
  daysPill: { borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4 },
  iconBtn: { padding: 6 },
  detail: { borderTopWidth: StyleSheet.hairlineWidth, marginTop: 12, paddingTop: 12 },
  detailLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', letterSpacing: 0.6 },
  detailValue: { fontSize: 13, fontFamily: 'Urbanist-Medium', marginTop: 2 },
  docsTitle: { fontSize: 11, fontFamily: 'Urbanist-Bold', letterSpacing: 0.8, marginTop: 4, marginBottom: 8 },
  docRow: { flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 4, marginBottom: 6 },
  docType: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  docName: { flex: 1, fontSize: 12, fontFamily: 'Urbanist-Medium' },
  uploadRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 },
  uploadBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 6 },
  uploadText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'flex-end' },
  sheet: { borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingHorizontal: 20, paddingTop: 16, maxHeight: '90%' },
  sheetHead: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  sheetKicker: { fontSize: 10, fontFamily: 'Urbanist-Bold', letterSpacing: 0.8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  error: { fontSize: 12, fontFamily: 'Urbanist-Medium', marginTop: 12 },
});
