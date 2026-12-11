// Web UserDirectory property access (saas_one/frontend/components/dashboard/UserDirectory.tsx):
//  - super_tenant users: "Properties" portfolio via /api/super-tenant (list / add several / remove);
//  - other property-level users: property assignments via /api/users/assign-property
//    (list / add one with a role / remove). Server rules decide; this panel only hides what would 403.
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import { Building2, Plus, X, Key } from 'lucide-react-native';
import {
  ASSIGN_PROPERTY_ROLE_OPTIONS,
  assignSuperTenantProperties,
  assignUserProperty,
  fetchOrganizationProperties,
  fetchPropertyAssignments,
  fetchSuperTenantPortfolio,
  formatRoleLabel,
  removeSuperTenantProperty,
  type OrgProperty,
  type PropertyAssignment,
} from '@/services/userService';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
interface Props {
  userId: string;
  userName: string;
  organizationId: string;
  /** Web: super_tenant when either the org or the property role is super_tenant. */
  isSuperTenant: boolean;
  /** Current property role, used as the default role for a new assignment (web). */
  currentRole?: string;
  /** Fallback row when the user has no other active assignment (web shows the listed property). */
  fallback?: PropertyAssignment | null;
  /** Caller may manage super-client portfolios (organization admin / master admin). */
  canManagePortfolio: boolean;
  /** Caller may assign properties (org_super_admin / master admin). */
  canAssignProperties: boolean;
}

export default function PropertyAccessPanel({
  userId,
  userName,
  organizationId,
  isSuperTenant,
  currentRole,
  fallback,
  canManagePortfolio,
  canAssignProperties,
}: Props) {
  const tp = useThemedPalette();
  const styles = useStyles();
  const allowed = isSuperTenant ? canManagePortfolio : canAssignProperties;
  const [assigned, setAssigned] = useState<PropertyAssignment[] | null>(null);
  const [orgProperties, setOrgProperties] = useState<OrgProperty[]>([]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [role, setRole] = useState<string>(currentRole === 'tenant' ? 'tenant' : currentRole || 'property_admin');
  const [busy, setBusy] = useState(false);
  // A ref, so a new fallback object on each parent render never re-runs the load.
  const fallbackRef = useRef(fallback);
  fallbackRef.current = fallback;

  const load = useCallback(async () => {
    if (!allowed || !organizationId) return;
    setLoadError(null);
    const [res, props] = await Promise.all([
      isSuperTenant ? fetchSuperTenantPortfolio(userId) : fetchPropertyAssignments(userId, organizationId),
      fetchOrganizationProperties(organizationId),
    ]);
    if (res.error) setLoadError(res.error);
    let list = res.properties;
    const fb = fallbackRef.current;
    if (!isSuperTenant && list.length === 0 && fb && !res.error) list = [fb];
    setAssigned(list);
    setOrgProperties(props);
  }, [allowed, isSuperTenant, userId, organizationId]);

  useEffect(() => {
    void load();
  }, [load]);

  const available = useMemo(
    () => orgProperties.filter((p) => !(assigned ?? []).some((a) => a.property_id === p.id)),
    [orgProperties, assigned],
  );

  if (!allowed || !organizationId) return null;

  async function handleRemove(propertyId: string) {
    setBusy(true);
    const res = isSuperTenant
      ? await removeSuperTenantProperty(userId, propertyId)
      : await assignUserProperty({ userId, propertyId, organizationId, action: 'remove' });
    setBusy(false);
    if (!res.success) {
      toast.error(friendlyError(res.error, "Couldn't remove the property."));
      return;
    }
    setAssigned((prev) => (prev ?? []).filter((p) => p.property_id !== propertyId));
    toast.success('Property removed');
  }

  async function handleAdd() {
    if (selected.length === 0) return;
    setBusy(true);
    try {
      if (isSuperTenant) {
        const res = await assignSuperTenantProperties(userId, selected, organizationId);
        if (!res.success) throw new Error(res.error || 'Failed to assign');
        setAssigned((prev) => [
          ...(prev ?? []),
          ...selected.map((id) => ({ property_id: id, name: orgProperties.find((p) => p.id === id)?.name || id })),
        ]);
        toast.success('Properties updated');
      } else {
        const propertyId = selected[0];
        const res = await assignUserProperty({ userId, propertyId, organizationId, role, action: 'add' });
        if (!res.success) throw new Error(res.error || 'Failed to assign');
        setAssigned((prev) => {
          const list = prev ?? [];
          const name = orgProperties.find((p) => p.id === propertyId)?.name || propertyId;
          return list.some((p) => p.property_id === propertyId)
            ? list.map((p) => (p.property_id === propertyId ? { ...p, role } : p))
            : [...list, { property_id: propertyId, name, role }];
        });
        toast.success('Property assigned');
      }
      setAdding(false);
      setSelected([]);
    } catch (err: any) {
      toast.fromError(err, "Couldn't assign the property.");
    } finally {
      setBusy(false);
    }
  }

  function toggle(id: string) {
    if (isSuperTenant) {
      setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    } else {
      setSelected((prev) => (prev[0] === id ? [] : [id]));
    }
  }

  return (
    <View style={styles.wrap}>
      <View style={styles.titleRow}>
        {isSuperTenant ? <Key size={14} color="#708F96" /> : <Building2 size={14} color="#708F96" />}
        <Text style={styles.title}>
          {isSuperTenant ? 'Super Client Properties' : 'Property Access'}
          {assigned ? ` (${assigned.length})` : ''}
        </Text>
      </View>

      {assigned === null ? (
        <ActivityIndicator size="small" color="#708F96" style={{ alignSelf: 'flex-start', marginVertical: 6 }} />
      ) : (
        <View style={styles.chips}>
          {assigned.map((p) => (
            <View key={p.property_id} style={styles.chip}>
              <Text style={styles.chipText} numberOfLines={1}>
                {p.name}
                {!isSuperTenant && p.role ? ` · ${formatRoleLabel(p.role)}` : ''}
              </Text>
              <TouchableOpacity onPress={() => handleRemove(p.property_id)} disabled={busy} hitSlop={8}>
                <X size={12} color="#FB7185" />
              </TouchableOpacity>
            </View>
          ))}
          {assigned.length === 0 && (
            <Text style={styles.muted}>{isSuperTenant ? 'No properties assigned' : 'No active properties'}</Text>
          )}
          {!adding && (
            <TouchableOpacity style={styles.addChip} onPress={() => { setAdding(true); setSelected([]); }} activeOpacity={0.75}>
              <Plus size={12} color={tp.accent('#CBD5E1')} />
              <Text style={styles.addChipText}>Add</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
      {loadError ? <Text style={styles.error}>{loadError}</Text> : null}

      {adding && (
        <View style={styles.addBox}>
          <Text style={styles.label}>
            {isSuperTenant ? `Select properties for ${userName}` : `Assign a property to ${userName}`}
          </Text>
          <View style={styles.chips}>
            {available.map((p) => {
              const on = selected.includes(p.id);
              return (
                <TouchableOpacity key={p.id} style={[styles.option, on && styles.optionOn]} onPress={() => toggle(p.id)} activeOpacity={0.75}>
                  <Text style={[styles.optionText, on && styles.optionTextOn]} numberOfLines={1}>{p.name}</Text>
                </TouchableOpacity>
              );
            })}
            {available.length === 0 && <Text style={styles.muted}>No other properties in this organization</Text>}
          </View>

          {!isSuperTenant && (
            <>
              <Text style={[styles.label, { marginTop: 10 }]}>Role</Text>
              <View style={styles.chips}>
                {ASSIGN_PROPERTY_ROLE_OPTIONS.map((r) => {
                  const on = role === r;
                  return (
                    <TouchableOpacity key={r} style={[styles.option, on && styles.optionOn]} onPress={() => setRole(r)} activeOpacity={0.75}>
                      <Text style={[styles.optionText, on && styles.optionTextOn]}>{formatRoleLabel(r)}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </>
          )}

          <View style={styles.actions}>
            <TouchableOpacity style={styles.cancelBtn} onPress={() => setAdding(false)} activeOpacity={0.75}>
              <Text style={styles.cancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.saveBtn, (selected.length === 0 || busy) && { opacity: 0.5 }]}
              onPress={handleAdd}
              disabled={selected.length === 0 || busy}
              activeOpacity={0.8}
            >
              {busy ? (
                <ActivityIndicator size="small" color={tp.text} />
              ) : (
                <Text style={styles.saveText}>
                  {isSuperTenant
                    ? `Add ${selected.length || ''} Propert${selected.length === 1 ? 'y' : 'ies'}`
                    : 'Assign Property'}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      )}
    </View>
  );
}

const makeStyles = (tp: ThemedPalette) => StyleSheet.create({
  wrap: {
    marginHorizontal: 16,
    marginTop: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: tp.line(0.08),
    backgroundColor: tp.fill(0.03),
  },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 10 },
  title: { color: tp.accent('#E2E8F0'), fontFamily: 'Urbanist-Bold', fontSize: 12, letterSpacing: 0.6, textTransform: 'uppercase' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    maxWidth: '100%',
    paddingLeft: 10,
    paddingRight: 8,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: 'rgba(112,143,150,0.15)',
    borderWidth: 1,
    borderColor: 'rgba(112,143,150,0.35)',
  },
  chipText: { color: '#CFE0E3', fontFamily: 'Urbanist-Bold', fontSize: 11, flexShrink: 1 },
  addChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: tp.line(0.15),
  },
  addChipText: { color: tp.accent('#CBD5E1'), fontFamily: 'Urbanist-Bold', fontSize: 11, textTransform: 'uppercase' },
  muted: { color: '#64748B', fontFamily: 'Urbanist-SemiBold', fontSize: 11, paddingVertical: 6 },
  error: { color: '#FB7185', fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 6 },
  addBox: { marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: tp.line(0.08) },
  label: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 1, textTransform: 'uppercase', marginBottom: 8 },
  option: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: tp.line(0.12),
    backgroundColor: tp.fill(0.03),
    maxWidth: '100%',
  },
  optionOn: { borderColor: '#708F96', backgroundColor: 'rgba(112,143,150,0.25)' },
  optionText: { color: tp.accent('#CBD5E1'), fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  optionTextOn: { fontFamily: 'Urbanist-Bold', color: tp.text },
  actions: { flexDirection: 'row', gap: 8, marginTop: 14 },
  cancelBtn: {
    flex: 1,
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: tp.line(0.12),
  },
  cancelText: { color: tp.accent('#CBD5E1'), fontFamily: 'Urbanist-Bold', fontSize: 13 },
  saveBtn: { flex: 1, paddingVertical: 11, borderRadius: 10, alignItems: 'center', backgroundColor: '#4F6E75' },
  saveText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 13 },
});
const useStyles = createThemedStyles(makeStyles);
