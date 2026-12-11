import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  SectionList,
} from 'react-native';
import { Search, ClipboardList, Save } from 'lucide-react-native';
import { stockService } from '@/services/stockService';
import IconButton from '@/components/ui/IconButton';
import { friendlyError } from '@/lib/errors';
import { useTheme } from '@/context';

export interface CurrentStockItem {
  id: string;
  name: string;
  category?: string | null;
  unit?: string | null;
  quantity: number;
}

interface Props {
  visible: boolean;
  propertyId: string;
  items: CurrentStockItem[];
  onClose: () => void;
  onSaved: (updated: number) => void;
}

const toNumber = (text: string) => Number(text.replace(',', '.'));

/**
 * Update Current Stock (web CurrentStockModal): every item on one screen, grouped by
 * category, one box per item for today's count, one Save. Only the items whose
 * number changed are sent; each gets a history line on the server
 * ('initial' for its first entry, 'adjust' for a recount).
 */
export default function CurrentStockModal({ visible, propertyId, items, onClose, onSaved }: Props) {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { isDark } = useTheme();
  const styles = useMemo(() => makeStyles(isDark), [isDark]);

  // Filled once per opening, so a background refresh never wipes what is being typed.
  useEffect(() => {
    if (!visible) return;
    setCounts(Object.fromEntries(items.map((i) => [i.id, String(Number(i.quantity) || 0)])));
    setSearch('');
    setError(null);
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  const sections = useMemo(() => {
    const q = search.trim().toLowerCase();
    const byCategory = new Map<string, CurrentStockItem[]>();
    for (const item of items) {
      if (q && !item.name.toLowerCase().includes(q)) continue;
      const key = item.category || 'General';
      if (!byCategory.has(key)) byCategory.set(key, []);
      byCategory.get(key)!.push(item);
    }
    return [...byCategory.entries()].map(([title, data]) => ({ title, data }));
  }, [items, search]);

  const changed = useMemo(
    () => items.filter((i) => (counts[i.id] ?? '') !== '' && toNumber(counts[i.id]) !== Number(i.quantity)),
    [items, counts]
  );
  const invalid = items.some(
    (i) => (counts[i.id] ?? '') !== '' && (!Number.isFinite(toNumber(counts[i.id])) || toNumber(counts[i.id]) < 0)
  );

  const handleSave = async () => {
    if (changed.length === 0 || invalid || saving) return;
    setSaving(true);
    setError(null);
    const res = await stockService.updateCurrentStock(
      propertyId,
      changed.map((i) => ({ itemId: i.id, quantity: toNumber(counts[i.id]) }))
    );
    setSaving(false);
    if (!res.success) {
      setError(friendlyError(res.error, "Couldn't save the stock count."));
      return;
    }
    onSaved(res.data?.updated ?? 0);
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <View style={styles.overlay}>
          <View style={styles.sheet}>
            <View style={styles.header}>
              <View style={styles.iconWrap}>
                <ClipboardList size={20} color={isDark ? '#60A5FA' : '#2563EB'} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>Update Current Stock</Text>
                <Text style={styles.subtitle}>Type what is in the store right now</Text>
              </View>
              <IconButton accessibilityLabel="Close" onPress={onClose} size={20} color={isDark ? 'rgba(255,255,255,0.5)' : '#6B7280'} />
            </View>

            <View style={styles.searchWrap}>
              <Search size={15} color={isDark ? 'rgba(255,255,255,0.4)' : '#6B7280'} />
              <TextInput
                style={styles.searchInput}
                placeholder="Search item..."
                placeholderTextColor={isDark ? 'rgba(255,255,255,0.35)' : '#9CA3AF'}
                value={search}
                onChangeText={setSearch}
              />
            </View>

            <SectionList
              style={{ flex: 1 }}
              sections={sections}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              stickySectionHeadersEnabled={false}
              contentContainerStyle={{ paddingBottom: 16 }}
              ListEmptyComponent={<Text style={styles.empty}>No items match.</Text>}
              renderSectionHeader={({ section }) => <Text style={styles.sectionTitle}>{section.title}</Text>}
              renderItem={({ item }) => {
                const value = counts[item.id] ?? '';
                const isChanged = value !== '' && toNumber(value) !== Number(item.quantity);
                return (
                  <View style={[styles.row, isChanged && styles.rowChanged]}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <Text style={styles.itemName} numberOfLines={1}>{item.name}</Text>
                      <Text style={styles.itemWas}>Was {Number(item.quantity) || 0} {item.unit || ''}</Text>
                    </View>
                    <TextInput
                      style={styles.qtyInput}
                      keyboardType="decimal-pad"
                      value={value}
                      onChangeText={(text) => setCounts((prev) => ({ ...prev, [item.id]: text }))}
                      accessibilityLabel={`Current stock of ${item.name}`}
                      selectTextOnFocus
                    />
                    <Text style={styles.unit} numberOfLines={1}>{item.unit || ''}</Text>
                  </View>
                );
              }}
            />

            <View style={styles.footer}>
              {!!error && <Text style={styles.error}>{error}</Text>}
              {invalid && <Text style={styles.error}>Quantities must be 0 or more.</Text>}
              <TouchableOpacity
                style={[styles.btn, (saving || changed.length === 0 || invalid) && { opacity: 0.45 }]}
                disabled={saving || changed.length === 0 || invalid}
                onPress={handleSave}
              >
                {saving ? <ActivityIndicator size="small" color="#FFF" /> : <Save size={16} color="#FFF" />}
                <Text style={styles.btnText}>
                  {saving ? 'Saving' : changed.length === 0 ? 'No changes' : `Save ${changed.length} item${changed.length === 1 ? '' : 's'}`}
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const makeStyles = (isDark: boolean) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'flex-end' },
  sheet: {
    height: '92%',
    backgroundColor: isDark ? '#13232f' : '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 18,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 14 },
  iconWrap: { width: 40, height: 40, borderRadius: 14, backgroundColor: 'rgba(59,130,246,0.15)', alignItems: 'center', justifyContent: 'center' },
  title: { color: isDark ? '#FFF' : '#1D1D1F', fontSize: 17, fontFamily: 'Poppins-SemiBold' },
  subtitle: { color: isDark ? 'rgba(255,255,255,0.55)' : '#4B5563', fontSize: 12, fontFamily: 'Urbanist-Medium' },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.04)',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.10)' : 'rgba(15,23,42,0.12)',
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  searchInput: { flex: 1, color: isDark ? '#FFF' : '#1D1D1F', paddingVertical: 10, fontSize: 14, fontFamily: 'Urbanist-Medium' },
  sectionTitle: {
    color: isDark ? 'rgba(255,255,255,0.45)' : '#6B7280',
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
    textTransform: 'uppercase',
    letterSpacing: 0.6,
    marginTop: 14,
    marginBottom: 6,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 12,
    backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(15,23,42,0.04)',
    marginBottom: 6,
  },
  rowChanged: { backgroundColor: 'rgba(59,130,246,0.12)' },
  itemName: { color: isDark ? '#FFF' : '#1D1D1F', fontSize: 14, fontFamily: 'Urbanist-SemiBold' },
  itemWas: { color: isDark ? 'rgba(255,255,255,0.45)' : '#6B7280', fontSize: 11, fontFamily: 'Urbanist-Medium', marginTop: 2 },
  qtyInput: {
    width: 86,
    textAlign: 'right',
    color: isDark ? '#FFF' : '#1D1D1F',
    fontSize: 15,
    fontFamily: 'Urbanist-Bold',
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(15,23,42,0.12)',
    backgroundColor: isDark ? 'rgba(0,0,0,0.2)' : '#FFFFFF',
  },
  unit: { width: 44, color: isDark ? 'rgba(255,255,255,0.45)' : '#6B7280', fontSize: 11, fontFamily: 'Urbanist-Medium' },
  empty: { color: isDark ? 'rgba(255,255,255,0.45)' : '#6B7280', textAlign: 'center', paddingVertical: 40, fontFamily: 'Urbanist-Medium' },
  footer: { paddingVertical: 14, gap: 8, borderTopWidth: 1, borderTopColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.08)' },
  error: { color: isDark ? '#FCA5A5' : '#DC2626', fontSize: 13, fontFamily: 'Urbanist-Medium' },
  btn: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: '#3B82F6', borderRadius: 16, paddingVertical: 14, marginBottom: 12 },
  btnText: { color: '#FFF', fontSize: 14, fontFamily: 'Urbanist-Bold', letterSpacing: 0.5 },
});
