// @ts-nocheck
/**
 * "Assign Approver" for a comparative upload — port of the approver dropdown in web
 * dashboard/ProcurementComparativeFlow.tsx.
 *
 * Same pool as web: the property's employees (GET /api/escalation/employees — property
 * members + org super admins) plus the org-level procurement approvers (GET
 * /api/procurement/requisitions/approvers — org / ops super admins), de-duplicated.
 * Like web, the first person is preselected and the choice is optional: if the list
 * cannot be loaded the comparative can still be uploaded without an approver.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ScrollView, ActivityIndicator, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useServerQuery } from '@/hooks/useServerQuery';
import { fetchEscalationEmployees } from '@/services/escalationService';
import { fetchRequisitionApprovers } from '@/services/procurementRequisitionsService';

export interface ComparativeApprover {
  id: string;
  full_name: string;
  email: string;
  membership_role?: string | null;
}

const ACCENT = '#708F96';

async function loadApprovers(organizationId: string, propertyId: string): Promise<ComparativeApprover[]> {
  const [employeesRes, superAdmins] = await Promise.all([
    propertyId ? fetchEscalationEmployees(propertyId) : Promise.resolve({ error: 'No property' }),
    organizationId ? fetchRequisitionApprovers(organizationId).catch(() => null) : Promise.resolve(null),
  ]);
  const employees = Array.isArray(employeesRes?.employees) ? employeesRes.employees : null;
  if (!employees && !superAdmins?.length) {
    throw new Error(employeesRes?.error || 'Could not load approvers. Please retry.');
  }
  const seen = new Set((employees || []).map((e) => e.id));
  return [
    ...(employees || []).map((e) => ({ id: e.id, full_name: e.full_name || e.email, email: e.email, membership_role: e.membership_role })),
    ...(superAdmins || [])
      .filter((a) => !seen.has(a.id))
      .map((a) => ({ id: a.id, full_name: a.full_name || a.email, email: a.email, membership_role: a.role })),
  ];
}

export default function ComparativeApproverPicker({ organizationId, propertyId, value, onChange, isDark }) {
  const textColor = isDark ? '#F1F5F9' : '#0F172A';
  const subtextColor = isDark ? '#94A3B8' : '#64748B';
  const borderColor = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)';
  const inputBg = isDark ? 'rgba(255,255,255,0.05)' : '#F8FAFC';

  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');

  const query = useServerQuery<ComparativeApprover[]>(
    ['procurement', organizationId || '', 'comparative-approvers', propertyId || ''],
    () => loadApprovers(organizationId, propertyId),
    { enabled: !!organizationId || !!propertyId }
  );
  const options = query.data ?? [];
  const loading = query.isLoading;
  const loadError = !organizationId && !propertyId
    ? 'Could not load approvers: this request is not linked to an organization.'
    : query.error
      ? query.error.message || 'Could not load approvers. Please retry.'
      : '';

  // Web preselects the first eligible approver.
  useEffect(() => {
    if (!value && options.length > 0) onChange(options[0].id);
  }, [options, value]); // eslint-disable-line react-hooks/exhaustive-deps

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return options;
    return options.filter(
      (a) =>
        (a.full_name || '').toLowerCase().includes(q) ||
        (a.email || '').toLowerCase().includes(q) ||
        (a.membership_role || '').toLowerCase().includes(q)
    );
  }, [options, search]);

  const selected = options.find((a) => a.id === value) || null;
  const roleLabel = (r?: string | null) => (r ? String(r).replace(/_/g, ' ') : '');

  return (
    <View style={{ marginBottom: 8 }}>
      <Text style={[styles.label, { color: subtextColor }]}>ASSIGN APPROVER</Text>
      <TouchableOpacity
        style={[styles.select, { borderColor, backgroundColor: inputBg }]}
        onPress={() => setOpen((v) => !v)}
        disabled={loading || options.length === 0}
        accessibilityRole="button"
        accessibilityLabel="Choose approver"
      >
        {loading ? (
          <ActivityIndicator size="small" color={ACCENT} />
        ) : (
          <Text style={{ color: selected ? textColor : subtextColor, flex: 1, fontFamily: selected ? 'Urbanist-Bold' : 'Urbanist-Regular', fontSize: 13 }} numberOfLines={1}>
            {selected
              ? `${selected.full_name}${selected.membership_role ? ` · ${roleLabel(selected.membership_role)}` : ''}`
              : options.length === 0 && !loadError
                ? 'No approvers available'
                : 'Select Approver...'}
          </Text>
        )}
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={subtextColor} />
      </TouchableOpacity>
      {loadError ? (
        <Text style={[styles.error, !isDark && { color: '#BE123C' }]}>
          {loadError}{' '}
          <Text style={{ textDecorationLine: 'underline' }} onPress={() => query.refetch()}>Retry</Text>
        </Text>
      ) : null}

      {open && options.length > 0 && (
        <View style={[styles.dropdown, { borderColor, backgroundColor: isDark ? '#0F172A' : '#FFFFFF' }]}>
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search approver by name or email..."
            placeholderTextColor="#94A3B8"
            style={[styles.search, { borderColor, color: textColor, backgroundColor: inputBg }]}
          />
          <ScrollView style={{ maxHeight: 220 }} nestedScrollEnabled keyboardShouldPersistTaps="handled">
            {filtered.map((a) => {
              const active = a.id === value;
              return (
                <TouchableOpacity
                  key={a.id}
                  style={[styles.option, active && { backgroundColor: 'rgba(124,185,168,0.15)' }]}
                  onPress={() => {
                    onChange(a.id);
                    setOpen(false);
                    setSearch('');
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: textColor, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>{a.full_name}</Text>
                    <Text style={{ color: subtextColor, fontFamily: 'Urbanist-Regular', fontSize: 11 }} numberOfLines={1}>
                      {a.email}{a.membership_role ? ` · ${roleLabel(a.membership_role)}` : ''}
                    </Text>
                  </View>
                  {active ? <Ionicons name="checkmark" size={16} color={ACCENT} /> : null}
                </TouchableOpacity>
              );
            })}
            {filtered.length === 0 ? (
              <Text style={{ color: subtextColor, fontFamily: 'Urbanist-Regular', fontSize: 12, textAlign: 'center', padding: 10 }}>No matching users found</Text>
            ) : null}
          </ScrollView>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  label: { fontFamily: 'Urbanist-Bold', fontSize: 11, marginBottom: 4, letterSpacing: 0.5 },
  select: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, gap: 8, minHeight: 42 },
  error: { color: '#F43F5E', fontFamily: 'Urbanist-Bold', fontSize: 11, marginTop: 4 },
  dropdown: { borderWidth: 1, borderRadius: 12, marginTop: 6, padding: 6 },
  search: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 4 },
  option: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8 },
});
