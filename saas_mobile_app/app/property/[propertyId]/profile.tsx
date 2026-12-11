// @ts-nocheck
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  StatusBar,
  TextInput,
  Modal,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import AppSheet from '@/components/ui/AppSheet';
import IconButton from '@/components/ui/IconButton';
import Skeleton from '@/components/ui/Skeleton';
import { toast } from '@/lib/toast';
import { Image as ExpoImage } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import { requestCameraPermissionWithSettings, requestMediaLibraryPermissionWithSettings } from '@/utils/permissions';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { queryKeys } from '@/utils/queryKeys';
import { useQueryClient } from '@tanstack/react-query';
import { Colors } from '@/constants/Colors';
import { apiFetch } from '@/utils/api/mobileApi';
import { readFileAsArrayBuffer, compressImage } from '@/utils/mediaUtils';

import { LinearGradient } from 'expo-linear-gradient';
import SafeBlurView from '@/components/ui/SafeBlurView';
import {
  ArrowLeft,
  Camera,
  Save,
  X,
  Mail,
  Phone,
  Shield,
  Building2,
  Image as ImageIcon,
  UserCheck,
  Layers,
} from 'lucide-react-native';
import { updateMyProfile, isTenantAccount, type MyProfile } from '@/services/settingsService';
import * as ImagePicker from 'expo-image-picker';
import { BottomSheetModal, BottomSheetBackdrop } from '@gorhom/bottom-sheet';
import { createClient } from '@/utils/supabase/client';

// ─── Types ───────────────────────────────────────────────────────────────────
type UserProfile = MyProfile & { role?: string };

export default function ProfileScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const { user, membership } = useAuth();
  const colors = Colors[theme];
  const isDark = theme === 'dark';
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();

  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  // Photo upload busy state: blocks a second pick/upload while one is in flight.
  const [isUploadingPhoto, setIsUploadingPhoto] = useState(false);
  const uploadingRef = useRef(false);
  const [showFullPhoto, setShowFullPhoto] = useState(false);
  const [showPhotoMenu, setShowPhotoMenu] = useState(false);

  // Edit form state — only full_name and phone are editable
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  // Web SettingsView: employee code + designation (employees only), shop name (vendors only)
  const [editECode, setEditECode] = useState('');
  const [editDesignation, setEditDesignation] = useState('');
  const [editShopName, setEditShopName] = useState('');

  // ─── Fetch profile ─────────────────────────────────────────────────────────
  const fetchProfile = useCallback(async () => {
    if (!user) return null;
    try {
      const response = await apiFetch<any>(`/api/users/${user.id}`);
      if (response.success && response.data) return response.data;
      if (response.id || response.full_name) return response;
      return null;
    } catch (error: any) {
      if (error?.message?.includes('404')) {
        // Fallback to basic auth info if user not in public.users yet
        return {
          id: user.id,
          full_name: user.email?.split('@')[0] || 'User',
          email: user.email || '',
        };
      }
      console.error('Error fetching profile:', error);
      return null;
    }
  }, [user]);

  const { data: profile, isLoading, isFetching, refetch } = useServerQuery<UserProfile | null>(
    queryKeys.user.profile(user?.id ?? 'none'),
    fetchProfile,
    { staleTime: 1000 * 60 * 5 }
  );

  // Pull-to-refresh spinner is driven by the gesture, not by isFetching:
  // bound to isFetching, every background revalidation looked like a full reload.
  const { refreshing: pullRefreshing, onRefresh: onPullRefresh } = usePullToRefresh(refetch);

  useEffect(() => {
    if (profile) {
      setEditName(profile.full_name || '');
      setEditPhone(profile.phone || '');
      setEditECode(profile.employee_code || user?.user_metadata?.employee_code || '');
      setEditDesignation(profile.designation || '');
      setEditShopName(profile.vendor?.shop_name || '');
    }
  }, [profile]);

  // Same rule as web isTenantAccount: tenants do not see employee fields or reporting manager
  const isTenant = React.useMemo(() => {
    const roles = [
      ...(profile?.organization_memberships || []).map((m) => m.role),
      ...(profile?.property_memberships || []).map((m) => m.role),
    ].filter(Boolean);
    const currentRole = membership?.properties?.find((p) => p.id === propertyId)?.role;
    return isTenantAccount(roles, currentRole, user?.user_metadata?.role);
  }, [profile, membership, propertyId, user]);

  const onRefresh = useCallback(() => {
    refetch();
  }, [refetch]);

  // ─── Save profile ──────────────────────────────────────────────────────────
  const handleSave = async () => {
    if (!profile || savingRef.current) return;
    if (!editName.trim()) {
      toast.warning('Full name is required');
      return;
    }
    savingRef.current = true;
    setIsSaving(true);
    try {
      await updateMyProfile(profile.id, {
        full_name: editName.trim(),
        phone: editPhone.trim() || null,
        ...(!isTenant ? { employee_code: editECode.trim().toUpperCase(), designation: editDesignation.trim() } : {}),
        ...(profile.vendor ? { shop_name: editShopName } : {}),
      });

      // Update auth context so name updates globally
      const supabase = createClient();
      await supabase.auth.updateUser({
        data: { full_name: editName.trim() }
      });

      queryClient.invalidateQueries({ queryKey: queryKeys.property.settings(propertyId) });
      queryClient.invalidateQueries({ queryKey: queryKeys.user.profile(profile.id) });

      toast.success('Profile updated');
      refetch();
    } catch (error) {
      console.error('Error saving profile:', error);
      toast.fromError(error, "Couldn't update your profile.");
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  // ─── Photo upload ──────────────────────────────────────────────────────────
  const handlePhotoCapture = async () => {
    if (uploadingRef.current) return;
    const isGranted = await requestCameraPermissionWithSettings();
    if (!isGranted) return;

    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.7,
      allowsEditing: true,
      aspect: [1, 1],
    });

    if (!result.canceled && result.assets[0]) {
      const fileUri = result.assets[0].uri;
      await uploadPhoto(fileUri);
    }
    setShowPhotoMenu(false);
  };

  const handlePhotoPick = async () => {
    if (uploadingRef.current) return;
    const isGranted = await requestMediaLibraryPermissionWithSettings();
    if (!isGranted) return;

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.7,
      allowsEditing: true,
      aspect: [1, 1],
    });

    if (!result.canceled && result.assets[0]) {
      await uploadPhoto(result.assets[0].uri);
    }
    setShowPhotoMenu(false);
  };

  const uploadPhoto = async (uri: string) => {
    if (uploadingRef.current) return;
    uploadingRef.current = true;
    setIsUploadingPhoto(true);
    try {
      if (!user?.id || !profile) {
        toast.error('Please sign in again to change your photo.');
        return;
      }

      const compressedUri = await compressImage(uri);
      const formData = new FormData();
      formData.append('file', {
        uri: compressedUri,
        name: 'photo.jpg',
        type: 'image/jpeg',
      } as any);

      // Upload via server API
      const response = await apiFetch(`/api/users/${profile.id}/photo`, {
        method: 'POST',
        body: formData as any,
      });

      if (!response.success) throw new Error(response.error);

      // Update auth context so avatar updates globally
      if (response.data?.url) {
        const supabase = createClient();
        await supabase.auth.updateUser({
          data: { avatar_url: response.data.url, user_photo_url: response.data.url }
        });
      }

      queryClient.invalidateQueries({ queryKey: queryKeys.property.settings(propertyId) });
      await refetch();
      toast.success('Photo updated');
    } catch (error) {
      console.error('Error uploading photo:', error);
      toast.fromError(error, "Couldn't upload the photo.");
    } finally {
      uploadingRef.current = false;
      setIsUploadingPhoto(false);
    }
  };

  // ─── Helpers ───────────────────────────────────────────────────────────────
  const getRoleDisplay = () => {
    if (!membership || !propertyId) return 'Member';
    const prop = membership.properties.find((p) => p.id === propertyId);
    if (!prop) return 'Member';
    return prop.role.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
  };

  const getPropertyName = () => {
    if (!membership || !propertyId) return 'Unknown Property';
    const prop = membership.properties.find((p) => p.id === propertyId);
    return prop?.name || 'Unknown Property';
  };

  const getInitials = () => {
    return profile?.full_name?.[0]?.toUpperCase() ||
           profile?.email?.[0]?.toUpperCase() ||
           user?.email?.[0]?.toUpperCase() ||
           'U';
  };



  if (isLoading && !profile) {
    // Skeleton in the shape of the screen (avatar, name, form card) instead of a spinner.
    return (
      <View style={[s.container, { paddingTop: insets.top, backgroundColor: colors.background }]}>
        <View style={[s.headerWrap, { backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : '#fff', borderBottomColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)', borderBottomWidth: 1 }]}>
          <View style={s.headerTop}>
            <TouchableOpacity style={[s.backOrb, { backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)' }]} onPress={() => router.back()} activeOpacity={0.7} accessibilityLabel="Back">
              <ArrowLeft size={22} color={colors.text} />
            </TouchableOpacity>
            <Text style={[s.headerTitle, { color: colors.text }]}>Profile</Text>
            <View style={{ width: 40 }} />
          </View>
        </View>
        <View style={s.scroll} accessibilityLabel="Loading" accessibilityRole="progressbar">
          <View style={s.avatarSection}>
            <Skeleton width={100} height={100} borderRadius={50} style={{ marginBottom: 14 }} />
            <Skeleton width={160} height={20} />
            <Skeleton width={200} height={14} style={{ marginTop: 8 }} />
          </View>
          <WidgetCard isDark={isDark}>
            {[0, 1, 2].map((i) => (
              <View key={i} style={{ marginBottom: 16 }}>
                <Skeleton width={90} height={10} />
                <Skeleton height={44} borderRadius={12} style={{ marginTop: 8 }} />
              </View>
            ))}
            <Skeleton height={46} borderRadius={14} />
          </WidgetCard>
        </View>
      </View>
    );
  }

  return (
    <View style={[s.container, { paddingTop: insets.top, backgroundColor: colors.background }]}>
      <StatusBar barStyle={theme === 'dark' ? 'light-content' : 'dark-content'} />

      {/* ── Header ── */}
      <View style={[s.headerWrap, { backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : '#fff', borderBottomColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)', borderBottomWidth: 1 }]}>
        <View style={s.headerTop}>
          <TouchableOpacity style={[s.backOrb, { backgroundColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)' }]} onPress={() => router.back()} activeOpacity={0.7}>
            <ArrowLeft size={22} color={colors.text} />
          </TouchableOpacity>
          <Text style={[s.headerTitle, { color: colors.text }]}>Profile</Text>
          <View style={{ width: 40 }} />
        </View>
      </View>

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <ScrollView
        style={s.scroll}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        refreshControl={<RefreshControl refreshing={pullRefreshing} onRefresh={onPullRefresh} tintColor="#708F96" />}
        contentContainerStyle={{ paddingBottom: insets.bottom + 120 }}
      >
        {/* ── Avatar Section ── */}
        <View style={s.avatarSection}>
          <View style={s.avatarWrap}>
            <TouchableOpacity onPress={() => { if (profile?.user_photo_url) setShowFullPhoto(true); }} activeOpacity={0.8}>
              {profile?.user_photo_url ? (
                <ExpoImage source={{ uri: profile.user_photo_url }} style={[s.avatarImg, { backgroundColor: 'rgba(148,163,184,0.15)' }]} contentFit="cover" cachePolicy="memory-disk" transition={150} />
              ) : (
                <View style={s.avatarPlaceholder}>
                  <Text style={s.avatarPlaceholderText}>{getInitials()}</Text>
                </View>
              )}
            </TouchableOpacity>
            {isUploadingPhoto && (
              <View style={s.avatarBusy} pointerEvents="none">
                <ActivityIndicator color="#fff" />
              </View>
            )}
            <TouchableOpacity
              style={[s.cameraBtn, isUploadingPhoto && { opacity: 0.6 }]}
              onPress={() => setShowPhotoMenu(true)}
              activeOpacity={0.8}
              disabled={isUploadingPhoto}
              accessibilityLabel="Change profile photo"
              hitSlop={8}
            >
              <Camera size={16} color="#fff" />
            </TouchableOpacity>
          </View>

          <Text style={[s.nameText, { color: colors.text }]}>{profile?.full_name || 'User'}</Text>
          <Text style={[s.emailText, { color: colors.textSecondary }]}>{profile?.email || user?.email}</Text>
          <View style={s.roleBadge}>
            <Text style={[s.roleBadgeText, !isDark && { color: '#4F6A70' }]}>{getRoleDisplay()}</Text>
          </View>
        </View>

        {/* ── Editable Info ── */}
        <WidgetCard isDark={isDark}>
          <Text style={[s.sectionLabel, { color: isDark ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.55)' }]}>EDITABLE INFORMATION</Text>

          {/* Full Name */}
          <View style={s.fieldGroup}>
            <Text style={[s.fieldLabel, { color: colors.textSecondary }]}>FULL NAME</Text>
            <TextInput
              style={[s.input, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)', color: colors.text }]}
              value={editName}
              onChangeText={setEditName}
              placeholder="Enter your full name"
              placeholderTextColor={colors.textTertiary}
            />
          </View>

          {/* Phone */}
          <View style={[s.fieldGroup, { marginTop: 14 }]}>
            <Text style={[s.fieldLabel, { color: colors.textSecondary }]}>PHONE NUMBER</Text>
            <TextInput
              style={[s.input, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)', color: colors.text }]}
              value={editPhone}
              onChangeText={setEditPhone}
              placeholder="Enter phone number"
              placeholderTextColor={colors.textTertiary}
              keyboardType="phone-pad"
            />
          </View>

          {/* Employee Code (web: employees only, stored upper-case) */}
          {!isTenant && (
            <View style={[s.fieldGroup, { marginTop: 14 }]}>
              <Text style={[s.fieldLabel, { color: colors.textSecondary }]}>EMPLOYEE CODE (ECODE)</Text>
              <TextInput
                style={[s.input, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)', color: colors.text }]}
                value={editECode}
                onChangeText={(v) => setEditECode(v.toUpperCase())}
                placeholder="e.g. E101"
                placeholderTextColor={colors.textTertiary}
                autoCapitalize="characters"
                autoCorrect={false}
              />
            </View>
          )}

          {/* Designation (web: "Employee Role", employees only) */}
          {!isTenant && (
            <View style={[s.fieldGroup, { marginTop: 14 }]}>
              <Text style={[s.fieldLabel, { color: colors.textSecondary }]}>EMPLOYEE ROLE (DESIGNATION)</Text>
              <TextInput
                style={[s.input, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)', color: colors.text }]}
                value={editDesignation}
                onChangeText={setEditDesignation}
                placeholder="e.g. Facility Executive"
                placeholderTextColor={colors.textTertiary}
              />
            </View>
          )}

          {/* Shop Name (web: vendors only) */}
          {profile?.vendor && (
            <View style={[s.fieldGroup, { marginTop: 14 }]}>
              <Text style={[s.fieldLabel, { color: colors.textSecondary }]}>SHOP NAME</Text>
              <TextInput
                style={[s.input, { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)', borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)', color: colors.text }]}
                value={editShopName}
                onChangeText={setEditShopName}
                placeholder="My Shop"
                placeholderTextColor={colors.textTertiary}
              />
            </View>
          )}

          {/* Save Button */}
          <TouchableOpacity style={[s.actionBtn, isSaving && { opacity: 0.7 }]} onPress={handleSave} activeOpacity={0.8} disabled={isSaving}>
            {isSaving ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <>
                <Save size={16} color="#fff" />
                <Text style={s.actionBtnText}>Save Changes</Text>
              </>
            )}
          </TouchableOpacity>
        </WidgetCard>

        {/* ── Read-Only Info ── */}
        <WidgetCard isDark={isDark}>
          <Text style={[s.sectionLabel, { color: isDark ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.55)' }]}>ACCOUNT DETAILS</Text>

          <InfoRow colors={colors} icon={<Mail size={20} color="#708F96" />} label="Email Address" value={profile?.email || user?.email || 'Not set'} />
          <InfoRow colors={colors} icon={<Shield size={20} color="#708F96" />} label="Role" value={getRoleDisplay()} />
          <InfoRow colors={colors} icon={<Building2 size={20} color="#708F96" />} label="Property" value={getPropertyName()} />
          {/* Reporting manager is read-only on web (self PATCH never accepts it) */}
          {!isTenant && (
            <InfoRow colors={colors} icon={<UserCheck size={20} color="#708F96" />} label="Reporting Manager" value={profile?.reporting_manager_name || 'Not Assigned'} />
          )}
          {!!profile?.department && (
            <InfoRow colors={colors} icon={<Layers size={20} color="#708F96" />} label="Department" value={profile.department} />
          )}
        </WidgetCard>

        <View style={{ height: 40 }} />
      </ScrollView>
      </KeyboardAvoidingView>

      {/* ── Photo Options Modal (Standard) ── */}
      <AppSheet visible={showPhotoMenu} onClose={() => setShowPhotoMenu(false)} title="Profile picture">
        <View style={[s.sheetOptionsRow, isUploadingPhoto && { opacity: 0.5 }]}>
          <TouchableOpacity style={s.sheetOptionIconBtn} onPress={handlePhotoCapture} activeOpacity={0.7} disabled={isUploadingPhoto}>
            <View style={s.sheetIconCircle}>
              <Camera size={24} color={colors.text} />
            </View>
            <Text style={[s.sheetOptionText, { color: colors.textSecondary }]}>Camera</Text>
          </TouchableOpacity>

          <TouchableOpacity style={s.sheetOptionIconBtn} onPress={handlePhotoPick} activeOpacity={0.7} disabled={isUploadingPhoto}>
            <View style={s.sheetIconCircle}>
              <ImageIcon size={24} color={colors.text} />
            </View>
            <Text style={[s.sheetOptionText, { color: colors.textSecondary }]}>Gallery</Text>
          </TouchableOpacity>

          {profile?.user_photo_url && (
            <TouchableOpacity style={s.sheetOptionIconBtn} onPress={() => { setShowPhotoMenu(false); setShowFullPhoto(true); }} activeOpacity={0.7}>
              <View style={s.sheetIconCircle}>
                <ImageIcon size={24} color={colors.text} />
              </View>
              <Text style={[s.sheetOptionText, { color: colors.textSecondary }]}>View Photo</Text>
            </TouchableOpacity>
          )}
        </View>
      </AppSheet>

      {/* ── View Full Photo Modal ── */}
      <Modal visible={showFullPhoto} transparent animationType="fade" onRequestClose={() => setShowFullPhoto(false)}>
        <View style={[s.modalOverlay, { backgroundColor: 'rgba(0,0,0,0.95)' }]}>
          <IconButton
            accessibilityLabel="Close photo"
            onPress={() => setShowFullPhoto(false)}
            size={30}
            color="#fff"
            style={[s.fullPhotoClose, { top: insets.top + 8 }]}
          />
          {profile?.user_photo_url && (
             <ExpoImage source={{ uri: profile.user_photo_url }} style={{ width: '100%', height: '80%' }} contentFit="contain" cachePolicy="memory-disk" transition={150} />
          )}
        </View>
      </Modal>
    </View>
  );
}

// ─── Widget Component ────────────────────────────────────────────────────────
const WidgetCard = ({ children, style, isDark }: { children: React.ReactNode; style?: any; isDark: boolean }) => (
  <View style={[
    s.widget,
    { backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : '#fff', borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)' },
    style
  ]}>
    {children}
  </View>
);

// ─── Info Row (read-only) ──────────────────────────────────────────────────
const InfoRow = ({ icon, label, value, colors }: { icon: React.ReactNode; label: string; value: string; colors: any }) => (
  <View style={s.infoRow}>
    <View style={s.widgetIconWrap}>{icon}</View>
    <View style={{ flex: 1 }}>
      <Text style={[s.widgetLabel, { color: colors.textSecondary }]}>{label}</Text>
      <Text style={[s.widgetValue, { color: colors.text }]} numberOfLines={1}>{value}</Text>
    </View>
  </View>
);

// ─── Styles ──────────────────────────────────────────────────────────────────
const s = StyleSheet.create({
  container: { flex: 1 },
  loadingBox: { flex: 1, justifyContent: 'center', alignItems: 'center' },

  // Header
  headerWrap: {
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 20,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
    overflow: 'hidden',
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backOrb: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    fontFamily: 'Urbanist-Regular', fontSize: 18,
        color: '#fff',
    letterSpacing: 0.3,
  },

  // Scroll
  scroll: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 24,
  },

  // ─── Widget ────────────────────────────────────────────────────────
  widget: {
    padding: 18,
    borderRadius: 20,
    borderWidth: 1,
    marginBottom: 16,
  },
  sectionLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    letterSpacing: 1.2,
    marginBottom: 16,
    textTransform: 'uppercase',
  },

  // Avatar section
  avatarSection: {
    alignItems: 'center',
    marginBottom: 28,
  },
  avatarWrap: {
    position: 'relative',
    marginBottom: 14,
  },
  avatarImg: {
    width: 100,
    height: 100,
    borderRadius: 50,
    borderWidth: 3,
    borderColor: 'rgba(112,143,150,0.4)',
  },
  avatarPlaceholder: {
    width: 100,
    height: 100,
    borderRadius: 50,
    backgroundColor: 'rgba(112,143,150,0.2)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 3,
    borderColor: 'rgba(112,143,150,0.4)',
  },
  avatarPlaceholderText: {
    fontFamily: 'Urbanist-Regular', fontSize: 36,
        color: '#708F96',
  },
  cameraBtn: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#4F6E75',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 2,
    borderColor: '#0f172a',
  },
  nameText: {
    fontFamily: 'Urbanist-Regular', fontSize: 20,
        textAlign: 'center',
  },
  emailText: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
        textAlign: 'center',
    marginTop: 2,
  },
  roleBadge: {
    marginTop: 8,
    paddingHorizontal: 14,
    paddingVertical: 5,
    borderRadius: 20,
    backgroundColor: 'rgba(112,143,150,0.15)',
  },
  roleBadgeText: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
        color: '#708F96',
    textTransform: 'capitalize',
  },

  // Fields
  fieldGroup: {},
  fieldLabel: {
    fontFamily: 'Urbanist-Regular', fontSize: 10,
        letterSpacing: 1,
    marginBottom: 8,
    textTransform: 'uppercase',
  },
  input: {
    height: 48,
    borderRadius: 12,
    borderWidth: 1,
    paddingHorizontal: 14,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
      },

  // Action button
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 20,
    paddingVertical: 14,
    borderRadius: 14,
    backgroundColor: '#4F6E75',
  },
  actionBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
    color: '#fff',
  },

  // Info rows
  infoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(112,143,150,0.1)',
  },
  widgetIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    backgroundColor: 'rgba(112,143,150,0.1)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  widgetLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    letterSpacing: 0.5,
    marginBottom: 2,
    textTransform: 'uppercase',
  },
  widgetValue: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 15,
  },

  // Modal
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  modalContent: {
    width: '80%',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    padding: 20,
    overflow: 'hidden',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 24,
  },
  modalTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
  },
  sheetContent: {
    flex: 1,
    paddingHorizontal: 24,
    paddingTop: 8,
  },
  sheetOptionsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 32,
  },
  sheetOptionIconBtn: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetIconCircle: {
    width: 56,
    height: 56,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.3)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 8,
  },
  sheetOptionText: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
  },
  fullPhotoClose: {
    position: 'absolute',
    top: 50,
    right: 16,
    zIndex: 10,
  },
  avatarBusy: {
    ...StyleSheet.absoluteFill,
    borderRadius: 50,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
  }
});
