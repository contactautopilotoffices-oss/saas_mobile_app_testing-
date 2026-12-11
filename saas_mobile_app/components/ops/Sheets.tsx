/** Bottom sheets from 02_05 (Switch property) and 02_06 (+ Create new). */
import React, { useMemo, useState } from 'react';
import { View, Text, Pressable, Modal, StyleSheet, TextInput, ScrollView, KeyboardAvoidingView, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X, Search, SlidersHorizontal, Building2, Ticket, Users, Wallet, Package, CircleCheck, CalendarDays } from 'lucide-react-native';
import { OC, OF, OR, TINT, TintName } from './theme';
import { OBar } from './primitives';
import type { OpsProperty, TicketsByProperty } from './types';
import Tap from '@/components/ui/Tap';

export function OpsSheet({ visible, onClose, title, children, maxHeight = '82%' }: { visible: boolean; onClose: () => void; title: string; children: React.ReactNode; maxHeight?: any }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={s.backdrop} onPress={onClose} accessibilityLabel="Close" />
      {/* 'padding' on Android too: edge-to-edge windows no longer resize for the keyboard, so the sheet must lift itself. */}
      <KeyboardAvoidingView behavior="padding" style={s.sheetWrap} pointerEvents="box-none">
        <View style={[s.sheet, { paddingBottom: insets.bottom + 16, maxHeight }]}>
          <View style={s.handle} />
          <View style={s.head}>
            <Text style={s.title}>{title}</Text>
            <Tap onPress={onClose} hitSlop={10} accessibilityLabel="Close">
              <X size={20} color={OC.text} />
            </Tap>
          </View>
          {children}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function SwitchPropertySheet({
  visible,
  onClose,
  properties,
  ticketsByProperty,
  totalToday,
  selectedId,
  onSelect,
  allowAll = true,
}: {
  /** false for a property admin (03_03): one property at a time, no portfolio row. */
  allowAll?: boolean;
  visible: boolean;
  onClose: () => void;
  properties: OpsProperty[];
  ticketsByProperty: TicketsByProperty[];
  totalToday: number;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
}) {
  const [q, setQ] = useState('');
  const stats = useMemo(() => new Map(ticketsByProperty.map((t) => [t.propertyId, t])), [ticketsByProperty]);
  const list = useMemo(() => {
    const term = q.trim().toLowerCase();
    return properties.filter((p) => !term || p.name.toLowerCase().includes(term) || (p.code ?? '').toLowerCase().includes(term));
  }, [properties, q]);

  const pick = (id: string | null) => {
    onSelect(id);
    onClose();
  };

  return (
    <OpsSheet visible={visible} onClose={onClose} title="Switch property">
      <View style={s.search}>
        <Search size={17} color={OC.textSoft} />
        <TextInput
          value={q}
          onChangeText={setQ}
          placeholder={`Search ${properties.length} properties`}
          placeholderTextColor={OC.textSoft}
          style={s.searchInput}
          autoCorrect={false}
        />
        <SlidersHorizontal size={16} color={OC.textMuted} />
      </View>
      <ScrollView style={{ marginTop: 12 }} contentContainerStyle={{ gap: 8, paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
        {!q && allowAll ? (
          <Row selected={selectedId === null} onPress={() => pick(null)}>
            <View style={[s.avatar, { backgroundColor: OC.navy, borderRadius: 10 }]}>
              <Building2 size={17} color="#fff" />
            </View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={s.rowTitle}>All properties</Text>
              <Text style={s.rowSub}>Portfolio view · {totalToday} tickets today</Text>
            </View>
          </Row>
        ) : null}
        {list.map((p) => {
          const t = stats.get(p.id);
          const rate = t?.resolvedPct ?? 0;
          const color = rate >= 85 ? OC.success : rate >= 70 ? OC.primary : rate >= 60 ? OC.warning : OC.error;
          return (
            <Row key={p.id} selected={selectedId === p.id} onPress={() => pick(p.id)}>
              <View style={[s.avatar, { backgroundColor: '#8FA6AC' }]}>
                <Text style={s.initials}>{p.initials}</Text>
              </View>
              <View style={{ flex: 1, marginLeft: 12 }}>
                <Text style={s.rowTitle} numberOfLines={1}>
                  {p.name}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 4 }}>
                  <OBar value={t ? rate : 0} color={color} height={4} style={{ width: 50 }} />
                  <Text style={[s.rowSub, { marginTop: 0, marginLeft: 8 }]}>{t ? `${rate}% resolved · ${t.open} open` : 'No tickets yet'}</Text>
                </View>
              </View>
            </Row>
          );
        })}
        {list.length === 0 ? <Text style={[s.rowSub, { textAlign: 'center', marginTop: 16 }]}>No property matches “{q}”</Text> : null}
      </ScrollView>
    </OpsSheet>
  );
}

function Row({ selected, onPress, children }: { selected: boolean; onPress: () => void; children: React.ReactNode }) {
  return (
    <Tap onPress={onPress} style={[s.row, selected && s.rowSelected]} accessibilityRole="radio" accessibilityState={{ checked: selected }}>
      {children}
      <View style={[s.radio, selected && s.radioOn]}>{selected ? <View style={s.radioDot} /> : null}</View>
    </Tap>
  );
}

export type CreateAction = 'ticket' | 'visitor' | 'petty_cash' | 'material' | 'task' | 'room';

const CREATE_ITEMS: { key: CreateAction; title: string; sub: string; Icon: any; tint: TintName }[] = [
  { key: 'ticket', title: 'Raise ticket', sub: 'Report an issue', Icon: Ticket, tint: 'slate' },
  { key: 'visitor', title: 'Invite visitor', sub: 'Send a guest pass', Icon: Users, tint: 'blue' },
  { key: 'petty_cash', title: 'Petty cash', sub: 'Request or log expense', Icon: Wallet, tint: 'purple' },
  { key: 'material', title: 'Material request', sub: 'Ask for items', Icon: Package, tint: 'orange' },
  { key: 'task', title: 'Assign task', sub: 'To a team member', Icon: CircleCheck, tint: 'green' },
  { key: 'room', title: 'Book room', sub: 'Meeting room', Icon: CalendarDays, tint: 'red' },
];

export function CreateSheet({ visible, onClose, onPick }: { visible: boolean; onClose: () => void; onPick: (a: CreateAction) => void }) {
  return (
    <OpsSheet visible={visible} onClose={onClose} title="Create new">
      <View style={s.grid}>
        {CREATE_ITEMS.map(({ key, title, sub, Icon, tint }) => (
          <Tap
            key={key}
            style={({ pressed }) => [s.createTile, pressed && { opacity: 0.8 }]}
            onPress={() => {
              onClose();
              setTimeout(() => onPick(key), 250);
            }}
            accessibilityLabel={title}
          >
            <View style={[s.createIcon, { backgroundColor: TINT[tint].bg }]}>
              <Icon size={18} color={TINT[tint].fg} />
            </View>
            <Text style={s.createTitle}>{title}</Text>
            <Text style={s.rowSub}>{sub}</Text>
          </Tap>
        ))}
      </View>
    </OpsSheet>
  );
}

const s = StyleSheet.create({
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(13,48,54,0.38)' },
  sheetWrap: { flex: 1, justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 16, paddingTop: 8 },
  handle: { alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: '#D5DDE2', marginBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  title: { fontFamily: OF.display, fontSize: 17, color: OC.text },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, borderRadius: 14, borderWidth: 1, borderColor: OC.border, paddingHorizontal: 12 },
  searchInput: { flex: 1, fontFamily: OF.body, fontSize: 14, color: OC.text, paddingVertical: 0 },
  row: { flexDirection: 'row', alignItems: 'center', padding: 10, borderRadius: 16, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff' },
  rowSelected: { borderColor: OC.primary, backgroundColor: '#F4F7F8' },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
  initials: { fontFamily: OF.display, fontSize: 13, color: '#fff' },
  rowTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  rowSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5, borderColor: '#CBD5DC', alignItems: 'center', justifyContent: 'center', marginLeft: 8 },
  radioOn: { borderColor: OC.primaryDark },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: OC.primaryDark },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  createTile: { width: '48.5%', borderRadius: 18, borderWidth: 1, borderColor: OC.hairline, backgroundColor: '#fff', padding: 14, minHeight: 100 },
  createIcon: { width: 36, height: 36, borderRadius: 11, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  createTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text },
});
