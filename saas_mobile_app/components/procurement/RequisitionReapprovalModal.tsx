/**
 * Procurement: replace the comparison file already sent for approval and send it back for
 * re-approval — mobile port of web ReplaceComparisonFileModal (saas_one PR #174).
 *
 * Opened from a requisition row (target set: the picker is skipped) or from the toolbar
 * (target null: choose one of `uploads`, newest first). Loads the sites the new file would
 * apply to (GET /requisitions/reapproval), then POSTs the new file, an optional note and the
 * approver (same approver by default). Pending / Rejected / Approved sites get the new file and
 * go back to Pending Approval; PO issued sites and approved sites with a delivery stay locked.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import { resolveStorageUrl } from '@/lib/storageUrl';
import IconButton from '@/components/ui/IconButton';
import { openDocumentUrl, pickDocument } from '@/components/ppm/mobile/pickDocument';
import {
  fetchReapprovalUpload,
  replaceComparisonFile,
  type PickedFile,
  type ReapprovalUpload,
  type ReplaceableUpload,
  type RequisitionApprover,
} from '@/services/procurementRequisitionsService';
import RequisitionApproverPicker from './RequisitionApproverPicker';
import { ACCENT, Btn, SheetModal, formatINR, statusLabel, ui } from './RequisitionUi';
import { toneText } from './CatalogUi';

/** What the procurement_requisitions bucket takes (same list as the quote upload). */
const QUOTE_EXTENSIONS = ['xlsx', 'xls', 'pdf', 'csv'];
const AMBER = '#F59E0B';
const GREEN = '#10B981';

type Palette = ReturnType<typeof import('./RequisitionUi').usePalette>;

export interface RequisitionReapprovalModalProps {
  visible: boolean;
  organizationId: string;
  /** Opened from a row: skip the picker. */
  target: ReplaceableUpload | null;
  uploads: ReplaceableUpload[];
  approvers: RequisitionApprover[];
  approversLoading?: boolean;
  approversError?: string;
  onRetryApprovers?: () => void;
  palette: Palette;
  onClose: () => void;
  onDone?: () => void;
}

export default function RequisitionReapprovalModal({
  visible, organizationId, target, uploads, approvers, approversLoading = false, approversError = '',
  onRetryApprovers, palette, onClose, onDone,
}: RequisitionReapprovalModalProps) {
  const [chosen, setChosen] = useState<ReplaceableUpload | null>(target);
  const [details, setDetails] = useState<ReapprovalUpload | null>(null);
  const [loading, setLoading] = useState(false);
  const [file, setFile] = useState<PickedFile | null>(null);
  const [note, setNote] = useState('');
  const [approverId, setApproverId] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (!visible) return;
    setChosen(target);
    setDetails(null);
    setFile(null);
    setNote('');
    setApproverId('');
    setError(null);
  }, [visible, target]);

  useEffect(() => {
    if (!visible || !chosen) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setDetails(null);
    fetchReapprovalUpload({ organizationId, batchId: chosen.batchId, requisitionId: chosen.requisitionId })
      .then((data) => {
        if (cancelled) return;
        setDetails(data);
        // Same approver by default; procurement may pick another.
        setApproverId((previous) => previous || data.approver?.id || '');
      })
      .catch((e) => { if (!cancelled) setError(friendlyError(e, 'Could not load this upload.')); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [visible, chosen, organizationId]);

  const eligible = useMemo(() => details?.sites.filter((site) => site.eligible) || [], [details]);
  const locked = useMemo(() => details?.sites.filter((site) => !site.eligible) || [], [details]);
  const approvedAgain = eligible.filter((site) => site.status === 'approved').length;
  const approverKnown = approvers.some((user) => user.id === approverId);
  const amberText = toneText(AMBER, palette.isDark);

  const pick = async () => {
    try {
      const doc = await pickDocument({ extensions: QUOTE_EXTENSIONS, maxBytes: 10 * 1024 * 1024 });
      if (doc) setFile({ uri: doc.uri, name: doc.name, type: doc.mimeType });
    } catch (e) {
      toast.fromError(e, 'Could not pick the file.');
    }
  };

  const send = async () => {
    if (!chosen || !details || !file || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const data = await replaceComparisonFile({
        organizationId,
        batchId: chosen.batchId,
        requisitionId: chosen.requisitionId,
        file,
        note,
        targetApproverId: approverId,
      });
      toast.success(
        `Comparison file replaced (Rev ${data.revision})`,
        `${data.updated_count} requisition(s) sent for re-approval.` +
          (data.approved_earlier_count ? ` ${data.approved_earlier_count} approved site(s) need approval again.` : '') +
          (data.locked?.length ? ` ${data.locked.length} locked site(s) kept the old file.` : '') +
          (data.failed_ids?.length ? ` ${data.failed_ids.length} could not be updated; refresh and retry.` : '') +
          (data.notification_warning ? ' A notification could not be sent; the approver can still see it in the app.' : '')
      );
      onDone?.();
      onClose();
    } catch (e) {
      setError(friendlyError(e, 'Could not replace the comparison file.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const submit = () => {
    setError(null);
    if (!chosen || !details) return;
    if (!file) { setError('Attach the corrected comparison file.'); return; }
    if (approversLoading || approversError || !approverKnown) {
      setError('Choose an available Org Super Admin or Ops Super Admin approver.');
      return;
    }
    if (approvedAgain > 0) {
      Alert.alert(
        'Approval needed again',
        `${approvedAgain} site(s) were already approved on the old file. They will go back to Pending Approval and need approval again. Continue?`,
        [{ text: 'Cancel', style: 'cancel' }, { text: 'Continue', onPress: send }]
      );
      return;
    }
    send();
  };

  const canSubmit = !!details && eligible.length > 0 && !!file && approverKnown && !approversLoading && !approversError;

  return (
    <SheetModal
      visible={visible}
      title="Replace Comparison File"
      subtitle="Upload the corrected file and send it back to the approver for re-approval."
      onClose={onClose}
      palette={palette}
      footer={
        <>
          <Btn label="Cancel" outline color={palette.subtext} onPress={onClose} />
          <Btn
            label={`Send for Re-approval${eligible.length ? ` (${eligible.length})` : ''}`}
            icon="refresh"
            color="#B45309"
            onPress={submit}
            loading={submitting}
            disabled={!canSubmit}
          />
        </>
      }
    >
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {error ? <View style={ui.errorBox}><Text style={[ui.errorText, palette.isDark === false && ui.errorTextLight]}>{error}</Text></View> : null}

        {!chosen ? (
          <View>
            <Text style={[ui.label, { color: palette.text, marginTop: 0 }]}>1. Choose the upload to correct</Text>
            <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 10 }}>Uploads already sent for approval, newest first.</Text>
            {uploads.length === 0 ? (
              <View style={[ui.card, { borderColor: palette.border, backgroundColor: palette.card, alignItems: 'center' }]}>
                <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 13, textAlign: 'center' }}>
                  No uploads can be corrected right now. Only files sent for approval, and not yet turned into a PO, can be replaced.
                </Text>
              </View>
            ) : uploads.map((upload) => (
              <TouchableOpacity
                key={upload.key}
                onPress={() => setChosen(upload)}
                accessibilityRole="button"
                style={[ui.row, ui.card, { borderColor: palette.border, backgroundColor: palette.card, marginBottom: 8, padding: 12 }]}
              >
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={{ color: palette.text, fontFamily: 'Urbanist-Bold', fontSize: 13 }} numberOfLines={1}>{upload.label}</Text>
                  <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 2 }} numberOfLines={1}>
                    {upload.fileName || 'No file attached'} · {upload.siteCount} site{upload.siteCount === 1 ? '' : 's'}
                  </Text>
                </View>
                <RevPill revision={upload.revision} palette={palette} />
              </TouchableOpacity>
            ))}
          </View>
        ) : loading || !details ? (
          <View style={{ paddingVertical: 40, alignItems: 'center' }}>
            {loading ? <ActivityIndicator color={ACCENT} /> : null}
            <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 8 }}>{loading ? 'Loading upload…' : 'Upload unavailable.'}</Text>
            {!loading && !target ? (
              <TouchableOpacity onPress={() => setChosen(null)} style={{ marginTop: 10 }}>
                <Text style={{ color: toneText(ACCENT, palette.isDark), fontFamily: 'Urbanist-Bold', fontSize: 12 }}>Choose another upload</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : (
          <View>
            {!target ? (
              <TouchableOpacity onPress={() => setChosen(null)} style={[ui.row, { marginBottom: 8 }]} accessibilityRole="button">
                <Ionicons name="arrow-back" size={14} color={toneText(ACCENT, palette.isDark)} />
                <Text style={{ color: toneText(ACCENT, palette.isDark), fontFamily: 'Urbanist-Bold', fontSize: 12, marginLeft: 4 }}>Choose another upload</Text>
              </TouchableOpacity>
            ) : null}

            <Text style={[ui.label, { color: palette.text, marginTop: 0 }]}>Sites in this upload</Text>
            {details.sites.map((site) => {
              const tone = site.eligible ? (site.status === 'approved' ? amberText : toneText(GREEN, palette.isDark)) : palette.subtext;
              return (
                <View
                  key={site.id}
                  style={[ui.row, { padding: 10, borderRadius: 10, borderWidth: 1, borderColor: palette.border, marginBottom: 6, opacity: site.eligible ? 1 : 0.6 }]}
                >
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={{ color: palette.text, fontFamily: 'Urbanist-Bold', fontSize: 12 }} numberOfLines={2}>{site.label}</Text>
                    <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 2 }}>{formatINR(site.amount)}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end', maxWidth: '50%' }}>
                    <Text style={{ color: palette.text, fontFamily: 'Urbanist-Bold', fontSize: 11 }}>{statusLabel(site.status)}</Text>
                    <View style={[ui.row, { marginTop: 2 }]}>
                      {!site.eligible ? <Ionicons name="lock-closed" size={11} color={tone} style={{ marginRight: 3 }} /> : null}
                      <Text style={{ color: tone, fontFamily: site.status === 'approved' && site.eligible ? 'Urbanist-Bold' : 'Urbanist-Medium', fontSize: 11, textAlign: 'right' }}>
                        {site.eligible
                          ? (site.status === 'approved' ? 'Will need approval again' : 'Gets the new file')
                          : `Locked: ${site.blocked_reason}`}
                      </Text>
                    </View>
                  </View>
                </View>
              );
            })}
            <View style={{ padding: 10, borderRadius: 10, borderWidth: 1, borderColor: AMBER + '55', backgroundColor: AMBER + '1A', marginTop: 4 }}>
              <Text style={{ color: amberText, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>
                {eligible.length} site{eligible.length === 1 ? '' : 's'} will get the new file.
                {approvedAgain > 0 ? ` ${approvedAgain} of them ${approvedAgain === 1 ? 'was' : 'were'} already approved and will need approval again.` : ''}
                {locked.length > 0 ? ` ${locked.length} site${locked.length === 1 ? ' is' : 's are'} locked (PO issued or delivery received) and will keep the old file.` : ''}
              </Text>
            </View>

            <Text style={[ui.label, { color: palette.text }]}>Current file (Rev {details.revision})</Text>
            {details.file.url ? (
              <TouchableOpacity onPress={() => openDocumentUrl(resolveStorageUrl(details.file.url))} style={ui.row} accessibilityRole="link">
                <Ionicons name="document-attach-outline" size={16} color={toneText(ACCENT, palette.isDark)} />
                <Text style={{ fontFamily: 'Urbanist-Bold', color: toneText(ACCENT, palette.isDark), marginLeft: 6, flex: 1 }} numberOfLines={1}>
                  {details.file.name || 'View file'}
                </Text>
              </TouchableOpacity>
            ) : <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>No file attached</Text>}

            <Text style={[ui.label, { color: palette.text }]}>Corrected comparison file * (.xlsx / .pdf / .csv)</Text>
            <TouchableOpacity onPress={pick} style={[ui.row, ui.input, { backgroundColor: palette.input }]} accessibilityRole="button">
              <Ionicons name="attach" size={18} color={amberText} />
              <Text style={{ color: file ? palette.text : palette.subtext, marginLeft: 8, flex: 1 }} numberOfLines={1}>
                {file ? `Rev ${details.revision + 1}: ${file.name}` : 'Attach the corrected file'}
              </Text>
              {file ? (
                <IconButton icon="close-circle" size={18} color={palette.subtext} accessibilityLabel="Remove file" onPress={() => setFile(null)} style={{ minWidth: 28, minHeight: 28 }} />
              ) : null}
            </TouchableOpacity>

            <Text style={[ui.label, { color: palette.text }]}>What was corrected? (optional, shown to the approver)</Text>
            <TextInput
              value={note}
              onChangeText={setNote}
              maxLength={1000}
              multiline
              placeholder="e.g. Fixed the Noida quantity and the Plaza rate"
              placeholderTextColor={palette.subtext}
              style={[ui.input, { backgroundColor: palette.input, color: palette.text, minHeight: 64, textAlignVertical: 'top' }]}
            />

            <Text style={[ui.label, { color: palette.text }]}>Approver</Text>
            <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginBottom: 6 }}>
              {details.approver ? `Currently with ${details.approver.name}. Keep them or choose someone else.` : 'Choose who should review the corrected file.'}
            </Text>
            <RequisitionApproverPicker
              approvers={approvers}
              value={approverId}
              onChange={setApproverId}
              loading={approversLoading}
              error={approversError}
              onRetry={onRetryApprovers}
              palette={palette}
            />
          </View>
        )}
      </ScrollView>
    </SheetModal>
  );
}

/** Small "Rev N" pill (amber once the file has been replaced). */
export function RevPill({ revision, palette }: { revision: number; palette: Palette }) {
  const replaced = revision > 1;
  const color = replaced ? AMBER : palette.subtext;
  return (
    <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, borderWidth: 1, borderColor: color + '55', backgroundColor: replaced ? AMBER + '1A' : 'transparent' }}>
      <Text style={{ color: replaced ? toneText(AMBER, palette.isDark) : palette.subtext, fontFamily: 'Urbanist-Bold', fontSize: 10 }}>Rev {revision}</Text>
    </View>
  );
}
