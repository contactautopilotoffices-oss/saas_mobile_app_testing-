// @ts-nocheck
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Alert,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/hooks/useAuth';
import { apiFetch } from '@/utils/api/mobileApi';
import { queryKeys } from '@/utils/queryKeys';
import { useServerQuery } from '@/hooks/useServerQuery';
import { readFileAsArrayBuffer } from '@/utils/mediaUtils';
import * as ImagePicker from 'expo-image-picker';
import Toast from '../ui/Toast';

interface RoleInfo {
  role: string;
  entityName: string;
  type: 'organization' | 'property';
}

interface SettingsViewProps {
  onUpdate?: () => void;
}

export default function SettingsView({ onUpdate }: SettingsViewProps) {
  const { user } = useAuth();
  const [isSaving, setIsSaving] = useState(false);
  const [profile, setProfile] = useState<any>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [avatarUri, setAvatarUri] = useState<string | null>(null);
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' } | null>(null);
  const [userRoles, setUserRoles] = useState<RoleInfo[]>([]);
  const [vendorInfo, setVendorInfo] = useState<{ id: string; shop_name: string } | null>(null);

  const fetchProfile = useCallback(async () => {
    if (!user?.id) return null;
    try {
      const response = await apiFetch<{
        success: boolean;
        data: {
          user: any;
          organization_memberships: any[];
          property_memberships: any[];
          vendor: any;
        };
      }>(`/api/users/${user.id}/settings`);

      if (!response.success) throw new Error(response.error);

      const { user: userData, organization_memberships, property_memberships, vendor } = response.data;

      const roles: RoleInfo[] = [];
      organization_memberships?.forEach((m: any) => roles.push({ role: m.role, entityName: m.organization?.name || 'Unknown Org', type: 'organization' }));
      property_memberships?.forEach((m: any) => roles.push({ role: m.role, entityName: m.property?.name || 'Unknown Property', type: 'property' }));

      return {
        profile: userData,
        roles,
        vendorInfo: vendor || null,
      };
    } catch (err) {
      return {
        profile: { full_name: user.user_metadata?.full_name || '', email: user.email, phone: user.user_metadata?.phone || '' },
        roles: [],
        vendorInfo: null,
      };
    }
  }, [user]);

  const { data: profileData, isLoading } = useServerQuery<{
    profile: any;
    roles: RoleInfo[];
    vendorInfo: { id: string; shop_name: string } | null;
  } | null>(queryKeys.user.settingsView(user?.id ?? 'none'), fetchProfile, {
    staleTime: 1000 * 60 * 5,
    enabled: !!user,
  });

  useEffect(() => {
    if (profileData) {
      setProfile(profileData.profile);
      if (profileData.profile?.user_photo_url) setAvatarPreview(profileData.profile.user_photo_url);
      setUserRoles(profileData.roles);
      setVendorInfo(profileData.vendorInfo);
    }
  }, [profileData]);

  const handlePickAvatar = async () => {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.5,
    });

    if (!result.canceled && result.assets[0]) {
      setAvatarUri(result.assets[0].uri);
      setAvatarPreview(result.assets[0].uri);
    }
  };

  const handleSave = async () => {
    if (!user || !profile) return;
    setIsSaving(true);

    try {
      let avatarUrl = profile.user_photo_url;

      if (avatarUri) {
        // Upload photo via server API
        const formData = new FormData();
        formData.append('file', {
          uri: avatarUri,
          name: 'avatar.jpg',
          type: 'image/jpeg',
        } as any);

        const uploadRes = await apiFetch(`/api/users/${user.id}/photo`, {
          method: 'POST',
          body: formData as any,
        });

        if (!uploadRes.success) throw new Error('Photo upload failed');
        avatarUrl = (uploadRes as any).data?.url;
      }

      // Update profile via server API
      const updateRes = await apiFetch(`/api/users/${user.id}/settings-update`, {
        method: 'PATCH',
        body: JSON.stringify({
          full_name: profile.full_name,
          phone: profile.phone,
          user_photo_url: avatarUrl,
          vendor_shop_name: vendorInfo?.shop_name,
        }),
      });

      if (!updateRes.success) throw new Error(updateRes.error || 'Update failed');

      setToast({ message: 'Profile updated!', type: 'success' });
      onUpdate?.();
    } catch (err: any) {
      setToast({ message: err.message || 'Failed to save.', type: 'error' });
    } finally {
      setIsSaving(false);
    }
  };

  const formatRole = (role: string) => {
    let r = role === 'tenant' ? 'client' : role;
    return r.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase());
  };

  if (isLoading) {
    return <View style={styles.loadingContainer}><ActivityIndicator size="large" color="#708F96" /></View>;
  }

  return (
    <ScrollView style={styles.container} contentContainerStyle={{ padding: 16, paddingBottom: 48 }} showsVerticalScrollIndicator={false}>
      {/* Header */}
      <Text style={styles.pageTitle}>Account Settings</Text>
      <Text style={styles.pageSubtitle}>Manage your personal information and profile details.</Text>

      {/* Profile Section */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Ionicons name="person-outline" size={18} color="#708F96" />
          <Text style={styles.sectionTitle}>Profile Information</Text>
        </View>

        {/* Avatar */}
        <TouchableOpacity style={styles.avatarContainer} onPress={handlePickAvatar}>
          {avatarPreview ? (
            <ExpoImage source={{ uri: avatarPreview }} style={[styles.avatar, { backgroundColor: 'rgba(148,163,184,0.15)' }]} contentFit="cover" cachePolicy="memory-disk" transition={150} />
          ) : (
            <View style={styles.avatarPlaceholder}>
              <Ionicons name="person" size={40} color="#CBD5E1" />
            </View>
          )}
          <View style={styles.cameraBadge}>
            <Ionicons name="camera" size={14} color="#FFF" />
          </View>
        </TouchableOpacity>

        {/* Fields */}
        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Full Name</Text>
          <TextInput style={styles.input} value={profile?.full_name || ''} onChangeText={v => setProfile({ ...profile, full_name: v })} placeholder="John Doe" placeholderTextColor="#94A3B8" />
        </View>

        {vendorInfo && (
          <View style={styles.fieldGroup}>
            <Text style={styles.label}>Shop Name</Text>
            <TextInput style={styles.input} value={vendorInfo.shop_name} onChangeText={v => setVendorInfo({ ...vendorInfo, shop_name: v })} placeholder="My Shop" placeholderTextColor="#94A3B8" />
          </View>
        )}

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Phone</Text>
          <TextInput style={styles.input} value={profile?.phone || ''} onChangeText={v => setProfile({ ...profile, phone: v })} placeholder="+1 (555) 000-0000" placeholderTextColor="#94A3B8" keyboardType="phone-pad" />
        </View>

        <View style={styles.fieldGroup}>
          <Text style={styles.label}>Email Address</Text>
          <View style={{ position: 'relative' }}>
            <TextInput style={[styles.input, { backgroundColor: '#F8FAFC', color: '#94A3B8' }]} value={profile?.email || ''} editable={false} />
            <View style={styles.readOnlyBadge}><Text style={styles.readOnlyText}>Read Only</Text></View>
          </View>
        </View>
      </View>

      {/* Roles Section */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Ionicons name="shield-outline" size={18} color="#708F96" />
          <Text style={styles.sectionTitle}>Account Roles</Text>
        </View>

        {userRoles.length > 0 ? (
          userRoles.map((role, idx) => (
            <View key={idx} style={styles.roleCard}>
              <View style={[styles.roleIcon, { backgroundColor: role.type === 'organization' ? 'rgba(99,102,241,0.08)' : 'rgba(16,185,129,0.08)' }]}>
                <Ionicons name={role.type === 'organization' ? 'business-outline' : 'home-outline'} size={18} color={role.type === 'organization' ? '#6366F1' : '#10B981'} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.roleType}>{role.type}</Text>
                <Text style={styles.roleEntity}>{role.entityName}</Text>
              </View>
              <View style={styles.roleBadge}><Text style={styles.roleBadgeText}>{formatRole(role.role)}</Text></View>
            </View>
          ))
        ) : (
          <Text style={{ textAlign: 'center', color: '#94A3B8', fontFamily: 'Urbanist-Regular', fontSize: 13, padding: 16 }}>No active memberships found.</Text>
        )}
      </View>

      {/* Save */}
      <TouchableOpacity style={[styles.saveBtn, isSaving && { opacity: 0.6 }]} onPress={handleSave} disabled={isSaving}>
        {isSaving ? <ActivityIndicator size="small" color="#FFF" /> : (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="save-outline" size={20} color="#FFF" />
            <Text style={styles.saveBtnText}>Save Changes</Text>
          </View>
        )}
      </TouchableOpacity>

      {toast && <Toast message={toast.message} type={toast.type} visible={true} onClose={() => setToast(null)} />}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FAFBFC' },
  loadingContainer: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  pageTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 24, color: '#1A2332', marginBottom: 4 },
  pageSubtitle: { fontFamily: 'Urbanist-Regular', fontSize: 14, color: '#94A3B8', marginBottom: 20 },
  section: { backgroundColor: '#FFF', borderRadius: 16, borderWidth: 1, borderColor: '#E2E8F0', padding: 20, marginBottom: 16 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 16 },
  sectionTitle: { fontFamily: 'Urbanist-SemiBold', fontSize: 16, color: '#1A2332' },
  avatarContainer: { alignSelf: 'center', marginBottom: 20, position: 'relative' },
  avatar: { width: 96, height: 96, borderRadius: 48, borderWidth: 4, borderColor: '#F1F5F9' },
  avatarPlaceholder: { width: 96, height: 96, borderRadius: 48, backgroundColor: '#F8FAFC', justifyContent: 'center', alignItems: 'center', borderWidth: 4, borderColor: '#F1F5F9' },
  cameraBadge: { position: 'absolute', bottom: 0, right: -4, width: 28, height: 28, borderRadius: 14, backgroundColor: '#4F6E75', justifyContent: 'center', alignItems: 'center', borderWidth: 2, borderColor: '#FFF' },
  fieldGroup: { marginBottom: 14 },
  label: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, color: '#475569', marginBottom: 6 },
  input: { height: 44, borderRadius: 12, borderWidth: 1, borderColor: '#E2E8F0', paddingHorizontal: 14, fontFamily: 'Urbanist-Medium', fontSize: 14, color: '#1A2332' },
  readOnlyBadge: { position: 'absolute', right: 12, top: 12, backgroundColor: 'rgba(245,158,11,0.08)', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 6, borderWidth: 1, borderColor: 'rgba(245,158,11,0.2)' },
  readOnlyText: { fontFamily: 'Urbanist-Bold', fontSize: 10, color: '#D97706' },
  roleCard: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 12, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#F1F5F9', marginBottom: 8 },
  roleIcon: { width: 36, height: 36, borderRadius: 8, justifyContent: 'center', alignItems: 'center' },
  roleType: { fontFamily: 'Urbanist-Bold', fontSize: 10, color: '#94A3B8', textTransform: 'uppercase', letterSpacing: 0.5 },
  roleEntity: { fontFamily: 'Urbanist-Bold', fontSize: 13, color: '#1A2332' },
  roleBadge: { paddingHorizontal: 8, paddingVertical: 4, backgroundColor: '#E2E8F0', borderRadius: 999 },
  roleBadgeText: { fontFamily: 'Urbanist-Bold', fontSize: 10, color: '#475569', textTransform: 'uppercase' },
  saveBtn: { backgroundColor: '#4F6E75', borderRadius: 12, height: 48, justifyContent: 'center', alignItems: 'center', marginTop: 4 },
  saveBtnText: { fontFamily: 'Urbanist-SemiBold', fontSize: 15, color: '#FFF' },
});
