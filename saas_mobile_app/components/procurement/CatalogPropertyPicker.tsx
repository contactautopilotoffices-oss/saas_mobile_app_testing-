// @ts-nocheck
/**
 * Property assignment picker — port of web CatalogManagerTable PropertyAssignmentModal.
 * "All properties" saves an empty list (universal item); "Specific" saves the chosen ids.
 * For several items at once the uploader also picks Replace vs Append (web strategy).
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Sheet, Chip, Field, Btn, usePalette, ui, ACCENT, toneText } from './CatalogUi';

export default function CatalogPropertyPicker({
  visible,
  onClose,
  properties = [],
  initialIds = [],
  itemCount = 1,
  saving = false,
  onSave, // (ids: string[], strategy: 'replace' | 'append') => void
}: any) {
  const p = usePalette();
  const cleanInitial = (initialIds || []).filter((id) => id !== 'ALL');
  const [mode, setMode] = useState<'all' | 'specific'>(cleanInitial.length === 0 ? 'all' : 'specific');
  const [strategy, setStrategy] = useState<'replace' | 'append'>('replace');
  const [selected, setSelected] = useState<Set<string>>(new Set(cleanInitial));
  const [q, setQ] = useState('');

  useEffect(() => {
    if (!visible) return;
    const ids = (initialIds || []).filter((id) => id !== 'ALL');
    setMode(ids.length === 0 ? 'all' : 'specific');
    setStrategy('replace');
    setSelected(new Set(ids));
    setQ('');
  }, [visible]);

  const filtered = useMemo(() => {
    const s = q.trim().toLowerCase();
    return properties.filter((pr) => !s || String(pr.name || '').toLowerCase().includes(s));
  }, [properties, q]);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const isBulk = itemCount > 1;
  const canSave = mode === 'all' || selected.size > 0;

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="Property assignment"
      subtitle={isBulk ? `${itemCount} items selected` : 'Which properties can request this item'}
      footer={
        <>
          <Btn label="Cancel" outline color={p.subtext} onPress={onClose} style={{ flex: 1 }} />
          <Btn
            label="Save"
            loading={saving}
            disabled={!canSave}
            onPress={() => onSave(mode === 'all' ? [] : Array.from(selected), mode === 'all' ? 'replace' : strategy)}
            style={{ flex: 1 }}
          />
        </>
      }
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        <Chip label="All properties (universal)" icon="globe-outline" active={mode === 'all'} onPress={() => setMode('all')} />
        <Chip label="Specific properties" icon="business-outline" active={mode === 'specific'} onPress={() => setMode('specific')} />
      </View>

      {mode === 'specific' && (
        <>
          {isBulk && (
            <View style={{ marginTop: 4, marginBottom: 8 }}>
              <Text style={[ui.label, { color: p.subtext }]}>For the selected items</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                <Chip label="Replace assignments" active={strategy === 'replace'} onPress={() => setStrategy('replace')} />
                <Chip label="Add to existing" active={strategy === 'append'} onPress={() => setStrategy('append')} />
              </View>
            </View>
          )}
          <Field placeholder="Search properties..." value={q} onChangeText={setQ} />
          <View style={{ flexDirection: 'row', marginBottom: 8 }}>
            <TouchableOpacity onPress={() => setSelected(new Set(properties.map((x) => x.id)))}>
              <Text style={{ color: toneText(ACCENT, p.isDark), fontFamily: 'Urbanist-Bold', fontSize: 12, marginRight: 16 }}>Select all</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setSelected(new Set())}>
              <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>Clear</Text>
            </TouchableOpacity>
            <Text style={{ marginLeft: 'auto', color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>{selected.size} selected</Text>
          </View>
          {filtered.map((pr) => {
            const on = selected.has(pr.id);
            return (
              <TouchableOpacity
                key={pr.id}
                onPress={() => toggle(pr.id)}
                style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: p.border }}
              >
                <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? ACCENT : p.subtext} />
                <Text style={{ color: p.text, marginLeft: 10, flex: 1 }}>{pr.name}</Text>
              </TouchableOpacity>
            );
          })}
          {filtered.length === 0 && <Text style={{ color: p.subtext, marginTop: 8 }}>No properties found.</Text>}
        </>
      )}
    </Sheet>
  );
}
