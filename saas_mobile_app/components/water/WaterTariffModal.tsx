import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  Modal,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { ChevronDown, Trash2 } from 'lucide-react-native';
import { Alert } from 'react-native';
import IconButton from '@/components/ui/IconButton';
import AppToast from '@/components/ui/AppToast';
import { toast } from '@/lib/toast';
import { Colors } from '@/constants/Colors';
import { WaterSource, istToday, toDateStr } from '@/services/waterService';
import { CustomDatePicker } from '@/components/shared/CustomDatePicker';

interface WaterTariffModalProps {
  visible: boolean;
  onClose: () => void;
  propertyId: string;
  sources: WaterSource[];
  onSave: (payload: { source_id: string; rate_per_unit: number; effective_from: string; property_id: string }) => Promise<void>;
  /** Delete one tariff (web WaterTariffModal handleDeleteTariff). */
  onDelete?: (tariffId: string) => Promise<void>;
  colors: typeof Colors.light;
  isDark?: boolean;
}

export function WaterTariffModal({ visible, onClose, propertyId, sources, onSave, onDelete, colors, isDark }: WaterTariffModalProps) {
  const [selectedSourceId, setSelectedSourceId] = useState('');
  const [rate, setRate] = useState('');
  const [effectiveFrom, setEffectiveFrom] = useState(istToday());
  const [showSourcePicker, setShowSourcePicker] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [deletingTariffId, setDeletingTariffId] = useState<string | null>(null);

  // Reset the form when the sheet opens; keep the chosen source across refetches
  // (a save or delete refreshes `sources`).
  useEffect(() => {
    if (visible) {
      setRate('');
      setEffectiveFrom(istToday());
    }
  }, [visible]);

  useEffect(() => {
    if (visible && (!selectedSourceId || !sources.some(s => s.id === selectedSourceId))) {
      setSelectedSourceId(sources[0]?.id || '');
    }
  }, [visible, sources, selectedSourceId]);

  const handleSave = async () => {
    if (!selectedSourceId || !rate || submittingRef.current) return;
    submittingRef.current = true;
    setIsSubmitting(true);
    try {
      await onSave({
        source_id: selectedSourceId,
        rate_per_unit: parseFloat(rate),
        effective_from: effectiveFrom,
        property_id: propertyId,
      });
      // Web keeps the sheet open so the new rate shows up in the price history.
      setRate('');
      toast.success('New rate saved');
    } catch (e: any) {
      toast.fromError(e, "Couldn't save the rate.");
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleDelete = (tariffId: string) => {
    if (!onDelete) return;
    Alert.alert('Delete Pricing?', 'Are you sure you want to delete this pricing?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          setDeletingTariffId(tariffId);
          try {
            await onDelete(tariffId);
          } catch (e: any) {
            toast.fromError(e, "Couldn't delete the rate.");
          } finally {
            setDeletingTariffId(null);
          }
        },
      },
    ]);
  };

  const selectedSource = sources.find(s => s.id === selectedSourceId);

  // Price history, newest first (web sorts by effective_from desc).
  const sortedTariffs = (selectedSource?.water_tariffs ?? []).slice().sort((a, b) =>
    toDateStr(b.effective_from).localeCompare(toDateStr(a.effective_from))
  );
  // ACTIVE = the rate that prices a reading logged today: the newest one already in
  // effect. (Web badges the newest row even when it starts in the future; such a row
  // is shown as UPCOMING here instead.)
  const today = istToday();
  const activeTariffId = sortedTariffs.find(t => toDateStr(t.effective_from) <= today)?.id;
  const fmtDate = (d: string) => {
    const [y, m, day] = toDateStr(d).split('-');
    return `${day}/${m}/${y}`;
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.modalOverlay}>
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={{ flex: 1, justifyContent: "flex-end" }}
        >
          <View style={[styles.sheetContent, { backgroundColor: colors.card }]}>
            <View style={[styles.sheetHeaderRow, { borderBottomColor: colors.border }]}>
              <Text style={[styles.sheetTitle, { color: colors.text }]}>Water Costs (Tariff)</Text>
              <IconButton accessibilityLabel="Close" onPress={onClose} color={colors.textSecondary} style={{ marginRight: -10 }} />
            </View>

            <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 40 }}>
              <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Source</Text>
              <TouchableOpacity
                style={[styles.picker, { backgroundColor: colors.background, borderColor: colors.border }]}
                onPress={() => setShowSourcePicker(!showSourcePicker)}
              >
                <Text style={[styles.pickerText, { color: colors.text }]} numberOfLines={1}>
                  {selectedSource?.name || 'Select Source'}
                </Text>
                <ChevronDown size={16} color={colors.textSecondary} />
              </TouchableOpacity>

              {showSourcePicker && (
                <View style={[styles.pickerDropdown, { backgroundColor: colors.background, borderColor: colors.border }]}>
                  {sources.map((s) => (
                    <TouchableOpacity
                      key={s.id}
                      style={[styles.pickerOption, selectedSourceId === s.id && { backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : 'rgba(0,0,0,0.05)' }]}
                      onPress={() => {
                        setSelectedSourceId(s.id);
                        setShowSourcePicker(false);
                      }}
                    >
                      <Text style={[styles.pickerOptionText, { color: colors.text }]}>{s.name}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {selectedSource && (
                <View style={{ marginTop: 16 }}>
                  <Text style={[styles.fieldLabel, { color: colors.textSecondary }]}>Price History</Text>
                  {sortedTariffs.length === 0 ? (
                    <Text style={[styles.emptyHistory, { color: isDark ? colors.textTertiary : colors.textSecondary }]}>No pricing configured.</Text>
                  ) : (
                    <View style={[styles.historyBox, { borderColor: colors.border }]}>
                      {sortedTariffs.map((t, i) => {
                        const isActive = t.id === activeTariffId;
                        const isUpcoming = toDateStr(t.effective_from) > today;
                        return (
                          <View
                            key={t.id}
                            style={[
                              styles.historyRow,
                              { backgroundColor: i % 2 === 0 ? colors.background : colors.card },
                              i !== sortedTariffs.length - 1 && { borderBottomWidth: 1, borderBottomColor: colors.border },
                            ]}
                          >
                            <View style={{ flex: 1 }}>
                              <Text style={[styles.historyRate, { color: colors.text }]}>₹{t.rate_per_unit} / unit</Text>
                              <View style={styles.historyMeta}>
                                <Text style={[styles.historyDate, { color: colors.textSecondary }]}>From {fmtDate(t.effective_from)}</Text>
                                {isActive && (
                                  <View style={[styles.badge, { backgroundColor: '#d1fae5' }]}>
                                    <Text style={[styles.badgeText, { color: '#047857' }]}>ACTIVE</Text>
                                  </View>
                                )}
                                {isUpcoming && (
                                  <View style={[styles.badge, { backgroundColor: '#e0f2fe' }]}>
                                    <Text style={[styles.badgeText, { color: '#0369a1' }]}>UPCOMING</Text>
                                  </View>
                                )}
                              </View>
                            </View>
                            {onDelete && (
                              <TouchableOpacity
                                onPress={() => handleDelete(t.id)}
                                disabled={deletingTariffId === t.id}
                                style={styles.deleteBtn}
                                accessibilityLabel="Delete pricing"
                              >
                                {deletingTariffId === t.id ? (
                                  <ActivityIndicator size="small" color="#ef4444" />
                                ) : (
                                  <Trash2 size={16} color="#ef4444" />
                                )}
                              </TouchableOpacity>
                            )}
                          </View>
                        );
                      })}
                    </View>
                  )}
                </View>
              )}

              <Text style={[styles.fieldLabel, { color: colors.textSecondary, marginTop: 16 }]}>New Rate per Unit (₹)</Text>
              <TextInput
                style={[styles.input, { backgroundColor: colors.background, borderColor: colors.border, color: colors.text }]}
                value={rate}
                onChangeText={setRate}
                placeholder="e.g. 45"
                placeholderTextColor={colors.textTertiary}
                keyboardType="decimal-pad"
              />

              <Text style={[styles.fieldLabel, { color: colors.textSecondary, marginTop: 16 }]}>Effective From</Text>
              <TouchableOpacity
                style={[styles.picker, { backgroundColor: colors.background, borderColor: colors.border }]}
                onPress={() => setShowDatePicker(true)}
              >
                <Text style={[styles.pickerText, { color: colors.text }]}>
                  {new Date(effectiveFrom + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
                </Text>
                <ChevronDown size={16} color={colors.textSecondary} />
              </TouchableOpacity>

              <CustomDatePicker
                visible={showDatePicker}
                selectedDate={effectiveFrom}
                onSelect={(date) => {
                  setEffectiveFrom(date);
                  setShowDatePicker(false);
                }}
                onClose={() => setShowDatePicker(false)}
                colors={colors}
              />

              <TouchableOpacity
                style={[styles.submitBtn, { backgroundColor: selectedSourceId && rate ? '#0EA5E9' : colors.border }]}
                disabled={!selectedSourceId || !rate || isSubmitting}
                onPress={handleSave}
              >
                {isSubmitting ? <ActivityIndicator color="#fff" size="small" /> : (
                  <Text style={[styles.submitBtnText, { color: '#fff' }]}>Apply New Rate</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
      {Platform.OS === 'android' && <AppToast />}
    </Modal>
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
  picker: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 14,
    borderRadius: 12,
    borderWidth: 1,
  },
  pickerText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 15,
    flex: 1,
  },
  pickerDropdown: {
    borderRadius: 12,
    borderWidth: 1,
    marginTop: 4,
    overflow: 'hidden',
  },
  pickerOption: {
    padding: 12,
    paddingHorizontal: 16,
  },
  pickerOptionText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  submitBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
    borderRadius: 16,
    marginTop: 24,
  },
  emptyHistory: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    fontStyle: 'italic',
  },
  historyBox: {
    borderWidth: 1,
    borderRadius: 12,
    overflow: 'hidden',
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
  },
  historyRate: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  historyMeta: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 2,
  },
  historyDate: {
    fontFamily: 'Urbanist-Medium', fontSize: 12,
  },
  badge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  badgeText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
  },
  deleteBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: 'rgba(239,68,68,0.1)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  submitBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
});
