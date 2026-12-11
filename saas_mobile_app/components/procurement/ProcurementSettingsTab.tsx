// @ts-nocheck
/**
 * Procurement Settings ("Supply Controls") — port of web ProcurementAdminSettings
 * (super-admin only tab on web; the server enforces the same on writes).
 *
 * Sections, as on web: Procurement Flow (info), Money Accounts (R&M / General budget for the
 * current month per property: progress + set limit, auto-saved), Price Visibility (per property:
 * roles that can see prices, master/super admin/procurement locked on; plus per-user exceptions),
 * Zoho Books integration (info).
 *
 * People for the user picker come from the existing /api/users/list?orgId= route; web uses
 * /api/escalation/employees (see procurementCatalogService.fetchEmployees).
 *
 * Renders inside a tab body: owns its ScrollView with pull-to-refresh.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, TouchableOpacity, ScrollView, RefreshControl, ActivityIndicator, StyleSheet } from 'react-native';
import { friendlyError } from '@/lib/errors';
import { LoadingState } from '@/components/ui/StateViews';
import IconButton from '@/components/ui/IconButton';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { Chip, Btn, Banner, usePalette, ui, ACCENT, SUCCESS, WARN, DANGER } from './CatalogUi';
import DropdownPicker from '@/components/ui/DropdownPicker';
import {
  fetchOrgProperties,
  fetchAllVisibility,
  saveVisibility,
  fetchBudgets,
  saveBudget,
  fetchEmployees,
  type Budget,
  type Employee,
} from '@/services/procurementCatalogService';

interface Props {
  organizationId: string;
  propertyId: string;
}

const ROLES = [
  'master_admin',
  'org_super_admin',
  'property_admin',
  'procurement',
  'staff',
  'mst',
  'security',
  'soft_service_manager',
  'super_tenant',
  'tenant',
];
const LOCKED_ROLES = ['master_admin', 'org_super_admin', 'procurement'];

const roleLabel = (role: string) =>
  role === 'mst'
    ? 'Technicians'
    : role === 'tenant'
      ? 'Client'
      : role === 'super_tenant'
        ? 'Super Client'
        : role === 'property_admin'
          ? 'Admin'
          : role === 'org_super_admin'
            ? 'Super Admin'
            : role.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());

type VisMap = Record<string, { roles: string[]; users: string[] }>;

export default function ProcurementSettingsTab({ organizationId, propertyId }: Props) {
  const p = usePalette();
  const queryClient = useQueryClient();
  const [selectedPropertyId, setSelectedPropertyId] = useState(propertyId || '');
  const [visibilityPropertyId, setVisibilityPropertyId] = useState(propertyId || '');
  const [budgetInputs, setBudgetInputs] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [savingAccounts, setSavingAccounts] = useState(false);
  const [savingVisibility, setSavingVisibility] = useState(false);
  const [message, setMessage] = useState({ type: '', text: '' });

  const flash = (type: string, raw: string) => {
    const text = type === 'error' ? friendlyError(raw, 'Something went wrong. Please try again.') : raw;
    setMessage({ type, text });
    if (type === 'success') setTimeout(() => setMessage((m) => (m.text === text ? { type: '', text: '' } : m)), 3000);
  };

  const orgEnabled = !!organizationId;
  // Same key and fetcher as the other procurement tabs' property lists (one shared cache entry).
  const propertiesQuery = useServerQuery(
    ['procurement', organizationId ?? '', 'org-properties'],
    () => fetchOrgProperties(organizationId).catch(() => []),
    { enabled: orgEnabled }
  );
  const visibilityKey = ['procurement', organizationId ?? '', 'settings', 'price-visibility'];
  const visibilityQuery = useServerQuery<VisMap>(
    visibilityKey,
    async () => {
      const visRes = await fetchAllVisibility(organizationId);
      if (visRes.error) throw new Error(visRes.error);
      const map: VisMap = {};
      (Array.isArray(visRes.data) ? visRes.data : []).forEach((row) => {
        map[row.property_id] = { roles: row.roles || [], users: row.users || [] };
      });
      return map;
    },
    { enabled: orgEnabled }
  );
  const employeesQuery = useServerQuery<Employee[]>(
    ['procurement', organizationId ?? '', 'settings', 'employees'],
    () => fetchEmployees(organizationId).catch(() => []),
    { enabled: orgEnabled }
  );
  const budgetsKey = ['procurement', organizationId ?? '', 'settings', 'budgets', selectedPropertyId];
  const budgetsQuery = useServerQuery<Budget[]>(
    budgetsKey,
    async () => {
      const res = await fetchBudgets(selectedPropertyId);
      if (res.error) throw new Error(res.error);
      return Array.isArray(res.data) ? res.data : [];
    },
    { enabled: !!selectedPropertyId }
  );

  const properties = propertiesQuery.data ?? [];
  const visibility = visibilityQuery.data ?? {};
  const employees = employeesQuery.data ?? [];
  const budgets = budgetsQuery.data ?? [];
  const loading = propertiesQuery.isLoading || visibilityQuery.isLoading || employeesQuery.isLoading;
  const loadErrorText =
    (visibilityQuery.error && friendlyError(visibilityQuery.error, 'Failed to load visibility rules.')) ||
    (budgetsQuery.error && friendlyError(budgetsQuery.error, 'Failed to load budgets.')) ||
    '';

  const { refreshing, onRefresh } = usePullToRefresh(() =>
    Promise.all([
      propertiesQuery.refetch(),
      visibilityQuery.refetch(),
      employeesQuery.refetch(),
      selectedPropertyId ? budgetsQuery.refetch() : null,
    ])
  );

  // Once properties are known, fall back to a property that exists in the org (as the old loadAll did).
  useEffect(() => {
    const props = propertiesQuery.data;
    if (!props) return;
    const fallback = props.find((x) => x.id === propertyId)?.id || props[0]?.id || propertyId || '';
    setSelectedPropertyId((cur) => (cur && props.some((x) => x.id === cur) ? cur : fallback));
    setVisibilityPropertyId((cur) => (cur && props.some((x) => x.id === cur) ? cur : fallback));
  }, [propertiesQuery.data, propertyId]);

  // Seed the limit inputs from the server whenever the budgets data actually changes.
  // Structural sharing keeps the reference stable on an identical refetch, so typing is not clobbered.
  useEffect(() => {
    const list = budgetsQuery.data;
    if (!list) return;
    const inputs = {};
    ['rnm', 'general'].forEach((t) => {
      const b = list.find((x) => x.budget_type === t);
      inputs[t] = b?.total_amount !== null && b?.total_amount !== undefined ? String(b.total_amount) : '';
    });
    setBudgetInputs(inputs);
  }, [budgetsQuery.data]);

  const propName = (id?: string | null) => properties.find((x) => x.id === id)?.name || 'Global';

  // ─── Money accounts ─────────────────────────────────────────────────────
  const updateBudget = async (type: 'rnm' | 'general', amount: number, quiet = false) => {
    setSavingAccounts(true);
    const res = await saveBudget({ property_id: selectedPropertyId, organization_id: organizationId, budget_type: type, total_amount: amount });
    setSavingAccounts(false);
    if (res.error) {
      flash('error', res.error);
      return false;
    }
    if (!quiet) flash('success', `${type.toUpperCase()} Budget updated!`);
    await queryClient.invalidateQueries({ queryKey: budgetsKey });
    return true;
  };

  const onBudgetBlur = (type: 'rnm' | 'general') => {
    const val = parseInt(budgetInputs[type] || '', 10);
    const current = budgets.find((b) => b.budget_type === type)?.total_amount;
    if (val && val !== current) updateBudget(type, val);
  };

  const savingAllRef = useRef(false);
  const saveAllBudgets = async () => {
    if (savingAllRef.current) return;
    savingAllRef.current = true;
    try {
      let ok = true;
      for (const type of ['rnm', 'general'] as const) {
        const val = parseInt(budgetInputs[type] || '', 10);
        if (val) ok = (await updateBudget(type, val, true)) && ok;
      }
      if (ok) flash('success', 'Account limits saved!');
    } finally {
      savingAllRef.current = false;
    }
  };

  // ─── Price visibility ───────────────────────────────────────────────────
  const persistVisibility = async (updated: VisMap, propertyIds: string[]) => {
    // Optimistic: paint the new rules immediately, then reconcile with the server below.
    await queryClient.cancelQueries({ queryKey: visibilityKey });
    queryClient.setQueryData<VisMap>(visibilityKey, updated);
    setSavingVisibility(true);
    const results = await Promise.all(
      propertyIds.map((pid) =>
        saveVisibility({
          property_id: pid,
          organization_id: organizationId,
          price_visibility_roles: updated[pid]?.roles || [],
          price_visibility_users: updated[pid]?.users || [],
        })
      )
    );
    setSavingVisibility(false);
    const failed = results.find((r) => r.error);
    if (failed) flash('error', failed.error || 'Failed to save visibility.');
    else flash('success', 'Visibility rules saved!');
    queryClient.invalidateQueries({ queryKey: visibilityKey });
  };

  const toggleRole = (role: string) => {
    if (LOCKED_ROLES.includes(role) || !visibilityPropertyId) return;
    const current = visibility[visibilityPropertyId]?.roles || [];
    const roles = current.includes(role) ? current.filter((r) => r !== role) : [...current, role];
    const updated = { ...visibility, [visibilityPropertyId]: { ...(visibility[visibilityPropertyId] || { users: [] }), roles } };
    persistVisibility(updated, [visibilityPropertyId]);
  };

  const addUser = (emp: Employee) => {
    const pid = emp.property_id || visibilityPropertyId;
    if (!pid) return;
    const current = visibility[pid] || { roles: [], users: [] };
    const updated = { ...visibility, [pid]: { ...current, users: [...current.users, emp.id] } };
    setSearch('');
    persistVisibility(updated, [pid]);
  };

  const removeUser = (pid: string, userId: string) => {
    const current = visibility[pid] || { roles: [], users: [] };
    const updated = { ...visibility, [pid]: { ...current, users: current.users.filter((id) => id !== userId) } };
    persistVisibility(updated, [pid]);
  };

  const grantedIds = useMemo(() => new Set(Object.values(visibility).flatMap((v) => v.users || [])), [visibility]);
  const searchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return [];
    return employees.filter((e) => (e.full_name || '').toLowerCase().includes(q) && !grantedIds.has(e.id)).slice(0, 10);
  }, [employees, search, grantedIds]);

  const exceptions = useMemo(
    () => Object.entries(visibility).flatMap(([pid, v]) => (v.users || []).map((uid) => ({ pid, uid }))),
    [visibility]
  );

  if (loading) {
    return (
      <View style={{ flex: 1, padding: 16 }}>
        <LoadingState variant="cards" count={3} style={{ paddingHorizontal: 0 }} />
      </View>
    );
  }

  const propertyOptions = useMemo(
    () => properties.map((pr) => ({ id: pr.id, name: pr.name, icon: 'business-outline' as const })),
    [properties]
  );

  const PropertyDropdown = ({ value, onChange, label, title }: { value: string; onChange: (id: string) => void; label?: string; title?: string }) => (
    <DropdownPicker
      label={label}
      modalTitle={title || 'Select Property'}
      value={value}
      options={propertyOptions}
      onSelect={onChange}
      placeholder="Select property..."
      accentColor={ACCENT}
      containerStyle={{ marginBottom: 12 }}
    />
  );

  const currentRoles = visibility[visibilityPropertyId]?.roles || [];

  return (
    <ScrollView
      style={{ flex: 1 }}
      contentContainerStyle={{ padding: 16, paddingBottom: 48 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={onRefresh}
          tintColor={ACCENT}
          colors={[ACCENT]}
        />
      }
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
        <View style={[styles.iconBox, { backgroundColor: ACCENT + '22' }]}>
          <Ionicons name="shield-checkmark" size={22} color={ACCENT} />
        </View>
        <View style={{ flex: 1, marginLeft: 10 }}>
          <Text style={{ color: p.text, fontFamily: 'Poppins-SemiBold', fontSize: 20 }}>Supply Controls</Text>
          <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>Set limits and managers for orders</Text>
        </View>
      </View>

      <Banner text={message.text} kind={message.type === 'success' ? 'success' : 'error'} onClose={() => setMessage({ type: '', text: '' })} />
      {!message.text && !!loadErrorText && <Banner text={loadErrorText} kind="error" />}

      {properties.length === 0 ? (
        <View style={[ui.card, { backgroundColor: p.card, borderColor: p.border, alignItems: 'center' }]}>
          <Ionicons name="alert-circle-outline" size={28} color={p.subtext} />
          <Text style={{ color: p.subtext, marginTop: 6 }}>No settings found for this property</Text>
        </View>
      ) : (
        <>
          {/* Procurement flow */}
          <View style={[ui.card, { backgroundColor: p.card, borderColor: p.border }]}>
            <Text style={[ui.sectionTitle, { color: p.text, marginBottom: 10 }]}>Procurement Flow</Text>
            {[
              ['Site Team Requests', 'Staff raises a request with service description and budget selection.'],
              ['Procurement Quotes', 'Procurement user adds vendor details, quotation items, and submits. Budget is deducted automatically.'],
              ['Order & Deliver', 'Procurement marks ordered and then delivered when items reach site.'],
            ].map(([t, d], i) => (
              <View key={t} style={{ flexDirection: 'row', marginBottom: 8 }}>
                <View style={[styles.step, { backgroundColor: p.input }]}>
                  <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 10 }}>{i + 1}</Text>
                </View>
                <View style={{ flex: 1, marginLeft: 8 }}>
                  <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>{t}</Text>
                  <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>{d}</Text>
                </View>
              </View>
            ))}
          </View>

          {/* Money accounts */}
          <View style={[ui.card, { backgroundColor: p.card, borderColor: p.border }]}>
            <Text style={[ui.sectionTitle, { color: p.text, marginBottom: 8 }]}>Money Accounts</Text>
            <PropertyDropdown value={selectedPropertyId} onChange={setSelectedPropertyId} label="Selected Property" title="Choose Property for Accounts" />
            {(['rnm', 'general'] as const).map((type) => {
              const b = budgets.find((x) => x.budget_type === type);
              const total = Number(b?.total_amount || 0);
              const spent = Number(b?.spent_amount || 0);
              const pct = b && total > 0 ? Math.min(100, (spent / total) * 100) : 0;
              const barColor = pct > 90 ? DANGER : pct > 70 ? WARN : ACCENT;
              return (
                <View key={type} style={[styles.budget, { borderColor: p.border, backgroundColor: p.input }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'flex-end' }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 13 }}>
                        {type === 'rnm' ? 'Repair and Maintenance Account' : 'General Account'}
                      </Text>
                      <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 10 }}>Money for current month</Text>
                    </View>
                    <Text style={{ color: p.text, fontFamily: 'Urbanist-Bold', fontSize: 16 }}>₹{total.toLocaleString('en-IN')}</Text>
                  </View>
                  <View style={[styles.barTrack, { backgroundColor: p.border }]}>
                    <View style={{ width: `${pct}%`, height: '100%', backgroundColor: barColor, borderRadius: 6 }} />
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 10 }}>SPENT: ₹{spent.toLocaleString('en-IN')}</Text>
                    <Text style={{ color: pct > 90 ? DANGER : p.subtext, fontFamily: 'Urbanist-Bold', fontSize: 10 }}>{pct.toFixed(1)}% USED</Text>
                  </View>
                  <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
                    <Text style={{ fontFamily: 'Urbanist-Bold', color: p.subtext, marginRight: 6 }}>₹</Text>
                    <TextInput
                      value={budgetInputs[type] ?? ''}
                      onChangeText={(v) => setBudgetInputs((s) => ({ ...s, [type]: v.replace(/[^0-9]/g, '') }))}
                      onEndEditing={() => onBudgetBlur(type)}
                      keyboardType="number-pad"
                      placeholder="Set Limit"
                      placeholderTextColor={p.muted}
                      style={[styles.budgetInput, { color: p.text, borderColor: p.border, backgroundColor: p.card }]}
                    />
                    <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 10, marginLeft: 8 }}>Auto-save</Text>
                  </View>
                </View>
              );
            })}
            <Btn label="Save Account Limits" icon="save-outline" loading={savingAccounts} onPress={saveAllBudgets} />
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 8 }}>
              Accounts are updated automatically whenever a procurement order is marked as "Quoted" by the procurement team.
            </Text>
          </View>

          {/* Price visibility */}
          <View style={[ui.card, { backgroundColor: p.card, borderColor: p.border }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
              <Text style={[ui.sectionTitle, { color: p.text, flex: 1 }]}>Price Visibility</Text>
              {savingVisibility && <ActivityIndicator size="small" color={ACCENT} />}
            </View>
            <PropertyDropdown value={visibilityPropertyId} onChange={setVisibilityPropertyId} label="Selected Property" title="Choose Property for Visibility" />
            <Text style={[ui.label, { color: p.subtext }]}>Roles that can see prices at {propName(visibilityPropertyId)}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: 8 }}>
              {ROLES.map((role) => {
                const locked = LOCKED_ROLES.includes(role);
                const on = locked || currentRoles.includes(role);
                return (
                  <Chip
                    key={role}
                    small
                    label={roleLabel(role)}
                    icon={locked ? 'lock-closed' : on ? 'checkmark' : undefined}
                    active={on}
                    disabled={locked || savingVisibility}
                    onPress={() => toggleRole(role)}
                  />
                );
              })}
            </View>

            <Text style={[ui.label, { color: p.subtext }]}>Specific user exceptions (global access)</Text>
            <View style={[styles.search, { backgroundColor: p.input, borderColor: p.border }]}>
              <Ionicons name="search" size={16} color={p.subtext} />
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Search user to grant global price access..."
                placeholderTextColor={p.muted}
                style={{ flex: 1, color: p.text, marginLeft: 8, paddingVertical: 0 }}
              />
            </View>
            {search.length > 0 && (
              <View style={{ marginBottom: 8 }}>
                {searchResults.length === 0 && <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>No matching users.</Text>}
                {searchResults.map((emp) => (
                  <TouchableOpacity
                    key={emp.id}
                    onPress={() => addUser(emp)}
                    style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: p.border }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text }}>{emp.full_name}</Text>
                      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>
                        {(emp.membership_role || '').replace(/_/g, ' ')} · {propName(emp.property_id)}
                      </Text>
                    </View>
                    <Ionicons name="add-circle" size={20} color={ACCENT} />
                  </TouchableOpacity>
                ))}
              </View>
            )}
            {exceptions.length === 0 ? (
              <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>No user exceptions yet.</Text>
            ) : (
              exceptions.map(({ pid, uid }) => {
                const emp = employees.find((e) => e.id === uid);
                return (
                  <View key={`${pid}-${uid}`} style={[styles.exception, { borderColor: p.border, backgroundColor: p.input }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text }}>{emp?.full_name || 'User'}</Text>
                      <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 11 }}>
                        {(emp?.membership_role || '').replace(/_/g, ' ')}
                        {emp?.membership_role ? ' · ' : ''}
                        {propName(pid)}
                      </Text>
                    </View>
                    <IconButton
                      icon="close-circle"
                      size={20}
                      color={DANGER}
                      accessibilityLabel="Remove user"
                      onPress={() => removeUser(pid, uid)}
                      disabled={savingVisibility}
                    />
                  </View>
                );
              })
            )}
          </View>

          {/* Zoho */}
          <View style={[ui.card, { backgroundColor: p.card, borderColor: p.border }]}>
            <Text style={[ui.sectionTitle, { color: p.text, marginBottom: 8 }]}>Zoho Books Integration</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 6 }}>
              <Ionicons name="cart-outline" size={18} color={SUCCESS} />
              <Text style={{ fontFamily: 'Urbanist-Bold', color: p.text, marginLeft: 6 }}>PO Generation Active</Text>
            </View>
            <Text style={{ color: p.subtext, fontFamily: 'Urbanist-Regular', fontSize: 12 }}>
              Purchase Orders can be generated automatically in Zoho Books using AI. The server environment must contain ZOHO_CLIENT_ID,
              ZOHO_CLIENT_SECRET, ZOHO_REFRESH_TOKEN and GOOGLE_AI_API_KEY.
            </Text>
            <Text style={{ color: p.muted, fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 6 }}>
              Note: The Zoho Organization ID is requested during the PO generation process to allow flexibility across multiple accounts.
            </Text>
          </View>
        </>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  iconBox: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  step: { width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center' },
  budget: { borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 10 },
  barTrack: { height: 10, borderRadius: 6, overflow: 'hidden', marginVertical: 8 },
  budgetInput: { flex: 1, borderWidth: 1, borderRadius: 10, paddingHorizontal: 10, paddingVertical: 8, fontFamily: 'Urbanist-Bold', fontSize: 14 },
  search: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, marginBottom: 8 },
  exception: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, padding: 10, marginBottom: 6 },
});
