// @ts-nocheck
/**
 * Approver chooser (web RequisitionApproverSelect): active Org Super Admins /
 * Ops Super Admins from GET /api/procurement/requisitions/approvers, searchable.
 */
import React, { useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { ACCENT, ui } from './RequisitionUi';
import { toneText } from './CatalogUi';

export default function RequisitionApproverPicker({ approvers, value, onChange, loading, error, onRetry, palette }) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const matches = approvers.filter((u) => `${u.full_name} ${u.email}`.toLowerCase().includes(q));
  const selected = approvers.find((u) => u.id === value);
  const options = selected && !matches.some((u) => u.id === value) ? [selected, ...matches] : matches;

  if (loading) return <ActivityIndicator color={ACCENT} style={{ marginVertical: 10 }} />;
  if (error) {
    return (
      <View style={ui.errorBox}>
        <Text style={[ui.errorText, palette?.isDark === false && ui.errorTextLight]}>{error}</Text>
        {onRetry ? (
          <TouchableOpacity onPress={onRetry}><Text style={{ fontFamily: 'Urbanist-Bold', color: toneText(ACCENT, palette.isDark), marginTop: 6 }}>Retry</Text></TouchableOpacity>
        ) : null}
      </View>
    );
  }
  if (approvers.length === 0) {
    return <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 13 }}>No active Org Super Admin or Ops Super Admin is available in this organization.</Text>;
  }

  return (
    <View>
      {approvers.length > 5 ? (
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder="Search approver..."
          placeholderTextColor={palette.subtext}
          style={[ui.input, { backgroundColor: palette.input, color: palette.text, marginBottom: 8 }]}
        />
      ) : null}
      {options.map((u) => {
        const active = u.id === value;
        return (
          <TouchableOpacity
            key={u.id}
            onPress={() => onChange(u.id)}
            style={[ui.row, { padding: 10, borderRadius: 10, borderWidth: 1, marginBottom: 6, borderColor: active ? ACCENT : palette.border, backgroundColor: active ? ACCENT + '18' : 'transparent' }]}
          >
            <Ionicons name={active ? 'radio-button-on' : 'radio-button-off'} size={18} color={active ? ACCENT : palette.subtext} />
            <View style={{ marginLeft: 10, flex: 1 }}>
              <Text style={{ color: palette.text, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{u.full_name || u.email}</Text>
              <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>
                {u.email}{u.role ? ` · ${u.role === 'ops_super_admin' ? 'Ops Super Admin' : 'Org Super Admin'}` : ''}
              </Text>
            </View>
          </TouchableOpacity>
        );
      })}
      {options.length === 0 ? <Text style={{ color: palette.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>No approver matches your search.</Text> : null}
    </View>
  );
}
