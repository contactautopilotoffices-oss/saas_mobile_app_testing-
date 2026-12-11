/**
 * Manual source: type an item code or a name. Names search the property's stock
 * list (GET /api/stock/items?search=, debounced); Enter / "Look up code" runs the
 * same lookup as a scan (stockService.scanBarcode). Tap a result to add it.
 */
import React, { useEffect, useRef, useState } from 'react';
import { View, Text, TextInput, StyleSheet, FlatList, ActivityIndicator } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import { stockService } from '@/services/stockService';
import type { MoveStockTokens } from './moveStockTheme';
import { stockLabel, type MoveStockItem } from './moveStockTypes';

interface Props {
  t: MoveStockTokens;
  propertyId: string;
  /** Exact code lookup (same path as a camera scan). */
  onLookupCode: (code: string) => Promise<boolean>;
  onPick: (item: MoveStockItem) => void;
  onFocus?: () => void;
  /** Space kept free at the bottom for the scanned-items panel. */
  bottomInset: number;
  queuedIds: Set<string>;
}

export default function ManualEntry({ t, propertyId, onLookupCode, onPick, onFocus, bottomInset, queuedIds }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<MoveStockItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [lookingUp, setLookingUp] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const reqId = useRef(0);

  const term = query.trim();

  useEffect(() => {
    if (term.length < 2) {
      setResults([]);
      setSearching(false);
      setSearchError(false);
      return;
    }
    const id = ++reqId.current;
    setSearching(true);
    const timer = setTimeout(async () => {
      const res = await stockService.getItems(propertyId, { search: term });
      if (id !== reqId.current) return;
      setSearching(false);
      if (res.success) {
        setSearchError(false);
        setResults(((res.data ?? []) as MoveStockItem[]).slice(0, 30));
      } else {
        setSearchError(true);
        setResults([]);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [term, propertyId]);

  const lookup = async () => {
    if (!term || lookingUp) return;
    setLookingUp(true);
    const found = await onLookupCode(term);
    setLookingUp(false);
    if (found) setQuery('');
  };

  return (
    <View style={[styles.fill, { backgroundColor: t.background }]}>
      <View style={styles.top}>
        <View style={[styles.inputWrap, { backgroundColor: t.inputBg, borderColor: t.border }]}>
          <Ionicons name="search" size={18} color={t.subtext} />
          <TextInput
            value={query}
            onChangeText={setQuery}
            onFocus={onFocus}
            onSubmitEditing={lookup}
            placeholder="Item code or name"
            placeholderTextColor={t.placeholder}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            style={[styles.input, { color: t.text }]}
            accessibilityLabel="Item code or name"
          />
          {query.length > 0 && (
            <IconButton icon="close-circle" size={18} color={t.muted} accessibilityLabel="Clear search" onPress={() => setQuery('')} style={styles.clearBtn} />
          )}
        </View>
        <PressableScale
          disabled={!term || lookingUp}
          onPress={lookup}
          accessibilityLabel="Look up code"
          style={[styles.lookupBtn, { backgroundColor: t.accent }]}
        >
          {lookingUp ? <ActivityIndicator size="small" color={t.onAccent} /> : <Text style={[styles.lookupText, { color: t.onAccent }]}>Add</Text>}
        </PressableScale>
      </View>

      <FlatList
        data={results}
        keyExtractor={i => i.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: bottomInset + 16 }}
        ListHeaderComponent={
          term.length >= 2 ? (
            <Text style={[styles.sectionLabel, { color: t.subtext }]}>
              {searching ? 'Searching…' : searchError ? 'Could not search. Press Add to look up the code.' : results.length ? 'Tap an item to add it' : `No items match "${term}"`}
            </Text>
          ) : (
            <View style={styles.hint}>
              <View style={[styles.hintIcon, { backgroundColor: t.accentSoft }]}>
                <Ionicons name="keypad-outline" size={26} color={t.accent} />
              </View>
              <Text style={[styles.hintTitle, { color: t.text }]}>Add items by code or name</Text>
              <Text style={[styles.hintText, { color: t.subtext }]}>
                Type a few letters of the name to search, or the full item code / barcode and press Add.
              </Text>
            </View>
          )
        }
        renderItem={({ item }) => {
          const queued = queuedIds.has(item.id);
          return (
            <PressableScale
              onPress={() => onPick(item)}
              accessibilityLabel={`Add ${item.name}`}
              style={[styles.result, { backgroundColor: t.card, borderColor: t.border }]}
            >
              <View style={[styles.resultIcon, { backgroundColor: t.thumbBg }]}>
                <Ionicons name="cube-outline" size={20} color={t.accent} />
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.resultName, { color: t.text }]} numberOfLines={1}>{item.name}</Text>
                <Text style={[styles.resultMeta, { color: t.muted }]} numberOfLines={1}>
                  {item.item_code}  ·  {stockLabel(item)}
                </Text>
              </View>
              <Ionicons name={queued ? 'add-circle' : 'add-circle-outline'} size={24} color={t.accent} />
            </PressableScale>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  top: { flexDirection: 'row', gap: 10, padding: 16, paddingBottom: 10 },
  inputWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 14,
    paddingLeft: 12,
    gap: 8,
    minHeight: 48,
  },
  input: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 15, paddingVertical: 10 },
  clearBtn: { minWidth: 36, minHeight: 36 },
  lookupBtn: { minWidth: 68, borderRadius: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  lookupText: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  sectionLabel: { fontFamily: 'Urbanist-SemiBold', fontSize: 12, marginBottom: 8, marginTop: 2 },
  hint: { alignItems: 'center', paddingTop: 28, paddingHorizontal: 24 },
  hintIcon: { width: 60, height: 60, borderRadius: 18, alignItems: 'center', justifyContent: 'center', marginBottom: 12 },
  hintTitle: { fontFamily: 'Urbanist-Bold', fontSize: 16 },
  hintText: { fontFamily: 'Urbanist-Regular', fontSize: 13, textAlign: 'center', marginTop: 6, lineHeight: 19 },
  result: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 12,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    marginBottom: 8,
  },
  resultIcon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  resultName: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  resultMeta: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 },
});
