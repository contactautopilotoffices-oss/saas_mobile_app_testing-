/**
 * Meeting Assistant — "Who is present", changed at any time (web AttendeesEditor + PeoplePicker, owner 2026-11-13):
 * during the recording (someone joined late) or afterwards. Saves with `update_attendees`; the server checks every id.
 * People who set up their voice carry a small mic mark (LiveVoice ID), like web's picker.
 *
 *   <AttendeesSheet visible={open} onClose={() => setOpen(false)} people={people}
 *     initial={{ attendeeIds, extraNames }} onSave={async (v) => { ... }} />
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, TextInput, StyleSheet, TouchableOpacity, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AppSheet from '@/components/ui/AppSheet';
import { useTheme } from '@/context';
import { haptics } from '@/lib/haptics';
import type { MeetingPerson } from '@/services/meetingAssistantService';

export interface AttendeesValue {
  attendeeIds: string[];
  extraNames: string[];
}

export default function AttendeesSheet({
  visible,
  onClose,
  people,
  initial,
  onSave,
  note,
}: {
  visible: boolean;
  onClose: () => void;
  people: MeetingPerson[];
  initial: AttendeesValue;
  onSave: (value: AttendeesValue) => Promise<void>;
  /** A line under the title, e.g. what happens to the notes */
  note?: string;
}) {
  const { colors } = useTheme();
  const [ids, setIds] = useState<string[]>(initial.attendeeIds);
  const [extras, setExtras] = useState<string[]>(initial.extraNames);
  const [newName, setNewName] = useState('');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);

  useEffect(() => {
    if (visible) {
      setIds(initial.attendeeIds);
      setExtras(initial.extraNames);
      setSearch('');
      setNewName('');
    }
    // Only when the sheet opens
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q
      ? people.filter((p) => p.name.toLowerCase().includes(q) || (p.department ?? '').toLowerCase().includes(q))
      : people;
    // Picked people first, so the list shows who is in the room
    return [...list].sort((a, b) => Number(ids.includes(b.id)) - Number(ids.includes(a.id)));
  }, [people, search, ids]);

  const toggle = (id: string) => {
    haptics.select();
    setIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const addExtra = () => {
    const n = newName.replace(/\s+/g, ' ').trim();
    if (!n || n.length > 80 || extras.includes(n)) return;
    haptics.tap();
    setExtras((prev) => [...prev, n]);
    setNewName('');
  };

  const save = async () => {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      await onSave({ attendeeIds: ids, extraNames: extras });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      title="Who is present"
      subtitle={note ?? `${ids.length + extras.length} ${ids.length + extras.length === 1 ? 'person' : 'people'}`}
      height="85%"
      footer={
        <TouchableOpacity
          onPress={save}
          disabled={saving}
          style={[styles.saveBtn, { backgroundColor: colors.primaryFill, opacity: saving ? 0.6 : 1 }]}
          accessibilityRole="button"
        >
          {saving ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.saveText}>Save people</Text>}
        </TouchableOpacity>
      }
    >
      <Text style={[styles.label, { color: colors.textSecondary }]}>NOT IN THE SYSTEM (TYPE A NAME)</Text>
      <View style={styles.addRow}>
        <TextInput
          value={newName}
          onChangeText={setNewName}
          onSubmitEditing={addExtra}
          placeholder="e.g. Vendor Rohan"
          placeholderTextColor={colors.textTertiary}
          style={[styles.input, { flex: 1, color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surface }]}
        />
        <TouchableOpacity onPress={addExtra} style={[styles.addBtn, { backgroundColor: colors.primaryFill }]} accessibilityLabel="Add name">
          <Ionicons name="add" size={20} color="#FFFFFF" />
        </TouchableOpacity>
      </View>
      {extras.length > 0 && (
        <View style={styles.chips}>
          {extras.map((n) => (
            <View key={n} style={[styles.chip, { borderColor: colors.border, backgroundColor: colors.surface }]}>
              <Text style={[styles.chipText, { color: colors.textPrimary }]}>{n}</Text>
              <TouchableOpacity onPress={() => setExtras((prev) => prev.filter((x) => x !== n))} accessibilityLabel={`Remove ${n}`}>
                <Ionicons name="close-circle" size={16} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>
          ))}
        </View>
      )}

      <Text style={[styles.label, { color: colors.textSecondary, marginTop: 14 }]}>IN THE TASK MANAGER ({ids.length})</Text>
      <TextInput
        value={search}
        onChangeText={setSearch}
        placeholder="Search people…"
        placeholderTextColor={colors.textTertiary}
        style={[styles.input, { color: colors.textPrimary, borderColor: colors.border, backgroundColor: colors.surface }]}
      />
      <View style={{ marginTop: 8, gap: 6 }}>
        {filtered.map((p) => {
          const on = ids.includes(p.id);
          return (
            <TouchableOpacity
              key={p.id}
              onPress={() => toggle(p.id)}
              style={[styles.person, { borderColor: on ? colors.primary : colors.border, backgroundColor: colors.surface }]}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
            >
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Text style={[styles.personName, { color: colors.textPrimary }]}>{p.name}</Text>
                  {p.voiceReady && <Ionicons name="mic" size={12} color={colors.primary} accessibilityLabel="Voice set up" />}
                </View>
                {!!p.department && <Text style={[styles.personDept, { color: colors.textSecondary }]}>{p.department}</Text>}
              </View>
              <Ionicons name={on ? 'checkbox' : 'square-outline'} size={20} color={on ? colors.primary : colors.textTertiary} />
            </TouchableOpacity>
          );
        })}
      </View>
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  label: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.6, marginBottom: 6 },
  addRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  addBtn: { width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, borderWidth: 1, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  chipText: { fontFamily: 'Urbanist-Medium', fontSize: 13 },
  person: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10 },
  personName: { fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  personDept: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 1 },
  saveBtn: { height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 15 },
});
