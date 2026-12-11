// @ts-nocheck
/**
 * Delivery challan for an approved monthly requisition (web DeliveryChallanModal).
 * The property admin / ops super admin attaches the challan (photo or PDF), enters what
 * actually arrived against what is still pending, and confirms. The server adds the
 * confirmed quantities to stock through the DB RPC confirm_requisition_delivery();
 * anything short stays pending for the next challan.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, ScrollView, TouchableOpacity, Alert, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Crypto from 'expo-crypto';
import { openDocumentUrl, pickDocument } from '@/components/ppm/mobile/pickDocument';
import { confirmRequisitionDelivery, fetchRequisitionDeliveries } from '@/services/procurementRequisitionsService';
import { ACCENT, Btn, SheetModal, ui } from './RequisitionUi';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import { toneText } from './CatalogUi';
import { DateField } from '@/components/ops/Select';

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
// Same limit web enforces before upload (hosting refuses bodies over ~4.5 MB).
const MAX_PDF_BYTES = 4 * 1024 * 1024;

export default function DeliveryChallanModal({ visible, requisitionId, title, palette, onClose, onConfirmed }) {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lines, setLines] = useState([]);
  const [pastChallans, setPastChallans] = useState([]);
  const [canUpload, setCanUpload] = useState(false);
  const [blockedReason, setBlockedReason] = useState<string | null>(null);
  const [file, setFile] = useState(null); // { uri, name, type, size }
  const [challanNumber, setChallanNumber] = useState('');
  const [challanDate, setChallanDate] = useState(today());
  const [received, setReceived] = useState<Record<string, string>>({});
  const [remarks, setRemarks] = useState<Record<string, string>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  // One key per challan being entered, so a double tap or retry cannot add stock twice.
  const [idempotencyKey, setIdempotencyKey] = useState(() => Crypto.randomUUID());

  const load = useCallback(async () => {
    if (!requisitionId) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await fetchRequisitionDeliveries(requisitionId);
      const next = data.lines || [];
      setLines(next);
      setPastChallans(data.deliveries || []);
      setCanUpload(Boolean(data.can_upload));
      setBlockedReason(data.blocked_reason || null);
      setReceived(Object.fromEntries(next.map((l) => [l.catalog_item_id, l.pending_qty > 0 ? fmt(l.pending_qty) : '0'])));
      setRemarks({});
    } catch (e) {
      setLoadError(friendlyError(e, 'Could not load the delivery details.'));
    } finally {
      setLoading(false);
    }
  }, [requisitionId]);

  useEffect(() => {
    if (visible) {
      setFile(null);
      setChallanNumber('');
      setChallanDate(today());
      setSubmitError(null);
      setIdempotencyKey(Crypto.randomUUID());
      load();
    }
  }, [visible, load]);

  const pendingLines = useMemo(() => lines.filter((l) => l.pending_qty > 0), [lines]);
  const fullyReceived = lines.length > 0 && pendingLines.length === 0;
  const entered = useMemo(() => pendingLines
    .map((l) => ({ line: l, qty: Number(received[l.catalog_item_id]) }))
    .filter((e) => Number.isFinite(e.qty) && e.qty > 0), [pendingLines, received]);
  const invalidLine = pendingLines.find((l) => {
    const raw = received[l.catalog_item_id];
    if (raw === undefined || raw === '') return false;
    const qty = Number(raw);
    return !Number.isFinite(qty) || qty < 0 || qty > l.pending_qty + 1e-9;
  });
  const totalUnits = entered.reduce((s, e) => s + e.qty, 0);
  const formError = !file ? 'Attach the delivery challan.'
    : !String(file.type || '').startsWith('image/') && (file.size || 0) > MAX_PDF_BYTES ? 'The challan PDF must be 4 MB or smaller. Upload a photo of it instead, or a smaller PDF.'
    : !challanNumber.trim() ? 'Enter the challan number.'
    : !/^\d{4}-\d{2}-\d{2}$/.test(challanDate) ? 'Enter the challan date as YYYY-MM-DD.'
    : invalidLine ? `Received quantity for ${invalidLine.item_name} must be between 0 and ${fmt(invalidLine.pending_qty)}.`
    : entered.length === 0 ? 'Enter the received quantity for at least one item.'
    : null;

  const takePhoto = async (fromCamera: boolean) => {
    try {
      const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('Permission needed', fromCamera ? 'Allow camera access to photograph the challan.' : 'Allow photo access to choose the challan.');
        return;
      }
      const opts = { mediaTypes: ['images'], quality: 0.6, allowsEditing: false };
      const result = fromCamera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      if (result.canceled || !result.assets?.[0]) return;
      const a = result.assets[0];
      const name = a.fileName || `challan_${Date.now()}.jpg`;
      setFile({ uri: a.uri, name, type: a.mimeType || 'image/jpeg', size: a.fileSize || 0 });
    } catch (e) {
      toast.fromError(e, 'Could not get the photo.');
    }
  };

  const pickPdf = async () => {
    try {
      const doc = await pickDocument({ extensions: ['pdf', 'jpg', 'jpeg', 'png'], maxBytes: 10 * 1024 * 1024 });
      if (doc) setFile({ uri: doc.uri, name: doc.name, type: doc.mimeType, size: doc.size });
    } catch (e) {
      toast.fromError(e, 'Could not pick the file.');
    }
  };

  const chooseFile = () => {
    Alert.alert('Attach challan', 'Photo or PDF of the delivery challan', [
      { text: 'Take photo', onPress: () => takePhoto(true) },
      { text: 'Choose photo', onPress: () => takePhoto(false) },
      { text: 'Choose PDF', onPress: pickPdf },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const submittingRef = useRef(false);
  const confirm = () => {
    if (submittingRef.current) return;
    if (formError) {
      setSubmitError(formError);
      return;
    }
    Alert.alert(
      'Confirm delivery',
      `Challan ${challanNumber.trim()} (${challanDate}): ${entered.length} item(s), ${fmt(totalUnits)} unit(s) will be added to this property's stock.`,
      [{ text: 'Back', style: 'cancel' }, { text: 'Confirm', onPress: submit }]
    );
  };

  const submit = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await confirmRequisitionDelivery(requisitionId, {
        file: { uri: file.uri, name: file.name, type: file.type },
        challanNumber,
        challanDate,
        idempotencyKey,
        lines: entered.map((e) => ({
          catalog_item_id: e.line.catalog_item_id,
          received_qty: e.qty,
          remarks: remarks[e.line.catalog_item_id] || '',
        })),
      });
      const msg = `Challan ${challanNumber.trim()} saved. ${entered.length} item(s) added to stock.`;
      onConfirmed?.(msg);
      toast.success('Delivery confirmed', msg);
      setFile(null);
      setChallanNumber('');
      setChallanDate(today());
      setIdempotencyKey(Crypto.randomUUID());
      await load();
    } catch (e) {
      setSubmitError(friendlyError(e, 'Could not save the challan.'));
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  // Always rendered (SheetModal keeps its last content while it slides out).
  const showForm = !loading && !loadError && canUpload && !fullyReceived;

  return (
    <SheetModal
      visible={visible}
      title="Delivery Challan"
      subtitle={title}
      onClose={onClose}
      palette={palette}
      footer={showForm ? (
        <>
          <Btn label="Close" outline color={palette.subtext} onPress={onClose} />
          <Btn label="Review & Confirm" icon="checkmark-done" onPress={confirm} loading={submitting} />
        </>
      ) : null}
    >
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {loading ? <ActivityIndicator color={ACCENT} style={{ marginTop: 30 }} /> : null}
        {loadError ? <View style={ui.errorBox}><Text style={[ui.errorText, palette?.isDark === false && ui.errorTextLight]}>{loadError}</Text></View> : null}

        {!loading && !loadError ? (
          <>
            {pastChallans.length > 0 ? (
              <View style={{ marginBottom: 12 }}>
                <Text style={[ui.label, { color: palette.text, marginTop: 0 }]}>Challans already received</Text>
                {pastChallans.map((c) => (
                  <TouchableOpacity key={c.id} onPress={() => c.file_url && openDocumentUrl(c.file_url)}
                    style={[ui.card, { borderColor: palette.border, backgroundColor: palette.card, marginBottom: 6, padding: 10 }]}>
                    <View style={[ui.row, { justifyContent: 'space-between' }]}>
                      <Text style={{ color: palette.text, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>#{c.challan_number || '—'} · {c.challan_date || ''}</Text>
                      <Ionicons name="document-outline" size={16} color={ACCENT} />
                    </View>
                    <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 2 }}>
                      {c.total_items} item(s) · {fmt(Number(c.total_qty) || 0)} unit(s){c.confirmed_by ? ` · by ${c.confirmed_by}` : ''}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}

            {fullyReceived ? (
              <View style={[ui.card, { borderColor: '#10B98155', backgroundColor: 'rgba(16,185,129,0.08)' }]}>
                <Text style={{ fontFamily: 'Urbanist-Bold', color: toneText('#10B981', palette.isDark) }}>Everything on this requisition has been received.</Text>
              </View>
            ) : null}

            {!fullyReceived && blockedReason ? (
              <View style={[ui.card, { borderColor: '#F59E0B55', backgroundColor: 'rgba(245,158,11,0.08)' }]}>
                <Text style={{ color: toneText('#F59E0B', palette.isDark), fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{blockedReason}</Text>
              </View>
            ) : null}

            {/* Read-only progress when the form is not shown */}
            {!showForm && lines.length > 0 ? lines.map((l) => (
              <View key={l.catalog_item_id} style={{ paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: palette.border }}>
                <Text style={{ color: palette.text, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{l.item_name}</Text>
                <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>
                  Ordered {fmt(l.ordered_qty)} · Received {fmt(l.received_qty)} · Pending {fmt(l.pending_qty)} {l.unit}
                </Text>
              </View>
            )) : null}

            {showForm ? (
              <>
                {submitError ? <View style={ui.errorBox}><Text style={[ui.errorText, palette?.isDark === false && ui.errorTextLight]}>{submitError}</Text></View> : null}

                <Text style={[ui.label, { color: palette.text }]}>Challan photo / PDF *</Text>
                <TouchableOpacity onPress={chooseFile} style={[ui.row, ui.input, { backgroundColor: palette.input }]}>
                  <Ionicons name={file ? 'document-attach' : 'camera-outline'} size={18} color={ACCENT} />
                  <Text style={{ color: file ? palette.text : palette.subtext, marginLeft: 8, flex: 1 }} numberOfLines={1}>
                    {file ? file.name : 'Attach the delivery challan'}
                  </Text>
                </TouchableOpacity>

                <View style={[ui.row, { gap: 10 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[ui.label, { color: palette.text }]}>Challan number *</Text>
                    <TextInput value={challanNumber} onChangeText={setChallanNumber} placeholder="e.g. DC-1043"
                      placeholderTextColor={palette.subtext} style={[ui.input, { backgroundColor: palette.input, color: palette.text }]} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[ui.label, { color: palette.text }]}>Challan date *</Text>
                    <DateField value={challanDate} onChange={setChallanDate} style={{ marginBottom: 0 }} />
                  </View>
                </View>

                <Text style={[ui.label, { color: palette.text, fontSize: 14 }]}>Received now ({pendingLines.length} pending)</Text>
                {pendingLines.map((l) => {
                  const bad = invalidLine?.catalog_item_id === l.catalog_item_id;
                  return (
                    <View key={l.catalog_item_id} style={{ paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: palette.border }}>
                      <View style={[ui.row, { justifyContent: 'space-between' }]}>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                          <Text style={{ color: palette.text, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{l.item_name}</Text>
                          <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>
                            Ordered {fmt(l.ordered_qty)} · Received {fmt(l.received_qty)} · Pending {fmt(l.pending_qty)} {l.unit}
                          </Text>
                        </View>
                        <TextInput
                          value={received[l.catalog_item_id] ?? ''}
                          onChangeText={(v) => setReceived((p) => ({ ...p, [l.catalog_item_id]: v.replace(/[^0-9.]/g, '') }))}
                          keyboardType="decimal-pad"
                          style={[ui.input, { width: 80, textAlign: 'center', backgroundColor: palette.input, color: palette.text, borderWidth: bad ? 1 : 0, borderColor: '#F43F5E' }]}
                        />
                      </View>
                      <TextInput
                        value={remarks[l.catalog_item_id] || ''}
                        onChangeText={(v) => setRemarks((p) => ({ ...p, [l.catalog_item_id]: v }))}
                        placeholder="Remarks (optional)"
                        placeholderTextColor={palette.subtext}
                        style={[ui.input, { backgroundColor: palette.input, color: palette.text, marginTop: 6, paddingVertical: 6, fontSize: 12 }]}
                      />
                    </View>
                  );
                })}
                <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 10 }}>
                  {entered.length} item(s), {fmt(totalUnits)} unit(s) will be added to stock.
                </Text>
              </>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </SheetModal>
  );
}
