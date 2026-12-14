/**
 * Property picker for clients with more than one building (owner 2026-12-14: "if client has multiple
 * property access, property selector dropdown should be on header"). Bottom sheet with a search box once
 * the list is long; picking one moves the whole tenant app to that property (route change), so Requests,
 * Rooms and Community follow it too.
 */
import React, { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Building2, Check, Search, X } from 'lucide-react-native';
import { Image } from 'expo-image';
import { OC, OF } from '@/components/ops/theme';
import { resolveStorageUrl } from '@/lib/storageUrl';

export type TenantProperty = { id: string; name: string; code?: string | null; image?: string | null };

export function TenantPropertySheet({
  visible,
  properties,
  currentId,
  onPick,
  onClose,
}: {
  visible: boolean;
  properties: TenantProperty[];
  currentId: string;
  onPick: (id: string) => void;
  onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState('');
  const list = useMemo(() => {
    const t = q.trim().toLowerCase();
    const sorted = [...properties].sort((a, b) => (a.id === currentId ? -1 : b.id === currentId ? 1 : a.name.localeCompare(b.name)));
    return t ? sorted.filter((p) => p.name.toLowerCase().includes(t) || (p.code ?? '').toLowerCase().includes(t)) : sorted;
  }, [properties, q, currentId]);

  const close = () => setTimeout(onClose, 160); // let the tap finish before the sheet goes (Android fall-through)

  return (
    <Modal visible={visible} transparent animationType="slide" statusBarTranslucent onRequestClose={onClose}>
      <Pressable style={st.backdrop} onPress={close} accessibilityLabel="Close" />
      <View style={[st.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
        <View style={st.grab} />
        <View style={st.head}>
          <View style={{ flex: 1 }}>
            <Text style={st.title}>Switch property</Text>
            <Text style={st.sub}>{properties.length} properties you can access</Text>
          </View>
          <Pressable onPress={close} style={st.x} accessibilityRole="button" accessibilityLabel="Close" hitSlop={8}>
            <X size={18} color={OC.text} />
          </Pressable>
        </View>
        {properties.length > 6 ? (
          <View style={st.search}>
            <Search size={16} color={OC.textMuted} />
            <TextInput value={q} onChangeText={setQ} placeholder="Search property" placeholderTextColor={OC.textMuted} style={st.input} />
          </View>
        ) : null}
        <ScrollView style={{ maxHeight: 420 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          {list.map((p) => {
            const on = p.id === currentId;
            return (
              <Pressable
                key={p.id}
                onPress={() => {
                  setQ('');
                  if (on) return close();
                  setTimeout(() => onPick(p.id), 160);
                }}
                style={({ pressed }) => [st.row, on && st.rowOn, pressed && !on && { backgroundColor: '#F1F5F6' }]}
                accessibilityRole="button"
                accessibilityState={{ selected: on }}
              >
                {/* Owner 2026-12-14: the building's photo in a circle; the icon stays when there is no photo. */}
                <View style={[st.tile, on && st.tileOn]}>
                  {p.image ? (
                    <Image source={{ uri: resolveStorageUrl(p.image) || p.image }} style={st.photo} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                  ) : (
                    <Building2 size={18} color={OC.primaryDark} />
                  )}
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <Text style={[st.name, on && { color: OC.navy, fontFamily: OF.display }]} numberOfLines={2}>
                    {p.name}
                  </Text>
                  {on ? <Text style={st.current}>Current</Text> : null}
                </View>
                {on ? <Check size={18} color={OC.secondary} strokeWidth={2.6} /> : null}
              </Pressable>
            );
          })}
          {list.length === 0 ? <Text style={st.empty}>No property matches “{q}”.</Text> : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(12,22,26,0.45)' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 26, borderTopRightRadius: 26, paddingHorizontal: 16, paddingTop: 8 },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: '#D5DEE0', marginBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'center', marginBottom: 12, paddingHorizontal: 4 },
  title: { fontFamily: OF.display, fontSize: 18, color: OC.text },
  sub: { fontFamily: OF.body, fontSize: 12.5, color: OC.textMuted, marginTop: 2 },
  x: { width: 36, height: 36, borderRadius: 18, backgroundColor: OC.bg, alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 44, borderRadius: 14, backgroundColor: OC.bg, paddingHorizontal: 12, marginBottom: 10 },
  input: { flex: 1, fontFamily: OF.body, fontSize: 14, color: OC.text, paddingVertical: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10, paddingHorizontal: 8, borderRadius: 16, marginBottom: 4 },
  rowOn: { backgroundColor: '#F4F1EA', borderWidth: 1, borderColor: '#E9DFCB' },
  tile: { width: 46, height: 46, borderRadius: 23, backgroundColor: '#E6EEF0', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: 2, borderColor: '#DCE4E6' },
  tileOn: { borderColor: OC.secondary },
  photo: { width: '100%', height: '100%' },
  name: { fontFamily: OF.body, fontSize: 15, color: OC.text },
  current: { fontFamily: OF.body, fontSize: 11.5, color: OC.secondaryDark, marginTop: 1 },
  empty: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, textAlign: 'center', paddingVertical: 20 },
});
