// @ts-nocheck
/**
 * PoGeneratorTab — port of web components/procurement/ProcurementPOProcessor.tsx (Beta).
 *
 *   <PoGeneratorTab organizationId={orgId} />
 *
 * Steps as web: upload (PDF / photo of a Performa Invoice) → parsing (POST /api/procurement/process-pi,
 * multipart `file`) → review (edit vendor, PI number, date, Zoho Org ID and each item's name / qty /
 * rate; item total = qty × rate, PO total = sum of item totals) → POST /api/procurement/zoho/po
 * { organizationId, invoiceData, zohoOrgId } → success. "Go to Zoho Books" opens books.zoho.com.
 * Layout only adapts: the web table becomes one card per item; the date is typed as YYYY-MM-DD.
 */
import React, { useRef, useState } from 'react';
import { View, Text, StyleSheet, ScrollView, ActivityIndicator, TextInput, Linking } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '@/components/ui/PressableScale';
import { useTheme } from '@/context';
import { friendlyError } from '@/lib/errors';
import { Btn, Field, toneText, WARN, DANGER } from '@/components/procurement/CatalogUi';
import { processPi, createZohoPo } from '@/services/poService';
import { choosePoFile } from '@/components/procurement/finance/po/poUi';
import { DateField } from '@/components/ops/Select';

type Step = 'upload' | 'parsing' | 'review' | 'success';

/**
 * A number field that behaves like the web <input type="number" value={n || 0}>: the parent gets
 * parseFloat(text) (NaN for an empty entry, which counts as 0 in the totals), while the text being
 * typed ("1.", "") is kept locally so decimals can be entered.
 */
function NumInput({ value, onChange, style }: { value: any; onChange: (n: number) => void; style: any }) {
  const [text, setText] = React.useState(String(value || 0));
  React.useEffect(() => {
    const typed = parseFloat(text);
    const v = value || 0;
    if (!(typed === v || (Number.isNaN(typed) && v === 0))) setText(String(v));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <TextInput
      keyboardType="decimal-pad"
      value={text}
      onChangeText={(t) => {
        setText(t);
        onChange(parseFloat(t));
      }}
      style={style}
    />
  );
}

export default function PoGeneratorTab({ organizationId }: { organizationId: string }) {
  const { colors, isDark } = useTheme();
  const [step, setStep] = useState<Step>('upload');
  const [parsedData, setParsedData] = useState(null);
  const [error, setError] = useState<string | null>(null);
  const [isCreatingPO, setIsCreatingPO] = useState(false);
  const [zohoOrgId, setZohoOrgId] = useState('');
  const busyRef = useRef(false);

  const pickAndParse = async () => {
    let file = null;
    try {
      file = await choosePoFile('Upload PI', 'PDF, JPG, or PNG');
    } catch (e) {
      setError(friendlyError(e, 'Failed to parse invoice'));
      return;
    }
    if (!file) return;
    setStep('parsing');
    setError(null);
    try {
      const data = await processPi(file);
      setParsedData(data);
      setStep('review');
    } catch (e) {
      setError(friendlyError(e, 'Failed to parse invoice'));
      setStep('upload');
    }
  };

  const handleUpdateItem = (index: number, field: string, value: any) => {
    if (!parsedData) return;
    const newItems = [...parsedData.items];
    newItems[index] = { ...newItems[index], [field]: value };
    // Recalculate total for the item
    if (field === 'quantity' || field === 'unit_price') {
      newItems[index].total = (newItems[index].quantity || 0) * (newItems[index].unit_price || 0);
    }
    const newTotal = newItems.reduce((sum, item) => sum + (item.total || 0), 0);
    setParsedData({ ...parsedData, items: newItems, total_amount: newTotal });
  };

  const handleCreatePO = async () => {
    if (!parsedData || !zohoOrgId) {
      setError('Please provide a Zoho Organization ID');
      return;
    }
    if (busyRef.current) return;
    busyRef.current = true;
    setIsCreatingPO(true);
    setError(null);
    try {
      await createZohoPo(organizationId, parsedData, zohoOrgId);
      setStep('success');
    } catch (e) {
      setError(friendlyError(e, 'Failed to create PO'));
    } finally {
      busyRef.current = false;
      setIsCreatingPO(false);
    }
  };

  const amber = toneText(WARN, isDark);
  const danger = toneText(DANGER, isDark);

  return (
    <ScrollView contentContainerStyle={st.scroll} keyboardShouldPersistTaps="handled">
      {/* Header */}
      <View style={[st.hero, { backgroundColor: colors.surface, borderColor: colors.border }]}>
        <View style={st.heroTop}>
          <View style={[st.heroIcon, { backgroundColor: `${colors.primary}22` }]}>
            <Ionicons name="cart-outline" size={18} color={colors.primary} />
          </View>
          <Text style={[st.heroTitle, { color: colors.textPrimary }]}>AI Purchase Order Generator</Text>
          <Text style={[st.beta, { color: amber, backgroundColor: `${WARN}26` }]}>BETA</Text>
        </View>
        <Text style={[st.heroSub, { color: colors.textSecondary }]}>Upload a Performa Invoice and let AI generate a Zoho Books PO for you.</Text>
      </View>

      {error ? (
        <View style={[st.error, { borderColor: `${DANGER}40`, backgroundColor: `${DANGER}14` }]}>
          <Ionicons name="alert-circle" size={18} color={danger} />
          <Text style={[st.errorText, { color: danger }]}>{error}</Text>
        </View>
      ) : null}

      {step === 'upload' ? (
        <View>
          <PressableScale
            haptic="tap"
            onPress={pickAndParse}
            accessibilityRole="button"
            accessibilityLabel="Upload PI"
            style={[st.drop, { borderColor: colors.border, backgroundColor: colors.surface }]}
          >
            <View style={[st.dropIcon, { backgroundColor: colors.surfaceElevated }]}>
              <Ionicons name="cloud-upload-outline" size={30} color={colors.textTertiary} />
            </View>
            <Text style={[st.dropTitle, { color: colors.textPrimary }]}>Tap to upload PI</Text>
            <Text style={[st.dropSub, { color: colors.textTertiary }]}>PDF, JPG, OR PNG</Text>
          </PressableScale>
          <View style={st.steps}>
            {[
              { icon: 'document-text-outline', label: 'Upload PI', sub: 'PDF or Image' },
              { icon: 'sync-outline', label: 'AI Mapping', sub: 'Instant Data Entry' },
              { icon: 'checkmark-circle-outline', label: 'Sync Zoho', sub: 'One-click PO' },
            ].map((it) => (
              <View key={it.label} style={st.stepItem}>
                <View style={[st.stepIcon, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}>
                  <Ionicons name={it.icon} size={16} color={colors.textTertiary} />
                </View>
                <Text style={[st.stepLabel, { color: colors.textPrimary }]}>{it.label.toUpperCase()}</Text>
                <Text style={[st.stepSub, { color: colors.textTertiary }]}>{it.sub}</Text>
              </View>
            ))}
          </View>
        </View>
      ) : null}

      {step === 'parsing' ? (
        <View style={st.center}>
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={[st.bigTitle, { color: colors.textPrimary }]}>AI is Analyzing...</Text>
          <Text style={[st.heroSub, { color: colors.textTertiary, fontStyle: 'italic', textAlign: 'center' }]}>
            Reading items, taxes, and vendor details from your invoice.
          </Text>
        </View>
      ) : null}

      {step === 'review' && parsedData ? (
        <View>
          <View style={[st.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
            <Field label="Vendor Name" value={parsedData.vendor_name || ''} onChangeText={(v) => setParsedData({ ...parsedData, vendor_name: v })} />
            <View style={st.two}>
              <Field
                label="PI Number"
                style={{ flex: 1 }}
                value={parsedData.invoice_number || ''}
                onChangeText={(v) => setParsedData({ ...parsedData, invoice_number: v })}
              />
              <View style={{ flex: 1 }}>
                <DateField label="Date" value={parsedData.date || ''} onChange={(v) => setParsedData({ ...parsedData, date: v })} />
              </View>
            </View>
            <Text style={[st.totalLabel, { color: colors.textTertiary }]}>TOTAL AMOUNT</Text>
            <Text style={[st.total, { color: colors.primary }]}>
              {parsedData.currency === 'INR' ? '₹' : parsedData.currency}
              {Number(parsedData.total_amount || 0).toLocaleString()}
            </Text>
            <Field
              label="Zoho Org ID"
              placeholder="Enter Zoho Organization ID"
              value={zohoOrgId}
              onChangeText={setZohoOrgId}
              autoCapitalize="none"
              autoCorrect={false}
              style={{ marginTop: 12, marginBottom: 0 }}
            />
          </View>

          <Text style={[st.section, { color: colors.textTertiary }]}>ITEMS</Text>
          {parsedData.items.map((item, idx) => (
            <View key={idx} style={[st.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={[st.itemLabel, { color: colors.textTertiary }]}>ITEM DESCRIPTION</Text>
              <TextInput
                value={item.name || ''}
                onChangeText={(v) => handleUpdateItem(idx, 'name', v)}
                style={[st.itemInput, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}
                placeholderTextColor={colors.textTertiary}
                multiline
              />
              <View style={st.itemRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[st.itemLabel, { color: colors.textTertiary }]}>QTY</Text>
                  <NumInput
                    value={item.quantity}
                    onChange={(n) => handleUpdateItem(idx, 'quantity', n)}
                    style={[st.itemInput, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[st.itemLabel, { color: colors.textTertiary }]}>RATE</Text>
                  <NumInput
                    value={item.unit_price}
                    onChange={(n) => handleUpdateItem(idx, 'unit_price', n)}
                    style={[st.itemInput, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}
                  />
                </View>
                <View style={{ flex: 1, alignItems: 'flex-end' }}>
                  <Text style={[st.itemLabel, { color: colors.textTertiary }]}>TOTAL</Text>
                  <Text style={[st.itemTotal, { color: colors.textPrimary }]}>₹{Number(item.total || 0).toLocaleString()}</Text>
                </View>
              </View>
            </View>
          ))}

          <View style={st.actions}>
            <Btn label="Re-upload" outline color={colors.textSecondary} onPress={() => setStep('upload')} />
            <Btn
              label="Generate Zoho Purchase Order"
              icon="checkmark-circle-outline"
              color={colors.primaryFill}
              loading={isCreatingPO}
              disabled={isCreatingPO || !zohoOrgId}
              onPress={handleCreatePO}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      ) : null}

      {step === 'success' ? (
        <View style={st.center}>
          <View style={[st.successIcon, { backgroundColor: '#10B981' }]}>
            <Ionicons name="checkmark-circle" size={44} color="#FFFFFF" />
          </View>
          <Text style={[st.bigTitle, { color: colors.textPrimary, textAlign: 'center' }]}>PO Generated Successfully!</Text>
          <Text style={[st.heroSub, { color: colors.textSecondary, textAlign: 'center' }]}>The Purchase Order has been created in your Zoho Books account.</Text>
          <View style={[st.actions, { marginTop: 20 }]}>
            <Btn label="New Generation" color={colors.primaryFill} onPress={() => setStep('upload')} style={{ flex: 1 }} />
            <Btn
              label="Go to Zoho Books"
              icon="open-outline"
              outline
              color={colors.textSecondary}
              onPress={() => Linking.openURL('https://books.zoho.com')}
              style={{ flex: 1 }}
            />
          </View>
        </View>
      ) : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  scroll: { padding: 16, paddingBottom: 48 },
  hero: { borderWidth: 1, borderRadius: 18, padding: 16, marginBottom: 14 },
  heroTop: { flexDirection: 'row', alignItems: 'center', gap: 10, flexWrap: 'wrap' },
  heroIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  heroTitle: { fontFamily: 'Urbanist-Bold', fontSize: 17, flexShrink: 1 },
  beta: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 0.8, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  heroSub: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18, marginTop: 6 },
  error: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 14 },
  errorText: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 13 },
  drop: { borderWidth: 2, borderStyle: 'dashed', borderRadius: 24, paddingVertical: 36, alignItems: 'center', gap: 10 },
  dropIcon: { width: 64, height: 64, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  dropTitle: { fontFamily: 'Urbanist-Bold', fontSize: 16 },
  dropSub: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 1.5 },
  steps: { flexDirection: 'row', marginTop: 24, gap: 8 },
  stepItem: { flex: 1, alignItems: 'center', gap: 4 },
  stepIcon: { width: 36, height: 36, borderRadius: 18, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  stepLabel: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 1, textAlign: 'center' },
  stepSub: { fontFamily: 'Urbanist-Bold', fontSize: 10, textAlign: 'center' },
  center: { alignItems: 'center', paddingVertical: 40, gap: 10 },
  bigTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 20, marginTop: 8 },
  card: { borderWidth: 1, borderRadius: 16, padding: 14, marginBottom: 10 },
  two: { flexDirection: 'row', gap: 10 },
  totalLabel: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 1 },
  total: { fontFamily: 'Poppins-Bold', fontSize: 30, marginTop: 2 },
  section: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 1, marginTop: 6, marginBottom: 8 },
  itemLabel: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 1, marginBottom: 4 },
  itemInput: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontFamily: 'Urbanist-Bold', fontSize: 13 },
  itemRow: { flexDirection: 'row', gap: 10, marginTop: 10, alignItems: 'flex-end' },
  itemTotal: { fontFamily: 'Urbanist-Bold', fontSize: 14, paddingVertical: 8 },
  actions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  successIcon: { width: 80, height: 80, borderRadius: 26, alignItems: 'center', justifyContent: 'center' },
});
