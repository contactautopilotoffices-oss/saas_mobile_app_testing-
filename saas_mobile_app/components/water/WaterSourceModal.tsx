import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
} from 'react-native';
import { Droplets, Truck } from 'lucide-react-native';
import AppSheet from '@/components/ui/AppSheet';
import { toast } from '@/lib/toast';
import { Colors } from '@/constants/Colors';
import { WaterSource, WaterSourceType } from '@/services/waterService';

interface WaterSourceModalProps {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  source?: WaterSource | null;
  /** initial_rate is only sent when creating (web WaterSourceConfigModal "Initial Rate"). */
  onSave: (payload: Partial<WaterSource> & { initial_rate?: number | null }) => Promise<void>;
  colors: typeof Colors.light;
  isDark?: boolean;
}

export function WaterSourceModal({ visible, onClose, source, onSave, colors, isDark }: WaterSourceModalProps) {
  const [name, setName] = useState('');
  const [sourceType, setSourceType] = useState<WaterSourceType>('jar');
  const [capacity, setCapacity] = useState('');
  const [initialRate, setInitialRate] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);

  useEffect(() => {
    if (visible) {
      setName(source?.name || '');
      setSourceType(source?.source_type || 'jar');
      setCapacity(source?.capacity_litres ? String(source.capacity_litres) : '');
      setInitialRate('');
    }
  }, [visible, source]);

  const rateValue = initialRate.trim() === '' ? null : parseFloat(initialRate);
  const rateInvalid = rateValue !== null && (!Number.isFinite(rateValue) || rateValue < 0);

  const handleSave = async () => {
    if (!name.trim() || rateInvalid || submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await onSave({
        name: name.trim(),
        source_type: sourceType,
        capacity_litres: capacity ? parseFloat(capacity) : null,
        ...(source ? {} : { initial_rate: rateValue }),
      });
      onClose();
    } catch (e: any) {
      toast.fromError(e, "Couldn't save the source.");
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const typeOptions: { value: WaterSourceType; label: string; icon: React.ReactNode }[] = [
    { value: 'jar', label: 'Jar (Drinking Water)', icon: <Droplets size={18} color="#0EA5E9" /> },
    { value: 'tanker', label: 'Tanker', icon: <Truck size={18} color="#0EA5E9" /> },
  ];

  return (
    <AppSheet
      visible={visible}
      onClose={onClose}
      title={source ? 'Edit Source' : 'Add Water Source'}
      dismissible={!isSubmitting}
      footer={
        <TouchableOpacity
          style={[styles.submitBtn, { backgroundColor: name.trim() && !rateInvalid ? '#0EA5E9' : colors.border, opacity: isSubmitting ? 0.7 : 1 }]}
          disabled={!name.trim() || rateInvalid || isSubmitting}
          onPress={handleSave}
        >
          {isSubmitting ? <ActivityIndicator color="#fff" size="small" /> : (
            <Text style={[styles.submitBtnText, { color: '#fff' }]}>{source ? 'Update Source' : 'Add Source'}</Text>
          )}
        </TouchableOpacity>
      }
    >
      <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Source Name</Text>
      <TextInput
        style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]}
        value={name}
        onChangeText={setName}
        placeholder="e.g. 20L Bisleri Jar"
        placeholderTextColor={colors.textTertiary}
      />

      <Text style={[styles.fieldLabel, { color: colors.textSecondary, marginTop: 16 }]}>Source Type</Text>
      <View style={styles.typeRow}>
        {typeOptions.map((opt) => (
          <TouchableOpacity
            key={opt.value}
            style={[
              styles.typeBtn,
              { backgroundColor: colors.background, borderColor: colors.border },
              sourceType === opt.value && { borderColor: '#0EA5E9', backgroundColor: isDark ? 'rgba(14,165,233,0.15)' : '#e0f2fe' }
            ]}
            onPress={() => setSourceType(opt.value)}
          >
            {opt.icon}
            <Text style={[styles.typeBtnText, { color: sourceType === opt.value ? '#0EA5E9' : colors.text }]}>{opt.label}</Text>
          </TouchableOpacity>
        ))}
      </View>

      <Text style={[styles.fieldLabel, { color: colors.textSecondary, marginTop: 16 }]}>Capacity (Litres)</Text>
      <TextInput
        style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]}
        value={capacity}
        onChangeText={setCapacity}
        placeholder="e.g. 20"
        placeholderTextColor={colors.textTertiary}
        keyboardType="decimal-pad"
      />

      {!source && (
        <>
          <Text style={[styles.fieldLabel, { color: colors.textSecondary, marginTop: 16 }]}>
            Initial Rate per {sourceType === 'jar' ? 'Jar' : 'Load'} (₹) — optional
          </Text>
          <TextInput
            style={[styles.input, { backgroundColor: colors.background, borderColor: rateInvalid ? '#ef4444' : colors.border, color: colors.text }]}
            value={initialRate}
            onChangeText={setInitialRate}
            placeholder="e.g. 45"
            placeholderTextColor={colors.textTertiary}
            keyboardType="decimal-pad"
          />
          <Text style={{ color: isDark ? colors.textTertiary : colors.textSecondary, fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 6 }}>
            Effective from today. You can change it later in Water Costs.
          </Text>
        </>
      )}
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  sheetContent: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 24,
  },
  sheetHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 16,
    borderBottomWidth: 1,
    marginBottom: 16,
  },
  sheetTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
  },
  fieldLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    fontFamily: 'Urbanist-SemiBold', fontSize: 16,
  },
  typeRow: {
    flexDirection: 'row',
    gap: 12,
  },
  typeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
  },
  typeBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    borderRadius: 16,
  },
  submitBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
});
