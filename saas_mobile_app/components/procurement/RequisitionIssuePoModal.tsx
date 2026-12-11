/**
 * Issue PO sheet for an approved monthly requisition — mobile port of the web
 * MonthlyRequisitionsTab "Issue Purchase Order (PO)" modal and handleIssuePo.
 *
 * Same fields and defaults as web: PO number (prefilled PO-<year>-<4 digits>), final PO amount
 * (prefilled with the site quote / estimate), vendor name (prefilled from the quote), expected
 * delivery date, an optional PO document (.pdf / .png / .jpg / .jpeg / .xlsx, or a photo) and site
 * delivery notes. PATCH /api/procurement/requisitions/[id] action=issue_po moves it to `ordered`
 * and the server alerts the site team on WhatsApp and email.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, ScrollView, Alert, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import Tap from '@/components/ui/Tap';
import { DateField } from '@/components/ops/Select';
import { OC, OF, OR } from '@/components/ops/theme';
import { pickDocument } from '@/components/ppm/mobile/pickDocument';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import {
  MONTH_NAMES,
  issuePurchaseOrder,
  type MonthlyRequisition,
  type PickedFile,
} from '@/services/procurementRequisitionsService';
import { Btn, SheetModal, formatINR, siteEstimate, ui } from './RequisitionUi';

const PO_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'xlsx'];
const SUCCESS = '#10B981';

/** web: siteVendorQuotation(req)?.total_quoted_amount ?? siteEstimatedAmount(req) */
function approvedAmount(req: MonthlyRequisition | null): number {
  const quoted = req?.vendor_quotation?.total_quoted_amount;
  return quoted !== undefined && quoted !== null ? Number(quoted) || 0 : siteEstimate(req);
}

interface Props {
  visible: boolean;
  requisition: MonthlyRequisition | null;
  palette: any;
  onClose: () => void;
  onDone: () => void;
}

export default function RequisitionIssuePoModal({ visible, requisition: requisitionProp, palette, onClose, onDone }: Props) {
  // Keep the last requisition while the sheet slides out (callers clear it on close).
  const last = useRef<MonthlyRequisition | null>(requisitionProp);
  if (requisitionProp) last.current = requisitionProp;
  const requisition = requisitionProp || last.current;

  const [poNumber, setPoNumber] = useState('');
  const [vendorName, setVendorName] = useState('');
  const [amount, setAmount] = useState('');
  const [deliveryDate, setDeliveryDate] = useState('');
  const [notes, setNotes] = useState('');
  const [file, setFile] = useState<PickedFile | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  // Web prefills on open.
  useEffect(() => {
    if (!visible || !requisitionProp) return;
    setPoNumber(`PO-${requisitionProp.requisition_year}-${String(Math.floor(1000 + Math.random() * 9000))}`);
    setVendorName(requisitionProp.vendor_quotation?.vendor_name || '');
    setAmount(String(approvedAmount(requisitionProp)));
    setDeliveryDate('');
    setNotes('');
    setFile(null);
    setError(null);
  }, [visible, requisitionProp?.id]);

  if (!requisition) return null;

  const monthName = MONTH_NAMES[(requisition.requisition_month || 1) - 1] || 'Month';
  const floor = requisition.floor_tag && requisition.floor_tag !== 'All Floors' ? ` (${requisition.floor_tag})` : '';
  const siteLabel = `${requisition.property?.name || 'Property'}${floor}`;

  const pickFile = async () => {
    try {
      const doc = await pickDocument({ extensions: PO_EXTENSIONS, maxBytes: 10 * 1024 * 1024 });
      if (doc) setFile({ uri: doc.uri, name: doc.name, type: doc.mimeType });
    } catch (e) {
      toast.fromError(e, 'Could not pick the file.');
    }
  };

  const pickPhoto = async () => {
    try {
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.85, allowsEditing: false });
      const asset = result.canceled ? null : result.assets?.[0];
      if (!asset) return;
      const type = asset.mimeType || 'image/jpeg';
      const ext = type.includes('png') ? 'png' : 'jpg';
      setFile({ uri: asset.uri, name: asset.fileName || `po_photo_${Date.now()}.${ext}`, type });
    } catch (e) {
      toast.fromError(e, 'Could not open your photos.');
    }
  };

  const submit = () => {
    setError(null);
    // Web: PO number checked in code; vendor and amount are required form fields.
    if (!poNumber.trim()) return setError('Please enter a PO number.');
    if (!vendorName.trim()) return setError('Please enter the vendor name.');
    const value = Number(amount);
    if (!amount.trim() || !Number.isFinite(value) || value < 0) return setError('Please enter the final PO amount.');

    const go = async () => {
      if (busyRef.current) return;
      busyRef.current = true;
      setBusy(true);
      try {
        await issuePurchaseOrder(requisition.id, {
          poNumber: poNumber.trim(),
          vendorName: vendorName.trim(),
          totalPoAmount: amount.trim(),
          expectedDeliveryDate: deliveryDate,
          poNotes: notes,
          poFile: file,
        });
        toast.success(`PO #${poNumber.trim()} issued`, 'The site team has been alerted on WhatsApp and email.');
        onDone();
        onClose();
      } catch (e) {
        setError(friendlyError(e, 'Failed to issue Purchase Order.'));
      } finally {
        busyRef.current = false;
        setBusy(false);
      }
    };

    Alert.alert(
      'Issue this PO?',
      `PO #${poNumber.trim()} to ${vendorName.trim()} for ${formatINR(value)}.\n${siteLabel} · ${monthName} ${requisition.requisition_year}\n\nThe site team will be alerted. This can't be undone here.`,
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Issue PO', onPress: go }]
    );
  };

  const inputStyle = [ui.input, s.input, { backgroundColor: palette.input, color: palette.text }];
  const Label = ({ text, required }: { text: string; required?: boolean }) => (
    <Text style={[s.label, { color: palette.subtext }]}>
      {text}{required ? <Text style={{ color: OC.error }}> *</Text> : null}
    </Text>
  );

  return (
    <SheetModal
      visible={!!visible && !!requisitionProp}
      title="Issue PO"
      subtitle={`${siteLabel} · ${monthName} ${requisition.requisition_year}`}
      onClose={onClose}
      palette={palette}
      footer={(
        <>
          <Btn label="Cancel" outline color={palette.isDark ? '#94A3B8' : OC.textMuted} onPress={onClose} disabled={busy} />
          <Btn label="Issue PO" icon="cart-outline" color={OC.navy} onPress={submit} loading={busy} />
        </>
      )}
    >
      <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {error ? <View style={ui.errorBox}><Text style={[ui.errorText, palette?.isDark === false && ui.errorTextLight]}>{error}</Text></View> : null}

        <View style={[s.banner, { borderColor: SUCCESS + '55', backgroundColor: SUCCESS + (palette.isDark ? '1F' : '14') }]}>
          <Ionicons name="checkmark-circle" size={18} color={SUCCESS} />
          <View style={{ flex: 1, marginLeft: 8 }}>
            <Text style={[s.bannerTitle, { color: palette.text }]}>Approved for {formatINR(approvedAmount(requisition))}</Text>
            <Text style={[s.bannerText, { color: palette.subtext }]}>Issuing the PO alerts the site team on WhatsApp and email.</Text>
          </View>
        </View>

        <Label text="PO number" required />
        <TextInput value={poNumber} onChangeText={setPoNumber} placeholder="e.g. PO-2026-089" placeholderTextColor={palette.subtext} autoCapitalize="characters" style={inputStyle} />

        <Label text="Final PO amount (₹)" required />
        <TextInput value={amount} onChangeText={setAmount} placeholder="Total PO value" placeholderTextColor={palette.subtext} keyboardType="decimal-pad" style={inputStyle} />

        <Label text="Vendor name" required />
        <TextInput value={vendorName} onChangeText={setVendorName} placeholder="e.g. Reliable Spares & Supplies" placeholderTextColor={palette.subtext} style={inputStyle} />

        <DateField label="Expected delivery date" value={deliveryDate} onChange={setDeliveryDate} placeholder="Pick a date (optional)" />

        <Label text="PO document (optional)" />
        {file ? (
          <View style={[ui.row, s.fileRow, { backgroundColor: palette.input }]}>
            <Ionicons name="document-attach-outline" size={16} color={palette.isDark ? '#8AA5AC' : OC.navy} />
            <Text style={[s.fileName, { color: palette.text }]} numberOfLines={1}>{file.name}</Text>
            <Tap onPress={() => setFile(null)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove file">
              <Ionicons name="close-circle" size={18} color={palette.subtext} />
            </Tap>
          </View>
        ) : (
          <View style={[ui.row, { gap: 8, marginBottom: 12 }]}>
            <Tap onPress={pickFile} style={[s.pickBtn, { borderColor: palette.border, backgroundColor: palette.input }]} accessibilityRole="button" accessibilityLabel="Choose a PO file">
              <Ionicons name="document-outline" size={16} color={palette.isDark ? '#8AA5AC' : OC.navy} />
              <Text style={[s.pickText, { color: palette.text }]}>Choose file</Text>
            </Tap>
            <Tap onPress={pickPhoto} style={[s.pickBtn, { borderColor: palette.border, backgroundColor: palette.input }]} accessibilityRole="button" accessibilityLabel="Choose a photo of the PO">
              <Ionicons name="image-outline" size={16} color={palette.isDark ? '#8AA5AC' : OC.navy} />
              <Text style={[s.pickText, { color: palette.text }]}>Photo</Text>
            </Tap>
          </View>
        )}

        <Label text="Site delivery notes" />
        <TextInput
          value={notes}
          onChangeText={setNotes}
          multiline
          placeholder="e.g. Delivered in 2 lots. Site team to check quantities on arrival."
          placeholderTextColor={palette.subtext}
          style={[...inputStyle, { minHeight: 80, textAlignVertical: 'top' }]}
        />
      </ScrollView>
    </SheetModal>
  );
}

const s = StyleSheet.create({
  label: { fontFamily: 'Urbanist-Bold', fontSize: 13, marginBottom: 7, marginTop: 4 },
  input: { marginBottom: 12, borderRadius: OR.md, fontFamily: OF.body },
  banner: { flexDirection: 'row', alignItems: 'flex-start', borderWidth: 1, borderRadius: OR.md, padding: 12, marginBottom: 14 },
  bannerTitle: { fontFamily: OF.display, fontSize: 13 },
  bannerText: { fontFamily: OF.body, fontSize: 12, marginTop: 2 },
  fileRow: { minHeight: 46, borderRadius: OR.md, paddingHorizontal: 12, marginBottom: 12, gap: 8 },
  fileName: { flex: 1, fontFamily: OF.body, fontSize: 13 },
  pickBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 46, borderRadius: OR.md, borderWidth: 1 },
  pickText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
});
