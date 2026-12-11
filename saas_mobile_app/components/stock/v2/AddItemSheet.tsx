/**
 * Add stock item (the old stock screen's form, web StockItemFormModal): name*, code, category, initial qty*,
 * min threshold (empty → 10; an explicit 0 is kept), unit, unit price, location, description.
 * POST /api/stock/items (stockService.createItem). Only offered on the property's own list — a requisition
 * list is owned by procurement (web StockItemList), and the server refuses it too.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet, ActivityIndicator } from 'react-native';
import { OpsSheet } from '@/components/ops/Sheets';
import { FilterChip } from '@/components/ops/primitives';
import { OC, OF } from '@/components/ops/theme';
import { stockService, CATEGORY_OPTIONS, UNIT_OPTIONS } from '@/services/stockService';
import { toast } from '@/lib/toast';

const EMPTY = { name: '', code: '', category: '', qty: '', min: '', unit: '', price: '', location: '', description: '' };

export default function AddItemSheet({ visible, propertyId, onClose, onSaved }: { visible: boolean; propertyId: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState(EMPTY);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    if (visible) setF(EMPTY);
  }, [visible]);
  const set = (k: keyof typeof EMPTY) => (v: string) => setF((p) => ({ ...p, [k]: v }));

  const save = async () => {
    if (!f.name.trim() || !f.qty.trim()) {
      toast.warning('Please fill in required fields', 'Item name and initial quantity.');
      return;
    }
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    try {
      const num = (t: string) => parseFloat(t.replace(',', '.'));
      const res = await stockService.createItem({
        property_id: propertyId,
        name: f.name.trim(),
        item_code: f.code.trim() || undefined,
        category: f.category.trim() || undefined,
        quantity: num(f.qty) || 0,
        min_threshold: f.min.trim() === '' || isNaN(num(f.min)) ? 10 : num(f.min),
        per_unit_cost: num(f.price) || 0,
        unit: f.unit.trim() || undefined,
        location: f.location.trim() || undefined,
        description: f.description.trim() || undefined,
      });
      if (!res.success) throw new Error(String(res.error || 'Failed to add item'));
      toast.success('Item added');
      onSaved();
    } catch (err) {
      toast.fromError(err, "Couldn't add the item.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  return (
    <OpsSheet visible={visible} onClose={onClose} title="Add stock item" maxHeight="92%">
      <ScrollView style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 8 }}>
        <Field label="Item name *" value={f.name} onChange={set('name')} placeholder="e.g. Floor cleaner (Lizol)" />
        <Field label="SKU / item code" value={f.code} onChange={set('code')} placeholder="Left empty, one is made for you" />
        <Text style={s.label}>Category</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {CATEGORY_OPTIONS.map((c) => (
            <FilterChip key={c} label={c} active={f.category === c} onPress={() => set('category')(f.category === c ? '' : c)} />
          ))}
        </ScrollView>
        <View style={s.two}>
          <Field label="Initial qty *" value={f.qty} onChange={set('qty')} placeholder="0" numeric style={{ flex: 1 }} />
          <Field label="Min threshold" value={f.min} onChange={set('min')} placeholder="10" numeric style={{ flex: 1 }} />
        </View>
        <Text style={s.label}>Unit</Text>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
          {UNIT_OPTIONS.map((u) => (
            <FilterChip key={u} label={u} active={f.unit === u} onPress={() => set('unit')(f.unit === u ? '' : u)} />
          ))}
        </ScrollView>
        <View style={s.two}>
          <Field label="Unit price (₹)" value={f.price} onChange={set('price')} placeholder="0.00" numeric style={{ flex: 1 }} />
          <Field label="Location" value={f.location} onChange={set('location')} placeholder="Rack A" style={{ flex: 1 }} />
        </View>
        <Field label="Description" value={f.description} onChange={set('description')} placeholder="Optional notes about this item" multiline />
      </ScrollView>
      <Pressable onPress={save} disabled={saving} style={[s.cta, saving && { opacity: 0.6 }]} accessibilityRole="button">
        {saving ? <ActivityIndicator color="#fff" /> : <Text style={s.ctaText}>Save stock item</Text>}
      </Pressable>
    </OpsSheet>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  numeric,
  multiline,
  style,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
  numeric?: boolean;
  multiline?: boolean;
  style?: any;
}) {
  return (
    <View style={style}>
      <Text style={s.label}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={OC.textSoft}
        keyboardType={numeric ? 'decimal-pad' : 'default'}
        multiline={multiline}
        style={[s.input, multiline && { minHeight: 72, textAlignVertical: 'top', paddingTop: 12 }]}
      />
    </View>
  );
}

const s = StyleSheet.create({
  label: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 12, marginBottom: 6 },
  input: { minHeight: 46, borderRadius: 14, backgroundColor: '#F4F6F8', paddingHorizontal: 14, fontFamily: OF.body, fontSize: 15, color: OC.text },
  two: { flexDirection: 'row', gap: 10 },
  cta: { height: 54, borderRadius: 18, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  ctaText: { fontFamily: OF.display, fontSize: 16, color: '#fff' },
});
