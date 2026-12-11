// @ts-nocheck
/**
 * Bulk add — multi-row form posting to /api/procurement/catalog/bulk (JSON items), the same
 * endpoint web's Site Pricing tab uses. Duplicates (by normalised name) are skipped server-side.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Sheet, Chip, Field, Btn, Banner, usePalette, ui, ACCENT, DANGER, toneText } from './CatalogUi';
import { CATALOG_CATEGORIES, bulkAddCatalogItems } from '@/services/procurementCatalogService';
import { SelectField, unitOptions } from '@/components/ops/Select';

const newRow = () => ({ key: Math.random().toString(36).slice(2), name: '', category: 'HK', unit: 'pcs', brand: '', price: '' });

export default function CatalogBulkAddSheet({ visible, onClose, organizationId, onDone }: any) {
  const p = usePalette();
  const [rows, setRows] = useState([newRow(), newRow(), newRow()]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (visible) {
      setRows([newRow(), newRow(), newRow()]);
      setError('');
      setMessage('');
    }
  }, [visible]);

  const update = (key: string, field: string, value: string) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, [field]: value } : r)));

  const filled = rows.filter((r) => r.name.trim());

  const submit = async () => {
    setError('');
    setMessage('');
    if (filled.length === 0) {
      setError('Enter at least one item name.');
      return;
    }
    setSaving(true);
    const items = filled.map((r) => {
      const price = parseFloat(r.price) || 0;
      return {
        name: r.name.trim(),
        category: r.category || 'HK',
        brand: r.brand.trim() || 'NA',
        unit: r.unit.trim() || 'pcs',
        estimated_price: price,
        unit_price: price,
      };
    });
    const res = await bulkAddCatalogItems(organizationId, items);
    setSaving(false);
    if (res.error || !res.data) {
      setError(res.error || 'Could not add these items');
      return;
    }
    setMessage(res.data.message || `Added ${res.data.inserted_count} items.`);
    setRows([newRow(), newRow(), newRow()]);
    onDone?.(res.data);
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Bulk add items"
      subtitle="Items whose name already exists in the catalog are skipped."
      footer={
        <>
          <Btn label="Close" outline color={p.subtext} onPress={onClose} style={{ flex: 1 }} />
          <Btn label={`Add ${filled.length || ''} item${filled.length === 1 ? '' : 's'}`} loading={saving} onPress={submit} style={{ flex: 1 }} />
        </>
      }
    >
      <Banner text={error} onClose={() => setError('')} />
      <Banner text={message} kind="success" onClose={() => setMessage('')} />

      {rows.map((r, idx) => (
        <View key={r.key} style={[ui.card, { backgroundColor: p.card, borderColor: p.border }]}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 12, flex: 1 }}>ROW {idx + 1}</Text>
            {rows.length > 1 && (
              <TouchableOpacity onPress={() => setRows((rs) => rs.filter((x) => x.key !== r.key))}>
                <Ionicons name="trash-outline" size={18} color={DANGER} />
              </TouchableOpacity>
            )}
          </View>
          <Field placeholder="Item description" value={r.name} onChangeText={(v) => update(r.key, 'name', v)} />
          <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
            {CATALOG_CATEGORIES.map((c) => (
              <Chip key={c} label={c} small active={r.category === c} onPress={() => update(r.key, 'category', c)} />
            ))}
          </View>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <SelectField title="Unit" placeholder="Unit" value={r.unit} onChange={(v) => update(r.key, 'unit', v)} allowCustom options={unitOptions(r.unit)} style={{ marginBottom: 0, minHeight: 44 }} />
            </View>
            <Field style={{ flex: 1, marginBottom: 0 }} placeholder="Brand" value={r.brand} onChangeText={(v) => update(r.key, 'brand', v)} />
            <Field
              style={{ flex: 1, marginBottom: 0 }}
              placeholder="Rate ₹"
              keyboardType="decimal-pad"
              value={r.price}
              onChangeText={(v) => update(r.key, 'price', v.replace(/[^0-9.]/g, ''))}
            />
          </View>
        </View>
      ))}

      <TouchableOpacity
        onPress={() => setRows((rs) => [...rs, newRow()])}
        style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 12 }}
      >
        <Ionicons name="add-circle-outline" size={18} color={ACCENT} />
        <Text style={{ fontFamily: 'Urbanist-Bold', color: toneText(ACCENT, p.isDark), marginLeft: 6 }}>Add row</Text>
      </TouchableOpacity>
    </Sheet>
  );
}
