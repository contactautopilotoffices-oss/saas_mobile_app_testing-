/**
 * SPOC matrix — port of saas_one frontend/components/workflow/SpocMatrix.tsx
 * (mounted on web at /[orgId]/settings/escalation, org-wide only).
 *
 * Rows are workflow stages, columns are escalation levels; each cell names the single
 * point of contact (a person or a role) plus that rung's SLA. Web draws a grid; on a
 * phone each stage is a card with one row per level, and a cell opens an editor sheet.
 * Same domains, seed stages, base roles, max 6 levels, add-stage slug rule, dirty check
 * and save payload (every touched cell; a cleared cell is sent empty = delete) as web.
 */

import { useTheme } from '@/context';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  View, Text, StyleSheet, TouchableOpacity, ScrollView, TextInput, Modal, Alert,
  ActivityIndicator, KeyboardAvoidingView, Platform, RefreshControl,
} from 'react-native';
import { Network, Plus, Save, Clock, User as UserIcon, Shield, Trash2, Search } from 'lucide-react-native';
import Skeleton from '@/components/ui/Skeleton';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import { toast } from '@/lib/toast';
import {
  fetchSpocMatrix, saveSpocMatrix, SpocDomain, SpocRule, EscalationEmployee,
} from '@/services/escalationService';

interface DomainSpec { key: SpocDomain; label: string; stages: string[] }

const DOMAINS: DomainSpec[] = [
  { key: 'ticket', label: 'Tickets', stages: ['open', 'assigned', 'in_progress', 'overdue'] },
  { key: 'procurement', label: 'Procurement', stages: ['requisition', 'comparative', 'po_approval', 'delivery'] },
  { key: 'petty_cash', label: 'Petty Cash', stages: ['submitted', 'approved', 'paid', 'settlement_submitted'] },
  { key: 'payment', label: 'Payments', stages: ['to_align', 'aligned', 'completed'] },
];

const BASE_ROLES = [
  'org_super_admin', 'org_admin', 'property_admin',
  'procurement', 'purchase_manager', 'purchase_executive', 'accounts',
  'soft_service_manager', 'mst',
];

const MAX_LEVELS = 6;

interface Cell { spoc_user_id: string | null; spoc_role: string | null; sla_hours: number | null }

const cellKey = (stage: string, level: number) => `${stage}::${level}`;
const serializeCells = (cells: Record<string, Cell>) =>
  Object.keys(cells).sort()
    .map((k) => `${k}|${cells[k].spoc_user_id || ''}|${cells[k].spoc_role || ''}|${cells[k].sla_hours ?? ''}`)
    .join(';');
const titleCase = (s: string) => s.split(/[_\s]+/).filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
const slugify = (s: string) => s.trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_]/g, '');

interface Props {
  organizationId: string;
  /** set to edit a property's overrides; omit for the org-wide matrix (what web's settings page edits) */
  propertyId?: string;
}

export default function SpocMatrix({ organizationId, propertyId }: Props) {
  const { isDark } = useTheme();
  const styles = useMemo(() => makeStyles(isDark), [isDark]);
  const ACC = isDark
    ? { muted: '#94A3B8', ink: '#E2E8F0', indigo: '#A5B4FC', teal: '#A5C3C9', amber: '#F59E0B', placeholder: '#64748B', red: '#F87171' }
    : { muted: '#4B5563', ink: '#1D1D1F', indigo: '#4338CA', teal: '#5A737A', amber: '#B45309', placeholder: '#9CA3AF', red: '#DC2626' };
  const [domain, setDomain] = useState<SpocDomain>('ticket');
  const [rules, setRules] = useState<SpocRule[]>([]);
  const [employees, setEmployees] = useState<EscalationEmployee[]>([]);
  const [canEdit, setCanEdit] = useState(true);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [draft, setDraft] = useState<Record<string, Cell>>({});
  const [original, setOriginal] = useState<Record<string, Cell>>({});
  const [extraStages, setExtraStages] = useState<string[]>([]);
  const [levelCount, setLevelCount] = useState(3);
  const [editing, setEditing] = useState<{ stage: string; level: number } | null>(null);
  const [newStage, setNewStage] = useState('');

  // Overlapping domain loads: only the latest may populate the grid (web reqId guard).
  const reqId = useRef(0);

  // Last good matrix per org/property/domain in the query cache: a revisit fills the grid at once and
  // the network result replaces it (owner 2026-11-24: pages opened once show their data directly).
  const qc = useQueryClient();
  const cacheKey = ['escalation', 'spoc', organizationId ?? '', propertyId ?? '', domain];

  const fetchAll = useCallback(async () => {
    const id = ++reqId.current;
    setError('');
    const cached: any = qc.getQueryData(cacheKey);
    if (cached) applyMatrix(cached);
    const res = await fetchSpocMatrix({ organizationId, domain, propertyId });
    if (id !== reqId.current) return;
    if (res.error) {
      setError(res.error);
      if (!cached) setRules([]);
      setLoading(false);
      return;
    }
    qc.setQueryData(cacheKey, res);
    applyMatrix(res);
  }, [organizationId, propertyId, domain]);

  function applyMatrix(res: any) {
    const loaded = res.rules ?? [];
    setRules(loaded);
    setCanEdit(res.canEdit !== false);
    setEmployees(res.employees ?? []);
    const mine = loaded.filter((r) => (propertyId ? r.property_id === propertyId : r.property_id === null));
    const base: Record<string, Cell> = {};
    for (const r of mine) base[cellKey(r.stage, r.level)] = { spoc_user_id: r.spoc_user_id, spoc_role: r.spoc_role, sla_hours: r.sla_hours };
    setOriginal(base);
    setDraft(base);
    setExtraStages([]);
    const maxLevel = loaded.reduce((m, r) => Math.max(m, r.level), 0);
    setLevelCount(Math.min(MAX_LEVELS, Math.max(3, maxLevel)));
    setLoading(false);
  }

  useEffect(() => { setLoading(true); fetchAll(); }, [fetchAll]);

  const spec = DOMAINS.find((d) => d.key === domain)!;

  const stages = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of [...spec.stages, ...rules.map((r) => r.stage), ...extraStages, ...Object.keys(draft).map((k) => k.split('::')[0])]) {
      if (!s || seen.has(s)) continue;
      seen.add(s);
      out.push(s);
    }
    return out;
  }, [spec, rules, extraStages, draft]);

  const levels = useMemo(() => Array.from({ length: levelCount }, (_, i) => i + 1), [levelCount]);

  const inherited = useMemo(() => {
    const map: Record<string, SpocRule> = {};
    if (!propertyId) return map;
    for (const r of rules) if (r.property_id === null) map[cellKey(r.stage, r.level)] = r;
    return map;
  }, [rules, propertyId]);

  const employeeById = useMemo(() => {
    const m: Record<string, EscalationEmployee> = {};
    for (const e of employees) m[e.id] = e;
    return m;
  }, [employees]);

  // Names for people that left the employee pool still come from the rule's embed.
  const ruleNameById = useMemo(() => {
    const m: Record<string, string> = {};
    for (const r of rules) if (r.spoc_user_id && r.spoc?.full_name) m[r.spoc_user_id] = r.spoc.full_name;
    return m;
  }, [rules]);

  const roleOptions = useMemo(() => {
    const held = employees.map((e) => e.membership_role).filter(Boolean) as string[];
    return [...new Set([...held, ...BASE_ROLES])].sort();
  }, [employees]);

  const roleHeadcount = useCallback((role: string) => employees.filter((e) => e.membership_role === role).length, [employees]);

  const dirty = useMemo(() => serializeCells(draft) !== serializeCells(original), [draft, original]);

  function switchDomain(next: SpocDomain) {
    if (next === domain) return;
    if (dirty) {
      Alert.alert('Discard changes?', 'Discard the unsaved changes to this matrix?', [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: () => setDomain(next) },
      ]);
      return;
    }
    setDomain(next);
  }

  function setCell(stage: string, level: number, cell: Cell | null) {
    setDraft((prev) => {
      const next = { ...prev };
      if (cell === null || (!cell.spoc_user_id && !cell.spoc_role)) delete next[cellKey(stage, level)];
      else next[cellKey(stage, level)] = cell;
      return next;
    });
  }

  function addStage() {
    const key = slugify(newStage);
    if (!key) return;
    if (!stages.includes(key)) setExtraStages((prev) => [...prev, key]);
    setNewStage('');
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const keys = new Set([...Object.keys(draft), ...Object.keys(original)]);
      const payloadRules = [...keys].map((key) => {
        const [stage, levelStr] = key.split('::');
        const cell = draft[key];
        return {
          stage,
          level: Number(levelStr),
          spoc_user_id: cell?.spoc_user_id ?? null,
          spoc_role: cell?.spoc_role ?? null,
          sla_hours: cell?.sla_hours ?? null,
        };
      });
      if (payloadRules.length === 0) return;
      const res = await saveSpocMatrix({ organizationId, propertyId: propertyId || null, domain, rules: payloadRules });
      if (res.error) throw new Error(res.error);
      toast.success('SPOC matrix saved');
      await fetchAll();
    } catch (err: any) {
      setError(err.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  const describe = (cell: Cell | undefined) => {
    if (!cell) return null;
    if (cell.spoc_user_id) {
      return { icon: 'user' as const, text: employeeById[cell.spoc_user_id]?.full_name || ruleNameById[cell.spoc_user_id] || 'Unknown user' };
    }
    if (cell.spoc_role) return { icon: 'role' as const, text: titleCase(cell.spoc_role) };
    return null;
  };

  if (loading) {
    return (
      <View style={{ flex: 1, padding: 16, gap: 12 }}>
        <View style={{ flexDirection: 'row', gap: 8, marginBottom: 4 }}>
          {[0, 1, 2].map((i) => <Skeleton key={i} width={84} height={32} borderRadius={16} />)}
        </View>
        {[0, 1, 2].map((i) => (
          <View key={i} style={{ gap: 8 }}>
            <Skeleton height={18} width="45%" />
            <Skeleton height={44} borderRadius={12} />
            <Skeleton height={44} borderRadius={12} />
          </View>
        ))}
      </View>
    );
  }

  const configuredCount = Object.keys(draft).length;

  return (
    <View style={{ flex: 1 }}>
      {/* Domain tabs */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.tabs} contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
        {DOMAINS.map((d) => (
          <TouchableOpacity key={d.key} onPress={() => switchDomain(d.key)} style={[styles.tab, domain === d.key && styles.tabActive]}>
            <Text style={[styles.tabText, domain === d.key && { color: '#FFFFFF' }]}>{d.label}</Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 120 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await fetchAll(); setRefreshing(false); }} tintColor="#708F96" />}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.introRow}>
          <Network size={16} color={ACC.teal} />
          <Text style={styles.introText}>
            One owner per stage, per level, for {propertyId ? 'this property' : 'the organization'}. Levels run in order, like the ticket escalation chain.
          </Text>
        </View>

        {!!error && (
          <View style={styles.errorBox}><Text style={styles.errorText}>{error}</Text></View>
        )}
        {!canEdit && (
          <View style={styles.infoBox}><Text style={styles.infoText}>Read only: only org admins can edit the SPOC matrix.</Text></View>
        )}
        {configuredCount === 0 && !error && (
          <View style={styles.warnBox}>
            <Text style={styles.warnText}>
              No SPOC configured for {spec.label.toLowerCase()} yet. Until a rule exists, escalation notifications for this domain have nobody to route to.
            </Text>
          </View>
        )}

        {stages.map((stage) => (
          <View key={stage} style={styles.stageCard}>
            <Text style={styles.stageTitle}>{titleCase(stage)}</Text>
            {levels.map((level) => {
              const key = cellKey(stage, level);
              const cell = draft[key];
              const d = describe(cell);
              const inh = !cell && inherited[key];
              const inhD = inh ? describe({ spoc_user_id: inh.spoc_user_id, spoc_role: inh.spoc_role, sla_hours: inh.sla_hours }) : null;
              return (
                <TouchableOpacity
                  key={key}
                  disabled={!canEdit}
                  onPress={() => setEditing({ stage, level })}
                  style={[styles.cellRow, !!d && styles.cellRowSet]}
                  activeOpacity={0.75}
                >
                  <View style={styles.levelBadge}><Text style={styles.levelBadgeText}>L{level}</Text></View>
                  <View style={{ flex: 1 }}>
                    {d ? (
                      <View style={styles.cellLine}>
                        {d.icon === 'user' ? <UserIcon size={13} color={ACC.ink} /> : <Shield size={13} color={ACC.indigo} />}
                        <Text style={styles.cellName} numberOfLines={1}>{d.text}</Text>
                      </View>
                    ) : inhD ? (
                      <Text style={styles.cellInherited} numberOfLines={1}>Inherits: {inhD.text}</Text>
                    ) : (
                      <Text style={styles.cellEmpty}>{canEdit ? 'Tap to assign' : 'Not set'}</Text>
                    )}
                  </View>
                  {cell?.sla_hours ? (
                    <View style={styles.slaChip}>
                      <Clock size={10} color={ACC.amber} />
                      <Text style={styles.slaText}>{cell.sla_hours}h</Text>
                    </View>
                  ) : null}
                </TouchableOpacity>
              );
            })}
          </View>
        ))}

        {canEdit && (
          <>
            <View style={styles.addRow}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="Add a stage (e.g. vendor_followup)"
                placeholderTextColor={ACC.placeholder}
                value={newStage}
                onChangeText={setNewStage}
                onSubmitEditing={addStage}
                autoCapitalize="none"
              />
              <TouchableOpacity style={styles.smallBtn} onPress={addStage}>
                <Plus size={16} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
            <View style={styles.levelCtrlRow}>
              <Text style={styles.levelCtrlText}>Levels: {levelCount}</Text>
              <TouchableOpacity
                style={[styles.levelCtrlBtn, levelCount <= 1 && { opacity: 0.4 }]}
                disabled={levelCount <= 1}
                onPress={() => {
                  // Never hide a level that still holds a cell.
                  const used = Object.keys(draft).some((k) => Number(k.split('::')[1]) === levelCount);
                  if (used) { toast.warning('Level in use', `Clear the level ${levelCount} cells first.`); return; }
                  setLevelCount((n) => Math.max(1, n - 1));
                }}
              >
                <Text style={styles.levelCtrlBtnText}>− Level</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.levelCtrlBtn, levelCount >= MAX_LEVELS && { opacity: 0.4 }]}
                disabled={levelCount >= MAX_LEVELS}
                onPress={() => setLevelCount((n) => Math.min(MAX_LEVELS, n + 1))}
              >
                <Text style={styles.levelCtrlBtnText}>+ Level</Text>
              </TouchableOpacity>
            </View>
          </>
        )}
      </ScrollView>

      {canEdit && (
        <View style={styles.saveBar}>
          <TouchableOpacity
            style={[styles.saveBtn, (!dirty || saving) && { opacity: 0.5 }]}
            disabled={!dirty || saving}
            onPress={save}
          >
            {saving ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Save size={18} color="#FFFFFF" />}
            <Text style={styles.saveText}>{saving ? 'Saving…' : 'Save Matrix'}</Text>
          </TouchableOpacity>
        </View>
      )}

      {editing && (
        <CellEditor
          stage={editing.stage}
          level={editing.level}
          initial={draft[cellKey(editing.stage, editing.level)]}
          employees={employees}
          roleOptions={roleOptions}
          roleHeadcount={roleHeadcount}
          onClose={() => setEditing(null)}
          onApply={(cell) => { setCell(editing.stage, editing.level, cell); setEditing(null); }}
        />
      )}
    </View>
  );
}

// ─── Cell editor sheet (web: the cell popover) ───────────────────────────────

function CellEditor({
  stage, level, initial, employees, roleOptions, roleHeadcount, onClose, onApply,
}: {
  stage: string;
  level: number;
  initial?: Cell;
  employees: EscalationEmployee[];
  roleOptions: string[];
  roleHeadcount: (role: string) => number;
  onClose: () => void;
  onApply: (cell: Cell | null) => void;
}) {
  const { isDark } = useTheme();
  const styles = useMemo(() => makeStyles(isDark), [isDark]);
  const ACC = isDark
    ? { muted: '#94A3B8', ink: '#E2E8F0', indigo: '#A5B4FC', teal: '#A5C3C9', amber: '#F59E0B', placeholder: '#64748B', red: '#F87171' }
    : { muted: '#4B5563', ink: '#1D1D1F', indigo: '#4338CA', teal: '#5A737A', amber: '#B45309', placeholder: '#9CA3AF', red: '#DC2626' };
  const [mode, setMode] = useState<'person' | 'role'>(initial?.spoc_role && !initial?.spoc_user_id ? 'role' : 'person');
  const [userId, setUserId] = useState<string | null>(initial?.spoc_user_id ?? null);
  const [role, setRole] = useState<string | null>(initial?.spoc_role ?? null);
  const [sla, setSla] = useState(initial?.sla_hours ? String(initial.sla_hours) : '');
  const [search, setSearch] = useState('');

  const filtered = employees.filter((e) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    return e.full_name.toLowerCase().includes(q) || (e.email || '').toLowerCase().includes(q) || (e.department || '').toLowerCase().includes(q);
  });

  const apply = () => {
    const slaNum = sla.trim() ? Number(sla) : null;
    if (slaNum !== null && (!Number.isInteger(slaNum) || slaNum <= 0)) {
      toast.warning('Invalid SLA', 'SLA must be a positive whole number of hours.');
      return;
    }
    const cell: Cell = mode === 'person'
      ? { spoc_user_id: userId, spoc_role: null, sla_hours: slaNum }
      : { spoc_user_id: null, spoc_role: role, sla_hours: slaNum };
    onApply(cell.spoc_user_id || cell.spoc_role ? cell : null);
  };

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.overlay}>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1, justifyContent: 'flex-end' }}>
          <View style={styles.sheet}>
            <View style={styles.sheetHeader}>
              <View>
                <Text style={styles.sheetTitle}>{titleCase(stage)} · Level {level}</Text>
                <Text style={styles.sheetSub}>Pick a person, or a role so the cell keeps working when people change.</Text>
              </View>
              <IconButton accessibilityLabel="Close" onPress={onClose} size={20} color={ACC.muted} />
            </View>

            <View style={styles.modeRow}>
              {(['person', 'role'] as const).map((m) => (
                <TouchableOpacity key={m} style={[styles.modeChip, mode === m && styles.modeChipActive]} onPress={() => setMode(m)}>
                  {m === 'person' ? <UserIcon size={13} color={mode === m ? '#FFF' : ACC.muted} /> : <Shield size={13} color={mode === m ? '#FFF' : ACC.muted} />}
                  <Text style={[styles.modeText, mode === m && { color: '#FFFFFF' }]}>{m === 'person' ? 'Person' : 'Role'}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <ScrollView style={{ maxHeight: 340 }} contentContainerStyle={{ paddingHorizontal: 16 }} keyboardShouldPersistTaps="handled">
              {mode === 'person' ? (
                <>
                  <View style={styles.searchBox}>
                    <Search size={14} color={isDark ? '#64748B' : '#6B7280'} />
                    <TextInput style={styles.searchInput} placeholder="Search people" placeholderTextColor={ACC.placeholder} value={search} onChangeText={setSearch} />
                  </View>
                  {filtered.map((e) => {
                    const on = userId === e.id;
                    return (
                      <TouchableOpacity key={e.id} style={[styles.optionRow, on && styles.optionRowActive]} onPress={() => setUserId(on ? null : e.id)}>
                        <View style={{ flex: 1 }}>
                          <Text style={styles.optionName}>{e.full_name}</Text>
                          <Text style={styles.optionSub} numberOfLines={1}>
                            {[e.membership_role ? titleCase(e.membership_role) : null, e.email].filter(Boolean).join(' · ')}
                          </Text>
                        </View>
                      </TouchableOpacity>
                    );
                  })}
                  {filtered.length === 0 && <Text style={styles.cellEmpty}>No matching people</Text>}
                </>
              ) : (
                <View style={styles.roleWrap}>
                  {roleOptions.map((r) => {
                    const on = role === r;
                    const count = roleHeadcount(r);
                    return (
                      <TouchableOpacity key={r} style={[styles.roleChip, on && styles.modeChipActive]} onPress={() => setRole(on ? null : r)}>
                        <Text style={[styles.modeText, on && { color: '#FFFFFF' }]}>{titleCase(r)}</Text>
                        <Text style={[styles.roleCount, count === 0 && { color: ACC.red }]}>{count}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              )}
            </ScrollView>

            <View style={styles.slaRow}>
              <Clock size={14} color={ACC.amber} />
              <Text style={styles.slaLabel}>SLA (hours)</Text>
              <TextInput
                style={styles.slaInput}
                keyboardType="number-pad"
                value={sla}
                onChangeText={(t) => setSla(t.replace(/[^0-9]/g, ''))}
                placeholder="—"
                placeholderTextColor={ACC.placeholder}
                maxLength={4}
              />
            </View>

            <View style={styles.sheetActions}>
              {(initial?.spoc_user_id || initial?.spoc_role) && (
                <TouchableOpacity style={styles.clearBtn} onPress={() => onApply(null)}>
                  <Trash2 size={16} color="#EF4444" />
                  <Text style={styles.clearText}>Clear</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={[styles.saveBtn, { flex: 1, marginTop: 0 }]} onPress={apply}>
                <Text style={styles.saveText}>Apply</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </View>
      {Platform.OS === 'android' && <AppToast />}
    </Modal>
  );
}

const makeStyles = (isDark: boolean) => StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingTop: 60 },
  tabs: { flexGrow: 0, paddingVertical: 12 },
  tab: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' },
  tabActive: { backgroundColor: '#4F6E75' },
  tabText: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: isDark ? '#94A3B8' : '#4B5563' },
  introRow: { flexDirection: 'row', gap: 8, marginBottom: 12, alignItems: 'flex-start' },
  introText: { flex: 1, fontSize: 12, fontFamily: 'Urbanist-Medium', color: isDark ? '#94A3B8' : '#4B5563' },
  errorBox: { padding: 12, borderRadius: 12, backgroundColor: 'rgba(239,68,68,0.1)', borderWidth: 1, borderColor: 'rgba(239,68,68,0.3)', marginBottom: 12 },
  errorText: { color: isDark ? '#F87171' : '#DC2626', fontSize: 13, fontFamily: 'Urbanist-SemiBold' },
  infoBox: { padding: 12, borderRadius: 12, backgroundColor: 'rgba(148,163,184,0.1)', marginBottom: 12 },
  infoText: { color: isDark ? '#CBD5E1' : '#374151', fontSize: 12, fontFamily: 'Urbanist-SemiBold' },
  warnBox: { padding: 12, borderRadius: 12, backgroundColor: 'rgba(245,158,11,0.1)', borderWidth: 1, borderColor: 'rgba(245,158,11,0.3)', marginBottom: 12 },
  warnText: { color: isDark ? '#FBBF24' : '#B45309', fontSize: 12, fontFamily: 'Urbanist-SemiBold' },
  stageCard: { borderRadius: 16, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.12)', backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(15,23,42,0.04)', padding: 12, marginBottom: 12 },
  stageTitle: { fontSize: 15, fontFamily: 'Poppins-SemiBold', color: isDark ? '#FFFFFF' : '#1D1D1F', marginBottom: 8 },
  cellRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1, borderStyle: 'dashed', borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)', marginBottom: 6 },
  cellRowSet: { borderStyle: 'solid', borderColor: 'rgba(112,143,150,0.5)', backgroundColor: 'rgba(112,143,150,0.12)' },
  levelBadge: { width: 30, height: 22, borderRadius: 6, backgroundColor: 'rgba(59,130,246,0.25)', alignItems: 'center', justifyContent: 'center' },
  levelBadgeText: { fontSize: 11, fontFamily: 'Poppins-SemiBold', color: isDark ? '#93C5FD' : '#1D4ED8' },
  cellLine: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cellName: { flex: 1, fontSize: 13, fontFamily: 'Urbanist-Bold', color: isDark ? '#E2E8F0' : '#1D1D1F' },
  cellEmpty: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: '#64748B' },
  cellInherited: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: isDark ? '#94A3B8' : '#4B5563', fontStyle: 'italic' },
  slaChip: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, backgroundColor: 'rgba(245,158,11,0.15)' },
  slaText: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: isDark ? '#F59E0B' : '#B45309' },
  addRow: { flexDirection: 'row', gap: 8, alignItems: 'center', marginTop: 4 },
  input: { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.04)', borderRadius: 12, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.12)', paddingHorizontal: 14, paddingVertical: 10, color: isDark ? '#FFFFFF' : '#1D1D1F', fontFamily: 'Urbanist-Medium' },
  smallBtn: { width: 42, height: 42, borderRadius: 12, backgroundColor: '#4F6E75', alignItems: 'center', justifyContent: 'center' },
  levelCtrlRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 },
  levelCtrlText: { flex: 1, fontSize: 13, fontFamily: 'Urbanist-SemiBold', color: isDark ? '#94A3B8' : '#4B5563' },
  levelCtrlBtn: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' },
  levelCtrlBtnText: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: isDark ? '#E2E8F0' : '#1D1D1F' },
  saveBar: { position: 'absolute', left: 16, right: 16, bottom: 24 },
  saveBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: '#4F6E75', borderRadius: 12, paddingVertical: 14, marginTop: 8 },
  saveText: { fontSize: 15, fontFamily: 'Poppins-SemiBold', color: '#FFFFFF' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)' },
  sheet: { backgroundColor: isDark ? '#1E293B' : '#FFFFFF', borderTopLeftRadius: 24, borderTopRightRadius: 24, paddingBottom: 24, maxHeight: '90%' },
  sheetHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, padding: 16, borderBottomWidth: 1, borderBottomColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.12)' },
  sheetTitle: { fontSize: 17, fontFamily: 'Poppins-SemiBold', color: isDark ? '#FFFFFF' : '#1D1D1F' },
  sheetSub: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: isDark ? '#94A3B8' : '#4B5563', marginTop: 2, maxWidth: 280 },
  modeRow: { flexDirection: 'row', gap: 8, padding: 16 },
  modeChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20, backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' },
  modeChipActive: { backgroundColor: '#4F6E75' },
  modeText: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: isDark ? '#94A3B8' : '#4B5563' },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, borderRadius: 10, backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.04)', marginBottom: 8 },
  searchInput: { flex: 1, paddingVertical: 8, color: isDark ? '#FFFFFF' : '#1D1D1F', fontFamily: 'Urbanist-Medium' },
  optionRow: { paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, marginBottom: 4 },
  optionRowActive: { backgroundColor: 'rgba(112,143,150,0.3)' },
  optionName: { fontSize: 14, fontFamily: 'Urbanist-Bold', color: isDark ? '#E2E8F0' : '#1D1D1F' },
  optionSub: { fontSize: 11, fontFamily: 'Urbanist-Medium', color: isDark ? '#94A3B8' : '#4B5563', marginTop: 1 },
  roleWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  roleChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' },
  roleCount: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: isDark ? '#94A3B8' : '#4B5563' },
  slaRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 16, paddingTop: 16 },
  slaLabel: { flex: 1, fontSize: 13, fontFamily: 'Urbanist-SemiBold', color: isDark ? '#94A3B8' : '#4B5563' },
  slaInput: { width: 72, textAlign: 'center', backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.04)', borderRadius: 8, borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.12)', paddingVertical: 6, color: isDark ? '#FFFFFF' : '#1D1D1F', fontFamily: 'Poppins-SemiBold' },
  sheetActions: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 16, alignItems: 'center' },
  clearBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 14, borderRadius: 12, backgroundColor: 'rgba(239,68,68,0.1)' },
  clearText: { fontSize: 14, fontFamily: 'Urbanist-Bold', color: isDark ? '#EF4444' : '#DC2626' },
});
