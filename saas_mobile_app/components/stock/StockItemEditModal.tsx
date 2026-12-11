import React, { useEffect, useMemo, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  TextInput,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { stockService, cleanStockError, type StockItem } from '@/services/stockService';
import IconButton from '@/components/ui/IconButton';
import { AppToast } from '@/components/ui/AppToast';
import { toast } from '@/lib/toast';
import { useTheme } from '@/context';

interface Props {
  visible: boolean;
  propertyId: string;
  item: Pick<StockItem, 'id' | 'name' | 'item_code' | 'category' | 'unit' | 'min_threshold' | 'location' | 'description' | 'quantity'> | null;
  onClose: () => void;
  onSaved: () => void;
}

/**
 * Edit Stock Item (web StockItemFormModal in edit mode + PUT stock/items/[itemId]).
 * Same editable fields as the web route: name, category, unit, min threshold,
 * location, description. Quantity only changes through movements / Update Stock,
 * so every change is logged.
 */
export default function StockItemEditModal({ visible, propertyId, item, onClose, onSaved }: Props) {
  const [name, setName] = useState('');
  const [category, setCategory] = useState('');
  const [unit, setUnit] = useState('');
  const [minThreshold, setMinThreshold] = useState('');
  const [location, setLocation] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const { isDark } = useTheme();
  const styles = useMemo(() => makeStyles(isDark), [isDark]);

  useEffect(() => {
    if (!visible || !item) return;
    setName(item.name || '');
    setCategory(item.category || '');
    setUnit(item.unit || '');
    setMinThreshold(item.min_threshold != null ? String(item.min_threshold) : '');
    setLocation(item.location || '');
    setDescription(item.description || '');
  }, [visible, item]);

  const handleSave = async () => {
    if (!item || saving) return;
    if (!name.trim()) {
      toast.warning('Item name is required');
      return;
    }
    const threshold = minThreshold.trim() === '' ? undefined : Number(minThreshold.replace(',', '.'));
    if (threshold !== undefined && (!Number.isFinite(threshold) || threshold < 0)) {
      toast.warning('Min threshold must be 0 or more');
      return;
    }
    setSaving(true);
    const res = await stockService.updateItem(item.id, propertyId, {
      name: name.trim(),
      category: category.trim() || undefined,
      unit: unit.trim() || undefined,
      min_threshold: threshold,
      location: location.trim() || undefined,
      description: description.trim() || undefined,
    } as any);
    setSaving(false);
    if (!res.success) {
      toast.error(cleanStockError(String(res.error || ''), "Couldn't update the item."));
      return;
    }
    onSaved();
  };

  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={{ flex: 1 }}>
        <View style={styles.overlay}>
          <View style={styles.sheet}>
            <View style={styles.header}>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>Edit Stock Item</Text>
                {!!item?.item_code && <Text style={styles.subtitle}>{item.item_code}</Text>}
              </View>
              <IconButton accessibilityLabel="Close" onPress={onClose} size={20} color={isDark ? 'rgba(255,255,255,0.5)' : '#6B7280'} />
            </View>
            <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
              <Text style={styles.label}>Item name *</Text>
              <TextInput style={styles.input} value={name} onChangeText={setName} placeholderTextColor={isDark ? 'rgba(255,255,255,0.35)' : '#9CA3AF'} />
              <Text style={styles.label}>Category</Text>
              <TextInput style={styles.input} value={category} onChangeText={setCategory} placeholder="e.g. HK Chemical" placeholderTextColor={isDark ? 'rgba(255,255,255,0.35)' : '#9CA3AF'} />
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Unit</Text>
                  <TextInput style={styles.input} value={unit} onChangeText={setUnit} placeholder="litre, kg, pcs" placeholderTextColor={isDark ? 'rgba(255,255,255,0.35)' : '#9CA3AF'} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Min threshold</Text>
                  <TextInput style={styles.input} value={minThreshold} onChangeText={setMinThreshold} keyboardType="decimal-pad" placeholder="10" placeholderTextColor={isDark ? 'rgba(255,255,255,0.35)' : '#9CA3AF'} />
                </View>
              </View>
              <Text style={styles.label}>Location</Text>
              <TextInput style={styles.input} value={location} onChangeText={setLocation} placeholder="e.g. Store room" placeholderTextColor={isDark ? 'rgba(255,255,255,0.35)' : '#9CA3AF'} />
              <Text style={styles.label}>Description</Text>
              <TextInput
                style={[styles.input, { minHeight: 70, textAlignVertical: 'top' }]}
                value={description}
                onChangeText={setDescription}
                multiline
                placeholderTextColor={isDark ? 'rgba(255,255,255,0.35)' : '#9CA3AF'}
              />
              <Text style={styles.hint}>
                Current stock: {item?.quantity ?? 0} {item?.unit || ''}. Use Update Stock or Add / Remove stock to change it.
              </Text>
            </ScrollView>
            <TouchableOpacity style={[styles.btn, saving && { opacity: 0.6 }]} disabled={saving} onPress={handleSave}>
              {saving ? <ActivityIndicator size="small" color="#FFF" /> : <Text style={styles.btnText}>Save changes</Text>}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
      {Platform.OS === 'android' && <AppToast />}
    </Modal>
  );
}

const makeStyles = (isDark: boolean) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.65)', justifyContent: 'flex-end' },
  sheet: {
    maxHeight: '90%',
    backgroundColor: isDark ? '#13232f' : '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)',
  },
  header: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  title: { color: isDark ? '#FFF' : '#1D1D1F', fontSize: 17, fontFamily: 'Poppins-SemiBold' },
  subtitle: { color: isDark ? 'rgba(255,255,255,0.5)' : '#6B7280', fontSize: 12, fontFamily: 'Urbanist-Medium' },
  label: { color: isDark ? 'rgba(255,255,255,0.6)' : '#4B5563', fontSize: 12, fontFamily: 'Urbanist-SemiBold', marginTop: 12, marginBottom: 6 },
  input: {
    color: isDark ? '#FFF' : '#1D1D1F',
    fontSize: 14,
    fontFamily: 'Urbanist-Medium',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)',
    backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(15,23,42,0.04)',
  },
  row: { flexDirection: 'row', gap: 10 },
  hint: { color: isDark ? 'rgba(255,255,255,0.45)' : '#6B7280', fontSize: 12, fontFamily: 'Urbanist-Medium', marginTop: 12 },
  btn: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#3B82F6', borderRadius: 16, paddingVertical: 14, marginTop: 16, marginBottom: 8 },
  btnText: { color: '#FFF', fontSize: 14, fontFamily: 'Urbanist-Bold' },
});
