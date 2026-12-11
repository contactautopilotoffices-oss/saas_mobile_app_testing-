// @ts-nocheck
/**
 * Procurement: attach a vendor quotation and send requisitions for approval.
 *
 * mode 'single' — web MonthlyRequisitionsTab "Upload Quote & Approver"
 *                 (PATCH /requisitions/[id], action=submit_for_approval).
 * mode 'bulk'   — web BulkApproverUploadModal "Upload Quote (Multi-Site)"
 *                 (POST /requisitions/bulk-approval); each site keeps its own estimate
 *                 and is approved individually. Sites already sent for approval are left out
 *                 (web PR #174): their file is corrected with Replace File (re-approval).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, ScrollView, TouchableOpacity } from 'react-native';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import IconButton from '@/components/ui/IconButton';
import { Ionicons } from '@expo/vector-icons';
import { pickDocument } from '@/components/ppm/mobile/pickDocument';
import {
  MONTH_NAMES,
  bulkSubmitForApproval,
  submitForApproval,
} from '@/services/procurementRequisitionsService';
import RequisitionApproverPicker from './RequisitionApproverPicker';
import { ACCENT, Btn, SheetModal, formatINR, siteEstimate, ui } from './RequisitionUi';
import { toneText } from './CatalogUi';

const QUOTE_EXTENSIONS = ['xlsx', 'xls', 'pdf', 'csv'];

export default function RequisitionQuoteModal({
  visible, mode, requisition, requisitions = [], organizationId, approvers, approversLoading, approversError, onRetryApprovers,
  palette, onClose, onDone,
}) {
  const [approverId, setApproverId] = useState('');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Sites not yet sent for approval (or rejected). Sites already pending are corrected with
  // "Replace File", so a new upload never silently overwrites the approver's file.
  const eligible = useMemo(
    () => (mode === 'bulk' ? requisitions.filter((r) => !['approved', 'ordered', 'pending_approval'].includes(r.status)) : []),
    [mode, requisitions]
  );
  const alreadySentCount = useMemo(
    () => (mode === 'bulk' ? requisitions.filter((r) => r.status === 'pending_approval').length : 0),
    [mode, requisitions]
  );

  useEffect(() => {
    if (!visible) return;
    setNotes('');
    setFile(null);
    setError(null);
    setApproverId((prev) => (approvers.some((a) => a.id === prev) ? prev : ''));
    if (mode === 'bulk') setSelected(new Set(eligible.map((r) => r.id)));
  }, [visible]);

  const selectedList = eligible.filter((r) => selected.has(r.id));
  const totalSelected = selectedList.reduce((acc, r) => acc + siteEstimate(r), 0);

  const toggle = (id: string) => setSelected((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const pick = async () => {
    try {
      const doc = await pickDocument({ extensions: QUOTE_EXTENSIONS, maxBytes: 10 * 1024 * 1024 });
      if (doc) setFile({ uri: doc.uri, name: doc.name, type: doc.mimeType });
    } catch (e) {
      toast.fromError(e, 'Could not pick the file.');
    }
  };

  const submittingRef = useRef(false);
  const submit = async () => {
    if (submittingRef.current) return;
    setError(null);
    if (approversLoading || approversError || !approvers.some((a) => a.id === approverId)) {
      setError('Please choose an available Org Super Admin or Ops Super Admin approver.');
      return;
    }
    if (mode === 'bulk' && selected.size === 0) {
      setError('Please select at least one property / site requisition.');
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (mode === 'single') {
        await submitForApproval(requisition.id, {
          targetApproverId: approverId,
          totalQuotedAmount: Number(requisition.total_estimated_amount) || 0,
          vendorNotes: notes,
          quoteFile: file,
        });
        toast.success('Sent for approval', 'Vendor quotation submitted and sent to the approver for review.');
      } else {
        const res = await bulkSubmitForApproval({
          organizationId,
          requisitionIds: Array.from(selected),
          targetApproverId: approverId,
          vendorNotes: notes,
          quoteFile: file,
        });
        toast.success(
          'Sent for approval',
          `${res.updated_count} requisitions sent for individual approval.${res.failed_ids?.length ? ` ${res.failed_ids.length} could not be submitted; refresh and retry them.` : ''}`
        );
      }
      onDone?.();
      onClose();
    } catch (e) {
      setError(friendlyError(e, 'Failed to submit.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  // Always rendered so the sheet can slide out (SheetModal keeps its last content).
  const title = mode === 'bulk' ? 'Upload Quote & Assign Approver (Multi-Site)' : 'Finalize Vendor Quote & Assign Approver';
  const subtitle = mode === 'bulk'
    ? 'Attach one vendor quotation and request approval for several requisitions. Each is approved separately.'
    : `${requisition?.property?.name || 'Property'}${requisition?.floor_tag && requisition.floor_tag !== 'All Floors' ? ` (${requisition.floor_tag})` : ''} · ${MONTH_NAMES[(requisition?.requisition_month || 1) - 1]} ${requisition?.requisition_year}`;

  return (
    <SheetModal
      visible={visible}
      title={title}
      subtitle={subtitle}
      onClose={onClose}
      palette={palette}
      footer={
        <>
          <Btn label="Cancel" outline color={palette.subtext} onPress={onClose} />
          <Btn label={mode === 'bulk' ? `Send ${selected.size} for Approval` : 'Send for Approval'} icon="send" onPress={submit} loading={submitting} />
        </>
      }
    >
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {error ? <View style={ui.errorBox}><Text style={[ui.errorText, palette?.isDark === false && ui.errorTextLight]}>{error}</Text></View> : null}

        {mode === 'single' ? (
          <View style={[ui.card, { borderColor: palette.border, backgroundColor: palette.card }]}>
            <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>Site estimated amount</Text>
            <Text style={{ color: palette.text, fontFamily: 'Poppins-SemiBold', fontSize: 20, marginTop: 2 }}>{formatINR(siteEstimate(requisition))}</Text>
          </View>
        ) : (
          <View>
            <View style={[ui.row, { justifyContent: 'space-between' }]}>
              <Text style={[ui.label, { color: palette.text }]}>1. Requisitions to include ({selected.size} of {eligible.length})</Text>
              <TouchableOpacity onPress={() => setSelected(selected.size === eligible.length ? new Set() : new Set(eligible.map((r) => r.id)))}>
                <Text style={{ color: toneText(ACCENT, palette.isDark), fontFamily: 'Urbanist-Bold', fontSize: 12, marginTop: 12 }}>{selected.size === eligible.length ? 'Clear' : 'Select all'}</Text>
              </TouchableOpacity>
            </View>
            {alreadySentCount > 0 ? (
              <Text style={{ color: toneText('#F59E0B', palette.isDark), fontFamily: 'Urbanist-Bold', fontSize: 12, marginBottom: 8 }}>
                {alreadySentCount} site{alreadySentCount === 1 ? ' is' : 's are'} already sent for approval and not listed here. To fix their file, use Replace File.
              </Text>
            ) : null}
            {eligible.length === 0 ? (
              <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>No requisitions are waiting for a quotation.</Text>
            ) : eligible.map((r) => {
              const on = selected.has(r.id);
              return (
                <TouchableOpacity key={r.id} onPress={() => toggle(r.id)}
                  style={[ui.row, { padding: 10, borderRadius: 10, borderWidth: 1, marginBottom: 6, borderColor: on ? ACCENT : palette.border }]}>
                  <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? ACCENT : palette.subtext} />
                  <View style={{ marginLeft: 10, flex: 1 }}>
                    <Text style={{ color: palette.text, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>
                      {r.property?.name || 'Property'}{r.floor_tag && r.floor_tag !== 'All Floors' ? ` (${r.floor_tag})` : ''}
                    </Text>
                    <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>
                      {MONTH_NAMES[(r.requisition_month || 1) - 1]} {r.requisition_year} · {String(r.status).replace(/_/g, ' ')}
                    </Text>
                  </View>
                  <Text style={{ color: palette.text, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{formatINR(siteEstimate(r))}</Text>
                </TouchableOpacity>
              );
            })}
            <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 4 }}>Combined estimate: <Text style={{ fontFamily: 'Urbanist-Bold', color: palette.text }}>{formatINR(totalSelected)}</Text></Text>
          </View>
        )}

        <Text style={[ui.label, { color: palette.text }]}>{mode === 'bulk' ? '2. ' : ''}Designated Approver *</Text>
        <RequisitionApproverPicker
          approvers={approvers}
          value={approverId}
          onChange={setApproverId}
          loading={approversLoading}
          error={approversError}
          onRetry={onRetryApprovers}
          palette={palette}
        />

        <Text style={[ui.label, { color: palette.text }]}>Vendor comparative quotation (.xlsx / .pdf / .csv)</Text>
        <TouchableOpacity onPress={pick} style={[ui.row, ui.input, { backgroundColor: palette.input }]}>
          <Ionicons name="attach" size={18} color={ACCENT} />
          <Text style={{ color: file ? palette.text : palette.subtext, marginLeft: 8, flex: 1 }} numberOfLines={1}>{file ? file.name : 'Attach file (optional)'}</Text>
          {file ? <IconButton icon="close-circle" size={18} color={palette.subtext} accessibilityLabel="Remove file" onPress={() => setFile(null)} style={{ minWidth: 28, minHeight: 28 }} /> : null}
        </TouchableOpacity>

        <Text style={[ui.label, { color: palette.text }]}>Notes for the approver</Text>
        <TextInput
          value={notes}
          onChangeText={setNotes}
          multiline
          placeholder="Vendor comparison, negotiation notes..."
          placeholderTextColor={palette.subtext}
          style={[ui.input, { backgroundColor: palette.input, color: palette.text, minHeight: 80, textAlignVertical: 'top' }]}
        />
      </ScrollView>
    </SheetModal>
  );
}
