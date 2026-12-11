/**
 * Ops filter kit (owner, 2026-11-19: "filters are not good, take inspiration from Dribbble, animate tab switches").
 *
 *   <FilterBar query={q} onQuery={setQ} placeholder="Search…" activeCount={n} onOpen={() => setOpen(true)} />
 *   <ActiveFilters chips={[{ key, label, dot, onRemove }]} onClearAll={reset} />
 *   <FilterSheet visible sections={[...]} values={{ type: 'all' }} onApply={setValues} countFor={(draft) => n} />
 *   {list.map((x, i) => <Appear key={x.id} index={i}>…</Appear>)}   // staggered fade-up on every change
 *
 * Only presentation lives here: screens pass the options, counts and the rules that filter their data.
 */
import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, Pressable, TextInput, ScrollView } from 'react-native';
import Animated, { FadeInDown, FadeIn, FadeOut, ZoomIn, ZoomOut, LinearTransition } from 'react-native-reanimated';
import { Search, SlidersHorizontal, X, Check } from 'lucide-react-native';
import { OC, OF, shadowCard } from './theme';
import { OpsSheet } from './Sheets';
import { haptics } from '@/lib/haptics';
import Tap from '@/components/ui/Tap';

export type FilterOption = { id: string; label: string; count?: number; dot?: string; icon?: React.ComponentType<{ size?: number; color?: string }> };
export type FilterSection = { key: string; title: string; hint?: string; options: FilterOption[] };
export type FilterValues = Record<string, string>;

/** Search field + Filters button with a live badge. */
export function FilterBar({ query, onQuery, placeholder, activeCount, onOpen }: { query: string; onQuery: (v: string) => void; placeholder: string; activeCount: number; onOpen: () => void }) {
  return (
    <View style={s.bar}>
      <View style={s.searchBox}>
        <Search size={17} color={OC.textSoft} />
        <TextInput value={query} onChangeText={onQuery} placeholder={placeholder} placeholderTextColor={OC.textSoft} style={s.searchInput} returnKeyType="search" />
        {query ? (
          <Tap onPress={() => onQuery('')} hitSlop={10} accessibilityLabel="Clear search">
            <X size={16} color={OC.textMuted} />
          </Tap>
        ) : null}
      </View>
      <Tap
        onPress={() => {
          haptics.tap();
          onOpen();
        }}
        style={[s.filterBtn, activeCount > 0 && s.filterBtnOn]}
        accessibilityRole="button"
        accessibilityLabel={activeCount ? `Filters, ${activeCount} active` : 'Filters'}
      >
        <SlidersHorizontal size={19} color={activeCount > 0 ? '#fff' : OC.text} />
        {activeCount > 0 ? (
          <Animated.View entering={ZoomIn.springify()} exiting={ZoomOut} style={s.badge}>
            <Text style={s.badgeText}>{activeCount}</Text>
          </Animated.View>
        ) : null}
      </Tap>
    </View>
  );
}

/** Removable chips for the filters in force; animates in / out and reflows. */
export function ActiveFilters({ chips, onClearAll }: { chips: { key: string; label: string; dot?: string; onRemove: () => void }[]; onClearAll: () => void }) {
  if (!chips.length) return null;
  return (
    <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(150)}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 8, alignItems: 'center' }}>
        {chips.map((c) => (
          <Animated.View key={c.key} entering={ZoomIn.duration(180)} exiting={ZoomOut.duration(140)} layout={LinearTransition.springify().damping(18)}>
            <Tap
              onPress={() => {
                haptics.select();
                c.onRemove();
              }}
              style={s.active}
              accessibilityRole="button"
              accessibilityLabel={`Remove filter ${c.label}`}
            >
              {c.dot ? <View style={[s.dot, { backgroundColor: c.dot }]} /> : null}
              <Text style={s.activeText} numberOfLines={1}>
                {c.label}
              </Text>
              <View style={s.activeX}>
                <X size={11} color={OC.text} />
              </View>
            </Tap>
          </Animated.View>
        ))}
        <Tap onPress={onClearAll} hitSlop={8}>
          <Text style={s.clearAll}>Clear all</Text>
        </Tap>
      </ScrollView>
    </Animated.View>
  );
}

/** Bottom sheet with grouped option pills; edits a draft and applies on "Show N results". */
export function FilterSheet({
  visible,
  onClose,
  sections,
  values,
  defaults,
  onApply,
  countFor,
  noun = 'results',
}: {
  visible: boolean;
  onClose: () => void;
  sections: FilterSection[];
  values: FilterValues;
  defaults: FilterValues;
  onApply: (v: FilterValues) => void;
  countFor: (draft: FilterValues) => number;
  noun?: string;
}) {
  const [draft, setDraft] = useState<FilterValues>(values);
  useEffect(() => {
    if (visible) setDraft(values);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);
  const n = countFor(draft);
  const changed = Object.keys(defaults).some((k) => (draft[k] ?? defaults[k]) !== defaults[k]);

  return (
    <OpsSheet visible={visible} onClose={onClose} title="Filters" maxHeight="86%">
      <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 18, paddingBottom: 6 }} showsVerticalScrollIndicator={false}>
        {sections.map((sec) => (
          <View key={sec.key}>
            <View style={s.secHead}>
              <Text style={s.secTitle}>{sec.title}</Text>
              {sec.hint ? <Text style={s.secHint}>{sec.hint}</Text> : null}
            </View>
            <View style={s.wrap}>
              {sec.options.map((o) => {
                const on = (draft[sec.key] ?? defaults[sec.key]) === o.id;
                const Icon = o.icon;
                return (
                  <Tap
                    key={o.id}
                    onPress={() => {
                      haptics.select();
                      setDraft((d) => ({ ...d, [sec.key]: o.id }));
                    }}
                    style={[s.opt, on && s.optOn]}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: on }}
                  >
                    {on ? (
                      <Animated.View entering={ZoomIn.duration(160)}>
                        <Check size={14} color="#fff" />
                      </Animated.View>
                    ) : Icon ? (
                      <Icon size={14} color={o.dot ?? OC.textMuted} />
                    ) : o.dot ? (
                      <View style={[s.dot, { backgroundColor: o.dot }]} />
                    ) : null}
                    <Text style={[s.optText, on && { color: '#fff' }]} numberOfLines={1}>
                      {o.label}
                    </Text>
                    {o.count != null ? (
                      <View style={[s.count, on && { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
                        <Text style={[s.countText, on && { color: '#fff' }]}>{o.count}</Text>
                      </View>
                    ) : null}
                  </Tap>
                );
              })}
            </View>
          </View>
        ))}
      </ScrollView>
      <View style={s.footer}>
        <Tap onPress={() => setDraft(defaults)} disabled={!changed} style={[s.reset, !changed && { opacity: 0.4 }]}>
          <Text style={s.resetText}>Reset</Text>
        </Tap>
        <Tap
          onPress={() => {
            haptics.tap();
            onApply(draft);
            onClose();
          }}
          style={s.apply}
        >
          <Text style={s.applyText}>
            Show {n} {n === 1 ? noun.replace(/s$/, '') : noun}
          </Text>
        </Tap>
      </View>
    </OpsSheet>
  );
}

/** Staggered fade-up for list rows; re-runs whenever the row remounts (e.g. a keyed list after a filter change). */
export function Appear({ index, children }: { index: number; children: React.ReactNode }) {
  return (
    <Animated.View entering={FadeInDown.delay(Math.min(index, 8) * 40).duration(280).springify().damping(18)} layout={LinearTransition.duration(220)}>
      {children}
    </Animated.View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  searchBox: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, height: 50, borderRadius: 18, backgroundColor: '#fff', paddingHorizontal: 14, ...shadowCard },
  searchInput: { flex: 1, fontFamily: OF.body, fontSize: 14, color: OC.text, paddingVertical: 0 },
  filterBtn: { width: 50, height: 50, borderRadius: 18, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  filterBtnOn: { backgroundColor: OC.navy },
  badge: { position: 'absolute', top: -4, right: -4, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: '#F59E0B', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: OC.bg },
  badgeText: { fontFamily: OF.display, fontSize: 11, color: '#fff' },
  active: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 34, borderRadius: 17, paddingLeft: 12, paddingRight: 6, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.border },
  activeText: { fontFamily: OF.display, fontSize: 13, color: OC.text, maxWidth: 180 },
  activeX: { width: 22, height: 22, borderRadius: 11, backgroundColor: OC.hairline, alignItems: 'center', justifyContent: 'center' },
  clearAll: { fontFamily: OF.display, fontSize: 13, color: OC.primaryDark, paddingHorizontal: 4 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  secHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 },
  secTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  secHint: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  opt: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 40, borderRadius: 14, paddingHorizontal: 12, backgroundColor: '#F4F7F8', borderWidth: 1, borderColor: OC.hairline },
  optOn: { backgroundColor: OC.navy, borderColor: OC.navy },
  optText: { fontFamily: OF.display, fontSize: 13, color: OC.text },
  count: { minWidth: 22, height: 20, borderRadius: 10, paddingHorizontal: 6, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  countText: { fontFamily: OF.display, fontSize: 11, color: OC.textMuted },
  footer: { flexDirection: 'row', gap: 10, marginTop: 16 },
  reset: { height: 52, paddingHorizontal: 22, borderRadius: 18, borderWidth: 1, borderColor: OC.border, alignItems: 'center', justifyContent: 'center' },
  resetText: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  apply: { flex: 1, height: 52, borderRadius: 18, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  applyText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
});
