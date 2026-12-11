// @ts-nocheck
import React, { useEffect, useState, useCallback, useRef, useMemo } from 'react';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import {
  View,
  Text,
  TouchableOpacity,
  FlatList,
  ActivityIndicator,
  Alert,
  Platform,
  StyleSheet,
  Image,
  TextInput,
  KeyboardAvoidingView,
  BackHandler,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { toast } from '@/lib/toast';
import * as haptics from '@/lib/haptics';
import IconButton from '@/components/ui/IconButton';
import PageTransition from '@/components/ui/PageTransition';
import SkeletonLoader from '@/components/ui/SkeletonLoader';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { BottomSheetModal, BottomSheetFlatList, BottomSheetBackdrop } from '@gorhom/bottom-sheet';
import { useTheme } from '@/context';
import { useTenantGlass, type TenantGlass } from '@/components/tenant/tenantGlass';
import { Colors } from '@/constants/Colors';
import SafeBlurView from '@/components/ui/SafeBlurView';
import {
  getCompaniesWithCreditsApi,
  updateMeetingRoomCreditsApi,
} from '@/services/meetingRoomService';
import {
  fetchUsersList,
  manageCompanyMemberApi,
} from '@/utils/api/mobileApi';
import {
  ChevronLeft,
  Building2,
  Users,
  CreditCard,
  ChevronDown,
  ChevronUp,
  Save,
  CheckCircle2,
  Plus,
  Trash2,
  History,
} from 'lucide-react-native';
import AdminCreditsPanel from '@/components/meeting-rooms/AdminCreditsPanel';
import AdminSlotManager from '@/components/meeting-rooms/AdminSlotManager';
import CreditHistorySheet from '@/components/meeting-rooms/CreditHistorySheet';

// Dimmed backdrop; tap outside closes the sheet
const renderSheetBackdrop = (props: any) => (
  <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" opacity={0.5} />
);

// The companies route joins every credit row for the company; use the one for this property (web merges by company_id per property).
function getCompanyCredit(company: any, propertyId: string) {
  const credits = Array.isArray(company?.credits) ? company.credits : company?.credits ? [company.credits] : [];
  return credits.find((c: any) => c?.property_id === propertyId) ?? null;
}

function formatRemainingHours(hours: number): string {
  const num = typeof hours === 'string' ? parseFloat(hours) : hours;
  const h = Math.floor(num);
  const m = Math.round((num - h) * 60);
  return `${h} hour${h !== 1 ? 's' : ''} ${m} minute${m !== 1 ? 's' : ''}`;
}

export default function AdminCreditsScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const g = useTenantGlass();
  const styles = React.useMemo(() => makeStyles(g), [g]);
  const insets = useSafeAreaInsets();


  const [expandedId, setExpandedId] = useState<string | null>(null);
  // Web AdminRoomManager tabs: Companies (CompanyKanban), Tenants + refill requests (AdminCreditsPanel), Slots (AdminSlotManager).
  const [activeTab, setActiveTab] = useState<'companies' | 'tenants' | 'slots'>('companies');
  const [pendingRefills, setPendingRefills] = useState(0);
  const [companyHistory, setCompanyHistory] = useState<{ id: string; name: string } | null>(null);

  // Editing state
  const [editHours, setEditHours] = useState<Record<string, string>>({});
  const [editRemainingHours, setEditRemainingHours] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  // Users state
  const addMemberSheetRef = useRef<BottomSheetModal>(null);
  // Android back closes the add-member sheet instead of leaving the screen
  const [memberSheetOpen, setMemberSheetOpen] = useState(false);
  useEffect(() => {
    if (!memberSheetOpen) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      addMemberSheetRef.current?.dismiss();
      return true;
    });
    return () => sub.remove();
  }, [memberSheetOpen]);
  const snapPoints = useMemo(() => ['60%', '90%'], []);
  const [usersList, setUsersList] = useState<any[]>([]);
  const [isUsersLoading, setIsUsersLoading] = useState(false);
  const [selectedCompanyId, setSelectedCompanyId] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!propertyId) return [] as any[];
    try {
      const res = await getCompaniesWithCreditsApi(propertyId);
      if (res.error) throw new Error(res.error);
      return res.companies || [];
    } catch (e: any) {
      toast.fromError(e, "Couldn't load companies.");
      return [] as any[];
    }
  }, [propertyId]);

  const { data: companies = [], isLoading, isFetching, refetch } = useServerQuery<any[]>(
    queryKeys.property.roomsAdminCredits(propertyId),
    fetchData,
    { staleTime: 1000 * 60 * 5 }
  );

  // Values as loaded from the server, so a save only sends what the admin actually changed.
  const [loadedHours, setLoadedHours] = useState<Record<string, string>>({});
  const [loadedRemaining, setLoadedRemaining] = useState<Record<string, string>>({});

  useEffect(() => {
    if (companies.length === 0) return;
    const initHours: Record<string, string> = {};
    const initRemaining: Record<string, string> = {};
    companies.forEach((comp: any) => {
      const credit = getCompanyCredit(comp, propertyId);
      initHours[comp.id] = String(Number(credit?.monthly_hours ?? 0));
      initRemaining[comp.id] = String(Number(credit?.remaining_hours ?? 0));
    });
    setEditHours(initHours);
    setEditRemainingHours(initRemaining);
    setLoadedHours(initHours);
    setLoadedRemaining(initRemaining);
  }, [companies, propertyId]);



  const handleSave = async (companyId: string) => {
    if (savingId) return;
    setSavingId(companyId);
    try {
      const monthlyChanged = (editHours[companyId] ?? '') !== (loadedHours[companyId] ?? '');
      const remainingChanged = (editRemainingHours[companyId] ?? '') !== (loadedRemaining[companyId] ?? '');
      if (!monthlyChanged && !remainingChanged) {
        toast.info('No changes', 'Change the quota or the remaining hours first.');
        return;
      }

      const monthly = parseFloat(editHours[companyId] || '0');
      const remaining = parseFloat(editRemainingHours[companyId] || '0');

      if ((monthlyChanged && (isNaN(monthly) || monthly < 0)) || (remainingChanged && (isNaN(remaining) || remaining < 0))) {
        throw new Error('Invalid hours format');
      }

      // Only send what changed: the route recalculates the balance from a quota change, and an
      // untouched balance must never be overwritten.
      const res = await updateMeetingRoomCreditsApi({
        propertyId,
        companyId,
        monthlyHours: monthlyChanged ? monthly : undefined,
        remainingHours: remainingChanged ? remaining : undefined,
      });

      if (res.error) {
        throw new Error(res.error);
      }

      toast.success('Credits updated');
      refetch(); // Refresh to get latest DB state
    } catch (e: any) {
      toast.fromError(e, "Couldn't save the credits.");
    } finally {
      setSavingId(null);
    }
  };

  const loadUsers = async (companyId: string) => {
    setIsUsersLoading(true);
    try {
      const res = await fetchUsersList(undefined, propertyId);
      if (!res.users) {
        setUsersList([]);
        return;
      }

      // Users already in any company of this property (members come joined from /api/companies).
      const assignedUserIds = new Set<string>();
      companies.forEach((comp: any) => {
        (comp.members || []).forEach((m: any) => {
          const uid = m.user_id || m.user?.id;
          if (uid) assignedUserIds.add(uid);
        });
      });

      // 4. Filter: client/tenant roles only AND not already in another company
      const CLIENT_ROLES = new Set([
        'tenant', 'vendor', 'food_vendor', 'maintenance_vendor', 'super_tenant',
      ]);

      const eligibleUsers = res.users.filter((u: any) => {
        const role = (u.propertyRole || '').toLowerCase();
        return CLIENT_ROLES.has(role) && !assignedUserIds.has(u.id);
      });

      setUsersList(eligibleUsers);
    } catch (e: any) {
      console.error(e);
    } finally {
      setIsUsersLoading(false);
    }
  };

  const handleManageMember = async (companyId: string, userId: string, action: 'add' | 'remove') => {
    try {
      const res = await manageCompanyMemberApi(companyId, userId, action);
      if (res.error) throw new Error(res.error);
      if (action === 'add') addMemberSheetRef.current?.dismiss();
      refetch(); // Refresh to get latest DB state
      toast.success(action === 'add' ? 'Member added' : 'Member removed');
    } catch (e: any) {
      toast.fromError(e, action === 'add' ? "Couldn't add the member." : "Couldn't remove the member.");
    }
  };

  const renderCompany = ({ item }: { item: any }) => {
    const isExpanded = expandedId === item.id;
    const credit = getCompanyCredit(item, propertyId);
    const members = item.members || [];
    const isSaving = savingId === item.id;

    return (
      <View style={styles.companyCard}>
        <SafeBlurView intensity={40} tint={g.blurTint} style={styles.cardInner}>
          <LinearGradient
            colors={g.isDark ? ['rgba(255,255,255,0.06)', 'rgba(255,255,255,0.02)'] : ['rgba(255,255,255,0.9)', 'rgba(255,255,255,0.75)']}
            style={StyleSheet.absoluteFill}
          />
          
          <TouchableOpacity 
            style={styles.cardHeader} 
            activeOpacity={0.7}
            onPress={() => setExpandedId(isExpanded ? null : item.id)}
          >
            {item.logo_url ? (
              <Image resizeMethod="resize" source={{ uri: item.logo_url }} style={styles.companyLogo} />
            ) : (
              <View style={styles.companyLogoPlaceholder}>
                <Building2 size={24} color="#708F96" />
              </View>
            )}
            
            <View style={styles.companyInfo}>
              <Text style={styles.companyName}>{item.name}</Text>
              <Text style={styles.memberCount}>{members.length} Members</Text>
            </View>

            <View style={styles.expandIcon}>
              {isExpanded ? <ChevronUp size={20} color={g.pick('#94A3B8', '#64748B')} /> : <ChevronDown size={20} color={g.pick('#94A3B8', '#64748B')} />}
            </View>
          </TouchableOpacity>

          {isExpanded && (
            <View style={styles.expandedContent}>
              <View style={styles.divider} />
              
              <Text style={styles.sectionTitle}>Assign Company Credits</Text>
              <View style={styles.creditForm}>
                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>Monthly Quota (Hours)</Text>
                  <TextInput
                    style={styles.input}
                    value={editHours[item.id]}
                    onChangeText={(v) => setEditHours(prev => ({ ...prev, [item.id]: v }))}
                    keyboardType="numeric"
                    placeholder="0"
                    placeholderTextColor={g.ink(0.2)}
                  />
                </View>
                <View style={styles.inputGroup}>
                  <Text style={styles.inputLabel}>Remaining (Hours)</Text>
                  <TextInput
                    style={styles.input}
                    value={editRemainingHours[item.id]}
                    onChangeText={(v) => setEditRemainingHours(prev => ({ ...prev, [item.id]: v }))}
                    keyboardType="numeric"
                    placeholder="0"
                    placeholderTextColor={g.ink(0.2)}
                  />
                  {editRemainingHours[item.id] && !isNaN(parseFloat(editRemainingHours[item.id])) && (
                    <Text style={{ fontSize: 11, color: g.ink(0.5), marginTop: 6, fontFamily: 'Urbanist-SemiBold' }}>
                      {formatRemainingHours(parseFloat(editRemainingHours[item.id]))} remaining
                    </Text>
                  )}
                </View>
              </View>

              <TouchableOpacity 
                style={[styles.saveBtn, isSaving && styles.saveBtnDisabled]} 
                onPress={() => handleSave(item.id)}
                disabled={isSaving}
              >
                {isSaving ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Save size={16} color="#FFFFFF" />
                    <Text style={styles.saveBtnText}>Save Credits</Text>
                  </>
                )}
              </TouchableOpacity>

              {credit && (
                <TouchableOpacity
                  style={styles.historyBtn}
                  onPress={() => setCompanyHistory({ id: item.id, name: item.name })}
                >
                  <History size={15} color={g.pick('#CBD5E1', '#334155')} />
                  <Text style={styles.historyBtnText}>View Credit History</Text>
                </TouchableOpacity>
              )}

              <View style={styles.divider} />
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <Text style={[styles.sectionTitle, { marginBottom: 0 }]}>Aligned Tenants</Text>
                <TouchableOpacity 
                  onPress={() => { 
                    setSelectedCompanyId(item.id);
                    loadUsers(item.id); 
                    addMemberSheetRef.current?.present(); 
                  }}
                >
                  <Text style={{ color: g.accent, fontFamily: 'Urbanist-Bold', fontSize: 14 }}>+ Add Client</Text>
                </TouchableOpacity>
              </View>
              
              {members.length === 0 ? (
                <Text style={styles.noMembersText}>No members assigned to this company.</Text>
              ) : (
                <View style={styles.membersList}>
                  {members.map((m: any, idx: number) => (
                    <View key={m.user?.id || idx} style={styles.memberItem}>
                      {m.user?.user_photo_url ? (
                        <Image resizeMethod="resize" source={{ uri: m.user.user_photo_url }} style={styles.memberAvatar} />
                      ) : (
                        <View style={styles.memberAvatarPlaceholder}>
                          <Users size={14} color="#94A3B8" />
                        </View>
                      )}
                      <View style={styles.memberInfo}>
                        <Text style={styles.memberName}>{m.user?.full_name || 'Unknown'}</Text>
                        <Text style={styles.memberEmail}>{m.user?.email || 'No email'}</Text>
                      </View>
                      <TouchableOpacity onPress={() => handleManageMember(item.id, m.user?.id, 'remove')} style={{ padding: 4 }}>
                        <Trash2 size={18} color="#EF4444" />
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}

            </View>
          )}
        </SafeBlurView>
      </View>
    );
  };

  return (
    <KeyboardAvoidingView style={[styles.container, { backgroundColor: colors.background }]} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
      <SafeBlurView intensity={80} tint={g.blurTint} style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <IconButton accessibilityLabel="Back" onPress={() => router.back()} style={[styles.backBtn, { width: 44, height: 44, borderRadius: 22 }]}>
          <ChevronLeft size={24} color={g.ink()} />
        </IconButton>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle}>
            {activeTab === 'companies' ? 'Company Credits' : activeTab === 'tenants' ? 'Tenant Credits' : 'Time Slots'}
          </Text>
          <Text style={styles.headerSubtitle}>
            {activeTab === 'slots' ? 'Quick-pick booking slots' : 'Manage meeting room limits'}
          </Text>
        </View>
        {activeTab === 'companies' ? (
          <IconButton
            accessibilityLabel="Add company"
            style={[styles.backBtn, { width: 44, height: 44, borderRadius: 22 }]}
            onPress={() => router.push(`/property/${propertyId}/rooms/add-company`)}
          >
            <Plus size={24} color={g.ink()} />
          </IconButton>
        ) : (
          <View style={{ width: 44 }} />
        )}
      </SafeBlurView>

      <View style={styles.tabBar}>
        {[
          { key: 'companies', label: 'Companies' },
          { key: 'tenants', label: 'Tenants' },
          { key: 'slots', label: 'Slots' },
        ].map((t) => (
          <TouchableOpacity
            key={t.key}
            style={[styles.tab, activeTab === t.key && styles.tabActive]}
            onPress={() => {
              if (t.key !== activeTab) haptics.select();
              setActiveTab(t.key as any);
            }}
          >
            <Text style={[styles.tabText, activeTab === t.key && styles.tabTextActive]}>{t.label}</Text>
            {t.key === 'tenants' && pendingRefills > 0 && (
              <View style={styles.tabBadge}>
                <Text style={styles.tabBadgeText}>{pendingRefills}</Text>
              </View>
            )}
          </TouchableOpacity>
        ))}
      </View>

      <PageTransition key={activeTab}>
      {activeTab === 'tenants' ? (
        <AdminCreditsPanel propertyId={propertyId} onPendingCountChange={setPendingRefills} />
      ) : activeTab === 'slots' ? (
        <AdminSlotManager />
      ) : isLoading ? (
        <View style={{ flex: 1, padding: 16 }}>
          <SkeletonLoader type="list" count={4} />
        </View>
      ) : (
        <FlatList
          data={companies}
          keyExtractor={(item) => item.id}
          renderItem={renderCompany}
          contentContainerStyle={[styles.listContent, { paddingBottom: insets.bottom + 40 }]}
          showsVerticalScrollIndicator={false}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Building2 size={48} color={g.ink(0.2)} />
              <Text style={styles.emptyTitle}>No Companies Found</Text>
              <Text style={styles.emptySubtitle}>There are no companies registered in this property.</Text>
            </View>
          }
        />
      )}
      </PageTransition>

      <CreditHistorySheet
        visible={!!companyHistory}
        propertyId={propertyId}
        companyId={companyHistory?.id}
        title={companyHistory?.name ?? ''}
        onClose={() => setCompanyHistory(null)}
      />

      <BottomSheetModal
        ref={addMemberSheetRef}
        index={0}
        snapPoints={snapPoints}
        backdropComponent={renderSheetBackdrop}
        onChange={(i: number) => setMemberSheetOpen(i >= 0)}
        onDismiss={() => setMemberSheetOpen(false)}
        backgroundStyle={{ backgroundColor: g.pick('#1E293B', '#FFFFFF') }}
        handleIndicatorStyle={{ backgroundColor: '#94A3B8' }}
      >
        <View style={styles.sheetContent}>
          <Text style={styles.sheetTitle}>Select User to Add</Text>
          {isUsersLoading ? (
            <View style={{ padding: 16 }}>
              <SkeletonLoader type="list" count={3} />
            </View>
          ) : (
            <BottomSheetFlatList
              data={usersList}
              keyExtractor={(item) => item.id}
              contentContainerStyle={{ paddingBottom: 40 }}
              renderItem={({ item }) => (
                <TouchableOpacity 
                  style={styles.sheetUserItem}
                  onPress={() => {
                    if (selectedCompanyId) {
                      handleManageMember(selectedCompanyId, item.id, 'add');
                    }
                  }}
                >
                  {item.user_photo_url ? (
                    <ExpoImage source={{ uri: item.user_photo_url }} style={styles.sheetUserAvatar} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                  ) : (
                    <View style={styles.sheetUserAvatarPlaceholder}>
                      <Users size={16} color="#94A3B8" />
                    </View>
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.sheetUserName}>{item.full_name}</Text>
                    <Text style={styles.sheetUserEmail}>{item.email}</Text>
                  </View>
                  <Plus size={20} color="#708F96" />
                </TouchableOpacity>
              )}
            />
          )}
        </View>
      </BottomSheetModal>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (g: TenantGlass) => StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: g.line(0.1),
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: g.glass(0.08),
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleWrap: { flex: 1, alignItems: 'center' },
  headerTitle: { fontSize: 18, fontFamily: 'Poppins-SemiBold', color: g.ink() },
  headerSubtitle: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: g.pick('#94A3B8', '#475569') },
  loadingState: { flex: 1, justifyContent: 'center', alignItems: 'center' },
  loadingText: { color: g.pick('#94A3B8', '#475569'), marginTop: 12, fontFamily: 'Urbanist-Medium' },
  listContent: { padding: 16 },
  companyCard: {
    marginBottom: 12,
    borderRadius: 16,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: g.line(0.1),
  },
  cardInner: { padding: 16 },
  cardHeader: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  companyLogo: { width: 48, height: 48, borderRadius: 12, backgroundColor: '#FFF' },
  companyLogoPlaceholder: { width: 48, height: 48, borderRadius: 12, backgroundColor: g.glass(0.05), alignItems: 'center', justifyContent: 'center' },
  companyInfo: { flex: 1 },
  companyName: { fontSize: 16, fontFamily: 'Poppins-SemiBold', color: g.ink() },
  memberCount: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: g.pick('#94A3B8', '#475569'), marginTop: 2 },
  expandIcon: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  expandedContent: { marginTop: 16 },
  divider: { height: 1, backgroundColor: g.line(0.1), marginVertical: 16 },
  sectionTitle: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: g.ink(), marginBottom: 12 },
  creditForm: { flexDirection: 'row', gap: 12, marginBottom: 16 },
  inputGroup: { flex: 1 },
  inputLabel: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: g.pick('#94A3B8', '#475569'), textTransform: 'uppercase', marginBottom: 6 },
  input: { backgroundColor: g.recess(0.2), borderWidth: 1, borderColor: g.line(0.1), borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, color: g.ink(), fontFamily: 'Urbanist-Bold', fontSize: 16 },
  saveBtn: { backgroundColor: '#4F6E75', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderRadius: 10 },
  saveBtnDisabled: { opacity: 0.7 },
  saveBtnText: { color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 14 },
  historyBtn: { marginTop: 10, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 10, borderRadius: 10, borderWidth: 1, borderColor: g.line(0.15) },
  historyBtnText: { color: g.pick('#CBD5E1', '#334155'), fontFamily: 'Urbanist-Bold', fontSize: 13 },
  tabBar: { flexDirection: 'row', marginHorizontal: 16, marginTop: 12, backgroundColor: g.glass(0.06), borderRadius: 12, padding: 4 },
  tab: { flex: 1, flexDirection: 'row', gap: 6, paddingVertical: 9, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  tabActive: { backgroundColor: g.glass(0.12) },
  tabText: { fontSize: 13, fontFamily: 'Urbanist-SemiBold', color: g.pick('#94A3B8', '#475569') },
  tabTextActive: { color: g.ink() },
  tabBadge: { minWidth: 16, height: 16, borderRadius: 8, backgroundColor: '#F43F5E', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  tabBadgeText: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#FFF' },
  noMembersText: { fontSize: 13, color: g.pick('#94A3B8', '#475569'), fontFamily: 'Urbanist-Medium', fontStyle: 'italic' },
  membersList: { gap: 12 },
  memberItem: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12, backgroundColor: g.recess(0.15), borderRadius: 12 },
  memberAvatar: { width: 36, height: 36, borderRadius: 18 },
  memberAvatarPlaceholder: { width: 36, height: 36, borderRadius: 18, backgroundColor: g.glass(0.1), alignItems: 'center', justifyContent: 'center' },
  memberInfo: { flex: 1 },
  memberName: { fontSize: 14, fontFamily: 'Urbanist-Bold', color: g.ink() },
  memberEmail: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: g.pick('#94A3B8', '#475569') },
  emptyState: { alignItems: 'center', paddingVertical: 40 },
  emptyTitle: { fontSize: 18, fontFamily: 'Poppins-SemiBold', color: g.ink(), marginTop: 16 },
  emptySubtitle: { fontSize: 13, fontFamily: 'Urbanist-Medium', color: g.pick('#94A3B8', '#475569'), textAlign: 'center', marginTop: 8 },
  sheetContent: { flex: 1, padding: 16 },
  sheetTitle: { fontSize: 18, fontFamily: 'Poppins-SemiBold', color: g.ink(), marginBottom: 16 },
  sheetUserItem: { flexDirection: 'row', alignItems: 'center', padding: 12, borderBottomWidth: 1, borderBottomColor: g.line(0.1), gap: 12 },
  sheetUserAvatar: { width: 40, height: 40, borderRadius: 20 },
  sheetUserAvatarPlaceholder: { width: 40, height: 40, borderRadius: 20, backgroundColor: g.glass(0.1), alignItems: 'center', justifyContent: 'center' },
  sheetUserName: { fontSize: 16, fontFamily: 'Urbanist-Bold', color: g.ink() },
  sheetUserEmail: { fontSize: 13, fontFamily: 'Urbanist-Medium', color: g.pick('#94A3B8', '#475569') },
});
