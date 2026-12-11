/**
 * Escalation tree per ticket type (web HREscalationTreeVisualizer), phone layout:
 *   flow selector → manual-escalation toggle (saved immediately, optimistic) → vertical stepper of levels
 *   (owner type, TAT, step assignees, description, trigger) with edit / move / insert / delete → Save.
 * Levels are capped at `config.limits.max_levels` (4 = hr_tickets.current_level CHECK); web allows 10.
 * Grievance / HR Query also get property-wise rules per level and the shared primary property (web PRs
 * #167/#177/#178/#181); both are sent with Save, like web.
 *
 *   <EscalationTreeEditor config={cfg} onSaved={(fresh) => …} onDirtyChange={setDirty} />
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Switch, Alert, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { toast } from '@/lib/toast';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import { Pill, useTone } from '@/components/hr/hrUi';
import { hrErrorMessage, type HRTicketType } from '@/services/hrService';
import {
  HR_FLOW_META,
  HR_FLOW_TYPES,
  HR_MAX_LEVELS,
  OWNER_TYPE_META,
  fallbackPeople,
  hrAdminService,
  isPropertyRoutedType,
  personKey,
  propertyRulesError,
  reindexLevels,
  type HRAdminConfig,
  type HRAdminPerson,
  type HRAdminProperty,
  type HRFlowLevel,
  type HROwnerType,
  type HRPropertyRule,
} from '@/services/hrAdminService';
import { AdminButton, AdminSection, Banner, PersonChip, Segmented, adminStyles, ownerTone } from './adminUi';
import { PeoplePickerSheet } from './PeoplePicker';
import LevelEditSheet from './LevelEditSheet';
import { PrimaryPropertyRow, PropertyRulesBlock } from './PropertyRules';

type Levels = Record<string, HRFlowLevel[]>;
type Assignees = Record<string, Record<string, string[]>>;
/** flow → level → rules (assignees as person keys). */
type Rules = Record<string, Record<string, HRPropertyRule[]>>;

const cleanLevel = (l: HRFlowLevel, i: number): HRFlowLevel => ({
  level: i + 1,
  title: l.title || '',
  ownerRole: l.ownerRole || '',
  ownerType: l.ownerType || 'custom',
  slaText: l.slaText || '',
  slaHours: l.slaHours || '',
  description: l.description || '',
  escalationTrigger: l.escalationTrigger || '',
});

function fromConfig(cfg: HRAdminConfig): { levels: Levels; assignees: Assignees; rules: Rules; primary: string | null } {
  const levels: Levels = {};
  const assignees: Assignees = {};
  const rules: Rules = {};
  for (const f of HR_FLOW_TYPES) {
    levels[f] = (cfg.flow_levels[f] || []).map(cleanLevel);
    const src = cfg.flow_assignees[f] || {};
    const out: Record<string, string[]> = {};
    const ruleOut: Record<string, HRPropertyRule[]> = {};
    const ruleSrc = cfg.flow_assignees_by_property?.[f] || {};
    levels[f].forEach((_, i) => {
      out[String(i + 1)] = (src[String(i + 1)] || []).map((p) => personKey(p));
      ruleOut[String(i + 1)] = (ruleSrc[String(i + 1)] || []).map((r) => ({
        property_ids: [...(r.property_ids || [])],
        assignees: (r.assignees || []).map((p) => personKey(p)),
      }));
    });
    assignees[f] = out;
    rules[f] = isPropertyRoutedType(f) ? ruleOut : {};
  }
  return { levels, assignees, rules, primary: cfg.primary_property_id || null };
}

/** Rules signature with empty levels dropped, so "no rules" equals "[]" for dirty checks. */
const rulesSig = (r: Record<string, HRPropertyRule[]> | undefined) =>
  JSON.stringify(
    Object.entries(r || {})
      .filter(([, list]) => list && list.length)
      .sort(([a], [b]) => Number(a) - Number(b))
  );

const flowSig = (levels: Levels, assignees: Assignees, rules: Rules, f: string) =>
  JSON.stringify([levels[f] || [], assignees[f] || {}, rulesSig(rules[f])]);

/** Move per-level keys when a level is inserted (+1 from `from`) or removed (`removed`). */
function shiftKeys<T>(src: Record<string, T[]>, op: { insertAt?: number; removed?: number; swap?: [number, number] }) {
  const out: Record<string, T[]> = {};
  Object.entries(src).forEach(([k, v]) => {
    const n = Number(k);
    if (op.insertAt !== undefined) out[String(n >= op.insertAt ? n + 1 : n)] = v;
    else if (op.removed !== undefined) {
      if (n < op.removed) out[String(n)] = v;
      else if (n > op.removed) out[String(n - 1)] = v;
    } else if (op.swap) {
      const [a, b] = op.swap;
      out[String(n === a ? b : n === b ? a : n)] = v;
    }
  });
  if (op.insertAt !== undefined) out[String(op.insertAt)] = [];
  return out;
}

export default function EscalationTreeEditor({
  config,
  onSaved,
  onDirtyChange,
}: {
  config: HRAdminConfig;
  onSaved: (fresh: HRAdminConfig) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { colors } = useTheme();
  const max = config.limits?.max_levels || HR_MAX_LEVELS;
  const server = useMemo(() => fromConfig(config), [config]);

  const [flow, setFlow] = useState<HRTicketType>('grievance');
  const [levels, setLevels] = useState<Levels>(server.levels);
  const [assignees, setAssignees] = useState<Assignees>(server.assignees);
  const [rules, setRules] = useState<Rules>(server.rules);
  const [primary, setPrimary] = useState<string | null>(server.primary);
  /** People picker for a property rule: [level, rule index]. */
  const [pickRule, setPickRule] = useState<[number, number] | null>(null);
  const [manual, setManual] = useState<Record<string, boolean>>(config.manual_escalation || {});
  const [togglingFlow, setTogglingFlow] = useState<string | null>(null);
  const [editIndex, setEditIndex] = useState<number | null>(null);
  const [pickLevel, setPickLevel] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const prevServer = useRef(server);

  const levelsRef = useRef(levels);
  levelsRef.current = levels;
  const assigneesRef = useRef(assignees);
  assigneesRef.current = assignees;
  const rulesRef = useRef(rules);
  rulesRef.current = rules;
  const primaryRef = useRef(primary);
  primaryRef.current = primary;

  // New server data (after any save): take it for every flow that has no unsaved edits; keep the others.
  useEffect(() => {
    const prev = prevServer.current;
    prevServer.current = server;
    if (prev === server) return;
    // Decide per flow once, against the current edits, then take the server's copy for the untouched flows.
    const untouched = HR_FLOW_TYPES.filter(
      (f) =>
        flowSig(levelsRef.current, assigneesRef.current, rulesRef.current, f) === flowSig(prev.levels, prev.assignees, prev.rules, f)
    );
    setLevels((cur) => {
      const next = { ...cur };
      untouched.forEach((f) => (next[f] = server.levels[f]));
      return next;
    });
    setAssignees((cur) => {
      const next = { ...cur };
      untouched.forEach((f) => (next[f] = server.assignees[f]));
      return next;
    });
    setRules((cur) => {
      const next = { ...cur };
      untouched.forEach((f) => (next[f] = server.rules[f]));
      return next;
    });
    if (primaryRef.current === prev.primary) setPrimary(server.primary);
    setManual(config.manual_escalation || {});
  }, [server, config.manual_escalation]);

  const dirtyFlows = HR_FLOW_TYPES.filter(
    (f) => flowSig(levels, assignees, rules, f) !== flowSig(server.levels, server.assignees, server.rules, f)
  );
  const primaryDirty = primary !== server.primary;
  const dirty = dirtyFlows.length > 0 || primaryDirty;
  const properties: HRAdminProperty[] = config.properties || [];
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  // People lookup by profile id and user id (+ ids saved by web that aren't in this org).
  const people = useMemo(() => {
    const m = new Map<string, HRAdminPerson>();
    config.employees.forEach((e) => {
      m.set(e.id, e);
      if (e.user_id) m.set(e.user_id, e);
    });
    Object.values(config.flow_assignees || {}).forEach((lv) =>
      Object.values(lv || {}).forEach((list) => list.forEach((p) => p.not_in_org && m.set(personKey(p), p)))
    );
    Object.values(config.flow_assignees_by_property || {}).forEach((lv) =>
      Object.values(lv || {}).forEach((list) =>
        (list || []).forEach((r) => (r.assignees || []).forEach((p) => p.not_in_org && m.set(personKey(p), p)))
      )
    );
    return m;
  }, [config]);
  const personOf = useCallback(
    (key: string): HRAdminPerson =>
      people.get(key) || { id: key, user_id: key, employee_code: null, full_name: 'Not in this organization', not_in_org: true },
    [people]
  );

  const cur = levels[flow] || [];
  const curAssignees = assignees[flow] || {};
  const curRules = rules[flow] || {};
  const routed = isPropertyRoutedType(flow);
  const overflow = cur.length > max;

  const setFlowLevels = (next: HRFlowLevel[]) => setLevels((l) => ({ ...l, [flow]: reindexLevels(next) }));
  const setFlowAssignees = (fn: (a: Record<string, string[]>) => Record<string, string[]>) =>
    setAssignees((a) => ({ ...a, [flow]: fn(a[flow] || {}) }));
  const setFlowRules = (fn: (r: Record<string, HRPropertyRule[]>) => Record<string, HRPropertyRule[]>) =>
    setRules((r) => ({ ...r, [flow]: fn(r[flow] || {}) }));

  // ── Level operations (web handleAddLevelAtEnd / handleInsertLevelInBetween / handleDeleteLevel) ──
  const addAtEnd = () => {
    if (cur.length >= max) {
      toast.warning(`Tickets support up to ${max} escalation levels`);
      return;
    }
    const n = cur.length + 1;
    setFlowLevels([
      ...cur,
      {
        level: n,
        title: `Level ${n}: Executive Escalation`,
        ownerRole: 'Executive / Board Member',
        ownerType: 'director',
        slaText: `${n * 3} Working Days`,
        slaHours: `${n * 72} Hours`,
        description: `Tier ${n} escalation for executive review and policy resolution.`,
        escalationTrigger: `If unresolved after Level ${n - 1} TAT expiry`,
      },
    ]);
    setFlowAssignees((a) => ({ ...a, [String(n)]: [] }));
    setFlowRules((r) => ({ ...r, [String(n)]: [] }));
  };

  const insertAfter = (index: number) => {
    if (cur.length >= max) {
      toast.warning(`Tickets support up to ${max} escalation levels`);
      return;
    }
    const next = [...cur];
    next.splice(index + 1, 0, {
      level: index + 2,
      title: `Level ${index + 2}: Additional Review Authority`,
      ownerRole: 'Designated Escalation Officer',
      ownerType: 'custom',
      slaText: '5 Working Days',
      slaHours: '120 Hours',
      description: 'Custom intermediate escalation level inserted for thorough review.',
      escalationTrigger: 'If unresolved by preceding level TAT',
    });
    setFlowLevels(next);
    setFlowAssignees((a) => shiftKeys(a, { insertAt: index + 2 }));
    setFlowRules((r) => shiftKeys(r, { insertAt: index + 2 }));
  };

  const removeLevel = (index: number) => {
    if (cur.length <= 1) {
      toast.warning('At least one escalation level is required');
      return;
    }
    Alert.alert(`Remove Level ${index + 1}?`, `"${cur[index].title}" and its assigned people will be removed when you save.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: () => {
          const next = [...cur];
          next.splice(index, 1);
          setFlowLevels(next);
          setFlowAssignees((a) => shiftKeys(a, { removed: index + 1 }));
          setFlowRules((r) => shiftKeys(r, { removed: index + 1 }));
        },
      },
    ]);
  };

  const move = (index: number, dir: -1 | 1) => {
    const j = index + dir;
    if (j < 0 || j >= cur.length) return;
    const next = [...cur];
    [next[index], next[j]] = [next[j], next[index]];
    setFlowLevels(next);
    setFlowAssignees((a) => shiftKeys(a, { swap: [index + 1, j + 1] }));
    setFlowRules((r) => shiftKeys(r, { swap: [index + 1, j + 1] }));
  };

  // ── Manual escalation toggle: saved immediately, optimistic with rollback (web handleToggleManualEscalation) ──
  const toggleManual = async (value: boolean) => {
    if (togglingFlow) return;
    const prev = manual[flow] === true;
    setManual((m) => ({ ...m, [flow]: value }));
    setTogglingFlow(flow);
    try {
      const r = await hrAdminService.saveConfig({ manual_escalation: { [flow]: value } });
      onSaved(r.data);
      toast.success(`Manual escalation ${value ? 'enabled' : 'disabled'}`, HR_FLOW_META[flow].title);
    } catch (err) {
      setManual((m) => ({ ...m, [flow]: prev }));
      toast.error(hrErrorMessage(err, 'Could not change manual escalation.'));
    } finally {
      setTogglingFlow(null);
    }
  };

  // ── Save ──
  const save = () => {
    if (savingRef.current || !dirty) return;
    const tooMany = dirtyFlows.filter((f) => (levels[f] || []).length > max);
    if (tooMany.length) {
      toast.warning(`Remove levels above ${max}`, tooMany.map((f) => HR_FLOW_META[f].title).join(', '));
      return;
    }
    const foreign = dirtyFlows.some(
      (f) =>
        Object.values(assignees[f] || {}).some((ids) => ids.some((k) => personOf(k).not_in_org)) ||
        Object.values(rules[f] || {}).some((list) => list.some((r) => r.assignees.some((k) => personOf(k).not_in_org)))
    );
    if (foreign) {
      toast.warning('Remove people marked "Not in this organization" first');
      return;
    }
    // Property rules of the saved routed flows, levels that exist only (same checks as web / the server).
    const flow_assignees_by_property: Record<string, Record<string, HRPropertyRule[]>> = {};
    dirtyFlows.filter(isPropertyRoutedType).forEach((f) => {
      const out: Record<string, HRPropertyRule[]> = {};
      (levels[f] || []).forEach((_, i) => {
        const list = rules[f]?.[String(i + 1)] || [];
        if (list.length) out[String(i + 1)] = list.map((r) => ({ property_ids: [...new Set(r.property_ids)], assignees: [...new Set(r.assignees)] }));
      });
      flow_assignees_by_property[f] = out;
    });
    const rulesErr = propertyRulesError(flow_assignees_by_property);
    if (rulesErr) {
      toast.warning(rulesErr);
      return;
    }
    const names = [
      ...dirtyFlows.map((f) => HR_FLOW_META[f].title),
      ...(primaryDirty ? ['Primary property'] : []),
    ].join(', ');
    Alert.alert(
      'Save escalation tree?',
      `${names}\n\nNew and escalating tickets follow these levels and people. The TATs of your organization's own categories of ${dirtyFlows.length === 1 ? 'this type' : 'these types'} are updated to match the level TATs.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Save',
          onPress: async () => {
            savingRef.current = true;
            setSaving(true);
            try {
              const flow_levels: Record<string, HRFlowLevel[]> = {};
              const flow_assignees: Record<string, Record<string, string[]>> = {};
              dirtyFlows.forEach((f) => {
                flow_levels[f] = levels[f];
                const a: Record<string, string[]> = {};
                levels[f].forEach((_, i) => (a[String(i + 1)] = assignees[f]?.[String(i + 1)] || []));
                flow_assignees[f] = a;
              });
              const r = await hrAdminService.saveConfig({
                ...(dirtyFlows.length ? { flow_levels, flow_assignees } : {}),
                ...(Object.keys(flow_assignees_by_property).length ? { flow_assignees_by_property } : {}),
                ...(primaryDirty ? { primary_property_id: primary } : {}),
              });
              // Saved flows now equal the server; adopt the fresh data for them.
              const fresh = fromConfig(r.data);
              setLevels((l) => {
                const n = { ...l };
                dirtyFlows.forEach((f) => (n[f] = fresh.levels[f]));
                return n;
              });
              setAssignees((a) => {
                const n = { ...a };
                dirtyFlows.forEach((f) => (n[f] = fresh.assignees[f]));
                return n;
              });
              setRules((x) => {
                const n = { ...x };
                dirtyFlows.forEach((f) => (n[f] = fresh.rules[f]));
                return n;
              });
              if (primaryDirty) setPrimary(fresh.primary);
              onSaved(r.data);
              toast.success(r.message || 'Escalation tree saved');
              (r.warnings || []).forEach((w) => toast.warning(w));
            } catch (err) {
              toast.error(hrErrorMessage(err, 'Could not save the escalation tree.'));
            } finally {
              savingRef.current = false;
              setSaving(false);
            }
          },
        },
      ]
    );
  };

  const discard = () => {
    Alert.alert('Discard changes?', 'Unsaved level and assignee changes will be lost.', [
      { text: 'Keep editing', style: 'cancel' },
      {
        text: 'Discard',
        style: 'destructive',
        onPress: () => {
          setLevels(server.levels);
          setAssignees(server.assignees);
          setRules(server.rules);
          setPrimary(server.primary);
        },
      },
    ]);
  };

  const meta = HR_FLOW_META[flow];

  return (
    <View style={{ gap: 12 }}>
      <Segmented<HRTicketType>
        scroll
        value={flow}
        onChange={setFlow}
        options={HR_FLOW_TYPES.map((f) => ({
          key: f,
          label: `${HR_FLOW_META[f].title.replace('Employee ', '').replace('-Related Queries', ' Query')}${dirtyFlows.includes(f) ? ' •' : ''}`,
          badge: `${(levels[f] || []).length}L`,
        }))}
      />

      <AdminSection title={`${meta.title} hierarchy`} subtitle={meta.subtitle} icon="git-network-outline">
        <View style={[styles.toggleRow, { borderColor: colors.border, backgroundColor: colors.background }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.toggleTitle, { color: colors.textPrimary }]}>Manual "Escalate to next level" button</Text>
            <Text style={[adminStyles.hint, { color: colors.textSecondary }]}>
              When on, the current handler can escalate a {meta.title} ticket before the TAT expires. Saved immediately.
            </Text>
          </View>
          {togglingFlow === flow ? <ActivityIndicator size="small" color={colors.primary} /> : null}
          <Switch
            value={manual[flow] === true}
            onValueChange={toggleManual}
            disabled={togglingFlow !== null}
            trackColor={{ false: colors.border, true: colors.primaryFill }}
            thumbColor="#FFFFFF"
            accessibilityLabel={`Manual escalation for ${meta.title}`}
          />
        </View>

        {routed ? (
          <PrimaryPropertyRow value={primary} properties={properties} onChange={setPrimary} changed={primaryDirty} />
        ) : null}

        {overflow ? (
          <Banner
            tone="red"
            icon="alert-circle-outline"
            text={`This flow has ${cur.length} levels (set on the web). Tickets can't go past Level ${max}, so levels above ${max} are never reached. Remove ${cur.length - max} level(s) to save it.`}
          />
        ) : (
          <Text style={[adminStyles.hint, { color: colors.textTertiary }]}>
            {cur.length} of {max} levels. Tickets support at most {max} escalation levels.
          </Text>
        )}

        {/* Vertical stepper */}
        <View>
          {cur.map((lvl, index) => (
            <LevelNode
              key={`${flow}-${index}`}
              lvl={lvl}
              index={index}
              total={cur.length}
              max={max}
              assigneeKeys={curAssignees[String(index + 1)] || []}
              personOf={personOf}
              fallback={index === 0 ? [] : fallbackPeople(config, lvl.ownerType)}
              onEdit={() => setEditIndex(index)}
              onMove={(d) => move(index, d)}
              onRemove={() => removeLevel(index)}
              onInsertAfter={() => insertAfter(index)}
              onPick={() => setPickLevel(index + 1)}
              onRemovePerson={(k) => setFlowAssignees((a) => ({ ...a, [String(index + 1)]: (a[String(index + 1)] || []).filter((x) => x !== k) }))}
              propertyRules={
                routed ? (
                  <PropertyRulesBlock
                    levelNum={index + 1}
                    rules={curRules[String(index + 1)] || []}
                    properties={properties}
                    personOf={personOf}
                    onChange={(list) => setFlowRules((r) => ({ ...r, [String(index + 1)]: list }))}
                    onPickPeople={(ri) => setPickRule([index + 1, ri])}
                  />
                ) : null
              }
            />
          ))}
        </View>

        <AdminButton
          variant="secondary"
          icon="add"
          label={cur.length >= max ? `Maximum ${max} levels reached` : `Add Level ${cur.length + 1} at end`}
          onPress={addAtEnd}
          disabled={cur.length >= max}
        />
      </AdminSection>

      <View style={adminStyles.row}>
        {dirty ? <AdminButton variant="secondary" label="Discard" onPress={discard} style={{ flex: 1 }} disabled={saving} /> : null}
        <AdminButton
          label={
            !dirty
              ? 'No unsaved changes'
              : dirtyFlows.length
                ? `Save ${dirtyFlows.length} changed flow${dirtyFlows.length === 1 ? '' : 's'}`
                : 'Save primary property'
          }
          icon="checkmark"
          onPress={save}
          disabled={!dirty}
          loading={saving}
          style={{ flex: 2 }}
        />
      </View>

      <LevelEditSheet
        visible={editIndex !== null}
        level={editIndex !== null ? cur[editIndex] : null}
        flow={flow}
        onClose={() => setEditIndex(null)}
        onApply={(l) => {
          if (editIndex === null) return;
          const next = [...cur];
          next[editIndex] = l;
          setFlowLevels(next);
          setEditIndex(null);
        }}
      />

      <PeoplePickerSheet
        visible={pickLevel !== null}
        onClose={() => setPickLevel(null)}
        title={pickLevel ? `Level ${pickLevel} assignees` : 'Assignees'}
        subtitle={pickLevel ? `${meta.title} · the first person is the primary handler` : undefined}
        people={config.employees}
        keyOf={personKey}
        selected={pickLevel ? curAssignees[String(pickLevel)] || [] : []}
        onDone={(keys) => {
          if (pickLevel) {
            const prev = curAssignees[String(pickLevel)] || [];
            // Keep the existing order (primary handler first), append new picks.
            const ordered = [...prev.filter((k) => keys.includes(k)), ...keys.filter((k) => !prev.includes(k))];
            setFlowAssignees((a) => ({ ...a, [String(pickLevel)]: ordered }));
          }
          setPickLevel(null);
        }}
      />

      <PeoplePickerSheet
        visible={pickRule !== null}
        onClose={() => setPickRule(null)}
        title={pickRule ? `Level ${pickRule[0]} · rule ${pickRule[1] + 1} people` : 'People'}
        subtitle={pickRule ? `${meta.title} · the first person is the primary handler for these properties` : undefined}
        people={config.employees}
        keyOf={personKey}
        selected={pickRule ? curRules[String(pickRule[0])]?.[pickRule[1]]?.assignees || [] : []}
        onDone={(keys) => {
          if (pickRule) {
            const [lvl, ri] = pickRule;
            setFlowRules((r) => {
              const list = [...(r[String(lvl)] || [])];
              const rule = list[ri];
              if (!rule) return r;
              const ordered = [...rule.assignees.filter((k) => keys.includes(k)), ...keys.filter((k) => !rule.assignees.includes(k))];
              list[ri] = { ...rule, assignees: ordered };
              return { ...r, [String(lvl)]: list };
            });
          }
          setPickRule(null);
        }}
      />
    </View>
  );
}

// ── One level in the stepper ────────────────────────────────────────────────

function LevelNode({
  lvl,
  index,
  total,
  max,
  assigneeKeys,
  personOf,
  fallback,
  onEdit,
  onMove,
  onRemove,
  onInsertAfter,
  onPick,
  onRemovePerson,
  propertyRules,
}: {
  lvl: HRFlowLevel;
  index: number;
  total: number;
  max: number;
  assigneeKeys: string[];
  personOf: (k: string) => HRAdminPerson;
  fallback: HRAdminPerson[];
  onEdit: () => void;
  onMove: (d: -1 | 1) => void;
  onRemove: () => void;
  onInsertAfter: () => void;
  onPick: () => void;
  onRemovePerson: (k: string) => void;
  /** Grievance / HR Query: the level's property-wise rules (shown with the assigned people, as web). */
  propertyRules?: React.ReactNode;
}) {
  const { colors } = useTheme();
  const tone = useTone(ownerTone(lvl.ownerType));
  const amber = useTone('amber');
  const isLast = index === total - 1;
  const beyond = index + 1 > max;
  const ownerMeta = OWNER_TYPE_META[lvl.ownerType as HROwnerType];
  const assigned = assigneeKeys.map(personOf);

  return (
    <View style={styles.node}>
      <View style={styles.rail}>
        <View style={[styles.dot, { backgroundColor: beyond ? colors.border : tone.bg, borderColor: tone.fg }]}>
          <Text style={[styles.dotText, { color: tone.fg }]}>{index + 1}</Text>
        </View>
        {!isLast ? <View style={[styles.line, { backgroundColor: colors.border }]} /> : null}
      </View>

      <View style={{ flex: 1, paddingBottom: isLast ? 0 : 6 }}>
        <View style={[styles.card, { borderColor: beyond ? colors.error : tone.fg + '55', backgroundColor: colors.background, opacity: beyond ? 0.75 : 1 }]}>
          <View style={styles.cardHead}>
            <Text style={[styles.levelTitle, { color: colors.textPrimary }]} numberOfLines={2}>
              {lvl.title}
            </Text>
            <IconButton icon="create-outline" accessibilityLabel={`Edit level ${index + 1}`} onPress={onEdit} size={18} color={colors.primary} />
          </View>
          <View style={[adminStyles.chips, { marginTop: -4 }]}>
            <Pill label={ownerMeta?.short || 'Custom'} tone={ownerTone(lvl.ownerType)} icon={(ownerMeta?.icon || 'people-outline') as keyof typeof Ionicons.glyphMap} />
            <Pill label={`TAT ${lvl.slaText || '—'}`} tone="slate" icon="time-outline" />
            {beyond ? <Pill label="Never reached" tone="red" icon="alert-circle-outline" /> : null}
          </View>
          {lvl.ownerRole ? (
            <Text style={[styles.role, { color: colors.textSecondary }]} numberOfLines={2}>
              Owner: {lvl.ownerRole}
            </Text>
          ) : null}

          {lvl.ownerType === 'reporting_manager' ? (
            <View style={[styles.autoBox, { backgroundColor: tone.bg }]}>
              <Ionicons name="sparkles-outline" size={14} color={tone.fg} />
              <Text style={[styles.autoText, { color: tone.fg }]}>
                Automatic hierarchy routing: the submitter's direct Reporting Manager / HOD owns this level.
              </Text>
            </View>
          ) : (
            <View style={{ gap: 6 }}>
              <View style={[adminStyles.row, { justifyContent: 'space-between' }]}>
                <Text style={[styles.subHead, { color: colors.textSecondary }]}>ASSIGNED PEOPLE ({assigned.length})</Text>
                <AdminButton compact variant="ghost" icon="person-add-outline" label="Assign" onPress={onPick} accessibilityLabel={`Assign people to level ${index + 1}`} />
              </View>
              {assigned.length ? (
                <View style={adminStyles.chips}>
                  {assigned.map((p, i) => (
                    <PersonChip key={`${personKey(p)}-${i}`} person={p} tone={ownerTone(lvl.ownerType)} onRemove={() => onRemovePerson(assigneeKeys[i])} />
                  ))}
                </View>
              ) : (
                <Text style={[adminStyles.hint, { color: colors.textTertiary }]}>
                  {index === 0
                    ? `No one picked — new tickets go to the ${ownerMeta?.short || 'owner'} of this level.`
                    : fallback.length
                      ? `No one picked — escalates to the first designated ${ownerMeta?.short || 'owner'}: ${fallback[0].full_name}.`
                      : `No one picked and no designated ${ownerMeta?.short || 'owner'} — escalation to this level will fail until you assign someone.`}
                </Text>
              )}
              {propertyRules}
            </View>
          )}

          {lvl.description ? (
            <Text style={[styles.desc, { color: colors.textSecondary, borderTopColor: colors.border }]}>{lvl.description}</Text>
          ) : null}

          <View style={[styles.actions, { borderTopColor: colors.border }]}>
            <IconButton icon="arrow-up" accessibilityLabel={`Move level ${index + 1} up`} onPress={() => onMove(-1)} size={18} disabled={index === 0} color={colors.textSecondary} />
            <IconButton icon="arrow-down" accessibilityLabel={`Move level ${index + 1} down`} onPress={() => onMove(1)} size={18} disabled={isLast} color={colors.textSecondary} />
            <View style={{ flex: 1 }} />
            <IconButton icon="trash-outline" accessibilityLabel={`Remove level ${index + 1}`} onPress={onRemove} size={18} disabled={total <= 1} color={colors.error} />
          </View>
        </View>

        {!isLast ? (
          <View style={styles.connector}>
            {lvl.escalationTrigger ? (
              <View style={[styles.trigger, { backgroundColor: amber.bg }]}>
                <Ionicons name="arrow-down-circle-outline" size={13} color={amber.fg} />
                <Text style={[styles.triggerText, { color: amber.fg }]} numberOfLines={2}>
                  Auto-escalates: {lvl.escalationTrigger}
                </Text>
              </View>
            ) : null}
            <PressableScale
              onPress={onInsertAfter}
              disabled={total >= max}
              accessibilityRole="button"
              accessibilityLabel={`Insert a level after level ${index + 1}`}
              style={[styles.insert, { borderColor: colors.border }]}
            >
              <Ionicons name="add" size={14} color={colors.primary} />
              <Text style={[styles.insertText, { color: colors.primary }]}>Insert level</Text>
            </PressableScale>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  toggleRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 12, padding: 12 },
  toggleTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14, marginBottom: 2 },
  node: { flexDirection: 'row', gap: 10 },
  rail: { width: 30, alignItems: 'center' },
  dot: { width: 30, height: 30, borderRadius: 15, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  dotText: { fontFamily: 'Urbanist-Bold', fontSize: 13 },
  line: { flex: 1, width: 2, marginVertical: 2 },
  card: { borderWidth: 1.5, borderRadius: 14, padding: 12, gap: 8 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  levelTitle: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 14 },
  role: { fontFamily: 'Urbanist-Regular', fontSize: 13 },
  autoBox: { flexDirection: 'row', gap: 6, padding: 10, borderRadius: 10 },
  autoText: { flex: 1, fontFamily: 'Urbanist-Medium', fontSize: 12, lineHeight: 17 },
  subHead: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.4 },
  desc: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8 },
  actions: { flexDirection: 'row', alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth, marginBottom: -6, marginHorizontal: -6 },
  connector: { alignItems: 'flex-start', gap: 6, paddingVertical: 8 },
  trigger: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 12, maxWidth: '100%' },
  triggerText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, flexShrink: 1 },
  insert: { flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1, borderStyle: 'dashed', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
  insertText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
});
