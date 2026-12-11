/**
 * Designated escalation authorities (web HRAdminConfigPanel designated HR Managers / HR Heads / Directors).
 * Saving sets the employee_profiles authority flags for exactly these people in the caller's org (server side).
 *
 *   <DesignatedPeoplePanel config={cfg} onSaved={(fresh) => …} onDirtyChange={setDirty} />
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, StyleSheet, Alert } from 'react-native';
import { useTheme } from '@/context';
import { toast } from '@/lib/toast';
import { hrErrorMessage } from '@/services/hrService';
import { hrAdminService, type HRAdminConfig, type HRAdminPerson } from '@/services/hrAdminService';
import { AdminButton, AdminSection, Banner, PersonChip, adminStyles } from './adminUi';
import { PeoplePickerSheet } from './PeoplePicker';
import type { HRTone } from '@/components/hr/hrUi';

type RoleKey = 'managers' | 'heads' | 'directors';

const ROLES: { key: RoleKey; title: string; subtitle: string; tone: HRTone; icon: 'business-outline' | 'shield-outline' | 'warning-outline' }[] = [
  {
    key: 'managers',
    title: 'HR Managers',
    subtitle: 'Default owners of "HR Department" levels (first choice). Counted as HR for ticket access.',
    tone: 'blue',
    icon: 'business-outline',
  },
  {
    key: 'heads',
    title: 'HR Heads',
    subtitle: 'Default owners of "HR Head" levels, and HR fallback when no HR Manager is set.',
    tone: 'purple',
    icon: 'shield-outline',
  },
  {
    key: 'directors',
    title: 'Directors',
    subtitle: 'Default owners of Director / Board levels and of confidential & anonymous feedback.',
    tone: 'red',
    icon: 'warning-outline',
  },
];

const idsOf = (list: HRAdminPerson[]) => list.map((p) => p.id);
const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));

export default function DesignatedPeoplePanel({
  config,
  onSaved,
  onDirtyChange,
}: {
  config: HRAdminConfig;
  onSaved: (fresh: HRAdminConfig) => void;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const { colors } = useTheme();
  const server = useMemo(
    () => ({
      managers: idsOf(config.designated_hr_managers),
      heads: idsOf(config.designated_hr_heads),
      directors: idsOf(config.designated_directors),
    }),
    [config]
  );
  const [draft, setDraft] = useState<Record<RoleKey, string[]>>(server);
  // Look people up by profile id and by user id: a member picked before they had a profile is stored by user id,
  // and the server answers the save with the newly created profile id.
  const byId = useMemo(() => {
    const m = new Map<string, HRAdminPerson>();
    config.employees.forEach((e) => {
      if (e.user_id && !m.has(e.user_id)) m.set(e.user_id, e);
    });
    config.employees.forEach((e) => m.set(e.id, e));
    return m;
  }, [config.employees]);
  const canon = (ids: string[]) => ids.map((id) => byId.get(id)?.id ?? id);
  const sameIds = (a: string[], b: string[]) => same(canon(a), canon(b));
  const [picker, setPicker] = useState<RoleKey | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  // Fresh server data (refresh / another save): adopt it unless there are unsaved edits; after our own save the
  // draft equals the new server lists anyway.
  const prevServer = useRef(server);
  useEffect(() => {
    const prev = prevServer.current;
    prevServer.current = server;
    if (prev === server) return;
    setDraft((d) => {
      const untouched = sameIds(d.managers, prev.managers) && sameIds(d.heads, prev.heads) && sameIds(d.directors, prev.directors);
      const savedNow = sameIds(d.managers, server.managers) && sameIds(d.heads, server.heads) && sameIds(d.directors, server.directors);
      return untouched || savedNow ? server : d;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [server]);

  const dirty = !sameIds(draft.managers, server.managers) || !sameIds(draft.heads, server.heads) || !sameIds(draft.directors, server.directors);
  useEffect(() => onDirtyChange?.(dirty), [dirty, onDirtyChange]);

  const save = () => {
    if (savingRef.current) return;
    const names = (k: RoleKey) => draft[k].length;
    Alert.alert(
      'Save designated people?',
      `HR Managers: ${names('managers')} · HR Heads: ${names('heads')} · Directors: ${names('directors')}.\n\nTheir authority flags will change for your organization only. New escalations use them right away.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Save',
          onPress: async () => {
            savingRef.current = true;
            setSaving(true);
            try {
              const r = await hrAdminService.saveConfig({
                hr_manager_profile_ids: draft.managers,
                hr_head_profile_ids: draft.heads,
                director_profile_ids: draft.directors,
              });
              // Reset the draft from the server lists: members saved without a profile come back with a new
              // profile id, so the draft must not keep their user id (shows "Unknown employee", stays dirty).
              const fresh = r.data;
              const freshDraft = {
                managers: idsOf(fresh.designated_hr_managers || []),
                heads: idsOf(fresh.designated_hr_heads || []),
                directors: idsOf(fresh.designated_directors || []),
              };
              setDraft(freshDraft);
              onSaved(fresh);
              toast.success(r.message || 'Designated people saved');
            } catch (err) {
              toast.error(hrErrorMessage(err, 'Could not save the designated people.'));
            } finally {
              savingRef.current = false;
              setSaving(false);
            }
          },
        },
      ]
    );
  };

  return (
    <View style={{ gap: 12 }}>
      <Banner
        tone="slate"
        icon="information-circle-outline"
        text="When an escalation level has no specific people picked, the ticket goes to the first designated person of that level's role."
      />
      {ROLES.map((role) => {
        const people = draft[role.key].map((draftId) => ({
          draftId,
          person: byId.get(draftId) || ({ id: draftId, user_id: null, employee_code: null, full_name: 'Unknown employee', not_in_org: true } as HRAdminPerson),
        }));
        return (
          <AdminSection
            key={role.key}
            title={`${role.title} (${people.length})`}
            subtitle={role.subtitle}
            icon={role.icon}
            right={<AdminButton compact variant="secondary" icon="add" label="Add" onPress={() => setPicker(role.key)} accessibilityLabel={`Add ${role.title}`} />}
          >
            {people.length ? (
              <View style={adminStyles.chips}>
                {people.map(({ draftId, person: p }) => (
                  <PersonChip
                    key={draftId}
                    person={p}
                    tone={role.tone}
                    onRemove={() => setDraft((d) => ({ ...d, [role.key]: d[role.key].filter((x) => x !== draftId) }))}
                  />
                ))}
              </View>
            ) : (
              <Text style={[styles.none, { color: colors.textTertiary, borderColor: colors.border }]}>No one designated yet.</Text>
            )}
          </AdminSection>
        );
      })}

      <View style={adminStyles.row}>
        {dirty ? (
          <AdminButton variant="secondary" label="Discard" onPress={() => setDraft(server)} style={{ flex: 1 }} disabled={saving} />
        ) : null}
        <AdminButton
          label={dirty ? 'Save designated people' : 'No changes'}
          icon="checkmark"
          onPress={save}
          disabled={!dirty}
          loading={saving}
          style={{ flex: 2 }}
        />
      </View>

      <PeoplePickerSheet
        visible={picker !== null}
        onClose={() => setPicker(null)}
        title={ROLES.find((r) => r.key === picker)?.title || 'Select people'}
        people={config.employees}
        selected={picker ? draft[picker] : []}
        onDone={(ids) => {
          if (picker) setDraft((d) => ({ ...d, [picker]: ids }));
          setPicker(null);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  none: { fontFamily: 'Urbanist-Regular', fontSize: 13, fontStyle: 'italic', padding: 10, borderWidth: 1, borderStyle: 'dashed', borderRadius: 10 },
});
