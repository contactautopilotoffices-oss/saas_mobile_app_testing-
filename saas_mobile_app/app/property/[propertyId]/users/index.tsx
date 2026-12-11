// @ts-nocheck
import { LightThemeScope } from '@/context/ThemeContext';
import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  Alert,
  Keyboard,
  ScrollView,
  Modal,
  BackHandler,
  Platform,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import { AppToast } from '@/components/ui/AppToast';
import { useGlobalSearchParams, useRouter, Stack } from 'expo-router';
import { useModuleBack } from '@/lib/useModuleBack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import { apiFetch } from '@/utils/api/mobileApi';
import {
  fetchPropertyDirectory,
  fetchOrganizationDirectory,
  removePropertyMember,
  removeOrganizationMember,
  deactivatePropertyMember,
  addExistingMember,
  inviteOrganizationMember,
  isPendingApproval,
  canApproveRegistrations,
  approveRegistration,
  rejectRegistration,
  sendPasswordReset,
  updateUserRole,
  fetchUserSkills,
  createUserAccount,
  assignSuperTenantProperties,
  fetchOrganizationProperties,
  assignableRoles,
  formatRoleLabel,
  isOrganizationUserManagerRole,
  canAssignPropertiesRole,
  matchesStatusFilter,
  isPendingUser,
  STATUS_FILTER_OPTIONS,
  CREATE_ROLE_GROUPS,
  ORG_WIDE_ROLES,
  ORG_LEVEL_ROLES,
  SKILL_OPTIONS,
  SKILL_EDIT_ROLES,
  SKILL_EDIT_OPTIONS,
  type DirectoryStatusFilter,
} from '@/services/userService';
import PropertyAccessPanel from '@/components/users/PropertyAccessPanel';
import InviteLinkGeneratorModal from '@/components/users/InviteLinkGeneratorModal';
import ClientOnboardingQRModal from '@/components/users/ClientOnboardingQRModal';
import ReliabilityPanel from '@/components/users/ReliabilityPanel';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useAuth } from '@/hooks/useAuth';
import { LinearGradient } from 'expo-linear-gradient';
import SafeBlurView from '@/components/ui/SafeBlurView';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import SkeletonLoader from '@/components/ui/SkeletonLoader';


import {
  BottomSheetModal,
  BottomSheetScrollView,
  BottomSheetBackdrop,
  BottomSheetTextInput,
  type BottomSheetBackdropProps,
} from '@gorhom/bottom-sheet';

/** Dimmed backdrop for the gorhom sheets: fades with the sheet, tap outside closes. */
function SheetBackdrop(props: BottomSheetBackdropProps) {
  return <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} opacity={0.55} pressBehavior="close" />;
}

/**
 * Android back closes an open gorhom BottomSheetModal (it doesn't by itself).
 * Pass the returned onChange to the sheet.
 */
function useSheetBackHandler(ref: React.RefObject<BottomSheetModal | null>) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open || Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      ref.current?.dismiss();
      return true;
    });
    return () => sub.remove();
  }, [open, ref]);
  return useCallback((index: number) => setOpen(index >= 0), []);
}
import {
  Search,
  UserPlus,
  Mail,
  Phone,
  Shield,
  User,
  Building2,
  Calendar,
  Key,
  RefreshCw,
  Trash2,
  Edit2,
  X,
  ChevronRight,
  MoreVertical,
  Wrench,
  Star,
  Link2,
  QrCode,
} from 'lucide-react-native';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { queryKeys } from '@/utils/queryKeys';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
// ─── Types ────────────────────────────────────────────────────────────────────

interface UserWithMembership {
  id: string;
  full_name: string;
  email: string;
  user_photo_url?: string;
  phone?: string;
  propertyRole?: string;
  orgRole?: string;
  propertyId?: string;
  propertyName?: string;
  is_active: boolean;
  joined_at: string;
  role: string;
  is_accepted: boolean;
  is_approved?: boolean;
  approval_status?: string | null;
  rejection_reason?: string | null;
  organizationId?: string;
}

type DirectoryScope = 'property' | 'organization';

/** Web UserDirectory: the role shown/edited is orgRole || propertyRole. */
const displayRole = (u: UserWithMembership) => u.orgRole || u.propertyRole || u.role || '';

/** Caller's permissions on this screen (servers re-check every action). */
interface DirectoryPermissions {
  isMasterAdmin: boolean;
  /** Organization user manager (org_super_admin/ops_super_admin/admin/owner) or master admin. */
  canManageOrganization: boolean;
  /** assign-property: org_super_admin or master admin. */
  canAssignProperties: boolean;
  /** super-tenant portfolio editor: master admin or org_super_admin (what /api/super-tenant accepts). */
  canManagePortfolio: boolean;
  /** Web UserDirectory canViewReliability: org_super_admin / ops_super_admin (RLS agrees). */
  canViewReliability: boolean;
}

// Matches the web directory status badge (UserDirectory.tsx): Pending Approval / Active / Inactive.
function getStatusDisplay(user: UserWithMembership): { label: string; color: string; bg: string } {
  if (isPendingApproval(user)) return { label: 'Pending Approval', color: '#F59E0B', bg: 'rgba(245,158,11,0.15)' };
  if (user.is_active) return { label: 'Active', color: '#10B981', bg: 'rgba(16,185,129,0.15)' };
  return { label: 'Inactive', color: '#EF4444', bg: 'rgba(239,68,68,0.15)' };
}

interface UserSkills {
  skill_code: string;
}

// ─── Role Helpers ─────────────────────────────────────────────────────────────

// Labels follow web UserDirectory formatRole.
function formatRole(role: string): string {
  return formatRoleLabel(role);
}

function getRoleBadgeColor(role: string): {
  bg: string;
  text: string;
  border: string;
} {
  switch (role) {
    case 'property_admin':
      return { bg: '#FEF3C7', text: '#92400E', border: '#FCD34D' };
    case 'staff':
      return { bg: '#DBEAFE', text: '#1E40AF', border: '#93C5FD' };
    case 'mst':
      return { bg: '#D1FAE5', text: '#065F46', border: '#6EE7B7' };
    case 'security':
      return { bg: '#F3E8FF', text: '#6B21A8', border: '#C4B5FD' };
    default:
      return { bg: '#F1F5F9', text: '#475569', border: '#CBD5E1' };
  }
}

// ─── Segmented Control ────────────────────────────────────────────────────────

function SegmentedControl({
  selected,
  onSelect,
  colors,
  tabs,
}: {
  selected: string;
  onSelect: (key: string) => void;
  colors: typeof Colors.light;
  tabs: Array<{ key: string; label: string }>;
}) {
  const tp = useThemedPalette();
  const styles = useStyles();
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.segmentScroll}
      contentContainerStyle={styles.segmentScrollContent} showsVerticalScrollIndicator={false}>
      <SafeBlurView
        intensity={60}
        tint={tp.blurTint}
        style={[
          styles.segmentContainer,
          { borderWidth: 1, borderColor: tp.line(0.1), backgroundColor: tp.surface('rgba(15,23,42,0.65)'), overflow: 'hidden' },
        ]}
      >
        <LinearGradient
          colors={tp.isDark ? ['rgba(255,255,255,0.1)', 'rgba(255,255,255,0.04)', 'rgba(0,0,0,0.05)'] : ['rgba(255,255,255,0.5)', 'rgba(255,255,255,0.2)', 'rgba(255,255,255,0)']}
          style={StyleSheet.absoluteFill}
        />
        {tabs.map((tab) => {
          const isSelected = selected === tab.key;
          return (
            <TouchableOpacity
              key={tab.key}
              style={[
                styles.segmentItemScroll,
                isSelected && { backgroundColor: tp.fill(0.15) },
              ]}
              onPress={() => onSelect(tab.key)}
              activeOpacity={0.7}
            >
              <Text
                style={[
                  styles.segmentText,
                  { color: isSelected ? tp.text : tp.accent('#94A3B8') },
                  isSelected && styles.segmentTextSelected,
                ]}
              >
                {tab.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </SafeBlurView>
    </ScrollView>
  );
}

// ─── User Card ────────────────────────────────────────────────────────────────

function UserCard({
  user,
  onPress,
  colors,
  canApprove = false,
  isActing = false,
  onApprove,
  onReject,
  showProperty = false,
}: {
  user: UserWithMembership;
  onPress: () => void;
  colors: typeof Colors.light;
  canApprove?: boolean;
  isActing?: boolean;
  onApprove?: () => void;
  onReject?: () => void;
  showProperty?: boolean;
}) {
  const tp = useThemedPalette();
  const styles = useStyles();
  const roleBadge = getRoleBadgeColor(displayRole(user) || 'staff');
  const status = getStatusDisplay(user);
  const initials = user.full_name
    ? user.full_name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : 'U';

  return (
    <TouchableOpacity
      style={[styles.userCardWrapper]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <SafeBlurView
        intensity={60}
        tint={tp.blurTint}
        style={styles.userCard}
      >
        <LinearGradient
          colors={tp.isDark ? ['rgba(255,255,255,0.1)', 'rgba(255,255,255,0.04)', 'rgba(0,0,0,0.05)'] : ['rgba(255,255,255,0.5)', 'rgba(255,255,255,0.2)', 'rgba(255,255,255,0)']}
          style={StyleSheet.absoluteFill}
        />
        {/* Avatar */}
        <View
          style={[
            styles.avatarCircle,
            { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.15) },
          ]}
        >
          {user.user_photo_url ? (
            <ExpoImage
              source={{ uri: user.user_photo_url }}
              style={[styles.avatarImage, { backgroundColor: 'rgba(148,163,184,0.15)' }]}
              contentFit="cover"
              cachePolicy="memory-disk" transition={150}
            />
          ) : (
            <Text style={[styles.avatarInitials, { color: tp.text }]}>
              {initials}
            </Text>
          )}
        </View>

        {/* User Info */}
        <View style={styles.userCardInfo}>
          <View style={styles.userCardNameRow}>
            <Text
              style={[styles.userCardName, { color: tp.text }]}
              numberOfLines={1}
            >
              {user.full_name || 'Unknown'}
            </Text>
            <View
              style={[
                styles.roleBadge,
                { backgroundColor: roleBadge.bg, borderColor: roleBadge.border },
              ]}
            >
              <Text style={[styles.roleBadgeText, { color: roleBadge.text }]}>
                {formatRole(displayRole(user))}
              </Text>
            </View>
          </View>

          <Text
            style={[styles.userCardEmail, { color: tp.accent('#94A3B8') }]}
            numberOfLines={1}
          >
            {user.email}
          </Text>

          {showProperty && user.propertyName ? (
            <View style={styles.cardPropertyRow}>
              <Building2 size={11} color="#708F96" />
              <Text style={styles.cardPropertyText} numberOfLines={1}>{user.propertyName}</Text>
            </View>
          ) : null}

          <View style={styles.userCardMeta}>
            <View
              style={[
                styles.statusDot,
                {
                  backgroundColor: status.label === 'Inactive' ? '#94A3B8' : status.color,
                },
              ]}
            />
            <Text style={[styles.statusText, { color: isPendingApproval(user) ? status.color : tp.accent('#94A3B8') }]}>
              {status.label}
            </Text>
            {user.joined_at && (
              <>
                <Text style={[styles.metaDivider, { color: tp.ink(0.3) }]}>
                  {' '}
                  ·{' '}
                </Text>
                <Text style={[styles.statusText, { color: tp.accent('#94A3B8') }]}>
                  Joined {formatJoinDate(user.joined_at)}
                </Text>
              </>
            )}
          </View>

          {/* Quick inline approval actions (web UserDirectory: pending users only) */}
          {canApprove && isPendingApproval(user) && (
            <View style={styles.approvalRow}>
              <TouchableOpacity
                style={[styles.approveBtn, isActing && { opacity: 0.5 }]}
                onPress={onApprove}
                disabled={isActing}
                activeOpacity={0.8}
              >
                <Text style={styles.approveBtnText}>{isActing ? 'Approving...' : 'Approve'}</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.rejectBtn, isActing && { opacity: 0.5 }]}
                onPress={onReject}
                disabled={isActing}
                activeOpacity={0.8}
              >
                <Text style={styles.rejectBtnText}>Reject</Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Chevron */}
        <ChevronRight
          size={18}
          color={tp.icon(0.4)}
          style={styles.chevron}
        />
      </SafeBlurView>
    </TouchableOpacity>
  );
}

function formatJoinDate(dateStr: string): string {
  try {
    const date = new Date(dateStr);
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const days = Math.floor(diff / (1000 * 60 * 60 * 24));
    if (days < 30) return `${days}d ago`;
    const months = Math.floor(days / 30);
    if (months < 12) return `${months}mo ago`;
    return `${Math.floor(months / 12)}y ago`;
  } catch {
    return '';
  }
}

// ─── Empty State ─────────────────────────────────────────────────────────────

function EmptyState({ colors }: { colors: typeof Colors.light }) {
  const tp = useThemedPalette();
  const styles = useStyles();
  return (
    <View style={styles.emptyState}>
      <SafeBlurView
        intensity={40}
        tint={tp.blurTint}
        style={[
          styles.emptyIconWrap,
          { borderWidth: 1, borderColor: tp.line(0.15), backgroundColor: tp.fill(0.08), overflow: 'hidden' },
        ]}
      >
        <LinearGradient
          colors={tp.isDark ? ['rgba(255,255,255,0.12)', 'rgba(255,255,255,0.05)', 'rgba(0,0,0,0.05)'] : ['rgba(255,255,255,0.6)', 'rgba(255,255,255,0.25)', 'rgba(255,255,255,0)']}
          style={StyleSheet.absoluteFill}
        />
        <Search size={32} color={colors.primary} />
      </SafeBlurView>
      <Text style={[styles.emptyTitle, { color: colors.text }]}>
        No team members found
      </Text>
      <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>
        Try adjusting your search or filter, or add a new member.
      </Text>
    </View>
  );
}

// ─── Loading State ───────────────────────────────────────────────────────────

function LoadingState({ colors }: { colors: typeof Colors.light }) {
  return (
    <View style={{ flex: 1, padding: 16 }}>
      <SkeletonLoader type="list" count={5} />
    </View>
  );
}

// ─── User Detail Bottom Sheet ─────────────────────────────────────────────────

function UserDetailSheet({
  user,
  propertyId,
  organizationId,
  scope,
  permissions,
  bottomSheetRef,
  colors,
  onUpdate,
}: {
  user: UserWithMembership;
  propertyId: string;
  organizationId: string;
  scope: DirectoryScope;
  permissions: DirectoryPermissions;
  bottomSheetRef: React.RefObject<BottomSheetModal | null>;
  colors: typeof Colors.light;
  onUpdate: () => void;
}) {
  const tp = useThemedPalette();
  const styles = useStyles();
  const snapPoints = useMemo(() => ['60%', '92%'], []);
  const [showRolePicker, setShowRolePicker] = useState(false);
  const [selectedRole, setSelectedRole] = useState(displayRole(user));
  // Saved skills (shown in the details) and the skills being edited with the role (web editingSkills).
  const [skills, setSkills] = useState<string[]>([]);
  const [editingSkills, setEditingSkills] = useState<string[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [showConfirmDelete, setShowConfirmDelete] = useState(false);

  // The sheet instance is reused for every tapped user: reset and reload when the user changes.
  useEffect(() => {
    setShowRolePicker(false);
    setShowConfirmDelete(false);
    setSelectedRole(displayRole(user));
    setSkills([]);
    setEditingSkills([]);
    let cancelled = false;
    if (SKILL_EDIT_ROLES.includes(displayRole(user))) {
      fetchUserSkills(user.id).then((codes) => {
        if (cancelled) return;
        setSkills(codes);
        setEditingSkills(codes);
      });
    }
    return () => {
      cancelled = true;
    };
  }, [user.id, user.propertyRole, user.orgRole]);

  // Web roleOptions for the scope; organization-level roles only for organization user managers.
  const roleOptions = useMemo(() => {
    const options = assignableRoles({ scope, canManageOrganization: permissions.canManageOrganization });
    const current = displayRole(user);
    return current && !options.includes(current) ? [current, ...options] : options;
  }, [scope, permissions.canManageOrganization, user]);

  const skillChoices = SKILL_EDIT_ROLES.includes(selectedRole) ? SKILL_EDIT_OPTIONS[selectedRole] ?? [] : [];

  const savingRef = useRef(false);
  async function handleUpdateRole() {
    if (savingRef.current) return;
    savingRef.current = true;
    setIsLoading(true);
    try {
      // Web: org view sends the user's property + the organization; property view sends the property,
      // plus the organization when the change crosses into (or out of) an organization-level role.
      const crossesOrgLevel = ORG_LEVEL_ROLES.includes(selectedRole) || (!!user.orgRole && ORG_LEVEL_ROLES.includes(user.orgRole));
      const response = await updateUserRole({
        userId: user.id,
        newRole: selectedRole,
        propertyId: scope === 'organization' ? user.propertyId : propertyId,
        organizationId: scope === 'organization' || crossesOrgLevel ? organizationId : undefined,
        skills: SKILL_EDIT_ROLES.includes(selectedRole) ? editingSkills : [],
      });
      if (!response.success) throw new Error(response.error || 'Failed to update role');
      toast.success('Role updated');
      setShowRolePicker(false);
      onUpdate();
      bottomSheetRef.current?.dismiss();
    } catch (err: any) {
      toast.fromError(err, "Couldn't update the role.");
    } finally {
      savingRef.current = false;
      setIsLoading(false);
    }
  }

  async function handleToggleActive() {
    setIsLoading(true);
    try {
      // Deactivation only (soft, audited server-side); activation is the approval flow on web.
      const response = await deactivatePropertyMember(user.id, propertyId);
      if (!response.success) throw new Error(response.error);
      toast.success('Member deactivated');
      onUpdate();
      bottomSheetRef.current?.dismiss();
    } catch (err: any) {
      toast.fromError(err, "Couldn't update the member's status.");
    } finally {
      setIsLoading(false);
    }
  }

  // Web handleResetPassword: confirm, then POST /api/users/reset-password { email }.
  function handleResetPassword() {
    if (!user.email) {
      toast.warning('This user has no email address.');
      return;
    }
    Alert.alert('Reset Password', `Send password reset email to ${user.email}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Send',
        onPress: async () => {
          const res = await sendPasswordReset(user.email);
          if (res.success) toast.success('Password reset email sent');
          else toast.error(friendlyError(res.error, "Couldn't send the reset email."));
        },
      },
    ]);
  }

  async function handleRemoveUser() {
    setIsLoading(true);
    try {
      // Web POST /api/users/remove-membership: membership set inactive + audit log (never hard-deleted).
      // Organization view removes the organization membership and every property membership in it.
      const response = scope === 'organization'
        ? await removeOrganizationMember(user.id, organizationId)
        : await removePropertyMember(user.id, propertyId);
      if (!response.success) throw new Error(response.error);
      toast.success('Member removed');
      onUpdate();
      bottomSheetRef.current?.dismiss();
    } catch (err: any) {
      toast.fromError(err, "Couldn't remove this member.");
    } finally {
      setIsLoading(false);
    }
  }

  const initials = user.full_name
    ? user.full_name
        .split(' ')
        .map((n) => n[0])
        .join('')
        .slice(0, 2)
        .toUpperCase()
    : 'U';

  const roleBadge = getRoleBadgeColor(displayRole(user) || 'staff');
  const status = getStatusDisplay(user);
  const onSheetChange = useSheetBackHandler(bottomSheetRef);

  return (
    <BottomSheetModal
      ref={bottomSheetRef}
      snapPoints={snapPoints}
      enablePanDownToClose
      backdropComponent={SheetBackdrop}
      onChange={onSheetChange}
      backgroundStyle={{ backgroundColor: tp.surface('#0a0f1e') }}
      handleIndicatorStyle={{ backgroundColor: tp.fill(0.25), width: 40 }}
    >
      <BottomSheetScrollView contentContainerStyle={styles.sheetContent} showsVerticalScrollIndicator={false}>
        {/* Header */}
        <LinearGradient colors={['rgba(112,143,150,0.18)', 'rgba(0,0,0,0)']} style={styles.sheetHeaderGrad}>
          <View style={styles.sheetHeader}>
            <View style={styles.sheetAvatarGlow}>
              <View style={styles.sheetAvatar}>
                {user.user_photo_url ? (
                  <ExpoImage source={{ uri: user.user_photo_url }} style={[styles.sheetAvatarImage, { backgroundColor: 'rgba(148,163,184,0.15)' }]} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                ) : (
                  <Text style={styles.sheetAvatarText}>{initials}</Text>
                )}
              </View>
            </View>
            <Text style={styles.sheetName}>{user.full_name || 'Unknown'}</Text>
            <View style={[styles.sheetRoleBadge, { backgroundColor: roleBadge.bg + '22', borderColor: roleBadge.border + '88' }]}>
              <Text style={[styles.sheetRoleBadgeText, { color: roleBadge.border }]}>{formatRole(displayRole(user))}</Text>
            </View>
            <View style={[styles.sheetStatusBadge, { backgroundColor: status.bg }]}>
              <View style={[styles.sheetStatusDot, { backgroundColor: status.color, shadowColor: status.color, shadowOpacity: 0.8, shadowRadius: 4 }]} />
              <Text style={[styles.sheetStatusText, { color: status.color }]}>{status.label}</Text>
            </View>
          </View>
        </LinearGradient>

        {/* User Details */}
        <View style={styles.sheetSection}>
          <DetailRow icon={<Mail size={14} color="#708F96" />} label="Email" value={user.email} colors={colors} />
          {user.phone && <DetailRow icon={<Phone size={14} color="#708F96" />} label="Phone" value={user.phone} colors={colors} />}
          <DetailRow icon={<Building2 size={14} color="#708F96" />} label="Role" value={formatRole(displayRole(user))} colors={colors} />
          {scope === 'organization' && user.propertyName ? (
            <DetailRow icon={<Building2 size={14} color="#708F96" />} label="Property" value={user.propertyName} colors={colors} />
          ) : null}
          {user.joined_at && <DetailRow icon={<Calendar size={14} color="#708F96" />} label="Joined" value={new Date(user.joined_at).toLocaleDateString()} colors={colors} />}
          {skills.length > 0 && <DetailRow icon={<Wrench size={14} color="#708F96" />} label="Skills" value={skills.join(', ')} colors={colors} />}
        </View>

        {/* Reliability score (web UserDirectory profile, org/ops super admins only) */}
        {permissions.canViewReliability ? (
          <View style={styles.sheetSection}>
            <ReliabilityPanel userId={user.id} />
          </View>
        ) : null}

        {/* Actions */}
        <View style={styles.sheetActions}>
          {/* Change Role */}
          <TouchableOpacity style={styles.actionButton} onPress={() => setShowRolePicker(!showRolePicker)} activeOpacity={0.75}>
            <View style={styles.actionLeft}>
              <View style={[styles.actionIconWrap, { backgroundColor: 'rgba(112,143,150,0.18)' }]}><Shield size={16} color="#708F96" /></View>
              <Text style={styles.actionText}>Change Role / Skills</Text>
            </View>
            <ChevronRight size={16} color={tp.icon(0.25)} />
          </TouchableOpacity>

          {showRolePicker && (
            <View
              style={[
                styles.rolePickerContainer,
                { backgroundColor: colors.surface, borderColor: colors.border },
              ]}
            >
              {roleOptions.map((role) => {
                const isSelected = selectedRole === role;
                return (
                  <TouchableOpacity
                    key={role}
                    style={[
                      styles.roleOption,
                      isSelected && { backgroundColor: colors.primaryLight },
                    ]}
                    onPress={() => {
                      setSelectedRole(role);
                      // Web keeps the loaded skills; a role without skill boxes clears them on save.
                      if (!SKILL_EDIT_ROLES.includes(role)) setEditingSkills([]);
                      else if (role === displayRole(user)) setEditingSkills(skills);
                    }}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        styles.roleOptionText,
                        { color: isSelected ? colors.primary : colors.text },
                      ]}
                    >
                      {formatRole(role)}
                    </Text>
                    {isSelected && (
                      <View
                        style={[
                          styles.roleOptionDot,
                          { backgroundColor: colors.primary },
                        ]}
                      />
                    )}
                  </TouchableOpacity>
                );
              })}
              {skillChoices.length > 0 && (
                <View style={{ marginTop: 12 }}>
                  <Text style={[styles.sectionLabel, { marginBottom: 8 }]}>Skills</Text>
                  <View style={styles.skillListContainer}>
                    {skillChoices.map((skill) => {
                      const isOn = editingSkills.includes(skill.code);
                      return (
                        <TouchableOpacity
                          key={skill.code}
                          style={[styles.skillItem, isOn && styles.skillItemActive]}
                          onPress={() =>
                            setEditingSkills((prev) => (isOn ? prev.filter((c) => c !== skill.code) : [...prev, skill.code]))
                          }
                          activeOpacity={0.7}
                        >
                          <Text style={[styles.skillItemText, isOn && styles.skillItemTextActive]}>{skill.label}</Text>
                          <View style={[styles.skillCheckbox, isOn && styles.skillCheckboxActive]}>
                            {isOn && <Ionicons name="checkmark" size={12} color="#FFFFFF" />}
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              )}
              <Button
                title="Save Role"
                variant="primary"
                size="md"
                onPress={handleUpdateRole}
                loading={isLoading}
                style={{ marginTop: 12 }}
              />
            </View>
          )}

          {/* Reset Password */}
          <TouchableOpacity style={styles.actionButton} onPress={handleResetPassword} activeOpacity={0.75}>
            <View style={styles.actionLeft}>
              <View style={[styles.actionIconWrap, { backgroundColor: 'rgba(59,130,246,0.15)' }]}><Key size={16} color="#3B82F6" /></View>
              <Text style={styles.actionText}>Reset Password</Text>
            </View>
            <ChevronRight size={16} color={tp.icon(0.25)} />
          </TouchableOpacity>

          {/* Property access / super client portfolio (web UserDirectory property badges) */}
          {organizationId && (displayRole(user) === 'super_tenant' || user.propertyRole === 'super_tenant' || user.propertyRole || user.propertyName) ? (
            <View style={{ marginHorizontal: -16, marginTop: -12 }}>
              <PropertyAccessPanel
                key={user.id}
                userId={user.id}
                userName={user.full_name}
                organizationId={organizationId}
                isSuperTenant={user.orgRole === 'super_tenant' || user.propertyRole === 'super_tenant'}
                currentRole={user.propertyRole}
                fallback={
                  (scope === 'organization' ? user.propertyId : propertyId)
                    ? {
                        property_id: (scope === 'organization' ? user.propertyId : propertyId) as string,
                        name: user.propertyName || 'This property',
                        role: user.propertyRole,
                      }
                    : null
                }
                canManagePortfolio={permissions.canManagePortfolio}
                canAssignProperties={permissions.canAssignProperties}
              />
            </View>
          ) : null}

          {/* Deactivate (property view, active members only; pending members go through the approval flow) */}
          {scope === 'property' && user.is_active && (
            <TouchableOpacity style={styles.actionButton} onPress={handleToggleActive} activeOpacity={0.75} disabled={isLoading}>
              <View style={styles.actionLeft}>
                <View style={[styles.actionIconWrap, { backgroundColor: 'rgba(239,68,68,0.12)' }]}><RefreshCw size={16} color="#EF4444" /></View>
                <Text style={[styles.actionText, { color: '#EF4444' }]}>Deactivate</Text>
              </View>
              <ChevronRight size={16} color={tp.icon(0.25)} />
            </TouchableOpacity>
          )}

          {/* Remove */}
          {showConfirmDelete ? (
            <View style={styles.confirmDeleteContainer}>
              <Text style={styles.confirmDeleteText}>
                Remove {user.full_name} from {scope === 'organization' ? 'this organization and all its properties' : 'this property'}?
              </Text>
              <View style={styles.confirmDeleteButtons}>
                <Button title="Cancel" variant="ghost" size="sm" onPress={() => setShowConfirmDelete(false)} />
                <Button title="Remove" variant="danger" size="sm" onPress={handleRemoveUser} loading={isLoading} />
              </View>
            </View>
          ) : (
            <TouchableOpacity style={[styles.actionButton, { borderColor: 'rgba(239,68,68,0.3)', backgroundColor: 'rgba(239,68,68,0.08)' }]} onPress={() => setShowConfirmDelete(true)} activeOpacity={0.75}>
              <View style={styles.actionLeft}>
                <View style={[styles.actionIconWrap, { backgroundColor: 'rgba(239,68,68,0.15)' }]}><Trash2 size={16} color="#EF4444" /></View>
                <Text style={[styles.actionText, { color: '#EF4444' }]}>
                  {scope === 'organization' ? 'Remove from Organization' : 'Remove from Property'}
                </Text>
              </View>
              <ChevronRight size={16} color="rgba(239,68,68,0.5)" />
            </TouchableOpacity>
          )}
        </View>
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}

function DetailRow({
  icon,
  label,
  value,
  colors,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  colors: typeof Colors.light;
}) {
  const styles = useStyles();
  return (
    <View style={styles.detailRow}>
      <View style={styles.detailIcon}>{icon}</View>
      <View style={styles.detailContent}>
        <Text style={[styles.detailLabel, { color: colors.textTertiary }]}>
          {label}
        </Text>
        <Text style={[styles.detailValue, { color: colors.text }]}>{value}</Text>
      </View>
    </View>
  );
}

// ─── Add Member Bottom Sheet (web AddMemberModal + AddUserModal invite mode) ──

function InviteMemberSheet({
  bottomSheetRef,
  propertyId,
  organizationId,
  scope,
  permissions,
  colors,
  onSuccess,
}: {
  bottomSheetRef: React.RefObject<BottomSheetModal | null>;
  propertyId: string;
  organizationId: string;
  scope: DirectoryScope;
  permissions: DirectoryPermissions;
  colors: typeof Colors.light;
  onSuccess: () => void;
}) {
  const tp = useThemedPalette();
  const styles = useStyles();
  const snapPoints = useMemo(() => ['92%'], []);
  const [mode, setMode] = useState<'invite' | 'create'>('create');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [phone, setPhone] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [role, setRole] = useState('staff');
  const [specialization, setSpecialization] = useState('');
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [targetPropertyId, setTargetPropertyId] = useState(scope === 'property' ? propertyId : '');
  const [superTenantPropertyIds, setSuperTenantPropertyIds] = useState<string[]>([]);
  const [orgProperties, setOrgProperties] = useState<Array<{ id: string; name: string }>>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');

  const SPEC_OPTIONS = [
    { code: '', label: 'General' },
    { code: 'soft_service', label: 'Soft Services' },
    { code: 'technical', label: 'Technical' },
    { code: 'plumbing', label: 'Plumbing' },
    { code: 'electrical', label: 'Electrical' },
  ];

  useEffect(() => {
    if (!organizationId) return;
    fetchOrganizationProperties(organizationId).then((props) => setOrgProperties(props));
  }, [organizationId]);

  useEffect(() => {
    setTargetPropertyId(scope === 'property' ? propertyId : '');
  }, [scope, propertyId]);

  // Web AddMemberModal role groups. On a fixed property org_super_admin / ops_super_admin / tech are hidden;
  // organization-wide roles need an organization user manager (web users/create rule).
  const roleGroups = useMemo(
    () =>
      CREATE_ROLE_GROUPS.map((g) => ({
        label: g.label,
        roles: g.roles.filter(
          (r) =>
            !(scope === 'property' && g.orgViewOnly?.includes(r)) &&
            (permissions.canManageOrganization || !ORG_WIDE_ROLES.includes(r)),
        ),
      })).filter((g) => g.roles.length > 0),
    [scope, permissions.canManageOrganization],
  );

  const isOrgWideRole = ORG_WIDE_ROLES.includes(role);
  const skillChoices = SKILL_OPTIONS[role] ?? [];

  function resetForm() {
    setFullName('');
    setEmail('');
    setPassword('');
    setPhone('');
    setRole('staff');
    setSpecialization('');
    setSelectedSkills([]);
    setSuperTenantPropertyIds([]);
    setTargetPropertyId(scope === 'property' ? propertyId : '');
    setError('');
    setSuccess('');
  }

  async function handleSubmit() {
    setError('');
    setSuccess('');

    if (!email.trim()) {
      setError('Email is required');
      return;
    }
    if (!/\S+@\S+\.\S+/.test(email.trim())) {
      setError('Please enter a valid email address');
      return;
    }
    if (mode === 'create' && !fullName.trim()) {
      setError('Full Name is required');
      return;
    }
    // Never invent a password: the admin types one, or sends an email invitation instead.
    if (mode === 'create' && password.length < 6) {
      setError('Enter a password of at least 6 characters, or use "Invite via Email" to let the user set their own.');
      return;
    }
    if (!organizationId) {
      setError('Organization not resolved. Please reload.');
      return;
    }
    if (!isOrgWideRole && !targetPropertyId) {
      setError('Select a target property for this role');
      return;
    }
    if (mode === 'create' && role === 'super_tenant' && superTenantPropertyIds.length === 0) {
      setError('Select at least one property for the Super Client');
      return;
    }

    setIsLoading(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();
      let successMessage: string;

      if (mode === 'create') {
        // Web POST /api/users/create (account + memberships + skills, auto-approved).
        const created = await createUserAccount({
          email: normalizedEmail,
          password,
          fullName,
          phone,
          organizationId,
          role,
          propertyId: isOrgWideRole ? null : targetPropertyId,
          skills: selectedSkills,
          specialization,
        });
        if (!created.success) throw new Error(created.error || 'Failed to create user');
        // Web: a super client's portfolio is assigned right after creation.
        if (role === 'super_tenant' && created.userId) {
          const st = await assignSuperTenantProperties(created.userId, superTenantPropertyIds, organizationId);
          if (!st.success) throw new Error(st.error || 'User created but failed to assign properties');
        }
        successMessage = created.message || `User ${normalizedEmail} created successfully.`;
      } else {
        // Existing accounts are added with the selected role (POST /api/members/add).
        const added = await addExistingMember({
          email: normalizedEmail,
          propertyId: isOrgWideRole ? '' : targetPropertyId,
          organizationId,
          role,
        });
        if (added.success) {
          successMessage = added.message || 'Member added successfully';
        } else if (added.status === 404) {
          // No account for this email: web email invitation (POST /api/users/invite).
          const invited = await inviteOrganizationMember(normalizedEmail, organizationId);
          if (!invited.success) throw new Error(invited.error || 'Failed to send invitation');
          successMessage = `${invited.message || `Invitation sent to ${normalizedEmail}`}. They join the organization as a member; set their role once they have signed in.`;
        } else {
          throw new Error(added.error || 'Failed to add member');
        }
      }

      setSuccess(successMessage);

      setTimeout(() => {
        bottomSheetRef.current?.dismiss();
        resetForm();
        onSuccess();
      }, 2000);
    } catch (err: any) {
      setError(friendlyError(err, "Couldn't add the member. Please try again."));
    } finally {
      setIsLoading(false);
    }
  }

  const inputGlass = {
    backgroundColor: tp.fill(0.03),
    borderColor: tp.line(0.08),
  };
  const onSheetChange = useSheetBackHandler(bottomSheetRef);

  return (
    <BottomSheetModal
      ref={bottomSheetRef}
      snapPoints={snapPoints}
      enablePanDownToClose
      backdropComponent={SheetBackdrop}
      onChange={onSheetChange}
      // Inputs are BottomSheetTextInput, so the sheet itself moves above the keyboard.
      keyboardBehavior="interactive"
      keyboardBlurBehavior="restore"
      android_keyboardInputMode="adjustResize"
      backgroundStyle={{ backgroundColor: tp.surface('#0B0F1A') }}
      handleIndicatorStyle={{ backgroundColor: tp.fill(0.2), width: 40 }}
    >
      <BottomSheetScrollView contentContainerStyle={styles.sheetContent} showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={styles.inviteHeader}>
          <LinearGradient colors={['rgba(112,143,150,0.15)', 'rgba(0,0,0,0)']} style={styles.inviteHeaderGrad}>
            <View style={styles.inviteIconWrap}>
              <UserPlus size={24} color="#708F96" />
            </View>
            <Text style={styles.inviteTitle}>Add Team Member</Text>
            <Text style={styles.inviteSubtitle}>
              {mode === 'invite'
                ? 'Add an existing account, or email an invitation to a new one.'
                : 'Create the account with a password you set. It is approved straight away.'}
            </Text>
          </LinearGradient>
        </View>

        {/* Mode Toggle */}
        <View style={styles.modeToggleContainer}>
          <TouchableOpacity
            style={[styles.modeToggleBtn, mode === 'create' && styles.modeToggleActive]}
            onPress={() => setMode('create')}
            activeOpacity={0.8}
          >
            <Text style={[styles.modeToggleText, mode === 'create' && styles.modeToggleTextActive]}>
              Create Directly
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.modeToggleBtn, mode === 'invite' && styles.modeToggleActive]}
            onPress={() => setMode('invite')}
            activeOpacity={0.8}
          >
            <Text style={[styles.modeToggleText, mode === 'invite' && styles.modeToggleTextActive]}>
              Invite via Email
            </Text>
          </TouchableOpacity>
        </View>

        {/* Form */}
        <View style={styles.inviteForm}>
          {error ? (
            <View style={styles.alertCard}>
              <Ionicons name="alert-circle" size={16} color="#EF4444" />
              <Text style={styles.alertText}>{error}</Text>
            </View>
          ) : null}
          {success ? (
            <View style={[styles.alertCard, { borderColor: 'rgba(16,185,129,0.3)', backgroundColor: 'rgba(16,185,129,0.08)' }]}>
              <Ionicons name="checkmark-circle" size={16} color="#10B981" />
              <Text style={[styles.alertText, { color: '#10B981' }]}>{success}</Text>
            </View>
          ) : null}

          {/* Email */}
          <View style={styles.glassInputGroup}>
            <View style={styles.glassInputIcon}>
              <Mail size={16} color={tp.icon(0.4)} />
            </View>
            <BottomSheetTextInput
              style={styles.glassInput}
              placeholder="Email Address"
              placeholderTextColor={tp.dk('rgba(255,255,255,0.3)', '#9CA3AF')}
              value={email}
              onChangeText={(text) => { setEmail(text); setError(''); }}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>

          {/* Full Name — create mode only */}
          {mode === 'create' && (
            <View style={styles.glassInputGroup}>
              <View style={styles.glassInputIcon}>
                <User size={16} color={tp.icon(0.4)} />
              </View>
              <BottomSheetTextInput
                style={styles.glassInput}
                placeholder="Full Name"
                placeholderTextColor={tp.dk('rgba(255,255,255,0.3)', '#9CA3AF')}
                value={fullName}
                onChangeText={setFullName}
              />
            </View>
          )}

          {/* Password — create mode only */}
          {mode === 'create' && (
            <View style={styles.glassInputGroup}>
              <View style={styles.glassInputIcon}>
                <Key size={16} color={tp.icon(0.4)} />
              </View>
              <BottomSheetTextInput
                style={[styles.glassInput, { flex: 1, paddingRight: 40 }]}
                placeholder="Password (min 6 characters)"
                placeholderTextColor={tp.dk('rgba(255,255,255,0.3)', '#9CA3AF')}
                secureTextEntry={!showPassword}
                value={password}
                onChangeText={setPassword}
                autoCapitalize="none"
              />
              <TouchableOpacity
                style={{ position: 'absolute', right: 14 }}
                onPress={() => setShowPassword(!showPassword)}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={18}
                  color={tp.icon(0.4)}
                />
              </TouchableOpacity>
            </View>
          )}

          {/* Phone */}
          <View style={styles.glassInputGroup}>
            <View style={styles.glassInputIcon}>
              <Phone size={16} color={tp.icon(0.4)} />
            </View>
            <BottomSheetTextInput
              style={styles.glassInput}
              placeholder="Phone Number (optional)"
              placeholderTextColor={tp.dk('rgba(255,255,255,0.3)', '#9CA3AF')}
              value={phone}
              onChangeText={setPhone}
              keyboardType="phone-pad"
            />
          </View>

          {/* Role (web AddMemberModal groups) */}
          <View style={styles.inputGroup}>
            <Text style={styles.sectionLabel}>Role</Text>
            {roleGroups.map((group) => (
              <View key={group.label} style={{ marginBottom: 8 }}>
                <Text style={styles.roleGroupLabel}>{group.label}</Text>
                <View style={styles.roleSelectorContainer}>
                  {group.roles.map((r) => {
                    const isSelected = role === r;
                    return (
                      <TouchableOpacity
                        key={r}
                        style={[styles.roleChip, isSelected && styles.roleChipActive]}
                        onPress={() => {
                          setRole(r);
                          setSelectedSkills([]);
                          setSpecialization('');
                          setSuperTenantPropertyIds([]);
                        }}
                        activeOpacity={0.7}
                      >
                        <Text style={[styles.roleChipText, isSelected && styles.roleChipTextActive]}>
                          {formatRole(r)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>
            ))}
          </View>

          {/* Target property: fixed in the property view, picked in the organization view (web) */}
          {!isOrgWideRole && scope === 'organization' && (
            <View style={styles.inputGroup}>
              <Text style={styles.sectionLabel}>Target Property</Text>
              <View style={styles.roleSelectorContainer}>
                {orgProperties.map((p) => {
                  const isSelected = targetPropertyId === p.id;
                  return (
                    <TouchableOpacity
                      key={p.id}
                      style={[styles.roleChip, isSelected && styles.roleChipActive]}
                      onPress={() => setTargetPropertyId(p.id)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.roleChipText, isSelected && styles.roleChipTextActive]} numberOfLines={1}>
                        {p.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}

          {/* Super client portfolio (web: assigned via /api/super-tenant after creation) */}
          {mode === 'create' && role === 'super_tenant' && orgProperties.length > 0 && (
            <View style={styles.inputGroup}>
              <Text style={styles.sectionLabel}>Assign Properties</Text>
              <View style={styles.roleSelectorContainer}>
                {orgProperties.map((p) => {
                  const isSelected = superTenantPropertyIds.includes(p.id);
                  return (
                    <TouchableOpacity
                      key={p.id}
                      style={[styles.roleChip, isSelected && styles.roleChipActive]}
                      onPress={() =>
                        setSuperTenantPropertyIds((prev) => (isSelected ? prev.filter((id) => id !== p.id) : [...prev, p.id]))
                      }
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.roleChipText, isSelected && styles.roleChipTextActive]} numberOfLines={1}>
                        {p.name}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}

          {/* Specialization */}
          {mode === 'create' && role === 'staff' && (
            <View style={styles.inputGroup}>
              <Text style={styles.sectionLabel}>Specialization</Text>
              <View style={styles.roleSelectorContainer}>
                {SPEC_OPTIONS.map((spec) => {
                  const isSelected = specialization === spec.code;
                  return (
                    <TouchableOpacity
                      key={spec.code}
                      style={[styles.roleChip, isSelected && styles.roleChipActive]}
                      onPress={() => setSpecialization(spec.code)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.roleChipText, isSelected && styles.roleChipTextActive]}>
                        {spec.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}

          {/* Skills */}
          {mode === 'create' && skillChoices.length > 0 && (
            <View style={styles.inputGroup}>
              <Text style={styles.sectionLabel}>Member Skills</Text>
              <View style={styles.skillListContainer}>
                {skillChoices.map((skill) => {
                  const isSelected = selectedSkills.includes(skill.code);
                  return (
                    <TouchableOpacity
                      key={skill.code}
                      style={[styles.skillItem, isSelected && styles.skillItemActive]}
                      onPress={() => {
                        setSelectedSkills((prev) =>
                          isSelected ? prev.filter((s) => s !== skill.code) : [...prev, skill.code]
                        );
                      }}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.skillItemText, isSelected && styles.skillItemTextActive]}>
                        {skill.label}
                      </Text>
                      <View style={[styles.skillCheckbox, isSelected && styles.skillCheckboxActive]}>
                        {isSelected && <Ionicons name="checkmark" size={12} color={tp.text} />}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </View>
          )}
        </View>

        {/* Actions */}
        <View style={styles.inviteActions}>
          <TouchableOpacity
            style={[styles.submitBtn, (isLoading || !!success) && { opacity: 0.6 }]}
            onPress={handleSubmit}
            // Stays disabled while the success message shows (the sheet closes 2 s later).
            disabled={isLoading || !!success}
            activeOpacity={0.8}
          >
            <LinearGradient
              colors={['#4F6E75', '#3F5C63']}
              style={StyleSheet.absoluteFill}
            />
            {isLoading ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <>
                <UserPlus size={16} color="#FFFFFF" />
                <Text style={styles.submitBtnText}>
                  {mode === 'invite' ? 'Send Invitation' : 'Create Member'}
                </Text>
              </>
            )}
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.cancelBtn}
            onPress={() => {
              bottomSheetRef.current?.dismiss();
              resetForm();
            }}
            activeOpacity={0.7}
          >
            <Text style={styles.cancelBtnText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      </BottomSheetScrollView>
    </BottomSheetModal>
  );
}

// ─── Reject Reason Modal ─────────────────────────────────────────────────────

const DEFAULT_REJECTION_REASON = 'Application requirements not met';

function RejectReasonModal({
  target,
  onCancel,
  onConfirm,
}: {
  target: UserWithMembership | null;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const tp = useThemedPalette();
  const styles = useStyles();
  const [reason, setReason] = useState(DEFAULT_REJECTION_REASON);
  useEffect(() => {
    if (target) setReason(DEFAULT_REJECTION_REASON);
  }, [target]);

  return (
    <Modal visible={!!target} transparent animationType="fade" onRequestClose={onCancel}>
      <View style={styles.modalBackdrop}>
        <View style={styles.modalCard}>
          <Text style={styles.modalTitle}>Reject registration</Text>
          <Text style={styles.modalSubtitle}>
            Enter reason for rejecting {target?.full_name || 'this user'} (optional):
          </Text>
          <TextInput
            style={styles.modalInput}
            value={reason}
            onChangeText={setReason}
            placeholder="Reason"
            placeholderTextColor={tp.dk('#64748B', '#9CA3AF')}
            multiline
          />
          <View style={styles.modalActions}>
            <TouchableOpacity style={styles.modalCancelBtn} onPress={onCancel} activeOpacity={0.8}>
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.modalRejectBtn} onPress={() => onConfirm(reason)} activeOpacity={0.8}>
              <Text style={styles.modalRejectText}>Reject</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
      {Platform.OS === 'android' && <AppToast />}
    </Modal>
  );
}

// ─── Main Screen ─────────────────────────────────────────────────────────────

// Owner 2026-11-20: old screens render in the light Ops look like the rest of the app.
export default function UsersScreenRoute() {
  return (
    <LightThemeScope>
      <UsersScreen />
    </LightThemeScope>
  );
}

function UsersScreen() {
  const tp = useThemedPalette();
  const styles = useStyles();
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const moduleBack = useModuleBack();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const insets = useSafeAreaInsets();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedTab, setSelectedTab] = useState('all');
  // Web UserDirectory status filter: all / pending / approved / active / inactive.
  const [statusFilter, setStatusFilter] = useState<DirectoryStatusFilter>('all');
  // Web: the directory is per property, or organization-wide for organization user managers.
  const [scope, setScope] = useState<DirectoryScope>('property');
  const [showInviteLinks, setShowInviteLinks] = useState(false);
  // Web UserDirectory "Client Onboarding QR" (tenant self-registration link for this property).
  const [showClientQR, setShowClientQR] = useState(false);
  // Web UserDirectory property filter (organization-wide view): 'all' or a property id.
  const [propertyFilter, setPropertyFilter] = useState('all');
  const [orgProperties, setOrgProperties] = useState<Array<{ id: string; name: string }>>([]);
  const [selectedUser, setSelectedUser] = useState<UserWithMembership | null>(null);

  const [organizationId, setOrganizationId] = useState<string | null>(null);

  // Bottom sheet refs
  const userDetailSheetRef = useRef<BottomSheetModal>(null);
  const inviteSheetRef = useRef<BottomSheetModal>(null);

  useEffect(() => {
    if (propertyId) {
      apiFetch<{ success: boolean; data: any }>(`/api/properties/${propertyId}`)
        .then((res) => {
          if (res.success && res.data?.organization_id) {
            setOrganizationId(res.data.organization_id);
          }
        });
    }
  }, [propertyId]);

  // Caller permissions for this property's organization (every action is re-checked server-side).
  const { membership } = useAuth();
  const permissions = useMemo<DirectoryPermissions>(() => {
    // org_role belongs to the primary organization; only count it for this property's organization.
    const orgRole = organizationId && membership?.org_id === organizationId ? membership?.org_role ?? null : null;
    const isMaster = !!membership?.is_master_admin;
    return {
      isMasterAdmin: isMaster,
      canManageOrganization: isMaster || isOrganizationUserManagerRole(orgRole),
      canAssignProperties: isMaster || canAssignPropertiesRole(orgRole),
      // /api/super-tenant: GET of another user needs master admin or org_super_admin (POST/DELETE also
      // accept org_admin/admin/owner), so the portfolio editor is shown to the roles that pass both.
      canManagePortfolio: isMaster || orgRole === 'org_super_admin',
      // Web: membership org_role only (no master-admin bypass); the server read runs under the same RLS.
      canViewReliability: orgRole === 'org_super_admin' || orgRole === 'ops_super_admin',
    };
  }, [membership, organizationId]);

  useEffect(() => {
    if (scope === 'organization' && !permissions.canManageOrganization) setScope('property');
  }, [scope, permissions.canManageOrganization]);

  // Properties for the organization-wide property filter (web passes the organization's properties).
  useEffect(() => {
    if (scope !== 'organization' || !organizationId) return;
    let cancelled = false;
    fetchOrganizationProperties(organizationId).then((props) => {
      if (!cancelled) setOrgProperties(props.map((p) => ({ id: p.id, name: p.name })));
    });
    return () => {
      cancelled = true;
    };
  }, [scope, organizationId]);

  const propertyTabs = useMemo(
    () => [{ key: 'all', label: 'All Properties' }, ...orgProperties.map((p) => ({ key: p.id, label: p.name }))],
    [orgProperties],
  );

  const [listError, setListError] = useState<string | null>(null);

  async function fetchUsers() {
    if (!propertyId) return [] as UserWithMembership[];
    const orgView = scope === 'organization' && !!organizationId;

    try {
      // Web GET /api/users/list?propertyId= | ?orgId= : flat users (active + pending approval), managers only.
      const response = orgView
        ? await fetchOrganizationDirectory(organizationId!)
        : await fetchPropertyDirectory(propertyId);
      if (response.error) {
        setListError(response.status === 403
          ? orgView
            ? 'You do not have permission to manage users for this organization.'
            : 'You do not have permission to manage users for this property.'
          : response.error);
        return [] as UserWithMembership[];
      }
      setListError(null);

      const mapped: UserWithMembership[] = response.users.map((u) => ({
        id: u.id,
        full_name: u.full_name || 'Unknown',
        email: u.email || '',
        user_photo_url: u.user_photo_url ?? undefined,
        phone: u.phone ?? undefined,
        propertyRole: u.propertyRole,
        orgRole: u.orgRole,
        propertyId: u.propertyId,
        propertyName: u.propertyName,
        role: u.propertyRole || u.orgRole || '',
        is_active: u.is_active === true,
        is_accepted: u.is_active === true,
        is_approved: u.is_approved,
        approval_status: u.approval_status ?? null,
        rejection_reason: u.rejection_reason ?? null,
        organizationId: u.organizationId,
        joined_at: u.joined_at || new Date().toISOString(),
      }));

      return mapped;
    } catch (err) {
      console.error('[Users] fetchUsers error:', err);
      // Throw so react-query keeps the last good list and retries, instead of caching "no users".
      throw err;
    }
  }

  const { data, isLoading, refetch } = useServerQuery<UserWithMembership[]>(
    scope === 'organization'
      ? [...queryKeys.property.users(propertyId), 'organization', organizationId ?? '']
      : queryKeys.property.users(propertyId),
    fetchUsers,
    { staleTime: 1000 * 60 * 5 }
  );

  // Pull-to-refresh spinner is driven by the gesture, not by isFetching:
  // bound to isFetching, every background revalidation looked like a full reload.
  const { refreshing: pullRefreshing, onRefresh: onPullRefresh } = usePullToRefresh(refetch);
  const users = useMemo(() => (Array.isArray(data) ? data : []), [data]);

  // Role tabs from the roles present (web role filter), using the displayed role (orgRole || propertyRole).
  const availableRoles = useMemo(() => {
    const unique = new Set<string>();
    for (const u of users) {
      const r = displayRole(u);
      if (r) unique.add(r);
    }
    return [
      { key: 'all', label: 'All Roles' },
      ...Array.from(unique).map((r) => {
        let label = formatRole(r);
        if (r === 'property_admin') label = 'Admins';
        else if (r === 'staff') label = 'Staff';
        else if (r === 'mst') label = 'MST';
        else if (r === 'security') label = 'Security';
        else if (r === 'tenant') label = 'Clients';
        else if (r === 'super_tenant') label = 'Super Clients';
        return { key: r, label };
      }),
    ];
  }, [users]);

  const statusTabs = useMemo(() => {
    const pending = users.filter((u) => isPendingUser(u)).length;
    return STATUS_FILTER_OPTIONS.map((o) => ({
      key: o.key,
      label: o.key === 'pending' && pending > 0 ? `Pending (${pending})` : o.label,
    }));
  }, [users]);

  // If the selected tab is no longer available in the roles list, reset it to 'all'
  useEffect(() => {
    if (selectedTab !== 'all' && !availableRoles.some((r) => r.key === selectedTab)) {
      setSelectedTab('all');
    }
  }, [availableRoles, selectedTab]);

  // -- Registration approval (web UserDirectory handleApproveUser / handleRejectUser) --
  // Buttons follow web's approver rule; the server (POST /api/users/approve) re-checks it.
  const canApprove = useMemo(() => {
    const propertyRole = membership?.properties?.find((p) => p.id === propertyId)?.role ?? null;
    // org_role belongs to the primary organization; only count it for this property's organization.
    const orgRole = organizationId && membership?.org_id === organizationId ? membership?.org_role : null;
    return canApproveRegistrations({ isMasterAdmin: membership?.is_master_admin, orgRole, propertyRole });
  }, [membership, propertyId, organizationId]);

  const [actingUserId, setActingUserId] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<UserWithMembership | null>(null);

  async function handleApprove(target: UserWithMembership) {
    if (!propertyId) return;
    setActingUserId(target.id);
    try {
      const res = await approveRegistration({
        userId: target.id,
        // Web passes the directory's property (none in the organization-wide view).
        propertyId: scope === 'property' ? propertyId : undefined,
        organizationId: organizationId || target.organizationId,
      });
      if (!res.success) throw new Error(res.error || 'Failed to approve user');
      toast.success(`${target.full_name} approved`, 'Access unlocked.');
      await refetch();
    } catch (err: any) {
      toast.fromError(err, "Couldn't approve this user.");
    } finally {
      setActingUserId(null);
    }
  }

  async function handleReject(target: UserWithMembership, reason: string) {
    if (!propertyId) return;
    setRejectTarget(null);
    setActingUserId(target.id);
    try {
      const res = await rejectRegistration({
        userId: target.id,
        propertyId: scope === 'property' ? propertyId : undefined,
        organizationId: organizationId || target.organizationId,
        reason,
      });
      if (!res.success) throw new Error(res.error || 'Failed to reject user');
      toast.success(`${target.full_name}'s application rejected`);
      await refetch();
    } catch (err: any) {
      toast.fromError(err, "Couldn't reject this user.");
    } finally {
      setActingUserId(null);
    }
  }

  // The sheet mounts with the first selected user, so present() runs after that
  // render (calling it in the same tick hit a null ref: first tap did nothing).
  const [detailRequest, setDetailRequest] = useState(0);
  function handleUserPress(user: UserWithMembership) {
    setSelectedUser(user);
    setDetailRequest((n) => n + 1);
  }
  useEffect(() => {
    if (detailRequest === 0) return;
    const frame = requestAnimationFrame(() => userDetailSheetRef.current?.present());
    return () => cancelAnimationFrame(frame);
  }, [detailRequest]);

  function handleAddMember() {
    inviteSheetRef.current?.present();
  }

  // Filter logic
  const filteredUsers = useMemo(
    () =>
      users.filter((u) => {
        const matchesSearch =
          !searchQuery.trim() ||
          u.full_name.toLowerCase().includes(searchQuery.toLowerCase()) ||
          u.email.toLowerCase().includes(searchQuery.toLowerCase());

        // Web: role filter on orgRole || propertyRole, plus the status filter.
        const matchesTab = selectedTab === 'all' || displayRole(u) === selectedTab;
        const matchesStatus = matchesStatusFilter(u, statusFilter);
        // Web matchesProperty (organization-wide view only; the property view is already one property).
        const matchesProperty = scope !== 'organization' || propertyFilter === 'all' || u.propertyId === propertyFilter;

        return matchesSearch && matchesTab && matchesStatus && matchesProperty;
      }),
    [users, searchQuery, selectedTab, statusFilter, scope, propertyFilter]
  );

  // Stable list callbacks; row handlers are read through a ref so they always see the latest state.
  const rowHandlersRef = useRef({ handleUserPress, handleApprove });
  rowHandlersRef.current = { handleUserPress, handleApprove };
  const renderUserItem = useCallback(
    ({ item }: { item: UserWithMembership }) => (
      <UserCard
        user={item}
        onPress={() => rowHandlersRef.current.handleUserPress(item)}
        colors={colors}
        canApprove={canApprove}
        isActing={actingUserId === item.id}
        onApprove={() => rowHandlersRef.current.handleApprove(item)}
        onReject={() => setRejectTarget(item)}
        showProperty={scope === 'organization'}
      />
    ),
    [colors, canApprove, actingUserId, scope]
  );
  const renderUserSeparator = useCallback(() => <View style={styles.separator} />, [styles.separator]);

  const totalCount = users.length;
  const activeCount = users.filter((u) => u.is_active).length;
  const pendingCount = users.filter((u) => isPendingUser(u)).length;

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen
        options={{
          headerShown: false,
        }}
      />

      {/* Modern Header */}
      <SafeBlurView
        intensity={80}
        tint={tp.blurTint}
        style={[styles.header, { paddingTop: insets.top + 10 }]}
      >
        <View style={styles.headerTop}>
          <TouchableOpacity onPress={moduleBack} style={styles.backBtn}>
            <Ionicons name="chevron-back" size={24} color={tp.text} />
          </TouchableOpacity>
          <View style={styles.headerTitleWrap}>
            <Text style={[styles.headerTitleMain, { color: tp.text }]}>{scope === 'organization' ? 'Organization Users' : 'Team'}</Text>
            <Text style={[styles.headerSubtitleMain, { color: tp.accent('#94A3B8') }]}>
              {totalCount} members · {activeCount} active{pendingCount > 0 ? ` · ${pendingCount} pending` : ''}
            </Text>
          </View>
          {/* Web UserDirectory header "Client Onboarding QR" (shown with the directory; route needs property access). */}
          {!isLoading && !listError ? (
            <TouchableOpacity
              style={[styles.headerAddBtn, { backgroundColor: 'rgba(20,184,166,0.35)', marginRight: 8 }]}
              onPress={() => setShowClientQR(true)}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Client Onboarding QR"
            >
              <QrCode size={18} color={tp.text} />
            </TouchableOpacity>
          ) : null}
          {/* Web InviteLinkGenerator is a master-admin tool (route is master-admin only). */}
          {permissions.isMasterAdmin && organizationId ? (
            <TouchableOpacity
              style={[styles.headerAddBtn, { backgroundColor: tp.fill(0.12), marginRight: 8 }]}
              onPress={() => setShowInviteLinks(true)}
              activeOpacity={0.8}
            >
              <Link2 size={18} color={tp.text} />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={[styles.headerAddBtn, { backgroundColor: colors.primaryFill }]}
            onPress={handleAddMember}
            activeOpacity={0.8}
          >
            <UserPlus size={18} color="#FFFFFF" />
          </TouchableOpacity>
        </View>

        {/* Property / organization-wide view (web org directory; organization user managers only) */}
        {permissions.canManageOrganization && organizationId ? (
          <View style={styles.scopeToggle}>
            {(['property', 'organization'] as DirectoryScope[]).map((key) => {
              const on = scope === key;
              return (
                <TouchableOpacity
                  key={key}
                  style={[styles.scopeBtn, on && styles.scopeBtnOn]}
                  onPress={() => {
                    setScope(key);
                    setSelectedTab('all');
                    setPropertyFilter('all');
                  }}
                  activeOpacity={0.8}
                >
                  <Text style={[styles.scopeText, on && styles.scopeTextOn]}>
                    {key === 'property' ? 'This Property' : 'Whole Organization'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        ) : null}
      </SafeBlurView>

      {/* Search Bar */}
      <View style={styles.searchContainer}>
        <SafeBlurView
          intensity={60}
          tint={tp.blurTint}
          style={[
            styles.searchBar,
            { borderWidth: 1, borderColor: tp.line(0.1), backgroundColor: tp.surface('rgba(15,23,42,0.65)'), overflow: 'hidden' },
          ]}
        >
          <LinearGradient
            colors={tp.isDark ? ['rgba(255,255,255,0.1)', 'rgba(255,255,255,0.04)', 'rgba(0,0,0,0.05)'] : ['rgba(255,255,255,0.5)', 'rgba(255,255,255,0.2)', 'rgba(255,255,255,0)']}
            style={StyleSheet.absoluteFill}
          />
          <TouchableOpacity
            onPress={() => Keyboard.dismiss()}
            activeOpacity={0.7}
            style={styles.searchIconBtn}
          >
            <Search size={16} color={tp.accent('#94A3B8')} />
          </TouchableOpacity>
          <TextInput
            style={[styles.searchInput, { color: tp.text }]}
            placeholder="Search members..."
            placeholderTextColor={tp.dk('#94A3B8', '#9CA3AF')}
            value={searchQuery}
            onChangeText={setSearchQuery}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
            onSubmitEditing={() => Keyboard.dismiss()}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <X size={16} color={tp.accent('#94A3B8')} />
            </TouchableOpacity>
          )}
        </SafeBlurView>
      </View>

      {/* Segmented Control */}
      <View style={styles.segmentWrapper}>
        <SegmentedControl
          selected={selectedTab}
          onSelect={setSelectedTab}
          colors={colors}
          tabs={availableRoles}
        />
      </View>

      {/* Status filter (web UserDirectory: all / pending / approved / active / inactive) */}
      <View style={styles.statusWrapper}>
        <SegmentedControl
          selected={statusFilter}
          onSelect={(key) => setStatusFilter(key as DirectoryStatusFilter)}
          colors={colors}
          tabs={statusTabs}
        />
      </View>

      {/* Property filter (web UserDirectory, organization-wide view; shown when there are properties) */}
      {scope === 'organization' && orgProperties.length > 0 ? (
        <View style={styles.statusWrapper}>
          <SegmentedControl
            selected={propertyFilter}
            onSelect={setPropertyFilter}
            colors={colors}
            tabs={propertyTabs}
          />
        </View>
      ) : null}

      {/* User List */}
      {isLoading ? (
        <LoadingState colors={colors} />
      ) : (
        <FlatList
          data={filteredUsers}
          keyExtractor={(item) => item.id}
          renderItem={renderUserItem}
          style={{ flex: 1 }}
          contentContainerStyle={styles.listContent}
          ItemSeparatorComponent={renderUserSeparator}
          ListEmptyComponent={
            listError ? (
              <View style={styles.emptyState}>
                <Text style={[styles.emptySubtitle, { color: colors.textSecondary }]}>{listError}</Text>
              </View>
            ) : (
              <EmptyState colors={colors} />
            )
          }
          refreshControl={
            <RefreshControl
              refreshing={pullRefreshing}
              onRefresh={onPullRefresh}
              tintColor="#7CB9A8"
              colors={['#7CB9A8']}
            />
          }
          showsVerticalScrollIndicator={false}
        />
      )}

      {/* User Detail Bottom Sheet */}
      {selectedUser && (
        <UserDetailSheet
          user={selectedUser}
          propertyId={propertyId || ''}
          organizationId={organizationId || ''}
          scope={scope}
          permissions={permissions}
          bottomSheetRef={userDetailSheetRef}
          colors={colors}
          onUpdate={refetch}
        />
      )}

      {/* Reject reason (web: prompt with a default reason; cancel aborts) */}
      <RejectReasonModal
        target={rejectTarget}
        onCancel={() => setRejectTarget(null)}
        onConfirm={(reason) => rejectTarget && handleReject(rejectTarget, reason)}
      />

      {/* Invite Member Bottom Sheet */}
      {propertyId && (
        <InviteMemberSheet
          bottomSheetRef={inviteSheetRef}
          propertyId={propertyId}
          organizationId={organizationId || ''}
          scope={scope}
          permissions={permissions}
          colors={colors}
          onSuccess={refetch}
        />
      )}

      {/* Client onboarding QR (web ClientQRGeneratorModal 'tenant-onboarding') */}
      {propertyId ? (
        <ClientOnboardingQRModal visible={showClientQR} propertyId={propertyId} onClose={() => setShowClientQR(false)} />
      ) : null}

      {/* Invite link generator (web InviteLinkGenerator, master admin) */}
      {permissions.isMasterAdmin && organizationId ? (
        <InviteLinkGeneratorModal
          visible={showInviteLinks}
          onClose={() => setShowInviteLinks(false)}
          organizationId={organizationId}
          defaultPropertyId={propertyId}
        />
      ) : null}

      {/* Mobile Footer */}



    </View>
  );
}

// ─── Styles ────────────────────────────────────────────────────────────────────

const makeStyles = (tp: ThemedPalette) => StyleSheet.create({
  scopeToggle: {
    flexDirection: 'row',
    marginTop: 12,
    padding: 3,
    borderRadius: 12,
    backgroundColor: tp.fill(0.06),
    borderWidth: 1,
    borderColor: tp.line(0.1),
  },
  scopeBtn: { flex: 1, paddingVertical: 8, borderRadius: 9, alignItems: 'center' },
  scopeBtnOn: { backgroundColor: tp.fill(0.15) },
  scopeText: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Bold', fontSize: 12 },
  scopeTextOn: { fontFamily: 'Urbanist-Bold', color: tp.text },
  statusWrapper: { paddingHorizontal: 16, paddingBottom: 12, marginTop: -4 },
  cardPropertyRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  cardPropertyText: { color: '#708F96', fontFamily: 'Urbanist-Bold', fontSize: 11, flexShrink: 1 },
  roleGroupLabel: {
    color: tp.ink(0.3),
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    letterSpacing: 1,
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  approvalRow: { flexDirection: 'row', gap: 8, marginTop: 8 },
  approveBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: '#059669' },
  approveBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.5, textTransform: 'uppercase' },
  rejectBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: 'rgba(244,63,94,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(244,63,94,0.35)',
  },
  rejectBtnText: { color: '#FB7185', fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.5, textTransform: 'uppercase' },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 24 },
  modalCard: {
    backgroundColor: tp.surface('#0f172a'),
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: tp.line(0.1),
  },
  modalTitle: { color: tp.text, fontFamily: 'Urbanist-Bold', fontSize: 17, marginBottom: 6 },
  modalSubtitle: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Regular', fontSize: 13, marginBottom: 12 },
  modalInput: {
    minHeight: 72,
    color: tp.text,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: tp.line(0.15),
    backgroundColor: tp.fill(0.05),
    padding: 12,
    textAlignVertical: 'top',
  },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 16 },
  modalCancelBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, backgroundColor: tp.fill(0.08) },
  modalCancelText: { color: tp.accent('#CBD5E1'), fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  modalRejectBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 10, backgroundColor: '#E11D48' },
  modalRejectText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 14 },
  container: {
    flex: 1,
  },
  header: {
    paddingHorizontal: 16,
    paddingBottom: 16,
    borderBottomWidth: 1.5,
    borderBottomColor: tp.line(0.12),
    zIndex: 10,
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: tp.fill(0.08),
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: tp.line(0.15),
  },
  headerTitleWrap: {
    alignItems: 'center',
    flex: 1,
  },
  headerTitleMain: {
    fontFamily: 'Urbanist-Regular', fontSize: 20,
        letterSpacing: -0.5,
    textAlign: 'center',
  },
  headerSubtitleMain: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
        marginTop: 1,
    textAlign: 'center',
  },
  headerAddBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: tp.line(0.15),
  },
  searchContainer: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    marginTop: 12,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    height: 44,
    borderRadius: 12,
    overflow: 'hidden',
  },
  searchInput: {
    flex: 1,
    fontFamily: 'Urbanist-Regular', fontSize: 14,
        paddingVertical: 0,
  },
  segmentWrapper: {
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  segmentScroll: {
    flexGrow: 0,
  },
  segmentScrollContent: {
    paddingRight: 16,
  },
  segmentContainer: {
    flexDirection: 'row',
    borderRadius: 12,
    padding: 3,
    overflow: 'hidden',
  },
  segmentItem: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 9,
  },
  segmentItemScroll: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 9,
    justifyContent: 'center',
    minWidth: 80,
  },
  segmentText: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
      },
  searchIconBtn: {
    padding: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segmentTextSelected: {
      },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 160,
  },
  separator: {
    height: 10,
  },
  userCardWrapper: {
    marginHorizontal: 16,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
    elevation: 3,
  },
  userCard: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 14,
    borderRadius: 18,
    overflow: 'hidden',
    backgroundColor: tp.surface('rgba(15,23,42,0.65)'),
    borderWidth: 1,
    borderColor: tp.line(0.1),
  },
  avatarCircle: {
    width: 48,
    height: 48,
    borderRadius: 24,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    flexShrink: 0,
  },
  avatarImage: {
    width: '100%',
    height: '100%',
  },
  avatarInitials: {
    fontFamily: 'Urbanist-Regular', fontSize: 16,
      },
  userCardInfo: {
    flex: 1,
    marginLeft: 12,
    minWidth: 0,
  },
  userCardNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 2,
  },
  userCardName: {
    fontFamily: 'Urbanist-Regular', fontSize: 15,
        flexShrink: 1,
  },
  roleBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    borderWidth: 1,
  },
  roleBadgeText: {
    fontFamily: 'Urbanist-Regular', fontSize: 10,
        textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  userCardEmail: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
        marginBottom: 4,
  },
  userCardMeta: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    marginRight: 4,
  },
  statusText: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
      },
  metaDivider: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
  },
  chevron: {
    marginLeft: 8,
    flexShrink: 0,
  },
  emptyState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 60,
    paddingHorizontal: 32,
  },
  emptyIconWrap: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    overflow: 'hidden',
  },
  emptyTitle: {
    fontFamily: 'Urbanist-Regular', fontSize: 18,
        textAlign: 'center',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontFamily: 'Urbanist-Regular', fontSize: 14,
        textAlign: 'center',
    lineHeight: 20,
  },
  loadingState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 60,
  },
  loadingText: {
    fontFamily: 'Urbanist-Regular', fontSize: 14,
        marginTop: 16,
  },
  // Bottom Sheet styles — Glassmorphic Dark
  sheetContent: { paddingHorizontal: 20, paddingBottom: 40 },
  sheetHeaderGrad: { borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingBottom: 8 },
  sheetHeader: { alignItems: 'center', paddingTop: 24, paddingBottom: 16 },
  sheetAvatarGlow: {
    width: 96, height: 96, borderRadius: 48,
    borderWidth: 1.5, borderColor: 'rgba(112,143,150,0.5)',
    alignItems: 'center', justifyContent: 'center', marginBottom: 14,
    shadowColor: '#708F96', shadowOpacity: 0.5, shadowRadius: 16, shadowOffset: { width: 0, height: 0 },
  },
  sheetAvatar: {
    width: 82, height: 82, borderRadius: 41,
    backgroundColor: 'rgba(112,143,150,0.2)',
    alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  sheetAvatarImage: { width: '100%', height: '100%' },
  sheetAvatarText: { fontFamily: 'Urbanist-Regular', fontSize: 30,  color: tp.text },
  sheetName: { fontFamily: 'Urbanist-Regular', fontSize: 22,  color: tp.text, marginBottom: 8, letterSpacing: -0.3 },
  sheetRoleBadge: { paddingHorizontal: 14, paddingVertical: 5, borderRadius: 20, borderWidth: 1, marginBottom: 8 },
  sheetRoleBadgeText: { fontFamily: 'Urbanist-Regular', fontSize: 10,  textTransform: 'uppercase', letterSpacing: 1 },
  sheetStatusBadge: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 5, borderRadius: 20 },
  sheetStatusDot: { width: 7, height: 7, borderRadius: 4 },
  sheetStatusText: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  sheetSection: {
    borderRadius: 18, borderWidth: 1,
    borderColor: tp.line(0.1),
    backgroundColor: tp.fill(0.05),
    overflow: 'hidden', marginBottom: 16,
  },
  detailRow: {
    flexDirection: 'row', alignItems: 'center',
    paddingVertical: 13, paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: tp.line(0.07),
  },
  detailIcon: { width: 28, alignItems: 'center' },
  detailContent: { flex: 1, marginLeft: 10 },
  detailLabel: { fontFamily: 'Urbanist-Regular', fontSize: 10,  textTransform: 'uppercase', letterSpacing: 1, color: tp.ink(0.4), marginBottom: 2 },
  detailValue: { fontFamily: 'Urbanist-Regular', fontSize: 14,  color: tp.text },
  sheetActions: { gap: 10 },
  actionButton: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 14, paddingHorizontal: 16,
    borderRadius: 16, borderWidth: 1,
    borderColor: tp.line(0.1),
    backgroundColor: tp.fill(0.05),
  },
  actionButtonDanger: { borderWidth: 1 },
  actionIconWrap: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  actionLeft: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  actionText: { fontFamily: 'Urbanist-Regular', fontSize: 15,  color: tp.text },
  rolePickerContainer: {
    borderRadius: 16, borderWidth: 1,
    borderColor: tp.line(0.1),
    backgroundColor: tp.fill(0.04),
    padding: 10, marginBottom: 4,
  },
  roleOption: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12,
  },
  roleOptionText: { fontFamily: 'Urbanist-Regular', fontSize: 14,  color: tp.text },
  roleOptionDot: { width: 8, height: 8, borderRadius: 4 },
  confirmDeleteContainer: {
    borderRadius: 16, borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.3)',
    backgroundColor: 'rgba(239,68,68,0.08)',
    padding: 18,
  },
  confirmDeleteText: { fontFamily: 'Urbanist-Regular', fontSize: 14,  color: tp.accent('#FCA5A5'), textAlign: 'center', marginBottom: 14 },
  confirmDeleteButtons: { flexDirection: 'row', gap: 10, justifyContent: 'center' },


  // Invite Sheet styles — Rebuilt glassmorphism
  inviteHeader: {
    alignItems: 'center',
    paddingVertical: 20,
    overflow: 'hidden',
    borderRadius: 20,
  },
  inviteHeaderGrad: {
    width: '100%',
    alignItems: 'center',
    paddingVertical: 20,
    borderRadius: 20,
  },
  inviteIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(112,143,150,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
    borderWidth: 1,
    borderColor: 'rgba(112,143,150,0.3)',
  },
  inviteTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
    color: tp.text,
    marginBottom: 6,
  },
  inviteSubtitle: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    color: tp.ink(0.45),
    textAlign: 'center',
    paddingHorizontal: 20,
  },
  modeToggleContainer: {
    flexDirection: 'row',
    backgroundColor: tp.fill(0.04),
    borderRadius: 14,
    padding: 4,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: tp.line(0.06),
  },
  modeToggleBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  modeToggleActive: {
    backgroundColor: '#4F6E75',
  },
  modeToggleText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
    color: tp.ink(0.5),
  },
  modeToggleTextActive: {
    color: '#FFFFFF',
  },
  inviteForm: {
    gap: 14,
    marginBottom: 20,
  },
  glassInputGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: tp.fill(0.03),
    borderRadius: 16,
    borderWidth: 1,
    borderColor: tp.line(0.08),
    paddingHorizontal: 14,
    height: 52,
    overflow: 'hidden',
  },
  glassInputIcon: {
    width: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glassInput: {
    flex: 1,
    height: 52,
    fontFamily: 'Urbanist-Regular', fontSize: 15,
    color: tp.text,
    marginLeft: 8,
  },
  inputGroup: {},
  sectionLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    color: tp.ink(0.35),
    textTransform: 'uppercase',
    letterSpacing: 1.2,
    marginBottom: 10,
  },
  alertCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(239,68,68,0.06)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.2)',
  },
  alertText: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    color: tp.accent('#FCA5A5'),
    flex: 1,
  },
  roleSelectorContainer: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  roleChip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: tp.line(0.1),
    backgroundColor: tp.fill(0.04),
  },
  roleChipActive: {
    backgroundColor: '#4F6E75',
    borderColor: '#4F6E75',
  },
  roleChipText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
    color: tp.ink(0.6),
  },
  roleChipTextActive: {
    color: '#FFFFFF',
  },
  inviteActions: {
    gap: 10,
    marginTop: 8,
  },
  submitBtn: {
    height: 52,
    borderRadius: 16,
    overflow: 'hidden',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  submitBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
    color: '#FFFFFF',
  },
  cancelBtn: {
    height: 48,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 15,
    color: tp.ink(0.5),
  },
  skillListContainer: {
    gap: 8,
    marginTop: 4,
  },
  skillItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: tp.line(0.08),
    backgroundColor: tp.fill(0.03),
  },
  skillItemActive: {
    backgroundColor: 'rgba(112,143,150,0.12)',
    borderColor: 'rgba(112,143,150,0.35)',
  },
  skillItemText: {
    fontFamily: 'Urbanist-Medium', fontSize: 14,
    color: tp.ink(0.7),
  },
  skillItemTextActive: {
    fontFamily: 'Urbanist-SemiBold', color: tp.text,
  },
  skillCheckbox: {
    width: 20,
    height: 20,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: tp.line(0.15),
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
  },
  skillCheckboxActive: {
    backgroundColor: '#4F6E75',
    borderColor: '#4F6E75',
  },
});
const useStyles = createThemedStyles(makeStyles);
