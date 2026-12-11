// @ts-nocheck
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  Alert,
  ScrollView,
  Image,
  Modal,
  Pressable,
  Platform,
  KeyboardAvoidingView,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';
import IconButton from '@/components/ui/IconButton';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import * as ImagePicker from 'expo-image-picker';
import {
  ChevronLeft,
  Upload,
  Check,
  Loader2,
  X,
  Camera,
  Image as ImageIcon,
} from 'lucide-react-native';
import { useTheme } from '@/context';
import { useTenantGlass, type TenantGlass } from '@/components/tenant/tenantGlass';
import { Colors } from '@/constants/Colors';
import SafeBlurView from '@/components/ui/SafeBlurView';
import { LoadingState } from '@/components/ui/StateViews';
import {
  createMeetingRoomApi,
  updateMeetingRoomApi,
  uploadMeetingRoomPhoto,
  getMeetingRooms,
} from '@/services/meetingRoomService';

const CAPACITY_OPTIONS = [2, 4, 6, 8, 10, 12, 15, 20];

const AMENITY_OPTIONS = [
  'TV Screen',
  'Whiteboard',
  'Projector',
  'Video Conf',
  'Coffee Maker',
  'AC',
  'Fast WiFi',
];

export default function AddRoomScreen() {
  const { propertyId, roomId } = useGlobalSearchParams<{ propertyId: string; roomId?: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const g = useTenantGlass();
  const styles = useMemo(() => makeStyles(g), [g]);
  const insets = useSafeAreaInsets();
  const isEdit = Boolean(roomId);

  const [name, setName] = useState('');
  const [location, setLocation] = useState('');
  const [capacity, setCapacity] = useState<number | null>(null);
  const [size, setSize] = useState('');
  // Price per hour (web meeting_rooms.hourly_rate): drives the revenue report
  const [hourlyRate, setHourlyRate] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [amenities, setAmenities] = useState<string[]>([]);
  const [status, setStatus] = useState<'active' | 'inactive'>('active');
  const [loading, setLoading] = useState(false);
  const [isUploading, setIsUploading] = useState(false);
  const [showCapacityModal, setShowCapacityModal] = useState(false);
  const [isFetching, setIsFetching] = useState(isEdit);
  // Inline field errors (were blocking validation alerts)
  const [errors, setErrors] = useState<Record<string, string>>({});
  const savingRef = React.useRef(false);
  const clearError = (field: string) =>
    setErrors((prev) => (prev[field] ? { ...prev, [field]: '' } : prev));

  // Fetch room data for edit mode
  useEffect(() => {
    if (!isEdit || !roomId) return;
    const fetchRoom = async () => {
      try {
        const res = await getMeetingRooms(propertyId);
        const room = res.rooms?.find((r) => r.id === roomId);
        if (room) {
          setName(room.name);
          setLocation(room.location || '');
          setCapacity(room.capacity);
          setSize(room.size ? String(room.size) : '');
          setHourlyRate(room.hourly_rate !== null && room.hourly_rate !== undefined ? String(room.hourly_rate) : '');
          setPhotoUrl(room.photo_url || '');
          setAmenities(room.amenities || []);
          setStatus(room.status === 'inactive' ? 'inactive' : 'active');
        }
      } catch (err) {
        console.error('Error fetching room:', err);
      } finally {
        setIsFetching(false);
      }
    };
    fetchRoom();
  }, [isEdit, roomId, propertyId]);

  const toggleAmenity = (amenity: string) => {
    setAmenities((prev) =>
      prev.includes(amenity) ? prev.filter((a) => a !== amenity) : [...prev, amenity]
    );
  };

  const handlePickImage = async (source: 'camera' | 'library') => {
    if (source === 'camera') {
      const permission = await ImagePicker.requestCameraPermissionsAsync();
      if (!permission.granted) {
        toast.warning('Camera access needed', 'Allow camera access to take a room photo.');
        return;
      }
    } else if (Platform.OS === 'ios') {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        toast.warning('Photo access needed', 'Allow photo library access to pick a room photo.');
        return;
      }
    }

    const result =
      source === 'camera'
        ? await ImagePicker.launchCameraAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            allowsEditing: true,
            aspect: [16, 9],
            quality: 0.8,
          })
        : await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ImagePicker.MediaTypeOptions.Images,
            allowsEditing: true,
            aspect: [16, 9],
            quality: 0.8,
          });

    if (!result.canceled && result.assets[0]) {
      const uri = result.assets[0].uri;
      setIsUploading(true);
      try {
        const uploadRes = await uploadMeetingRoomPhoto(uri, propertyId as string);
        if (uploadRes.success && uploadRes.url) {
          setPhotoUrl(uploadRes.url);
          clearError('photo');
        } else {
          toast.fromError(uploadRes.error, "Couldn't upload the photo.");
        }
      } catch (err: any) {
        toast.fromError(err, "Couldn't upload the photo.");
      } finally {
        setIsUploading(false);
      }
    }
  };

  const showImageSourceOptions = () => {
    Alert.alert('Add Photo', 'Choose a source', [
      { text: 'Camera', onPress: () => handlePickImage('camera') },
      { text: 'Photo Library', onPress: () => handlePickImage('library') },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const validate = () => {
    const next: Record<string, string> = {};
    if (!name.trim()) next.name = 'Room name is required.';
    if (!location.trim()) next.location = 'Location is required.';
    if (!capacity || capacity <= 0) next.capacity = 'Please select a capacity.';
    if (!photoUrl && !isEdit) next.photo = 'Please upload a room photo.';
    if (hourlyRate.trim() && (!Number.isFinite(Number(hourlyRate)) || Number(hourlyRate) < 0)) {
      next.hourlyRate = 'Price per hour must be a number of 0 or more.';
    }
    setErrors(next);
    const ok = Object.keys(next).length === 0;
    if (!ok) haptics.warning();
    return ok;
  };

  const handleSubmit = async () => {
    if (savingRef.current) return;
    if (!validate()) return;

    savingRef.current = true;
    setLoading(true);
    try {
      const payload = {
        name: name.trim(),
        propertyId: propertyId as string,
        location: location.trim(),
        capacity: capacity!,
        size: size ? parseInt(size, 10) : undefined,
        photo_url: photoUrl || undefined,
        amenities,
        status,
        // Web: blank leaves a new room unpriced, and clears the price on edit
        hourly_rate: hourlyRate.trim() ? Number(hourlyRate) : isEdit ? null : undefined,
      };

      const res = isEdit
        ? await updateMeetingRoomApi(roomId!, payload)
        : await createMeetingRoomApi(payload);

      if (res.error) {
        throw new Error(res.error);
      }

      toast.success(isEdit ? 'Meeting room updated' : 'Meeting room created');
      router.back();
    } catch (err: any) {
      toast.fromError(err, "Couldn't save the room.");
    } finally {
      savingRef.current = false;
      setLoading(false);
    }
  };

  if (isFetching) {
    return (
      <View style={[styles.container, { backgroundColor: colors.background }]}>
        <LoadingState variant="detail" />
      </View>
    );
  }

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      {/* Header */}
      <SafeBlurView intensity={80} tint={g.blurTint} style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <View style={styles.headerTop}>
          <IconButton accessibilityLabel="Back" onPress={() => router.back()} style={[styles.backBtn, { width: 44, height: 44, borderRadius: 22 }]}>
            <ChevronLeft size={24} color={g.ink()} />
          </IconButton>
          <View style={styles.headerTitleWrap}>
            <Text style={styles.headerTitle}>{isEdit ? 'Edit Meeting Room' : 'Add Meeting Room'}</Text>
          </View>
          <View style={{ width: 44 }} />
        </View>
      </SafeBlurView>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 24 }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <SafeBlurView intensity={40} tint={g.blurTint} style={styles.formCard}>
          <LinearGradient
            colors={g.isDark ? ['rgba(255,255,255,0.06)', 'rgba(255,255,255,0.02)', 'rgba(0,0,0,0.15)'] : ['rgba(255,255,255,0.6)', 'rgba(255,255,255,0.3)', 'rgba(15,23,42,0.02)']}
            style={StyleSheet.absoluteFill}
          />

          {/* Photo Upload */}
          <View style={styles.formGroup}>
            <Text style={styles.label}>Room Photo {!isEdit && '*'}</Text>
            <TouchableOpacity
              style={[styles.photoUploadArea, !!errors.photo && styles.inputError]}
              onPress={showImageSourceOptions}
              activeOpacity={0.8}
              disabled={isUploading}
            >
              {photoUrl ? (
                <>
                  <ExpoImage source={{ uri: photoUrl }} style={styles.photoPreview} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                  <View style={styles.photoOverlay}>
                    <TouchableOpacity
                      style={styles.changePhotoBtn}
                      onPress={showImageSourceOptions}
                    >
                      <Upload size={16} color="#FFFFFF" />
                      <Text style={styles.changePhotoText}>Change Photo</Text>
                    </TouchableOpacity>
                  </View>
                </>
              ) : isUploading ? (
                <View style={styles.photoPlaceholder}>
                  <Loader2 size={28} color="#708F96" />
                  <Text style={styles.photoPlaceholderText}>Uploading...</Text>
                </View>
              ) : (
                <View style={styles.photoPlaceholder}>
                  <ImageIcon size={28} color="#64748B" />
                  <Text style={styles.photoPlaceholderText}>Tap to add photo</Text>
                  <Text style={styles.photoHint}>Camera or Gallery</Text>
                </View>
              )}
            </TouchableOpacity>
            {errors.photo ? <Text style={styles.fieldError}>{errors.photo}</Text> : null}
          </View>

          {/* Room Name */}
          <View style={styles.formGroup}>
            <Text style={styles.label}>Room Name *</Text>
            <TextInput
              style={[styles.input, !!errors.name && styles.inputError]}
              placeholder="e.g. Executive Boardroom"
              placeholderTextColor="#64748B"
              value={name}
              onChangeText={(t) => {
                setName(t);
                clearError('name');
              }}
            />
            {errors.name ? <Text style={styles.fieldError}>{errors.name}</Text> : null}
          </View>

          {/* Location */}
          <View style={styles.formGroup}>
            <Text style={styles.label}>Location *</Text>
            <TextInput
              style={[styles.input, !!errors.location && styles.inputError]}
              placeholder="e.g. 4th Floor, West Wing"
              placeholderTextColor="#64748B"
              value={location}
              onChangeText={(t) => {
                setLocation(t);
                clearError('location');
              }}
            />
            {errors.location ? <Text style={styles.fieldError}>{errors.location}</Text> : null}
          </View>

          {/* Capacity */}
          <View style={styles.formGroup}>
            <Text style={styles.label}>Capacity *</Text>
            <TouchableOpacity
              style={[styles.selectBox, !!errors.capacity && styles.inputError]}
              onPress={() => setShowCapacityModal(true)}
              activeOpacity={0.8}
            >
              <Text style={capacity ? styles.selectValue : styles.selectPlaceholder}>
                {capacity ? `${capacity} Seater` : 'Select capacity'}
              </Text>
              <ChevronLeft size={18} color="#64748B" style={{ transform: [{ rotate: '-90deg' }] }} />
            </TouchableOpacity>
            {errors.capacity ? <Text style={styles.fieldError}>{errors.capacity}</Text> : null}
          </View>

          {/* Size */}
          <View style={styles.formGroup}>
            <Text style={styles.label}>Size (sqft)</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. 250"
              placeholderTextColor="#64748B"
              keyboardType="number-pad"
              value={size}
              onChangeText={setSize}
            />
          </View>

          {/* Price per hour */}
          <View style={styles.formGroup}>
            <Text style={styles.label}>Price per hour (₹)</Text>
            <TextInput
              style={[styles.input, !!errors.hourlyRate && styles.inputError]}
              placeholder="e.g. 500 (optional)"
              placeholderTextColor="#64748B"
              keyboardType="decimal-pad"
              value={hourlyRate}
              onChangeText={(v) => {
                setHourlyRate(v);
                clearError('hourlyRate');
              }}
            />
            {errors.hourlyRate ? <Text style={styles.fieldError}>{errors.hourlyRate}</Text> : null}
          </View>

          {/* Amenities */}
          <View style={styles.formGroup}>
            <Text style={styles.label}>Amenities</Text>
            <View style={styles.amenityGrid}>
              {AMENITY_OPTIONS.map((amenity) => {
                const isSelected = amenities.includes(amenity);
                return (
                  <TouchableOpacity
                    key={amenity}
                    style={[
                      styles.amenityChip,
                      isSelected && styles.amenityChipSelected,
                    ]}
                    onPress={() => toggleAmenity(amenity)}
                    activeOpacity={0.7}
                  >
                    {isSelected && <Check size={12} color="#FFFFFF" style={{ marginRight: 4 }} />}
                    <Text
                      style={[
                        styles.amenityText,
                        isSelected && styles.amenityTextSelected,
                      ]}
                    >
                      {amenity}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </View>

          {/* Status (edit mode only) */}
          {isEdit && (
            <View style={styles.formGroup}>
              <Text style={styles.label}>Status</Text>
              <View style={styles.statusRow}>
                <TouchableOpacity
                  style={[
                    styles.statusBtn,
                    status === 'active' && styles.statusBtnActive,
                  ]}
                  onPress={() => setStatus('active')}
                  activeOpacity={0.8}
                >
                  <View style={[styles.statusDot, { backgroundColor: '#22C55E' }]} />
                  <Text style={[styles.statusText, status === 'active' && styles.statusTextActive]}>
                    Active
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.statusBtn,
                    status === 'inactive' && styles.statusBtnInactive,
                  ]}
                  onPress={() => setStatus('inactive')}
                  activeOpacity={0.8}
                >
                  <View style={[styles.statusDot, { backgroundColor: '#EF4444' }]} />
                  <Text style={[styles.statusText, status === 'inactive' && styles.statusTextInactive]}>
                    Inactive
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          )}

          {/* Submit */}
          <TouchableOpacity
            style={[styles.submitBtn, loading && { opacity: 0.7 }]}
            onPress={handleSubmit}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#FFFFFF" size="small" />
            ) : (
              <Text style={styles.submitBtnText}>
                {isEdit ? 'Update Room' : 'Create Room'}
              </Text>
            )}
          </TouchableOpacity>
        </SafeBlurView>
      </ScrollView>
      </KeyboardAvoidingView>

      {/* Capacity Modal */}
      <Modal
        visible={showCapacityModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowCapacityModal(false)}
      >
        <Pressable style={styles.modalOverlay} onPress={() => setShowCapacityModal(false)}>
          <SafeBlurView intensity={80} tint={g.blurTint} style={styles.modalContent}>
            <LinearGradient
              colors={g.isDark ? ['rgba(255,255,255,0.08)', 'rgba(0,0,0,0.2)'] : ['rgba(255,255,255,0.6)', 'rgba(15,23,42,0.02)']}
              style={StyleSheet.absoluteFill}
            />
            <Text style={styles.modalTitle}>Select Capacity</Text>
            {CAPACITY_OPTIONS.map((c) => (
              <TouchableOpacity
                key={c}
                style={[
                  styles.modalOption,
                  capacity === c && styles.modalOptionSelected,
                ]}
                onPress={() => {
                  setCapacity(c);
                  clearError('capacity');
                  setShowCapacityModal(false);
                }}
              >
                <Text
                  style={[
                    styles.modalOptionText,
                    capacity === c && styles.modalOptionTextSelected,
                  ]}
                >
                  {c} Seater
                </Text>
                {capacity === c && <Check size={18} color="#FFFFFF" />}
              </TouchableOpacity>
            ))}
            <TouchableOpacity
              style={styles.modalCloseBtn}
              onPress={() => setShowCapacityModal(false)}
            >
              <Text style={styles.modalCloseText}>Cancel</Text>
            </TouchableOpacity>
          </SafeBlurView>
        </Pressable>
      </Modal>
    </View>
  );
}

const makeStyles = (g: TenantGlass) => StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 16,
    borderBottomWidth: 1.5,
    borderBottomColor: g.line(0.12),
    zIndex: 10,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: g.glass(0.08),
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: g.line(0.15),
  },
  headerTitleWrap: {
    alignItems: 'center',
    flex: 1,
  },
  headerTitle: {
    fontSize: 20,
    fontFamily: 'Poppins-SemiBold',
    color: g.ink(),
    letterSpacing: -0.5,
  },
  content: {
    padding: 16,
    flexGrow: 1,
  },
  formCard: {
    borderRadius: 20,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: g.line(0.1),
    padding: 20,
    backgroundColor: g.pick('rgba(15,23,42,0.4)', 'rgba(255,255,255,0.92)'),
    ...g.shadow,
  },
  formGroup: {
    marginBottom: 20,
  },
  inputError: {
    borderColor: g.pick('#F87171', '#DC2626'),
  },
  fieldError: {
    marginTop: 6,
    fontSize: 12,
    fontFamily: 'Urbanist-SemiBold',
    color: g.pick('#F87171', '#B91C1C'),
  },
  label: {
    fontSize: 13,
    fontFamily: 'Urbanist-SemiBold',
    color: g.pick('#94A3B8', '#475569'),
    marginBottom: 8,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  input: {
    backgroundColor: g.recess(0.2),
    borderWidth: 1,
    borderColor: g.line(0.1),
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    color: g.ink(),
    fontSize: 16,
    fontFamily: 'Urbanist-Medium',
  },
  photoUploadArea: {
    width: '100%',
    height: 180,
    borderRadius: 16,
    overflow: 'hidden',
    backgroundColor: g.recess(0.2),
    borderWidth: 1,
    borderColor: g.line(0.1),
    borderStyle: 'dashed',
  },
  photoPreview: {
    width: '100%',
    height: '100%',
    resizeMode: 'cover',
  },
  photoOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  changePhotoBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(255,255,255,0.15)',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    backdropFilter: 'blur(10px)',
  },
  changePhotoText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-SemiBold',
    fontSize: 14,
  },
  photoPlaceholder: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  photoPlaceholderText: {
    color: '#64748B',
    fontFamily: 'Urbanist-SemiBold',
    fontSize: 14,
  },
  photoHint: {
    color: '#475569',
    fontFamily: 'Urbanist-Medium',
    fontSize: 12,
  },
  selectBox: {
    backgroundColor: g.recess(0.2),
    borderWidth: 1,
    borderColor: g.line(0.1),
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  selectValue: {
    color: g.ink(),
    fontSize: 16,
    fontFamily: 'Urbanist-Medium',
  },
  selectPlaceholder: {
    color: '#64748B',
    fontSize: 16,
    fontFamily: 'Urbanist-Medium',
  },
  amenityGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  amenityChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: g.glass(0.05),
    borderWidth: 1,
    borderColor: g.line(0.1),
  },
  amenityChipSelected: {
    backgroundColor: '#4F6E75',
    borderColor: '#4F6E75',
  },
  amenityText: {
    fontSize: 13,
    fontFamily: 'Urbanist-SemiBold',
    color: g.pick('#94A3B8', '#475569'),
  },
  amenityTextSelected: {
    color: '#FFFFFF',
  },
  statusRow: {
    flexDirection: 'row',
    gap: 12,
  },
  statusBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: g.recess(0.2),
    borderWidth: 1,
    borderColor: g.line(0.1),
  },
  statusBtnActive: {
    backgroundColor: 'rgba(34,197,94,0.15)',
    borderColor: 'rgba(34,197,94,0.4)',
  },
  statusBtnInactive: {
    backgroundColor: 'rgba(239,68,68,0.15)',
    borderColor: 'rgba(239,68,68,0.4)',
  },
  statusDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  statusText: {
    fontSize: 14,
    fontFamily: 'Urbanist-SemiBold',
    color: g.pick('#94A3B8', '#475569'),
  },
  statusTextActive: {
    color: g.pick('#22C55E', '#15803D'),
  },
  statusTextInactive: {
    color: g.pick('#EF4444', '#B91C1C'),
  },
  submitBtn: {
    backgroundColor: '#4F6E75',
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 10,
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontFamily: 'Poppins-SemiBold',
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: g.overlay(0.6),
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: g.pick(undefined, 'rgba(255,255,255,0.97)'),
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 40,
    overflow: 'hidden',
    borderTopWidth: 1,
    borderTopColor: g.line(0.1),
  },
  modalTitle: {
    fontSize: 18,
    fontFamily: 'Poppins-SemiBold',
    color: g.ink(),
    marginBottom: 16,
    textAlign: 'center',
  },
  modalOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 12,
    marginBottom: 8,
    backgroundColor: g.glass(0.05),
  },
  modalOptionSelected: {
    backgroundColor: '#4F6E75',
  },
  modalOptionText: {
    fontSize: 16,
    fontFamily: 'Urbanist-SemiBold',
    color: g.ink(),
  },
  modalOptionTextSelected: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-Bold',
  },
  modalCloseBtn: {
    marginTop: 8,
    paddingVertical: 14,
    alignItems: 'center',
    borderRadius: 12,
    backgroundColor: g.glass(0.08),
  },
  modalCloseText: {
    fontSize: 14,
    fontFamily: 'Urbanist-SemiBold',
    color: g.pick('#94A3B8', '#475569'),
  },
});
