// @ts-nocheck
'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  StyleSheet,
  ActivityIndicator,
  Animated,
  Platform,
  TextInput,
  KeyboardAvoidingView,
  BackHandler,
  Modal,
  FlatList,
} from 'react-native';
import { useTheme } from '@/context';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { createClient } from '@/utils/supabase/client';
import { useAuth } from '@/hooks/useAuth';
import { serverApi } from '@/lib/serverApi';
import { apiFetch } from '@/utils/api/mobileApi';
import { Colors, DesignTokens } from '@/constants/Colors';
import { useOnboardingStore } from '@/store/onboardingStore';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Skeleton from '@/components/ui/Skeleton';
import { friendlyError } from '@/lib/errors';
import { goToLogin } from '@/lib/goToLogin';
// ─── Types ────────────────────────────────────────────────────────────────────
interface Property {
  id: string;
  name: string;
  code: string;
  organization_id: string;
}

interface DbUser {
  full_name: string;
  phone: string;
}

interface OrgRow {
  id: string;
}

interface SkillGroupRow {
  id: string;
  code: string;
}

// Web app/onboarding/page.tsx AVAILABLE_ROLES: same ids, labels, descriptions and order.
const AVAILABLE_ROLES = [
  { id: 'property_admin', label: 'Property Admin', desc: 'Manage property operations & staff', emoji: '🏢' },
  { id: 'staff', label: 'Soft Services Staff', desc: 'Cleaning, hygiene, pantry & support', emoji: '👷' },
  { id: 'mst', label: 'Maintenance Staff', desc: 'Technical repairs & maintenance', emoji: '🔧' },
  { id: 'security', label: 'Security', desc: 'Property security & access control', emoji: '🛡️' },
  { id: 'tenant', label: 'Client', desc: 'Raise requests & view updates', emoji: '🏠' },
  { id: 'vendor', label: 'Vendor', desc: 'Manage shop revenue & orders', emoji: '🍔' },
  { id: 'procurement', label: 'Procurement', desc: 'Manage material requests & orders', emoji: '📦' },
  { id: 'accounts', label: 'Accounts / Finance', desc: 'Payments, UTRs & petty-cash approvals', emoji: '💰' },
  { id: 'bd_rep', label: 'BD Representative', desc: 'Sales rep — manage assigned leads & follow-ups', emoji: '📈' },
  { id: 'bd_admin', label: 'BD Admin', desc: 'Manage all leads, team & CRM settings', emoji: '🎯' },
];

// Web: accounts joins the organization directly, without a property step.
const ORG_ONLY_ROLE = 'accounts';

const SKILL_OPTIONS: Record<string, { code: string; label: string }[]> = {
  mst: [
    { code: 'technical', label: 'Technical' },
    { code: 'plumbing', label: 'Plumbing' },
    { code: 'vendor', label: 'Vendor Coordination' },
  ],
  // soft_service_manager: the server promotes a staff applicant with this skill to the
  // soft_service_manager role (web onboarding/page.tsx SKILL_OPTIONS.staff).
  staff: [
    { code: 'technical', label: 'Technical' },
    { code: 'soft_services', label: 'Soft Services' },
    { code: 'soft_service_manager', label: 'Soft Service Supervisor' },
  ],
  soft_service_staff: [
    { code: 'soft_services', label: 'Soft Services' },
    { code: 'housekeeping', label: 'Housekeeping' },
  ],
  soft_service_supervisor: [
    { code: 'soft_services', label: 'Soft Services' },
    { code: 'housekeeping', label: 'Housekeeping' },
  ],
  soft_service_manager: [
    { code: 'soft_services', label: 'Soft Services' },
    { code: 'housekeeping', label: 'Housekeeping' },
  ],
};

const AUTOPILOT_ORG_ID = process.env.EXPO_PUBLIC_AUTOPILOT_ORG_ID;

// Roles that see the voice enrollment step
const VOICE_OPTIONAL_ROLES = ['tenant', 'vendor'];
// Roles where voice enrollment is REQUIRED but can be deferred
const VOICE_ELIGIBLE_ROLES = ['property_admin', 'staff', 'mst', 'security', ...VOICE_OPTIONAL_ROLES];

// ─── Sub-components ───────────────────────────────────────────────────────────

function ProgressBar({ step, total }: { step: number; total: number }) {
  return (
    <View style={styles.progressContainer}>
      <View style={styles.progressTrack}>
        {Array.from({ length: total }).map((_, i) => (
          <View
            key={i}
            style={[
              styles.progressDot,
              i <= step && styles.progressDotActive,
            ]}
          />
        ))}
      </View>
      <Text style={styles.progressLabel}>Step {step + 1} of {total}</Text>
    </View>
  );
}

function StepCard({ children, bgColor }: { children: React.ReactNode; bgColor: string }) {
  return (
    <View style={[styles.stepCard, { backgroundColor: bgColor }]}>
      {children}
    </View>
  );
}

// ─── Custom focus tracking (expo-router doesn't export useIsFocused) ───────────
function useIsOnScreen(): boolean {
  const [isOnScreen, setIsOnScreen] = useState(true);
  useEffect(() => {
    setIsOnScreen(true);
    return () => setIsOnScreen(false);
  }, []);
  return isOnScreen;
}

// ─── Main Component ──────────────────────────────────────────────────────────
export default function OnboardingScreen() {
  // Follows the in-app theme choice (Settings → Appearance), not the phone setting.
  const { theme: colorScheme } = useTheme();
  const theme = Colors[colorScheme];
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const isFocused = useIsOnScreen();
  const { user, isLoading: authLoading, refreshMembership } = useAuth();
  const supabase = createClient();
  const {
    voiceEnrollmentDone,
    voiceEnrollmentSkipped,
    voiceEnrollmentCompletedAt,
    reset: resetVoiceState,
  } = useOnboardingStore();

  // ─── State ──────────────────────────────────────────────────────────────────
  const [step, setStep] = useState(0);
  const [userName, setUserName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [properties, setProperties] = useState<Property[]>([]);
  const [selectedProperty, setSelectedProperty] = useState<Property | null>(null);
  const [propertyDropdownOpen, setPropertyDropdownOpen] = useState(false);
  const [propertySearchText, setPropertySearchText] = useState('');
  const [selectedRole, setSelectedRole] = useState<string | null>(null);
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [voiceEnrolled, setVoiceEnrolled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [resolvedOrgId, setResolvedOrgId] = useState<string | null>(null);
  // Guards Complete Setup against a double tap before `submitting` re-renders.
  const submittingRef = useRef(false);

  const slideAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(1)).current;

  // ─── Auth guard ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!loading && !user) {
      goToLogin();
    }
  }, [user, loading, router]);

  // ─── Handle return from voice-enrollment screen ─────────────────────────────
  useEffect(() => {
    if (!isFocused) return;
    if (step !== 4) return; // only act when on the voice step
    if (!voiceEnrollmentCompletedAt) return;

    // Only react to store updates that happened during this step
    // (voiceEnrollmentCompletedAt > 0 means a return from voice-enrollment)
    if (voiceEnrollmentDone) {
      setVoiceEnrolled(true);
      resetVoiceState();
      goNext(); // advance from step 4
    } else if (voiceEnrollmentSkipped) {
      resetVoiceState();
      goNext(); // advance from step 4 (skip path handled in goNext)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFocused, voiceEnrollmentCompletedAt, voiceEnrollmentDone, voiceEnrollmentSkipped]);

  // ─── Init: get user name ─────────────────────────────────────────────────────
  useEffect(() => {
    const init = async () => {
      if (!user) {
        // Properties now load at the property step, so end the initial loading here once
        // auth has settled without a user (lets the auth guard redirect to login).
        if (!authLoading) setLoading(false);
        return;
      }

      const nameFromMeta = user.user_metadata?.full_name || user.user_metadata?.name;
      if (nameFromMeta) {
        setUserName(nameFromMeta.split(' ')[0]);
      } else {
        // Fetch user profile via API
        const profileRes = await apiFetch<{ success: boolean; data: { full_name?: string; phone?: string } }>(`/api/users/${user.id}`);
        const dbUser = profileRes.success ? profileRes.data : null;
        setUserName(dbUser?.full_name?.split(' ')[0] ?? 'there');
        if (dbUser?.phone) setPhoneNumber(dbUser.phone);
      }

      // Check if already voice enrolled via API
      // DISABLED: const voiceRes = await apiFetch<{ success: boolean; enrolled: boolean }>('/api/users/me/voice-enrollment');
      // DISABLED: if (voiceRes.success && voiceRes.enrolled) setVoiceEnrolled(true);

      setLoading(false);
    };

    init();
  }, [user, authLoading]);

  // ─── Fetch properties ────────────────────────────────────────────────────────
  // Web: property data is needed only after choosing a property-scoped role (step 3).
  useEffect(() => {
    if (step !== 3 || properties.length > 0) return;

    const fetchProps = async () => {
      setLoading(true);
      setError('');
      try {
        // Resolve org ID: env var first, then query DB fallback
        let orgId = AUTOPILOT_ORG_ID;
        if (!orgId) {
          // Fetch autopilot org via API
          const orgRes = await apiFetch<{ success: boolean; data: { id: string } | null }>('/api/organizations/autopilot');
          orgId = orgRes.success ? orgRes.data?.id : undefined;
        }
        setResolvedOrgId(orgId ?? null);

        if (!orgId) {
          setProperties([]);
          setLoading(false);
          return;
        }

        // Fetch properties via API
        const propsRes = await apiFetch<{ success: boolean; data: Property[] }>(`/api/organizations/${orgId}/properties`);
        if (!propsRes.success) throw new Error('Failed to load properties');
        setProperties(propsRes.data ?? []);
      } catch (e: any) {
        console.error('Properties fetch error:', e);
        setError(e.message || 'Failed to load properties.');
      } finally {
        setLoading(false);
      }
    };

    fetchProps();
  }, [step]);

  // ─── Animate step transitions ───────────────────────────────────────────────
  const animateToStep = (nextStep: number) => {
    Animated.parallel([
      Animated.timing(slideAnim, {
        toValue: nextStep > step ? -30 : 30,
        duration: 150,
        useNativeDriver: true,
      }),
      Animated.timing(fadeAnim, {
        toValue: 0,
        duration: 150,
        useNativeDriver: true,
      }),
    ]).start(() => {
      setStep(nextStep);
      slideAnim.setValue(nextStep > step ? 30 : -30);
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 200,
        useNativeDriver: true,
      }).start();
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 200,
        useNativeDriver: true,
      }).start();
    });
  };

  // ─── Navigation ─────────────────────────────────────────────────────────────
  // Steps follow web: 0=welcome, 1=phone, 2=role, 3=property, 4=voice (disabled), 5=skills.
  const goNext = () => {
    setError('');

    if (step === 2 && selectedRole === ORG_ONLY_ROLE) {
      // Web: accounts joins the organization directly, without a property step.
      handleComplete();
    } else if (step === 3) {
      // Property selected — check if voice step needed
      const needsVoice = false; // DISABLED: VOICE_ELIGIBLE_ROLES.includes(selectedRole ?? '');
      const showVoiceStep = false;

      if (showVoiceStep && (selectedRole === 'mst' || selectedRole === 'staff')) {
        animateToStep(5); // skills → voice enrollment → complete
      } else if (showVoiceStep) {
        animateToStep(4); // role → voice enrollment → complete
      } else if (selectedRole === 'mst' || selectedRole === 'staff') {
        animateToStep(5); // Skills step
      } else {
        handleComplete();
      }
    } else if (step === 4) {
      // After voice step, go to skills or complete
      if (selectedRole === 'mst' || selectedRole === 'staff') {
        animateToStep(5);
      } else {
        handleComplete();
      }
    } else if (step === 5) {
      handleComplete();
    } else {
      animateToStep(step + 1);
    }
  };

  const goBack = () => {
    setError('');
    if (step === 0) {
      goToLogin();
      return;
    }
    // The voice step (4) is disabled, so both it and skills (5) go back to the property step.
    if (step === 4 || step === 5) {
      animateToStep(3);
    } else if (step > 0) {
      animateToStep(step - 1);
    }
  };

  // Android back goes to the previous step instead of leaving onboarding.
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (step === 0 || submitting) return submitting; // step 0: default back; while saving: swallow
      goBackRef.current();
      return true;
    });
    return () => sub.remove();
  }, [step, submitting]);

  // ─── Completion ─────────────────────────────────────────────────────────────
  const handleComplete = async () => {
    if (!user || !selectedRole) return;
    const orgOnly = selectedRole === ORG_ONLY_ROLE;
    if (!orgOnly && !selectedProperty) return;
    if (submittingRef.current) return;
    submittingRef.current = true;

    setSubmitting(true);
    setError('');

    try {
      const authUser = user;
      const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

      // Accounts has no property (web sends selectedPropertyId: null).
      let finalPropId: string | null = orgOnly ? null : selectedProperty!.id;
      if (finalPropId === 'default') {
        const orgId = resolvedOrgId ?? AUTOPILOT_ORG_ID;
        if (!orgId) {
          throw new Error('No organization configured. Please contact support.');
        }
        // Fetch first property via API
        const propsRes = await apiFetch<{ success: boolean; data: Array<{ id: string }> }>(`/api/organizations/${orgId}/properties`);
        const rp = propsRes.success && propsRes.data?.length ? propsRes.data[0] : null;
        if (rp) finalPropId = rp.id;
        else throw new Error('No properties found for this organization. Please contact support.');
      }

      let targetOrgId = resolvedOrgId ?? AUTOPILOT_ORG_ID ?? '';
      if (!targetOrgId) {
        const orgRes = await apiFetch<{ success: boolean; data: { id: string } | null }>('/api/organizations/autopilot');
        if (orgRes.success && orgRes.data) targetOrgId = orgRes.data.id;
      }

      // Validate UUIDs before insert
      if (!targetOrgId || !UUID_REGEX.test(targetOrgId)) {
        throw new Error('Invalid organization ID. Please contact support.');
      }
      if (!orgOnly && (!finalPropId || !UUID_REGEX.test(finalPropId))) {
        throw new Error('Invalid property ID. Please contact support.');
      }

      // Memberships, vendor row, skills, resolver stats and the profile are all written
      // server-side (mirrors web POST /api/onboarding/complete; memberships stay pending approval).
      const cleanPhone = phoneNumber.trim();
      const completeRes = await serverApi.post<{ success?: boolean; error?: string }>('/api/users/onboarding', {
        selectedPropertyId: finalPropId,
        selectedRole,
        selectedSkills,
        phoneNumber: cleanPhone.length >= 10 ? cleanPhone : undefined,
        userName: userName || authUser.user_metadata?.full_name,
        orgId: targetOrgId,
      });
      if (completeRes.error) {
        // serverApi errors read "Server error <status>: <json body>"; show the route's own message.
        const raw = completeRes.error.message;
        let message = raw;
        try { message = JSON.parse(raw.slice(raw.indexOf('{'))).error || raw; } catch { /* keep raw */ }
        throw new Error(message);
      }

      await supabase.auth.updateUser({ data: { onboarding_completed: true } });

      // Refresh membership cache so the app sees the pending application
      await refreshMembership();

      // Web onboarding ends on /waiting-approval: memberships stay pending until an admin approves.
      router.replace('/waiting-approval' as any);
    } catch (err: any) {
      console.error('Onboarding complete error:', err);
      setError(friendlyError(err, 'Failed to complete setup.'));
      setSubmitting(false);
      submittingRef.current = false;
    }
  };

  const toggleSkill = (code: string) => {
    setSelectedSkills(prev =>
      prev.includes(code) ? prev.filter(c => c !== code) : [...prev, code]
    );
  };

  // ─── Derived state ───────────────────────────────────────────────────────────
  const showSkillsStep = selectedRole === 'mst' || selectedRole === 'staff';
  const isOrgOnlyRole = selectedRole === ORG_ONLY_ROLE;
  // Web totalSteps: accounts 3 (welcome, phone, role), skill roles 5, others 4.
  const totalSteps = isOrgOnlyRole ? 3 : showSkillsStep ? 5 : 4;
  // The disabled voice step (4) is skipped, so skills (5) is shown as the 5th of 5.
  const displayStep = step === 5 ? 4 : step;
  const isLastStep = displayStep === totalSteps - 1;
  const needsVoice = false; // DISABLED: VOICE_ELIGIBLE_ROLES.includes(selectedRole ?? '');
  const showVoiceStep = false; // DISABLED: needsVoice && !voiceEnrolled && step >= 4;

  const canProceed = () => {
    switch (step) {
      case 1: return phoneNumber.length === 0 || phoneNumber.length >= 10;
      case 2: return selectedRole !== null;
      case 3: return selectedProperty !== null;
      case 5: return selectedSkills.length > 0;
      default: return true;
    }
  };

  // ─── Render ─────────────────────────────────────────────────────────────────
  if (loading && step === 0) {
    // Skeleton of the welcome step (progress + card + buttons) rather than a spinner.
    return (
      <View
        style={[styles.container, { backgroundColor: theme.background, padding: 24, paddingTop: insets.top + 16 }]}
        accessibilityLabel="Loading your workspace"
        accessibilityRole="progressbar"
      >
        <View style={{ flexDirection: 'row', gap: 6, marginBottom: 8 }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <View key={i} style={{ flex: 1 }}><Skeleton height={4} borderRadius={2} /></View>
          ))}
        </View>
        <Skeleton height={12} width={90} style={{ marginBottom: 28 }} />
        <View style={[styles.loadingCard, { backgroundColor: theme.card }]}>
          <Skeleton width={80} height={80} borderRadius={40} style={{ alignSelf: 'center', marginBottom: 20 }} />
          <Skeleton height={26} width="70%" style={{ alignSelf: 'center' }} />
          <Skeleton height={16} width="55%" style={{ alignSelf: 'center', marginTop: 12 }} />
          <Skeleton height={14} width="90%" style={{ alignSelf: 'center', marginTop: 20 }} />
          <Skeleton height={14} width="80%" style={{ alignSelf: 'center', marginTop: 8 }} />
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 24 }}>
          <Skeleton height={44} width={120} borderRadius={12} />
          <Skeleton height={44} width={140} borderRadius={12} />
        </View>
        <Text style={[styles.loadingText, { color: theme.textSecondary, textAlign: 'center' }]}>Loading your workspace...</Text>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView
      style={[styles.container, { backgroundColor: theme.background }]}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingTop: insets.top + 16, paddingBottom: Math.max(insets.bottom + 24, 40) }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="interactive"
        automaticallyAdjustKeyboardInsets={false}
        showsVerticalScrollIndicator={false}
      >
        {/* Progress */}
        <ProgressBar step={displayStep} total={totalSteps} />

        {/* Step content with animation */}
        <Animated.View
          style={{
            opacity: fadeAnim,
            transform: [{ translateX: slideAnim }],
          }}
        >
          {/* ── Step 0: Welcome ── */}
          {step === 0 && (
            <StepCard bgColor={theme.card}>
              <View style={styles.welcomeIconContainer}>
                <View style={[styles.welcomeIcon, { backgroundColor: theme.primaryLight + '20' }]}>
                  <Ionicons name="sparkles" size={40} color={theme.primary} />
                </View>
              </View>
              <Text style={[styles.welcomeTitle, { color: theme.text }]}>
                Hello, <Text style={{ color: theme.primary }}>{userName}</Text>!
              </Text>
              <Text style={[styles.welcomeSubtitle, { color: theme.textSecondary }]}>
                Welcome to Autopilot Offices
              </Text>
              <Text style={[styles.welcomeBody, { color: theme.textTertiary }]}>
                Let's get you set up in just a few steps. We'll help you choose your workspace.
              </Text>
            </StepCard>
          )}

          {/* ── Step 1: Phone ── */}
          {step === 1 && (
            <StepCard bgColor={theme.card}>
              <View style={[styles.stepIconWrap, { backgroundColor: theme.info + '15' }]}>
                <Ionicons name="call-outline" size={28} color={theme.info} />
              </View>
              <Text style={[styles.stepTitle, { color: theme.text }]}>Contact Details</Text>
              <Text style={[styles.stepSubtitle, { color: theme.textSecondary }]}>
                Mobile number <Text style={{ color: theme.textTertiary }}>(optional)</Text>
              </Text>

              <View style={[styles.phoneInput, { borderColor: theme.border, backgroundColor: theme.surface }]}>
                <Text style={[styles.phonePrefix, { color: theme.textSecondary }]}>+91</Text>
                <View style={[styles.phoneDivider, { backgroundColor: theme.border }]} />
                <TextInput
                  style={[styles.phoneTextInput, { color: theme.text }]}
                  placeholder="9876543210"
                  placeholderTextColor={theme.textTertiary}
                  value={phoneNumber}
                  onChangeText={t => setPhoneNumber(t.replace(/[^0-9]/g, '').slice(0, 15))}
                  keyboardType="phone-pad"
                  maxLength={15}
                />
              </View>

              <Text style={[styles.phoneNote, { color: theme.textTertiary }]}>
                Used for important notifications only.
              </Text>
            </StepCard>
          )}

          {/* ── Step 3: Property (web order: after the role) ── */}
          {step === 3 && (
            <StepCard bgColor={theme.card}>
              <View style={[styles.stepIconWrap, { backgroundColor: theme.success + '15' }]}>
                <Ionicons name="business-outline" size={28} color={theme.success} />
              </View>
              <Text style={[styles.stepTitle, { color: theme.text }]}>Choose Your Property</Text>
              <Text style={[styles.stepSubtitle, { color: theme.textSecondary }]}>
                Select the property you'll be managing
              </Text>

              {loading ? (
                <View style={{ marginTop: 20, gap: 10 }}>
                  {[0, 1, 2].map((i) => <Skeleton key={i} height={64} borderRadius={14} />)}
                </View>
              ) : (
                <View style={styles.propertyList}>
                  {properties.length === 0 ? (
                    <TouchableOpacity
                      style={[styles.propertyCard, { borderColor: theme.border }]}
                      onPress={() => setSelectedProperty({ id: 'default', name: 'Main Campus', code: 'main', organization_id: resolvedOrgId ?? AUTOPILOT_ORG_ID ?? 'default' })}
                    >
                      <Text style={[styles.propertyEmoji]}>🏢</Text>
                      <View style={styles.propertyInfo}>
                        <Text style={[styles.propertyName, { color: theme.text }]}>Main Campus</Text>
                        <Text style={[styles.propertyCode, { color: theme.textTertiary }]}>Tap to use default</Text>
                      </View>
                      {selectedProperty?.id === 'default' && (
                        <Ionicons name="checkmark-circle" size={22} color={theme.success} />
                      )}
                    </TouchableOpacity>
                  ) : (
                    <View style={{ width: '100%' }}>
                      {/* Dropdown Selector Trigger */}
                      <TouchableOpacity
                        style={[
                          styles.propertyDropdownTrigger,
                          {
                            borderColor: selectedProperty ? theme.success : theme.border,
                            backgroundColor: selectedProperty ? theme.success + '10' : theme.surface,
                          },
                        ]}
                        onPress={() => setPropertyDropdownOpen(true)}
                        activeOpacity={0.7}
                      >
                        <Text style={styles.propertyEmoji}>🏢</Text>
                        <View style={{ flex: 1, minWidth: 0, paddingHorizontal: 10 }}>
                          <Text style={[styles.propertyName, { color: theme.text }]} numberOfLines={1}>
                            {selectedProperty ? selectedProperty.name : 'Select location from dropdown...'}
                          </Text>
                          <Text style={[styles.propertyCode, { color: theme.textTertiary }]}>
                            {selectedProperty ? `Code: ${selectedProperty.code}` : `Tap to choose from ${properties.length} locations`}
                          </Text>
                        </View>
                        <Ionicons name="chevron-down" size={18} color={theme.textTertiary} />
                      </TouchableOpacity>

                      {/* Dropdown Modal Sheet */}
                      <Modal
                        visible={propertyDropdownOpen}
                        transparent
                        animationType="slide"
                        onRequestClose={() => setPropertyDropdownOpen(false)}
                      >
                        <View style={styles.modalOverlay}>
                          <TouchableOpacity
                            style={styles.modalBackdrop}
                            activeOpacity={1}
                            onPress={() => setPropertyDropdownOpen(false)}
                          />
                          <View style={[styles.modalSheet, { backgroundColor: theme.surface, borderColor: theme.border }]}>
                            <View style={styles.modalHandle} />
                            <View style={styles.modalHeader}>
                              <View>
                                <Text style={[styles.modalTitle, { color: theme.text }]}>Choose Location</Text>
                                <Text style={[styles.modalSubtitle, { color: theme.textTertiary }]}>
                                  {properties.length} locations available
                                </Text>
                              </View>
                              <TouchableOpacity
                                onPress={() => setPropertyDropdownOpen(false)}
                                style={[styles.modalCloseBtn, { backgroundColor: theme.border + '40' }]}
                              >
                                <Ionicons name="close" size={20} color={theme.text} />
                              </TouchableOpacity>
                            </View>

                            {/* Search inside Dropdown */}
                            {properties.length > 3 && (
                              <View style={[styles.modalSearchBox, { backgroundColor: theme.background, borderColor: theme.border }]}>
                                <Ionicons name="search" size={16} color={theme.textTertiary} />
                                <TextInput
                                  style={[styles.modalSearchInput, { color: theme.text }]}
                                  placeholder="Search location name or code..."
                                  placeholderTextColor={theme.textTertiary}
                                  value={propertySearchText}
                                  onChangeText={setPropertySearchText}
                                  clearButtonMode="while-editing"
                                />
                              </View>
                            )}

                            <FlatList
                              data={properties.filter(p => {
                                if (!propertySearchText) return true;
                                const q = propertySearchText.toLowerCase();
                                return (p.name || '').toLowerCase().includes(q) || (p.code || '').toLowerCase().includes(q);
                              })}
                              keyExtractor={(p) => p.id}
                              showsVerticalScrollIndicator={false}
                              contentContainerStyle={{ gap: 8, paddingBottom: 16 }}
                              renderItem={({ item: prop }) => {
                                const isSelected = selectedProperty?.id === prop.id;
                                return (
                                  <TouchableOpacity
                                    key={prop.id}
                                    style={[
                                      styles.propertyCard,
                                      { borderColor: isSelected ? theme.success : theme.border },
                                      isSelected && { backgroundColor: theme.success + '10' },
                                    ]}
                                    onPress={() => {
                                      setSelectedProperty(prop);
                                      setPropertyDropdownOpen(false);
                                      setPropertySearchText('');
                                    }}
                                    activeOpacity={0.7}
                                  >
                                    <Text style={styles.propertyEmoji}>🏢</Text>
                                    <View style={styles.propertyInfo}>
                                      <Text style={[styles.propertyName, { color: theme.text }]}>{prop.name}</Text>
                                      <Text style={[styles.propertyCode, { color: theme.textTertiary }]}>{prop.code}</Text>
                                    </View>
                                    {isSelected && (
                                      <Ionicons name="checkmark-circle" size={22} color={theme.success} />
                                    )}
                                  </TouchableOpacity>
                                );
                              }}
                            />
                          </View>
                        </View>
                      </Modal>
                    </View>
                  )}
                </View>
              )}

              {error ? (
                <Text style={[styles.errorText, { color: theme.error }]}>{error}</Text>
              ) : null}
            </StepCard>
          )}

          {/* ── Step 2: Role ── */}
          {step === 2 && (
            <StepCard bgColor={theme.card}>
              <View style={[styles.stepIconWrap, { backgroundColor: theme.warning + '15' }]}>
                <Ionicons name="person-circle-outline" size={28} color={theme.warning} />
              </View>
              <Text style={[styles.stepTitle, { color: theme.text }]}>Choose Your Role</Text>
              <Text style={[styles.stepSubtitle, { color: theme.textSecondary }]}>
                How will you be using Autopilot?
              </Text>

              <View style={styles.roleList}>
                {AVAILABLE_ROLES.map(role => {
                  const isSelected = selectedRole === role.id;
                  return (
                    <TouchableOpacity
                      key={role.id}
                      style={[
                        styles.roleCard,
                        { borderColor: isSelected ? theme.primary : theme.border },
                        isSelected && { backgroundColor: theme.primary + '10' },
                      ]}
                      onPress={() => {
                        // Skills belong to the role they were picked for.
                        if (role.id !== selectedRole) setSelectedSkills([]);
                        setSelectedRole(role.id);
                      }}
                      activeOpacity={0.7}
                    >
                      <View style={[styles.roleIconWrap, { backgroundColor: isSelected ? theme.primary : theme.surface }]}>
                        <Text style={styles.roleEmoji}>{role.emoji}</Text>
                      </View>
                      <View style={styles.roleInfo}>
                        <Text style={[styles.roleLabel, { color: theme.text }]}>{role.label}</Text>
                        <Text style={[styles.roleDesc, { color: theme.textTertiary }]}>{role.desc}</Text>
                      </View>
                      {isSelected && (
                        <Ionicons name="checkmark-circle" size={22} color={theme.primary} />
                      )}
                    </TouchableOpacity>
                  );
                })}
              </View>
            </StepCard>
          )}

          {/* ── Step 4: Voice Enrollment ── */}
          {step === 4 && (
            <StepCard bgColor={theme.card}>
              <View style={[styles.stepIconWrap, { backgroundColor: '#a855f7' + '15' }]}>
                <Ionicons name="mic-outline" size={28} color="#a855f7" />
              </View>
              <Text style={[styles.stepTitle, { color: theme.text }]}>Voice Enrollment</Text>
              <Text style={[styles.stepSubtitle, { color: theme.textSecondary }]}>
                {VOICE_OPTIONAL_ROLES.includes(selectedRole ?? '') ? 'Optional: ' : ''}
                Set up voice authentication for hands-free access
              </Text>

              <View style={styles.voiceCard}>
                <View style={[styles.voiceMicRing, { borderColor: '#a855f7' + '30' }]}>
                  <View style={[styles.voiceMicInner, { backgroundColor: '#a855f7' + '10' }]}>
                    <Ionicons name="mic" size={32} color="#a855f7" />
                  </View>
                </View>
                <Text style={[styles.voiceInstruction, { color: theme.textSecondary }]}>
                  You'll need to say 3 short phrases to enroll your voice
                </Text>
                <TouchableOpacity
                  style={[styles.voiceEnrollButton, { backgroundColor: '#a855f7' }]}
                  onPress={() => router.push('/voice-enrollment' as any)}
                  activeOpacity={0.8}
                >
                  <Ionicons name="mic" size={18} color="#fff" />
                  <Text style={styles.voiceEnrollButtonText}>Enroll Voice</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.voiceSkipButton}
                  onPress={() => {
                    setVoiceEnrolled(false);
                    if (selectedRole === 'mst' || selectedRole === 'staff') {
                      animateToStep(5);
                    } else {
                      handleComplete();
                    }
                  }}
                >
                  <Text style={[styles.voiceSkipText, { color: theme.textTertiary }]}>
                    {VOICE_OPTIONAL_ROLES.includes(selectedRole ?? '') ? 'Skip for now' : 'Set up later in Profile'}
                  </Text>
                </TouchableOpacity>
              </View>
            </StepCard>
          )}

          {/* ── Step 5: Skills ── */}
          {step === 5 && SKILL_OPTIONS[selectedRole ?? ''] && (
            <StepCard bgColor={theme.card}>
              <View style={[styles.stepIconWrap, { backgroundColor: theme.info + '15' }]}>
                <Ionicons name="construct-outline" size={28} color={theme.info} />
              </View>
              <Text style={[styles.stepTitle, { color: theme.text }]}>Select Your Skills</Text>
              <Text style={[styles.stepSubtitle, { color: theme.textSecondary }]}>
                What kind of tasks do you handle?
              </Text>

              <View style={styles.skillList}>
                {(SKILL_OPTIONS[selectedRole!] ?? []).map(skill => {
                  const isSelected = selectedSkills.includes(skill.code);
                  return (
                    <TouchableOpacity
                      key={skill.code}
                      style={[
                        styles.skillCard,
                        { borderColor: isSelected ? theme.info : theme.border },
                        isSelected && { backgroundColor: theme.info + '10' },
                      ]}
                      onPress={() => toggleSkill(skill.code)}
                      activeOpacity={0.7}
                    >
                      <Text style={[styles.skillLabel, { color: theme.text }]}>{skill.label}</Text>
                      <View style={[styles.skillCheck, { borderColor: isSelected ? theme.info : theme.border, backgroundColor: isSelected ? theme.info : 'transparent' }]}>
                        {isSelected && <Ionicons name="checkmark" size={14} color="#fff" />}
                      </View>
                    </TouchableOpacity>
                  );
                })}
              </View>
            </StepCard>
          )}
        </Animated.View>

        {/* Error */}
        {error ? (
          <View style={[styles.errorBox, { backgroundColor: theme.errorBg, borderColor: theme.errorBorder }]}>
            <Ionicons name="alert-circle" size={16} color={theme.error} style={{ marginRight: 8 }} />
            <Text style={[styles.errorBoxText, { color: theme.error }]}>{error}</Text>
          </View>
        ) : null}

        {/* Navigation */}
        <View style={styles.navRow}>
          <TouchableOpacity
            style={styles.backButton}
            onPress={goBack}
            activeOpacity={0.7}
          >
            <Ionicons name="arrow-back" size={18} color={theme.primary} />
            <Text style={[styles.backText, { color: theme.primary }]}>{step === 0 ? 'Back to Login' : 'Back'}</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.nextButton,
              { backgroundColor: canProceed() ? theme.primaryFill : theme.border },
            ]}
            onPress={goNext}
            disabled={!canProceed() || submitting}
            activeOpacity={0.8}
          >
            {submitting ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <>
                <Text style={styles.nextText}>
                  {isLastStep ? 'Complete Setup' : 'Continue'}
                </Text>
                <Ionicons name={isLastStep ? 'checkmark' : 'arrow-forward'} size={18} color="#fff" />
              </>
            )}
          </TouchableOpacity>
        </View>

        {/* Dev skip — only on welcome screen */}
        {step === 0 && (
          <TouchableOpacity
            onPress={async () => {
              await supabase.auth.updateUser({ data: { onboarding_completed: true } });
              router.replace('/property-selection');
            }}
            style={{ alignSelf: 'center', marginTop: 16, padding: 8 }}
          >
            <Text style={{ color: theme.textTertiary, fontSize: 12 }}>Skip onboarding (dev)</Text>
          </TouchableOpacity>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: {
    flexGrow: 1,
    padding: 24,
  },
  loadingCard: {
    borderRadius: 20,
    padding: 24,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    marginTop: 12,
    fontSize: 15,
    fontFamily: 'Urbanist-Regular',
  },

  // Progress
  progressContainer: { marginBottom: 28 },
  progressTrack: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  progressDot: {
    flex: 1,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(112,143,150,0.2)',
  },
  progressDotActive: { backgroundColor: '#708F96' },
  progressLabel: {
    fontSize: 12,
    fontFamily: 'Urbanist-Medium',
    color: '#708F96',
    textAlign: 'center',
  },

  // Step card
  stepCard: {
    borderRadius: 20,
    padding: 24,
    marginBottom: 16,
  },

  // Welcome
  welcomeIconContainer: { alignItems: 'center', marginBottom: 20 },
  welcomeIcon: {
    width: 80,
    height: 80,
    borderRadius: 24,
    justifyContent: 'center',
    alignItems: 'center',
  },
  welcomeTitle: {
    fontSize: 28,
    textAlign: 'center',
    fontFamily: 'Urbanist-Bold',
    marginBottom: 6,
  },
  welcomeSubtitle: {
    fontSize: 17,
    textAlign: 'center',
    fontFamily: 'Urbanist-Medium',
    marginBottom: 8,
  },
  welcomeBody: {
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
    fontFamily: 'Urbanist-Regular',
  },

  // Step header
  stepIconWrap: {
    width: 56,
    height: 56,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  stepTitle: {
    fontSize: 22,
    fontFamily: 'Urbanist-Bold',
    marginBottom: 4,
  },
  stepSubtitle: {
    fontSize: 14,
    fontFamily: 'Urbanist-Medium',
    marginBottom: 20,
  },

  // Phone
  phoneInput: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 14,
    height: 54,
  },
  phonePrefix: {
    fontSize: 16,
    fontFamily: 'Urbanist-SemiBold',
    marginRight: 4,
  },
  phoneDivider: {
    width: 1,
    height: 28,
    marginRight: 10,
  },
  phoneTextInput: {
    flex: 1,
    fontSize: 18,
    fontFamily: 'Urbanist-SemiBold',
    letterSpacing: 1,
  },
  phoneNote: {
    fontSize: 12,
    fontFamily: 'Urbanist-Regular',
    marginTop: 10,
    textAlign: 'center',
  },

  // Property
  propertyList: { gap: 10 },
  propertyCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
  },
  propertyEmoji: { fontFamily: 'Urbanist-Regular', fontSize: 24, marginRight: 12 },
  propertyInfo: { flex: 1 },
  propertyName: { fontSize: 16, fontFamily: 'Urbanist-Bold' },
  propertyCode: { fontSize: 12, fontFamily: 'Urbanist-Regular', marginTop: 2 },

  // Role
  roleList: { gap: 10 },
  roleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 14,
  },
  roleIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  roleEmoji: { fontFamily: 'Urbanist-Regular', fontSize: 24 },
  roleInfo: { flex: 1 },
  roleLabel: { fontSize: 15, fontFamily: 'Urbanist-Bold' },
  roleDesc: { fontSize: 12, fontFamily: 'Urbanist-Regular', marginTop: 2 },

  // Voice
  voiceCard: { alignItems: 'center', paddingVertical: 8 },
  voiceMicRing: {
    width: 100,
    height: 100,
    borderRadius: 50,
    borderWidth: 2,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 16,
  },
  voiceMicInner: {
    width: 72,
    height: 72,
    borderRadius: 36,
    justifyContent: 'center',
    alignItems: 'center',
  },
  voiceInstruction: {
    fontSize: 14,
    textAlign: 'center',
    fontFamily: 'Urbanist-Regular',
    marginBottom: 20,
    lineHeight: 20,
  },
  voiceEnrollButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 28,
    paddingVertical: 14,
    borderRadius: 12,
    marginBottom: 12,
  },
  voiceEnrollButtonText: {
    color: '#fff',
    fontSize: 16,
    fontFamily: 'Urbanist-Bold',
  },
  voiceSkipButton: { padding: 8 },
  voiceSkipText: {
    fontSize: 13,
    fontFamily: 'Urbanist-Regular',
    textDecorationLine: 'underline',
  },

  // Skills
  skillList: { gap: 10 },
  skillCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderWidth: 1.5,
    borderRadius: 14,
    padding: 16,
  },
  skillLabel: { fontSize: 15, fontFamily: 'Urbanist-SemiBold' },
  skillCheck: {
    width: 24,
    height: 24,
    borderRadius: 6,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
  },

  // Error
  errorText: { fontSize: 13, fontFamily: 'Urbanist-Regular', marginTop: 8, textAlign: 'center' },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  errorBoxText: {
    flex: 1,
    fontSize: 13,
    fontFamily: 'Urbanist-SemiBold',
  },

  // Navigation
  navRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 8,
    gap: 12,
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  backButtonHidden: { opacity: 0 },
  backText: {
    fontSize: 15,
    fontFamily: 'Urbanist-SemiBold',
  },
  nextButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 50,
    borderRadius: 12,
    maxWidth: 200,
  },
  nextText: {
    color: '#fff',
    fontSize: 16,
    fontFamily: 'Urbanist-Bold',
  },
  propertyDropdownTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.5,
    borderRadius: 16,
    padding: 14,
    width: '100%',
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
    paddingBottom: 36,
    maxHeight: '75%',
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
    marginBottom: 14,
  },
  modalTitle: {
    fontSize: 18,
    fontFamily: 'Urbanist-Bold',
  },
  modalSubtitle: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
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
    fontFamily: 'Urbanist-Regular', fontSize: 14,
  },
});
