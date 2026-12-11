import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Alert,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useQueryClient } from '@tanstack/react-query';
import { useTheme } from '@/context';
import { haptics } from '@/lib/haptics';
import { useAuth } from '@/hooks/useAuth';
import { toast } from '@/lib/toast';
import {
  assetService,
  assetCaps,
  STATUS_META,
  ASSET_STATUSES,
  type AssetStatus,
  type LoggableAssetEventType,
} from '@/services/assetService';

/**
 * Event types — the values web's POST /api/assets/[id]/events accepts and the
 * asset_events CHECK constraint allows (the old 'repair' / 'audit' types were
 * rejected by the DB). A cost is manager-only (web). A status change updates
 * the asset itself through PATCH /api/assets/[id] (manager-only, as on web),
 * which also writes the 'status_change' event.
 */
type EventType = Exclude<LoggableAssetEventType, 'status_change'> | 'status';

const EVENT_TYPES: Array<{ key: EventType; label: string; icon: keyof typeof Ionicons.glyphMap; managerOnly?: boolean }> = [
  { key: 'note', label: 'Work / Observation Note', icon: 'document-text-outline' },
  { key: 'cost', label: 'Maintenance Cost', icon: 'cash-outline', managerOnly: true },
  { key: 'amc', label: 'AMC Update', icon: 'shield-checkmark-outline' },
  { key: 'warranty', label: 'Warranty Update', icon: 'ribbon-outline' },
  { key: 'status', label: 'Change Status', icon: 'sync-outline', managerOnly: true },
];

const STATUS_OPTIONS = ASSET_STATUSES.map((key) => ({ key, label: STATUS_META[key].label }));

export default function LogAssetWorkScreen() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useLocalSearchParams<{
    propertyId: string;
    assetId: string;
    assetCode?: string;
    assetName?: string;
  }>();

  const propertyId = params.propertyId as string;
  const assetId = params.assetId as string;
  const assetCode = params.assetCode || 'Asset';
  const assetName = params.assetName || '';

  const { membership } = useAuth();
  const { canManage } = assetCaps(membership);
  const eventTypes = EVENT_TYPES.filter((t) => canManage || !t.managerOnly);

  const [eventType, setEventType] = useState<EventType>('note');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [newStatus, setNewStatus] = useState<AssetStatus>('under_repair');
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const pickImage = async (fromCamera: boolean) => {
    try {
      const perm = fromCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();

      if (!perm.granted) {
        Alert.alert(
          'Permission Required',
          `Please grant ${fromCamera ? 'camera' : 'photos'} access to attach equipment photos.`
        );
        return;
      }

      haptics.tap();
      const result = fromCamera
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ['images'],
            quality: 0.8,
            allowsEditing: false,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: 0.8,
            allowsEditing: false,
          });

      if (!result.canceled && result.assets && result.assets.length > 0) {
        setPhotoUri(result.assets[0].uri);
        haptics.tap();
      }
    } catch (err) {
      Alert.alert('Error', 'Could not open camera or gallery');
    }
  };

  const handleSave = async () => {
    if (submitting) return;
    if (eventType !== 'status' && !title.trim()) {
      Alert.alert('Missing Title', 'Please enter a summary title for this event.');
      return;
    }

    const numAmount = parseFloat(amount.trim());
    if (eventType === 'cost' && (isNaN(numAmount) || numAmount <= 0)) {
      Alert.alert('Invalid Amount', 'Please enter the maintenance cost in Rupees.');
      return;
    }

    try {
      setSubmitting(true);
      haptics.tap();

      if (eventType === 'status') {
        // web: status is an asset field; PATCH logs "Status changed to …" on the timeline
        await assetService.update(assetId, { status: newStatus });
      } else {
        // Upload the photo first; the event stores the public URL (not the phone's file path).
        const photoUrl = photoUri ? await assetService.uploadEventPhoto(String(assetId), photoUri) : null;
        const res = await assetService.logEvent(assetId, {
          event_type: eventType,
          title: title.trim(),
          description: description.trim() || undefined,
          amount: eventType === 'cost' ? numAmount : undefined,
          cost_head: eventType === 'cost' ? 'rnm' : undefined,
          photo_urls: photoUrl ? [photoUrl] : undefined,
        });
        if (eventType === 'cost' && res.budget_synced === false && res.budget_sync_error) {
          toast.warning('Cost saved', `Not deducted from the R&M budget: ${res.budget_sync_error}`);
        }
      }

      await queryClient.invalidateQueries({ queryKey: ['assets'] });
      haptics.success();

      Alert.alert('Event Logged', `Work record added to ${assetCode}.`, [
        {
          text: 'Done',
          onPress: () => router.back(),
        },
      ]);
    } catch (err) {
      toast.fromError(err, 'Could not log event');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView
      style={[styles.safeArea, { backgroundColor: colors.background }]}
      edges={['top', 'bottom', 'left', 'right']}
    >
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={[
            styles.iconBtn,
            { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)' },
          ]}
        >
          <Ionicons name="close" size={20} color={colors.textPrimary} />
        </TouchableOpacity>
        <View style={styles.headerTitleWrap}>
          <Text style={[styles.headerTitle, { color: colors.textPrimary }]}>Log Asset Work</Text>
          <Text style={[styles.headerSub, { color: colors.textSecondary }]}>
            {assetCode} • {assetName}
          </Text>
        </View>
        <View style={{ width: 36 }} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
        {/* Event Type Selector */}
        <View style={styles.typeSelectorWrap}>
          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>EVENT TYPE</Text>
          <View style={styles.typeGrid}>
            {eventTypes.map((t) => {
              const active = eventType === t.key;
              return (
                <TouchableOpacity
                  key={t.key}
                  onPress={() => {
                    haptics.select();
                    setEventType(t.key);
                    if (!title) {
                      if (t.key === 'cost') setTitle('Cost logged');
                      else if (t.key === 'amc') setTitle('AMC updated');
                      else if (t.key === 'warranty') setTitle('Warranty updated');
                    }
                  }}
                  style={[
                    styles.typeBtn,
                    active
                      ? { backgroundColor: colors.primary, borderColor: colors.primary }
                      : {
                          backgroundColor: isDark ? colors.surface : '#FFFFFF',
                          borderColor: isDark ? colors.border : '#E5E7EB',
                        },
                  ]}
                >
                  <Ionicons
                    name={t.icon}
                    size={16}
                    color={active ? '#FFFFFF' : colors.textPrimary}
                  />
                  <Text
                    style={[
                      styles.typeBtnText,
                      { color: active ? '#FFFFFF' : colors.textPrimary },
                    ]}
                  >
                    {t.label}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Status Option (if status_change) */}
        {eventType === 'status' && (
          <View
            style={[
              styles.formCard,
              {
                backgroundColor: isDark ? colors.surface : '#FFFFFF',
                borderColor: isDark ? colors.border : '#E5E7EB',
              },
            ]}
          >
            <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>NEW STATUS</Text>
            <View style={styles.statusOptionsWrap}>
              {STATUS_OPTIONS.map((st) => {
                const isSelected = newStatus === st.key;
                return (
                  <TouchableOpacity
                    key={st.key}
                    onPress={() => {
                      haptics.select();
                      setNewStatus(st.key);
                    }}
                    style={[
                      styles.statusSelectRow,
                      { borderColor: isDark ? colors.border : '#E5E7EB' },
                    ]}
                  >
                    <Ionicons
                      name={isSelected ? 'radio-button-on' : 'radio-button-off'}
                      size={18}
                      color={isSelected ? colors.primary : colors.textSecondary}
                    />
                    <Text style={[styles.statusOptionLabel, { color: colors.textPrimary }]}>
                      {st.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>
        )}

        {eventType !== 'status' && (
          <>
        {/* Event Details Form */}
        <View
          style={[
            styles.formCard,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
            },
          ]}
        >
          <View style={styles.inputGroup}>
            <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
              Title <Text style={{ color: '#EF4444' }}>*</Text>
            </Text>
            <TextInput
              placeholder="e.g. Filter cleaning, oil change, compressor repair"
              placeholderTextColor={colors.textSecondary}
              value={title}
              onChangeText={setTitle}
              style={[
                styles.input,
                {
                  color: colors.textPrimary,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                  borderColor: isDark ? colors.border : '#E5E7EB',
                },
              ]}
            />
          </View>

          {eventType === 'cost' && (
            <View style={styles.inputGroup}>
              <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
                Amount Spent (₹) <Text style={{ color: '#EF4444' }}>*</Text>
              </Text>
              <TextInput
                placeholder="e.g. 4500"
                placeholderTextColor={colors.textSecondary}
                value={amount}
                onChangeText={setAmount}
                keyboardType="numeric"
                style={[
                  styles.input,
                  {
                    color: colors.textPrimary,
                    backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                    borderColor: isDark ? colors.border : '#E5E7EB',
                  },
                ]}
              />
            </View>
          )}

          <View style={styles.inputGroup}>
            <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
              Notes / Technical Findings
            </Text>
            <TextInput
              placeholder="Describe work performed, parts replaced, or readings observed..."
              placeholderTextColor={colors.textSecondary}
              value={description}
              onChangeText={setDescription}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
              style={[
                styles.textArea,
                {
                  color: colors.textPrimary,
                  backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : '#F9FAFB',
                  borderColor: isDark ? colors.border : '#E5E7EB',
                },
              ]}
            />
          </View>
        </View>

        {/* Photo Capture */}
        <View
          style={[
            styles.formCard,
            {
              backgroundColor: isDark ? colors.surface : '#FFFFFF',
              borderColor: isDark ? colors.border : '#E5E7EB',
            },
          ]}
        >
          <Text style={[styles.inputLabel, { color: colors.textSecondary }]}>
            ON-SITE PHOTO EVIDENCE
          </Text>

          {photoUri ? (
            <View style={styles.previewContainer}>
              <Image resizeMethod="resize" source={{ uri: photoUri }} style={styles.previewImage} />
              <TouchableOpacity
                onPress={() => setPhotoUri(null)}
                style={styles.removePhotoBtn}
              >
                <Ionicons name="trash-outline" size={16} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.photoActionsRow}>
              <TouchableOpacity
                onPress={() => pickImage(true)}
                style={[
                  styles.captureBtn,
                  { borderColor: isDark ? colors.border : '#E5E7EB' },
                ]}
              >
                <Ionicons name="camera" size={22} color={colors.primary} />
                <Text style={[styles.captureBtnText, { color: colors.textPrimary }]}>
                  Take Photo
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                onPress={() => pickImage(false)}
                style={[
                  styles.captureBtn,
                  { borderColor: isDark ? colors.border : '#E5E7EB' },
                ]}
              >
                <Ionicons name="images" size={22} color={colors.primary} />
                <Text style={[styles.captureBtnText, { color: colors.textPrimary }]}>
                  Choose Photo
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

          </>
        )}

        {/* Submit Button */}
        <TouchableOpacity
          onPress={handleSave}
          disabled={submitting}
          style={[styles.saveBtn, { backgroundColor: colors.primary }]}
        >
          {submitting ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <Ionicons name="checkmark-done" size={18} color="#FFFFFF" />
              <Text style={styles.saveBtnText}>Save Record</Text>
            </>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleWrap: {
    flex: 1,
    marginHorizontal: 12,
  },
  headerTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 17,
  },
  headerSub: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    marginTop: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 40,
    gap: 14,
  },
  typeSelectorWrap: {
    gap: 8,
  },
  typeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  typeBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 6,
  },
  typeBtnText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
  formCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 16,
    gap: 12,
  },
  inputGroup: {
    gap: 6,
  },
  inputLabel: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
    letterSpacing: 0.5,
  },
  input: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
  },
  textArea: {
    borderWidth: 1,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    minHeight: 80,
  },
  statusOptionsWrap: {
    gap: 8,
  },
  statusSelectRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  statusOptionLabel: {
    fontFamily: 'Urbanist-Medium', fontSize: 14,
  },
  photoActionsRow: {
    flexDirection: 'row',
    gap: 12,
  },
  captureBtn: {
    flex: 1,
    borderWidth: 1,
    borderRadius: 10,
    borderStyle: 'dashed',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 18,
    gap: 6,
  },
  captureBtnText: {
    fontFamily: 'Urbanist-Medium', fontSize: 13,
  },
  previewContainer: {
    position: 'relative',
    borderRadius: 10,
    overflow: 'hidden',
  },
  previewImage: {
    width: '100%',
    height: 180,
    borderRadius: 10,
  },
  removePhotoBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: 'rgba(239, 68, 68, 0.85)',
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  saveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 12,
    gap: 8,
    marginTop: 4,
  },
  saveBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
    color: '#FFFFFF',
  },
});
