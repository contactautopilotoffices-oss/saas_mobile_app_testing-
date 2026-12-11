// @ts-nocheck
/**
 * Create / submit the monthly requisition sheet for one property (simplified port of
 * web SiteRequisitionSheet). Items come from GET /api/procurement/pricing (the standard
 * list with this property's rates, Sr. No. order); the site enters requested and
 * available quantities, floor tag, period and notes. The server re-resolves prices,
 * builds the Excel and stores the requisition. An existing Excel can be uploaded instead.
 *
 * "Add Line Item" (web handleAddRow) adds a custom row in the current category tab
 * (HK on All) with name, brand, colour/size, UOM and quantities; custom rows can be
 * deleted (web handleDeleteRow). Like web they go in the same items array at price 0;
 * the server re-prices any name that is on the standard list.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, ScrollView, TouchableOpacity, Alert, ActivityIndicator, FlatList } from 'react-native';
import IconButton from '@/components/ui/IconButton';
import { Ionicons } from '@expo/vector-icons';
import { pickDocument } from '@/components/ppm/mobile/pickDocument';
import {
  MONTH_NAMES,
  fetchRequisitionBudgets,
  fetchRequisitionCatalog,
  previewRequisitionExcel,
  submitRequisitionSheet,
  uploadRequisitionFile,
} from '@/services/procurementRequisitionsService';
import { ACCENT, Btn, Chip, SheetModal, XLSX_MIME, formatINR, shareFile, ui } from './RequisitionUi';
import { toast } from '@/lib/toast';
import { toneText } from './CatalogUi';
import { SelectField, unitOptions } from '@/components/ops/Select';

const FLOOR_TAGS = ['All Floors', 'Ground Floor', '1st Floor', '2nd Floor', '3rd Floor', '4th Floor', '5th Floor', '6th Floor', '7th Floor', '8th Floor', 'Basement', 'Cafeteria'];
const TABS = ['all', 'HK', 'Beverages', 'Technical', 'General'];

const cleanUom = (val) => {
  const s = String(val || '').trim();
  return !s || /^\d+$/.test(s) ? 'Piece' : s;
};
const isBev = (c) => ['bev', 'pantry', 'tea', 'coffee', 'ccd'].some((k) => c.includes(k));
const isHk = (c) => !c || ['hk', 'housekeeping', 'tissue', 'stationery', 'paper'].some((k) => c.includes(k));
function inTab(tab, category) {
  const c = String(category || '').toLowerCase();
  if (tab === 'all') return true;
  if (tab === 'HK') return isHk(c);
  if (tab === 'Beverages') return isBev(c);
  if (tab === 'Technical') return ['tech', 'spare', 'maint', 'elect', 'plumb'].some((k) => c.includes(k));
  return ['gen', 'misc', 'other'].some((k) => c.includes(k));
}

let customRowSeq = 0;
/** A blank custom line item (web handleAddRow). */
const newCustomRow = (category) => ({
  id: `row-${Date.now()}-${++customRowSeq}`,
  custom: true,
  category,
  name: '',
  brand: 'NA',
  details: '',
  requested_qty: 0,
  available_stock_qty: 0,
  unit: 'Piece',
  unit_price: 0,
});

export default function RequisitionSheet({ visible, organizationId, propertyId, propertyName, palette, onClose, onSubmitted }) {
  const now = new Date();
  const [items, setItems] = useState([]);
  const [loadingItems, setLoadingItems] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [floorTag, setFloorTag] = useState('All Floors');
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [year, setYear] = useState(now.getFullYear());
  const [siteNotes, setSiteNotes] = useState('');
  const [tab, setTab] = useState('all');
  const [search, setSearch] = useState('');
  const [onlyRequested, setOnlyRequested] = useState(false);
  const [budget, setBudget] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const submittingRef = useRef(false);

  // Load the standard item list for this property.
  useEffect(() => {
    if (!visible || !organizationId || !propertyId) return;
    let cancelled = false;
    setLoadingItems(true);
    setCatalogError('');
    fetchRequisitionCatalog(organizationId, propertyId)
      .then((list) => {
        if (cancelled) return;
        setItems(list.map((cat, idx) => ({
          id: `cat-${cat.id || idx + 1}`,
          category: cat.category || 'HK',
          name: cat.name,
          brand: cat.brand || 'NA',
          details: cat.details || '',
          requested_qty: 0,
          available_stock_qty: 0,
          unit: cleanUom(cat.unit),
          unit_price: cat.unit_price || 0,
          is_site_specific: !!cat.is_site_specific,
        })));
        setSiteNotes('');
        setFloorTag('All Floors');
        setMonth(new Date().getMonth() + 1);
        setYear(new Date().getFullYear());
      })
      .catch(() => !cancelled && setCatalogError('Could not load the item list.'))
      .finally(() => !cancelled && setLoadingItems(false));
    return () => { cancelled = true; };
  }, [visible, organizationId, propertyId]);

  // Budget for the property / floor (read-only; drives the over-budget warning).
  useEffect(() => {
    if (!visible || !organizationId || !propertyId) return;
    fetchRequisitionBudgets(organizationId, propertyId)
      .then((list) => {
        const floorMatch = list.find((b) => b.floor_tag?.toLowerCase() === floorTag.toLowerCase() && b.is_active !== false);
        const all = list.find((b) => b.floor_tag?.toLowerCase() === 'all floors' && b.is_active !== false);
        const m = floorMatch || all || list[0];
        setBudget(m ? {
          total_budget: Number(m.total_budget) || ((Number(m.hk_budget) || 0) + (Number(m.beverage_budget) || 0)),
          hk_budget: Number(m.hk_budget) || 0,
          beverage_budget: Number(m.beverage_budget) || 0,
        } : null);
      })
      .catch(() => setBudget(null));
  }, [visible, organizationId, propertyId, floorTag]);

  const total = useMemo(() => items.reduce((a, r) => a + (Number(r.requested_qty) || 0) * (Number(r.unit_price) || 0), 0), [items]);
  const requestedCount = items.filter((i) => (Number(i.requested_qty) || 0) > 0).length;
  const isOverBudget = !!budget && budget.total_budget > 0 && total > budget.total_budget;
  const excess = isOverBudget ? total - budget.total_budget : 0;

  const filtered = useMemo(() => {
    const terms = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return items.filter((i) => {
      // A custom row still being typed stays visible whatever the filters.
      if (i.custom && !String(i.name || '').trim()) return true;
      if (!inTab(tab, i.category)) return false;
      if (onlyRequested && !((Number(i.requested_qty) || 0) > 0)) return false;
      const text = `${i.name} ${i.brand} ${i.details} ${i.category} ${i.unit}`.toLowerCase();
      return terms.every((t) => text.includes(t));
    });
  }, [items, tab, search, onlyRequested]);

  const setField = (id, field, raw) => {
    const value = Number(String(raw).replace(/[^0-9.]/g, '')) || 0;
    setItems((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  };
  const setText = (id, field, value) =>
    setItems((prev) => prev.map((r) => (r.id === id ? { ...r, [field]: value } : r)));
  const addRow = () => setItems((prev) => [...prev, newCustomRow(tab === 'all' ? 'HK' : tab)]);
  const deleteRow = (id) => setItems((prev) => prev.filter((r) => r.id !== id));

  const payload = () => ({
    organizationId,
    propertyId,
    floorTag,
    month,
    year,
    siteNotes,
    // Same rows web sends (blank names dropped); the client-only `custom` flag is stripped.
    items: items
      .filter((i) => i.name && i.name.trim().length > 0)
      .map(({ custom, ...row }) => (custom ? { ...row, name: row.name.trim(), unit: cleanUom(row.unit) } : row)),
  });

  const doSubmit = async () => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await submitRequisitionSheet(payload());
      toast.success(
        isOverBudget ? 'Submitted (over budget)' : 'Submitted',
        isOverBudget
          ? `Requisition for ${propertyName || 'the property'} (${floorTag}) submitted with an over-budget flag (+${formatINR(excess)}).`
          : `Requisition for ${propertyName || 'the property'} (${floorTag}) submitted. Procurement has been notified.`
      );
      onSubmitted?.(res?.requisition);
    } catch (e) {
      toast.fromError(e, 'Failed to submit requisition.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const submit = () => {
    const confirmBudget = () => {
      if (isOverBudget) {
        Alert.alert(
          'Over monthly budget',
          `This sheet totals ${formatINR(total)}, ${formatINR(excess)} over the ${formatINR(budget.total_budget)} budget. It will be flagged for procurement and the approver. Submit anyway?`,
          [{ text: 'Review', style: 'cancel' }, { text: 'Submit anyway', onPress: doSubmit }]
        );
      } else {
        Alert.alert('Submit requisition?', `${MONTH_NAMES[month - 1]} ${year} · ${floorTag} · ${requestedCount} item(s) · ${formatINR(total)}`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Submit', onPress: doSubmit },
        ]);
      }
    };
    if (requestedCount === 0) {
      Alert.alert('No quantities entered', 'You have not entered requested quantities (> 0) for any items. Submit the complete sheet anyway?', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Continue', onPress: confirmBudget },
      ]);
      return;
    }
    confirmBudget();
  };

  const preview = async () => {
    if (previewing) return;
    setPreviewing(true);
    try {
      const name = `${(propertyName || 'Requisition').replace(/\s+/g, '_')}_${floorTag.replace(/\s+/g, '_')}_${MONTH_NAMES[month - 1]}_${year}_requisition.xlsx`;
      const uri = await previewRequisitionExcel(payload(), name);
      await shareFile(uri, XLSX_MIME, name);
    } catch (e) {
      toast.fromError(e, 'Failed to generate the Excel download.');
    } finally {
      setPreviewing(false);
    }
  };

  const uploadExcel = async () => {
    try {
      const doc = await pickDocument({ extensions: ['xlsx', 'xls', 'csv'], maxBytes: 10 * 1024 * 1024 });
      if (!doc) return;
      Alert.alert('Upload Excel sheet?', `${doc.name}\n${MONTH_NAMES[month - 1]} ${year} · ${floorTag}`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Upload',
          onPress: async () => {
            if (submittingRef.current) return;
            submittingRef.current = true;
            setUploading(true);
            try {
              const res = await uploadRequisitionFile({
                organizationId, propertyId, floorTag, month, year, notes: siteNotes,
                file: { uri: doc.uri, name: doc.name, type: doc.mimeType },
              });
              toast.success('Uploaded', 'Requisition sheet uploaded. Procurement has been notified.');
              onSubmitted?.(res?.requisition);
            } catch (e) {
              toast.fromError(e, 'Failed to upload the sheet.');
            } finally {
              submittingRef.current = false;
              setUploading(false);
            }
          },
        },
      ]);
    } catch (e) {
      toast.fromError(e, 'Could not pick the file.');
    }
  };

  // Always rendered so the sheet can slide out (SheetModal keeps its last content).
  const years = [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1];
  const busy = submitting || previewing || uploading;

  const header = (
    <View style={{ padding: 16, paddingBottom: 4 }}>
      <Text style={[ui.label, { color: palette.text, marginTop: 0 }]}>Month</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {MONTH_NAMES.map((m, i) => <Chip key={m} label={m.slice(0, 3)} active={month === i + 1} onPress={() => setMonth(i + 1)} palette={palette} />)}
      </ScrollView>
      <View style={[ui.row, { marginTop: 8 }]}>
        {years.map((y) => <Chip key={y} label={String(y)} active={year === y} onPress={() => setYear(y)} palette={palette} />)}
      </View>

      <Text style={[ui.label, { color: palette.text }]}>Floor / area</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {FLOOR_TAGS.map((f) => <Chip key={f} label={f} active={floorTag === f} onPress={() => setFloorTag(f)} palette={palette} />)}
      </ScrollView>

      {/* Totals + budget */}
      <View style={[ui.card, { marginTop: 14, borderColor: isOverBudget ? '#F43F5E66' : palette.border, backgroundColor: isOverBudget ? 'rgba(244,63,94,0.08)' : palette.card }]}>
        <View style={[ui.row, { justifyContent: 'space-between' }]}>
          <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>Estimated total · {requestedCount} item(s)</Text>
          <Text style={{ color: palette.text, fontFamily: 'Urbanist-Bold', fontSize: 16 }}>{formatINR(total)}</Text>
        </View>
        <Text style={{ color: isOverBudget ? '#F43F5E' : palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 4 }}>
          {budget && budget.total_budget > 0
            ? (isOverBudget ? `Over budget by ${formatINR(excess)} (limit ${formatINR(budget.total_budget)})` : `Budget ${formatINR(budget.total_budget)} · ${Math.round((total / budget.total_budget) * 100)}% used`)
            : 'No monthly budget set for this property'}
        </Text>
      </View>

      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Search items..."
        placeholderTextColor={palette.subtext}
        style={[ui.input, { backgroundColor: palette.input, color: palette.text, marginBottom: 8 }]}
      />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 6 }}>
        {TABS.map((t) => <Chip key={t} label={t === 'all' ? 'All' : t} active={tab === t} onPress={() => setTab(t)} palette={palette} />)}
        <Chip label={`Requested (${requestedCount})`} active={onlyRequested} onPress={() => setOnlyRequested((v) => !v)} palette={palette} />
      </ScrollView>
      {loadingItems ? <ActivityIndicator color={ACCENT} style={{ marginVertical: 20 }} /> : null}
      {catalogError ? <View style={ui.errorBox}><Text style={[ui.errorText, palette?.isDark === false && ui.errorTextLight]}>{catalogError}</Text></View> : null}
      {!loadingItems && !catalogError && items.length === 0 ? (
        <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 13, marginVertical: 10 }}>No standard items are set up for this property yet. Add rows manually below, or upload an Excel sheet instead.</Text>
      ) : null}
      <View style={[ui.row, { paddingVertical: 4 }]}>
        <Text style={{ flex: 1, color: palette.subtext, fontFamily: 'Urbanist-Bold', fontSize: 11 }}>ITEM</Text>
        <Text style={{ width: 64, textAlign: 'center', color: palette.subtext, fontFamily: 'Urbanist-Bold', fontSize: 11 }}>AVAIL.</Text>
        <Text style={{ width: 64, textAlign: 'center', color: palette.subtext, fontFamily: 'Urbanist-Bold', fontSize: 11 }}>REQ.</Text>
      </View>
    </View>
  );

  const footerNotes = (
    <View style={{ paddingHorizontal: 16, paddingBottom: 40 }}>
      <TouchableOpacity
        onPress={addRow}
        disabled={busy || loadingItems}
        style={[ui.row, { marginTop: 12, alignSelf: 'flex-start', paddingVertical: 8, paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: palette.border }]}
        accessibilityRole="button"
      >
        <Ionicons name="add" size={16} color={ACCENT} />
        <Text style={{ color: palette.text, fontFamily: 'Urbanist-Bold', fontSize: 13, marginLeft: 6 }}>Add Line Item</Text>
      </TouchableOpacity>
      <Text style={[ui.label, { color: palette.text }]}>Site notes</Text>
      <TextInput
        value={siteNotes}
        onChangeText={setSiteNotes}
        multiline
        placeholder="Anything procurement should know"
        placeholderTextColor={palette.subtext}
        style={[ui.input, { backgroundColor: palette.input, color: palette.text, minHeight: 70, textAlignVertical: 'top' }]}
      />
      <TouchableOpacity onPress={uploadExcel} disabled={busy} style={[ui.row, { marginTop: 14 }]}>
        <Ionicons name="cloud-upload-outline" size={16} color={ACCENT} />
        <Text style={{ fontFamily: 'Urbanist-Bold', color: toneText(ACCENT, palette.isDark), marginLeft: 6 }}>{uploading ? 'Uploading…' : 'Upload an existing Excel sheet instead'}</Text>
      </TouchableOpacity>
    </View>
  );

  return (
    <SheetModal
      visible={visible}
      title="Monthly Requisition Sheet"
      subtitle={`${propertyName || 'Property'} · ${MONTH_NAMES[month - 1]} ${year} · ${floorTag}`}
      onClose={onClose}
      palette={palette}
      footer={
        <>
          <Btn label="Excel" icon="download-outline" outline onPress={preview} loading={previewing} disabled={busy || loadingItems} />
          <Btn label="Submit to Procurement" icon="send" onPress={submit} loading={submitting} disabled={busy || loadingItems} />
        </>
      }
    >
      <FlatList
        data={filtered}
        keyExtractor={(r) => r.id}
        ListHeaderComponent={header}
        ListFooterComponent={footerNotes}
        keyboardShouldPersistTaps="handled"
        initialNumToRender={20}
        renderItem={({ item }) => item.custom ? (
          <View style={{ paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: palette.border }}>
            <View style={ui.row}>
              <Text style={{ color: toneText(ACCENT, palette.isDark), fontFamily: 'Urbanist-Bold', fontSize: 11, flex: 1 }}>CUSTOM ITEM · {item.category}</Text>
              <IconButton icon="trash-outline" size={18} color="#F43F5E" haptic="warning" accessibilityLabel="Delete row" onPress={() => deleteRow(item.id)} style={{ minWidth: 32, minHeight: 32 }} />
            </View>
            <TextInput
              value={item.name}
              onChangeText={(v) => setText(item.id, 'name', v)}
              placeholder="Item Name"
              placeholderTextColor={palette.subtext}
              style={[ui.input, { fontFamily: 'Urbanist-Bold', backgroundColor: palette.input, color: palette.text, marginBottom: 6 }]}
            />
            <View style={[ui.row, { gap: 6, marginBottom: 6 }]}>
              <TextInput
                value={item.brand === 'NA' ? '' : item.brand}
                onChangeText={(v) => setText(item.id, 'brand', v || 'NA')}
                placeholder="Brand (NA)"
                placeholderTextColor={palette.subtext}
                style={[ui.input, { flex: 1, backgroundColor: palette.input, color: palette.text }]}
              />
              <TextInput
                value={item.details}
                onChangeText={(v) => setText(item.id, 'details', v)}
                placeholder="Color / Size"
                placeholderTextColor={palette.subtext}
                style={[ui.input, { flex: 1, backgroundColor: palette.input, color: palette.text }]}
              />
            </View>
            <View style={[ui.row, { gap: 6 }]}>
              <View style={{ flex: 1 }}>
                <SelectField
                  title="Unit"
                  placeholder="Unit (Piece)"
                  value={item.unit}
                  onChange={(v) => setText(item.id, 'unit', v)}
                  allowCustom
                  options={unitOptions(item.unit)}
                  style={{ marginBottom: 0, minHeight: 44 }}
                />
              </View>
              <TextInput
                value={item.available_stock_qty ? String(item.available_stock_qty) : ''}
                onChangeText={(v) => setField(item.id, 'available_stock_qty', v)}
                keyboardType="decimal-pad"
                placeholder="Avail."
                placeholderTextColor={palette.subtext}
                style={[ui.input, { width: 64, textAlign: 'center', paddingHorizontal: 4, backgroundColor: palette.input, color: palette.text }]}
              />
              <TextInput
                value={item.requested_qty ? String(item.requested_qty) : ''}
                onChangeText={(v) => setField(item.id, 'requested_qty', v)}
                keyboardType="decimal-pad"
                placeholder="Req."
                placeholderTextColor={palette.subtext}
                style={[ui.input, { fontFamily: 'Urbanist-Bold', width: 64, textAlign: 'center', paddingHorizontal: 4, backgroundColor: palette.input, color: item.requested_qty ? ACCENT : palette.text }]}
              />
            </View>
            <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 4 }}>Custom item: sent at ₹0 unless its name matches a standard item.</Text>
          </View>
        ) : (
          <View style={[ui.row, { paddingHorizontal: 16, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: palette.border }]}>
            <View style={{ flex: 1, paddingRight: 8 }}>
              <Text style={{ color: palette.text, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{item.name}</Text>
              <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>
                {item.category}{item.brand && item.brand !== 'NA' ? ` · ${item.brand}` : ''}{item.details ? ` · ${item.details}` : ''} · {formatINR(item.unit_price)}/{item.unit}
              </Text>
            </View>
            <TextInput
              value={item.available_stock_qty ? String(item.available_stock_qty) : ''}
              onChangeText={(v) => setField(item.id, 'available_stock_qty', v)}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={palette.subtext}
              style={[ui.input, { width: 56, marginRight: 8, textAlign: 'center', paddingHorizontal: 4, backgroundColor: palette.input, color: palette.text }]}
            />
            <TextInput
              value={item.requested_qty ? String(item.requested_qty) : ''}
              onChangeText={(v) => setField(item.id, 'requested_qty', v)}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={palette.subtext}
              style={[ui.input, { fontFamily: 'Urbanist-Bold', width: 56, textAlign: 'center', paddingHorizontal: 4, backgroundColor: palette.input, color: item.requested_qty ? ACCENT : palette.text }]}
            />
          </View>
        )}
      />
    </SheetModal>
  );
}
