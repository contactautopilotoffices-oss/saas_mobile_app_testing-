// @ts-nocheck

import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Modal,
  TextInput,
  FlatList,
} from 'react-native';
import { useTheme } from '@/context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useLocalSearchParams, Redirect } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { apiFetch } from '@/utils/api/mobileApi';
import { Colors } from '@/constants/Colors';
import { useDashboardStore } from '@/stores/dashboardStore';
import { serverApi } from '@/lib/serverApi';
import { AutopilotLogo } from '@/components/ui/AutopilotLogo';
import TasksEntryButton from '@/components/tasks/TasksEntryButton';
import BookRoomEntryButton from '@/components/book-room/BookRoomEntryButton';
import { hasHrNavRole } from '@/utils/roleNavFilter';

interface PropertyItem {
  id: string;
  role: string;
}

const ROLE_LABELS: Record<string, string> = {
  property_admin: 'Property Admin',
  tenant: 'Tenant',
  security: 'Security',
  staff: 'Staff',
  mst: 'MST',
  vendor: 'Vendor',
};

const ROLE_ICONS: Record<string, string> = {
  property_admin: 'business',
  tenant: 'home',
  security: 'shield-checkmark',
  staff: 'people',
  mst: 'construct',
  vendor: 'briefcase',
};

export default function PropertySelectionScreen() {
  // Follows the in-app theme choice (Settings → Appearance), not the phone setting.
  const { theme: colorScheme } = useTheme();
  const theme = Colors[colorScheme];
  const router = useRouter();
  const params = useLocalSearchParams<{ properties?: string; from?: string }>();
  const { signOut, membership } = useAuth();
  // HR users land on /hr (web login/page.tsx:363-364). They only use this screen to switch into a property
  // from the HR drawer's "Properties" item (from=hr); any other route here sends them to their workspace.
  const isHrUser = hasHrNavRole(membership);
  const sendHrToWorkspace = isHrUser && params.from !== 'hr';

  const [properties, setProperties] = useState<PropertyItem[]>([]);
  const [propertyNames, setPropertyNames] = useState<Record<string, string>>({});
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');

  // Parse properties from route params OR self-fetch for org-level admins
  useEffect(() => {
    if (sendHrToWorkspace) return; // redirected to /hr below; don't auto-open a property
    if (params.properties) {
      try {
        const parsed: PropertyItem[] = JSON.parse(params.properties);
        setProperties(parsed);
        if (parsed.length === 1) {
          setSelectedId(parsed[0].id);
          useDashboardStore.getState().setSelectedPropertyId(parsed[0].id);
          // Cache kept: with one property there is nothing to mix up, and wiping it threw away every
          // cached page (2026-11-24: pages must show their last data instantly).
          router.push(`/property/${parsed[0].id}`);
        } else if (parsed.length > 0) {
          setSelectedId(parsed[0].id);
        }
      } catch {
        console.error('Failed to parse properties from route params');
      }
    } else if (membership?.org_id && membership?.org_role) {
      // No properties param — org-level admin with no property memberships yet
      // Fetch ALL properties from this org so they can pick one
      setLoading(true);
      apiFetch<{ success: boolean; data: Array<{ id: string; name: string }> }>(`/api/organizations/${membership.org_id}/properties`)
        .then((res) => {
          if (res.success && res.data) {
            const orgRole = membership.org_role || 'member';
            const orgProps: PropertyItem[] = res.data.map(p => ({ id: p.id, role: orgRole }));
            setProperties(orgProps);
            if (orgProps.length === 1) {
              setSelectedId(orgProps[0].id);
              useDashboardStore.getState().setSelectedPropertyId(orgProps[0].id);
              router.push(`/property/${orgProps[0].id}`);
            } else if (orgProps.length > 0) {
              setSelectedId(orgProps[0].id);
            }
          }
          setLoading(false);
        })
        .catch(() => setLoading(false));
    }
  }, [params.properties, membership?.org_id, membership?.org_role, router, sendHrToWorkspace]);

  // Fetch property names for display
  useEffect(() => {
    if (properties.length === 0) return;

    const fetchNames = async () => {
      const ids = properties.map((p) => p.id);
      try {
        const res = await serverApi.query<any[]>({
          table: 'properties',
          action: 'select',
          select: 'id, name',
          filters: [{ op: 'in', column: 'id', values: ids }]
        });
        
        if (res.data) {
          const nameMap: Record<string, string> = {};
          res.data.forEach((p: any) => {
            nameMap[p.id] = p.name;
          });
          setPropertyNames(nameMap);
        }
      } catch (err) {
        console.error('Failed to fetch property names', err);
      }
    };

    fetchNames();
  }, [properties]);

  // Auto-redirect removed to allow explicit selection by the user
  // useEffect(() => {
  //   if (properties.length > 0) {
  //     const firstId = properties[0].id;
  //     router.replace(`/property/${firstId}`);
  //   }
  // }, [properties]);

  const handleContinue = async () => {
    if (!selectedId) return;
    setLoading(true);

    try {
      // The store's switchProperty / clearCache were removed with the React Query move (2026-11-23: Continue
      // threw "undefined is not a function" and nobody with two properties could get past this screen).
      useDashboardStore.getState().setSelectedPropertyId(selectedId);

      // Redirect to property root — role-based dashboard selection happens there
      router.push(`/property/${selectedId}`);
    } catch (err) {
      console.error('Property selection error:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    router.replace('/login');
  };

  const selectedProp = properties.find((p) => p.id === selectedId);
  const filteredProperties = properties.filter((p) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    const name = (propertyNames[p.id] || '').toLowerCase();
    const role = (ROLE_LABELS[p.role] || p.role).toLowerCase();
    return name.includes(q) || role.includes(q);
  });

  if (sendHrToWorkspace) return <Redirect href="/hr" />;

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      <ScrollView contentContainerStyle={styles.scrollContent}>
        <View style={[styles.card, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <View style={styles.logoContainer}>
            <AutopilotLogo size={40} />
          </View>
          <Text style={[styles.title, { color: theme.text }]}>
            Select a Property
          </Text>
          <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
            You have access to {properties.length}{' '}
            {properties.length === 1 ? 'property' : 'properties'}.
            Choose one to continue.
          </Text>

          {/* Dropdown Selector */}
          <View style={styles.dropdownSection}>
            <Text style={[styles.inputLabel, { color: theme.textSecondary }]}>
              CHOSEN PROPERTY / LOCATION
            </Text>
            <TouchableOpacity
              style={[
                styles.dropdownTrigger,
                {
                  borderColor: theme.border,
                  backgroundColor: theme.background,
                },
              ]}
              onPress={() => setDropdownOpen(true)}
              activeOpacity={0.7}
            >
              <View style={[styles.dropdownIconWrap, { backgroundColor: `${theme.primary}20` }]}>
                <Ionicons
                  name={(selectedProp ? ROLE_ICONS[selectedProp.role] || 'business' : 'business') as any}
                  size={20}
                  color={theme.primary}
                />
              </View>
              <View style={styles.dropdownInfo}>
                <Text style={[styles.dropdownSelectedName, { color: theme.text }]} numberOfLines={1}>
                  {selectedId ? propertyNames[selectedId] || 'Loading property...' : 'Select a property...'}
                </Text>
                <Text style={[styles.dropdownSelectedRole, { color: theme.textSecondary }]} numberOfLines={1}>
                  {selectedProp ? ROLE_LABELS[selectedProp.role] || selectedProp.role : 'Tap to choose from dropdown'}
                </Text>
              </View>
              <View style={styles.dropdownChevronWrap}>
                <Ionicons name="chevron-down" size={18} color={theme.textSecondary} />
              </View>
            </TouchableOpacity>
          </View>

          {/* Dropdown Modal Sheet */}
          <Modal
            visible={dropdownOpen}
            transparent
            animationType="slide"
            onRequestClose={() => setDropdownOpen(false)}
          >
            <View style={styles.modalOverlay}>
              <TouchableOpacity
                style={styles.modalBackdrop}
                activeOpacity={1}
                onPress={() => setDropdownOpen(false)}
              />
              <View style={[styles.modalSheet, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                <View style={styles.modalHandle} />
                <View style={styles.modalHeader}>
                  <View>
                    <Text style={[styles.modalTitle, { color: theme.text }]}>Choose Property</Text>
                    <Text style={[styles.modalSubtitle, { color: theme.textSecondary }]}>
                      {properties.length} locations available
                    </Text>
                  </View>
                  <TouchableOpacity
                    onPress={() => setDropdownOpen(false)}
                    style={[styles.modalCloseBtn, { backgroundColor: theme.border + '40' }]}
                  >
                    <Ionicons name="close" size={20} color={theme.text} />
                  </TouchableOpacity>
                </View>

                {/* Search Bar inside Dropdown */}
                {properties.length > 3 && (
                  <View style={[styles.modalSearchBox, { backgroundColor: theme.background, borderColor: theme.border }]}>
                    <Ionicons name="search" size={16} color={theme.textSecondary} />
                    <TextInput
                      style={[styles.modalSearchInput, { color: theme.text }]}
                      placeholder="Search property or role..."
                      placeholderTextColor={theme.textSecondary}
                      value={searchQuery}
                      onChangeText={setSearchQuery}
                      clearButtonMode="while-editing"
                    />
                  </View>
                )}

                {/* Property Option List */}
                <FlatList
                  data={filteredProperties}
                  keyExtractor={(p) => p.id}
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={styles.modalList}
                  renderItem={({ item: prop }) => {
                    const isSelected = selectedId === prop.id;
                    const iconName = ROLE_ICONS[prop.role] || 'business';
                    const roleLabel = ROLE_LABELS[prop.role] || prop.role;

                    return (
                      <TouchableOpacity
                        key={prop.id}
                        style={[
                          styles.modalItem,
                          {
                            borderColor: isSelected ? theme.primary : theme.border,
                            backgroundColor: isSelected ? `${theme.primary}12` : 'transparent',
                          },
                        ]}
                        onPress={() => {
                          setSelectedId(prop.id);
                          setDropdownOpen(false);
                          setSearchQuery('');
                        }}
                        activeOpacity={0.7}
                      >
                        <View style={[
                          styles.propertyIcon,
                          { backgroundColor: isSelected ? theme.primaryFill : theme.surface },
                        ]}>
                          <Ionicons
                            name={iconName as any}
                            size={20}
                            color={isSelected ? '#FFFFFF' : theme.textSecondary}
                          />
                        </View>
                        <View style={styles.propertyInfo}>
                          <Text style={[styles.propertyName, { color: theme.text }]}>
                            {propertyNames[prop.id] || 'Loading...'}
                          </Text>
                          <Text style={[styles.propertyRole, { color: theme.textSecondary }]}>
                            {roleLabel}
                          </Text>
                        </View>
                        {isSelected ? (
                          <Ionicons name="checkmark-circle" size={22} color={theme.primary} />
                        ) : (
                          <View style={[styles.radioOuter, { borderColor: theme.border }]} />
                        )}
                      </TouchableOpacity>
                    );
                  }}
                  ListEmptyComponent={
                    <View style={styles.emptyContainer}>
                      <Text style={[styles.emptyText, { color: theme.textSecondary }]}>
                        No properties match "{searchQuery}"
                      </Text>
                    </View>
                  }
                />
              </View>
            </View>
          </Modal>

          {/* Continue Button */}
          <TouchableOpacity
            style={[
              styles.continueButton,
              {
                backgroundColor: theme.primaryFill,
                opacity: !selectedId || loading ? 0.6 : 1,
              },
            ]}
            onPress={handleContinue}
            disabled={!selectedId || loading}
            activeOpacity={0.8}
          >
            {loading ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <View style={styles.continueRow}>
                <Text style={styles.continueText}>Continue</Text>
                <Ionicons name="arrow-forward" size={18} color="#FFFFFF" />
              </View>
            )}
          </TouchableOpacity>

          {/* HR users came here from their workspace: way back without picking a property */}
          {isHrUser && (
            <TouchableOpacity
              style={[styles.hrWorkspaceButton, { borderColor: theme.border }]}
              onPress={() => router.replace('/hr')}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel="Back to HR workspace"
            >
              <Ionicons name="shield-checkmark-outline" size={18} color={theme.text} />
              <Text style={[styles.hrWorkspaceText, { color: theme.text }]}>Back to HR workspace</Text>
            </TouchableOpacity>
          )}

          {/* Task Manager is org-wide: reachable without picking a property (HR / Tech users) */}
          <TasksEntryButton style={{ marginBottom: 12 }} />

          {/* HR / CRM users book meeting rooms without picking a property here (web /[orgId]/book-room) */}
          <BookRoomEntryButton style={{ marginBottom: 12 }} />

          {/* Sign out */}
          <TouchableOpacity
            style={styles.signOutButton}
            onPress={handleSignOut}
            activeOpacity={0.7}
          >
            <Ionicons name="log-out-outline" size={18} color={theme.textSecondary} />
            <Text style={[styles.signOutText, { color: theme.textSecondary }]}>
              Sign out and use a different account
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  hrWorkspaceButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: 1,
    borderRadius: 12,
    minHeight: 46,
    paddingHorizontal: 16,
    marginBottom: 12,
  },
  hrWorkspaceText: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  container: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    borderRadius: 24,
    padding: 28,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 1,
    shadowRadius: 16,
    elevation: 4,
    borderWidth: 1,
  },
  logoContainer: { alignItems: 'center', marginBottom: 16 },
  title: {
    fontSize: 24,
    letterSpacing: -0.5,
    textAlign: 'center',
    marginBottom: 6,
    fontFamily: 'Urbanist-Bold',
  },
  subtitle: {
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 24,
    lineHeight: 20,
    fontFamily: 'Urbanist-Regular',
  },
  listContainer: {
    gap: 12,
    marginBottom: 20,
  },
  propertyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
  },
  propertyIcon: {
    width: 44,
    height: 44,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
  },
  propertyInfo: { flex: 1 },
  propertyName: {
    fontSize: 16,
    marginBottom: 2,
    fontFamily: 'Urbanist-Bold',
  },
  propertyRole: {
    fontSize: 13,
    fontFamily: 'Urbanist-Regular',
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
  },
  radioInner: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  continueButton: {
    borderRadius: 10,
    height: 50,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  continueRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  continueText: {
    fontSize: 16,
    color: '#FFFFFF',
    fontFamily: 'Urbanist-Bold',
  },
  signOutButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 8,
  },
  signOutText: {
    fontSize: 13,
    fontFamily: 'Urbanist-Regular',
  },
  dropdownSection: {
    marginBottom: 20,
  },
  inputLabel: {
    fontSize: 11,
    letterSpacing: 1,
    marginBottom: 8,
    fontFamily: 'Urbanist-Bold',
  },
  dropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 12,
  },
  dropdownIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  dropdownInfo: {
    flex: 1,
    minWidth: 0,
  },
  dropdownSelectedName: {
    fontSize: 15,
    fontFamily: 'Urbanist-Bold',
    marginBottom: 2,
  },
  dropdownSelectedRole: {
    fontSize: 12,
    fontFamily: 'Urbanist-Regular',
  },
  dropdownChevronWrap: {
    paddingLeft: 8,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
  },
  modalBackdrop: {
    ...StyleSheet.absoluteFill,
  },
  modalSheet: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    borderTopWidth: 1,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 32,
    maxHeight: '80%',
  },
  modalHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#94a3b8',
    alignSelf: 'center',
    marginBottom: 16,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 18,
    fontFamily: 'Urbanist-Bold',
  },
  modalSubtitle: {
    fontSize: 12,
    fontFamily: 'Urbanist-Regular',
    marginTop: 2,
  },
  modalCloseBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSearchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    height: 42,
    gap: 8,
    marginBottom: 12,
  },
  modalSearchInput: {
    flex: 1,
    fontSize: 14,
    fontFamily: 'Urbanist-Regular',
  },
  modalList: {
    gap: 10,
    paddingBottom: 16,
  },
  modalItem: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 12,
  },
  emptyContainer: {
    paddingVertical: 32,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 13,
    fontFamily: 'Urbanist-Regular',
  },
});
