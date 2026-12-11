/**
 * Mark payment completed — port of web components/accounts/MarkPaidModal.tsx.
 * UTR (required), paid amount, payment date, proof upload (POST /api/accounts/upload) and remarks,
 * then PATCH /api/accounts/payments/[id] { action: 'complete' }. The aligner's invoice override
 * reason is shown before money moves, never as a gate.
 *
 * Proof: web accepts "application/pdf,image/*". Mobile offers camera, photo library or a document
 * (PDF or image file) from the system picker.
 *
 *   <MarkPaidSheet visible={!!payment} payment={payment} orgId={orgId} onClose={...} onDone={...} />
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, Alert, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { Sheet, Field, Btn, toneText } from '@/components/procurement/CatalogUi';
import { pickDocument } from '@/components/ppm/mobile/pickDocument';
import { inr } from '@/services/accounts/roles';
import { completePayment, uploadAccountsFile } from '@/services/accountsService';
import { toast } from '@/lib/toast';
import { useTrackerTheme, OptionalDateField, SummaryBox, SummaryRow, WarnBox, useWarnText } from './TrackerUi';

const MAX_BYTES = 15 * 1024 * 1024; // server: "File exceeds 15MB"

export default function MarkPaidSheet({ visible, payment, orgId, onClose, onDone }: {
  visible: boolean;
  payment: any | null;
  orgId?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [shown, setShown] = useState<any | null>(null);
  const [seq, setSeq] = useState(0);
  useEffect(() => {
    if (payment) { setShown(payment); setSeq((n) => n + 1); }
  }, [payment]);
  if (!shown) return null;
  return <MarkPaidBody key={`${shown.id}-${seq}`} visible={visible && !!payment} payment={shown} orgId={orgId} onClose={onClose} onDone={onDone} />;
}

type Picked = { uri: string; name: string; mimeType: string; size?: number };

async function pickProof(source: 'camera' | 'gallery' | 'document'): Promise<Picked | null> {
  if (source === 'document') {
    const doc = await pickDocument({ extensions: ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'heic'], maxBytes: MAX_BYTES });
    return doc ? { uri: doc.uri, name: doc.name, mimeType: doc.mimeType, size: doc.size } : null;
  }
  const perm = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error(source === 'camera' ? 'Allow camera access to take a photo.' : 'Allow photo access to pick a picture.');
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.8, allowsEditing: false };
  const res = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  if ((a.fileSize ?? 0) > MAX_BYTES) throw new Error('File exceeds 15MB');
  const mime = a.mimeType && a.mimeType.startsWith('image/') ? a.mimeType : 'image/jpeg';
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const base = (a.fileName || `payment-proof-${Date.now()}`).replace(/\.[^.]*$/, '').replace(/[\\/:]/g, '_');
  return { uri: a.uri, name: `${base}.${ext}`, mimeType: mime, size: a.fileSize };
}

function MarkPaidBody({ visible, payment, orgId: orgIdProp, onClose, onDone }: any) {
  const t = useTrackerTheme();
  const w = useWarnText();
  // The org travels with every call: without it a master admin or multi-org user is refused.
  const orgId = orgIdProp ?? payment.organization_id ?? '';
  const [paidAmount, setPaidAmount] = useState(String(Math.round(Number(payment.requested_amount) * 100) / 100));
  const [paymentDate, setPaymentDate] = useState('');
  const [utr, setUtr] = useState('');
  const [proof, setProof] = useState<{ url: string; file_name: string } | null>(null);
  const [remarks, setRemarks] = useState('');
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const upload = async (source: 'camera' | 'gallery' | 'document') => {
    let file: Picked | null = null;
    try {
      file = await pickProof(source);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the picker');
      return;
    }
    if (!file) return;
    setUploading(true); setError(null);
    try {
      const d = await uploadAccountsFile(orgId || undefined, file);
      setProof(d);
    } catch (e) {
      const status = e?.status;
      setError(status ? `Proof not uploaded: ${e.message || `HTTP ${status}`}` : 'Proof not uploaded: the connection failed. Try again.');
    } finally {
      setUploading(false);
    }
  };

  const chooseSource = () => {
    Alert.alert('Payment proof', 'Upload screenshot / voucher', [
      { text: 'Take a photo', onPress: () => upload('camera') },
      { text: 'Choose a photo', onPress: () => upload('gallery') },
      { text: 'Choose a file (PDF / image)', onPress: () => upload('document') },
      { text: 'Cancel', style: 'cancel' },
    ], { cancelable: true });
  };

  const submit = async () => {
    if (savingRef.current) return;
    if (!utr.trim()) { setError('UTR number is required'); return; }
    savingRef.current = true;
    setSaving(true); setError(null);
    try {
      await completePayment(payment.id, orgId || undefined, {
        utr_no: utr.trim(),
        paid_amount: paidAmount ? Number(paidAmount) : undefined,
        payment_date: paymentDate || undefined,
        payment_proof_url: proof?.url,
        remarks: remarks || undefined,
      });
      toast.success('Payment completed', `${payment.po_number || ''} · UTR ${utr.trim()}`);
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to complete');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const footer = (
    <>
      <Btn label="Cancel" outline color={t.subtext} onPress={onClose} style={{ flex: 1 }} />
      <Btn label="Confirm payment" color={t.primaryFill} onPress={submit} disabled={saving || uploading} loading={saving} style={{ flex: 2 }} />
    </>
  );

  return (
    <Sheet visible={visible} onClose={onClose} title={`Mark payment completed · ${payment.po_number || ''}`} footer={footer}>
      <View style={{ paddingTop: 4 }}>
        {payment.invoice_override_reason ? (
          <WarnBox>
            <Text style={{ color: w.strong, fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.5, textTransform: 'uppercase' }}>
              Aligned without a verified invoice
            </Text>
            {payment.invoice_match_at_align ? (
              <Text style={{ color: w.soft, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 }}>
                Invoice check at the time: {payment.invoice_match_at_align.replace(/_/g, ' ')}
              </Text>
            ) : null}
            <Text style={{ color: w.strong, fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 6 }}>{payment.invoice_override_reason}</Text>
          </WarnBox>
        ) : null}

        <SummaryBox>
          <SummaryRow label="Vendor" value={payment.vendor_name || '—'} />
          <SummaryRow label="Requested" value={inr(payment.requested_amount)} />
          {payment.payment_term ? <SummaryRow label="Term" value={payment.payment_term} /> : null}
        </SummaryBox>

        <View style={{ flexDirection: 'row', gap: 10 }}>
          <Field label="Paid amount (₹)" value={paidAmount} onChangeText={setPaidAmount} keyboardType="decimal-pad" style={{ flex: 1 }} />
          <OptionalDateField label="Payment date" value={paymentDate} onChange={setPaymentDate} style={{ flex: 1 }} />
        </View>
        <Field label="UTR number *" value={utr} onChangeText={setUtr} placeholder="e.g. ICICN42025103159071701" autoCapitalize="characters" autoCorrect={false} />

        <Text style={{ color: t.subtext, fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.5, marginBottom: 6, textTransform: 'uppercase' }}>Payment proof</Text>
        <TouchableOpacity
          onPress={chooseSource}
          disabled={uploading}
          accessibilityRole="button"
          style={{ flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderStyle: 'dashed', borderColor: t.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 12, marginBottom: 12 }}
        >
          {uploading ? (
            <ActivityIndicator size="small" color={t.subtext} />
          ) : (
            <Ionicons name={proof ? 'document-text-outline' : 'cloud-upload-outline'} size={16} color={t.subtext} />
          )}
          <Text style={{ color: t.subtext, fontFamily: 'Urbanist-Regular', fontSize: 14, marginLeft: 8, flex: 1 }} numberOfLines={1}>
            {uploading ? 'Uploading…' : proof ? proof.file_name : 'Upload screenshot / voucher'}
          </Text>
        </TouchableOpacity>

        <Field label="Remarks" value={remarks} onChangeText={setRemarks} />
        <Text style={{ color: t.muted, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>On confirm, the UTR is emailed to procurement + accounts (if email is configured).</Text>
        {error ? <Text style={{ color: toneText('#EF4444', t.isDark), fontFamily: 'Urbanist-Regular', fontSize: 13, marginTop: 10 }}>{error}</Text> : null}
      </View>
    </Sheet>
  );
}
