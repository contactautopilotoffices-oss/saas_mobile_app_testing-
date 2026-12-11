/**
 * Waiting room for registrations pending administrator approval.
 * Port of web saas_one/app/waiting-approval/page.tsx: same states and copy (pending: "Waiting for
 * Approval / Account Under Review"; rejected: "Application Rejected / Registration Not Approved"),
 * live update through a realtime channel on the caller's users row (`user-approval-<id>`), plus a
 * 15s poll of GET /api/users/approval-status as a fallback. Once approved, the membership/auth
 * state is refreshed and the user is routed in through the normal entry routing (app/index.tsx).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  AppState,
  BackHandler,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Stack, useRouter } from 'expo-router';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Building2,
  CheckCircle2,
  Clock,
  LogOut,
  Mail,
  PartyPopper,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react-native';
import type { RealtimeChannel } from '@supabase/supabase-js';
import Skeleton from '@/components/ui/Skeleton';
import { haptics } from '@/lib/haptics';

import { useAuth } from '@/hooks/useAuth';
import { createClient } from '@/utils/supabase/client';
import { fetchApprovalStatus } from '@/services/userService';
import { isAwaitingApproval, type ApprovalStatus } from '@/types/membership';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
import { goToLogin } from '@/lib/goToLogin';
const POLL_INTERVAL_MS = 15_000;
const ROUTE_IN_DELAY_MS = 2_000;

function formatRoleLabel(role: string | null | undefined): string {
  if (!role) return 'Team Member';
  if (role === 'property_admin') return 'Property Admin';
  if (role === 'tenant') return 'Client / Tenant';
  if (role === 'staff') return 'Soft Services Staff';
  if (role === 'mst') return 'Maintenance Staff (MST)';
  if (role === 'procurement') return 'Procurement Specialist';
  if (role === 'vendor') return 'Vendor / Contractor';
  return role.replace(/_/g, ' ').replace(/\b\w/g, (l) => l.toUpperCase());
}

export default function WaitingApprovalScreen() {
  const tp = useThemedPalette();
  const styles = useStyles();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, isLoading: authLoading, membership, signOut, refreshMembership } = useAuth();
  const supabase = useMemo(() => createClient(), []);

  const [approvalStatus, setApprovalStatus] = useState<string>(membership?.approval_status || 'pending');
  const [rejectionReason, setRejectionReason] = useState<string | null>(membership?.rejection_reason ?? null);
  const [application, setApplication] = useState<ApprovalStatus['application']>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isCelebrating, setIsCelebrating] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);

  const celebratingRef = useRef(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const markApproved = useCallback(() => {
    if (celebratingRef.current) return;
    celebratingRef.current = true;
    haptics.success(); // approval just arrived
    setApprovalStatus('approved');
    setIsCelebrating(true);
    refreshMembership().catch(() => {});
  }, [refreshMembership]);

  const checkApprovalStatus = useCallback(
    async (isManual = false) => {
      if (!user?.id || celebratingRef.current) return;
      if (isManual) setIsRefreshing(true);
      try {
        const status = await fetchApprovalStatus();
        if (!mountedRef.current || !status) return;
        if (status.application) setApplication(status.application);

        // Master admins are always approved; approved users are routed in.
        if (status.is_master_admin || status.is_approved) {
          markApproved();
          return;
        }
        setApprovalStatus(status.approval_status || 'pending');
        setRejectionReason(status.rejection_reason ?? null);
      } catch (err) {
        console.error('[WaitingApproval] Status check error:', err);
      } finally {
        if (isManual) setTimeout(() => mountedRef.current && setIsRefreshing(false), 500);
      }
    },
    [user?.id, markApproved]
  );

  // Signed out → login (web: router.replace('/login') when there is no user).
  useEffect(() => {
    if (!authLoading && !user) goToLogin();
  }, [authLoading, user, router]);

  // Initial check, 15s poll fallback, and a re-check whenever the app returns to the foreground.
  useEffect(() => {
    if (!user?.id) return;
    checkApprovalStatus();
    const interval = setInterval(() => checkApprovalStatus(), POLL_INTERVAL_MS);
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') checkApprovalStatus();
    });
    return () => {
      clearInterval(interval);
      sub.remove();
    };
  }, [user?.id, checkApprovalStatus]);

  // Realtime listener on public.users for this user (same channel as web).
  useEffect(() => {
    if (!user?.id) return;
    let channel: RealtimeChannel | null = null;
    try {
      channel = supabase
        .channel(`user-approval-${user.id}`)
        .on(
          'postgres_changes',
          { event: 'UPDATE', schema: 'public', table: 'users', filter: `id=eq.${user.id}` },
          (payload: any) => {
            const row = payload?.new;
            if (!row || !mountedRef.current) return;
            if (row.is_approved === true || row.approval_status === 'approved') {
              markApproved();
            } else if (row.approval_status === 'rejected') {
              setApprovalStatus('rejected');
              setRejectionReason(row.rejection_reason ?? null);
            } else if (row.approval_status) {
              setApprovalStatus(row.approval_status);
            }
          }
        )
        .subscribe();
    } catch (err) {
      // Polling still covers this screen if realtime is unavailable.
      console.warn('[WaitingApproval] Realtime subscribe failed:', err);
    }
    return () => {
      if (channel) supabase.removeChannel(channel);
    };
  }, [user?.id, supabase, markApproved]);

  // Once approved: wait for the refreshed membership to show it, then route like a normal login.
  // If the refresh has not landed yet, ask again so a dropped fetch cannot strand the user here.
  useEffect(() => {
    if (!isCelebrating) return;
    if (membership && !isAwaitingApproval(membership)) {
      const t = setTimeout(() => router.replace('/'), ROUTE_IN_DELAY_MS);
      return () => clearTimeout(t);
    }
    const retry = setInterval(() => refreshMembership().catch(() => {}), 4_000);
    return () => clearInterval(retry);
  }, [isCelebrating, membership, refreshMembership, router]);

  // Android back: return to the previous screen when there is one (never exit mid
  // "Launching workspace"); otherwise the system default applies.
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (celebratingRef.current) return true;
      if (router.canGoBack()) {
        router.back();
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [router]);

  // Gentle pulse for the status icon.
  const pulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, { toValue: 0.45, duration: 900, useNativeDriver: true }),
        Animated.timing(pulse, { toValue: 1, duration: 900, useNativeDriver: true }),
      ])
    );
    loop.start();
    return () => loop.stop();
  }, [pulse]);

  const handleSignOut = async () => {
    setIsSigningOut(true);
    try {
      await signOut();
    } finally {
      goToLogin();
    }
  };

  if (authLoading) {
    // Skeleton of the status card (this screen is always dark) instead of a spinner.
    return (
      <View style={styles.container}>
        <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />
        <LinearGradient colors={tp.isDark ? ['#0f172a', '#020617'] : ['#F8FAFC', '#EEF2F6']} style={StyleSheet.absoluteFill} />
        <View
          style={[styles.scroll, { flex: 1, paddingTop: insets.top + 32, paddingBottom: Math.max(insets.bottom + 24, 40) }]}
          accessibilityLabel="Verifying credentials"
          accessibilityRole="progressbar"
        >
          <View style={[styles.card, { alignItems: 'center' }]}>
            <Skeleton isDark={tp.isDark} width={72} height={72} borderRadius={20} />
            <Skeleton isDark={tp.isDark} width={160} height={22} borderRadius={11} style={{ marginTop: 18 }} />
            <Skeleton isDark={tp.isDark} width="75%" height={26} style={{ marginTop: 16 }} />
            <Skeleton isDark={tp.isDark} width="90%" height={14} style={{ marginTop: 14 }} />
            <Skeleton isDark={tp.isDark} width="80%" height={14} style={{ marginTop: 8 }} />
            <Skeleton isDark={tp.isDark} height={120} borderRadius={18} style={{ marginTop: 24 }} />
            <Skeleton isDark={tp.isDark} height={48} borderRadius={14} style={{ marginTop: 20 }} />
          </View>
          <Text style={[styles.loadingText, { textAlign: 'center' }]}>Verifying credentials...</Text>
        </View>
      </View>
    );
  }

  const isRejected = approvalStatus === 'rejected';
  const meta = (user?.user_metadata ?? {}) as Record<string, any>;
  const applicantName = meta.full_name || user?.email?.split('@')[0] || '';

  return (
    <View style={styles.container}>
      <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />
      <LinearGradient colors={tp.isDark ? ['#0f172a', '#020617'] : ['#F8FAFC', '#EEF2F6']} style={StyleSheet.absoluteFill} />

      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          { paddingTop: insets.top + 32, paddingBottom: Math.max(insets.bottom + 24, 40) },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.card}>
          {/* Header badge & icon */}
          <View style={styles.headerBlock}>
            <View style={styles.iconBox}>
              <Animated.View style={{ opacity: pulse }}>
                {isRejected ? <ShieldAlert size={40} color="#FB7185" /> : <Clock size={40} color={tp.accent('#FBBF24')} />}
              </Animated.View>
            </View>

            <View style={styles.badge}>
              <Text style={styles.badgeText}>{isRejected ? 'APPLICATION REJECTED' : 'WAITING FOR APPROVAL'}</Text>
            </View>

            <Text style={styles.title}>{isRejected ? 'Registration Not Approved' : 'Account Under Review'}</Text>
            <Text style={styles.subtitle}>
              {isRejected
                ? 'Your account request could not be approved at this time. Please contact your administrator.'
                : 'Thank you for completing your registration! An administrator must verify and approve your account before you can access the dashboard.'}
            </Text>

            {isRejected && !!rejectionReason && (
              <View style={styles.reasonBox}>
                <Text style={styles.reasonLabel}>Reason</Text>
                <Text style={styles.reasonText}>{rejectionReason}</Text>
              </View>
            )}
          </View>

          {/* Progress stepper */}
          {!isRejected && (
            <View style={styles.stepper}>
              <View style={styles.stepRow}>
                <View style={[styles.stepDot, { backgroundColor: 'rgba(16,185,129,0.2)' }]}>
                  <CheckCircle2 size={16} color={tp.accent('#34D399')} />
                </View>
                <View style={styles.stepTextWrap}>
                  <Text style={styles.stepTitle}>Registration Completed</Text>
                  <Text style={styles.stepSub}>Profile details and property selection submitted</Text>
                </View>
              </View>
              <View style={styles.stepRow}>
                <View style={[styles.stepDot, { backgroundColor: 'rgba(245,158,11,0.2)' }]}>
                  <View style={styles.stepPing} />
                </View>
                <View style={styles.stepTextWrap}>
                  <Text style={[styles.stepTitle, { color: tp.accent('#FBBF24') }]}>Administrator Review</Text>
                  <Text style={styles.stepSub}>Property and Org Super Admins have been notified</Text>
                </View>
              </View>
              <View style={[styles.stepRow, { opacity: 0.4 }]}>
                <View style={[styles.stepDot, { backgroundColor: tp.raised('#1e293b') }]}>
                  <ShieldCheck size={16} color={tp.accent('#94A3B8')} />
                </View>
                <View style={styles.stepTextWrap}>
                  <Text style={[styles.stepTitle, { color: tp.accent('#94A3B8') }]}>Dashboard Access</Text>
                  <Text style={styles.stepSub}>Unlocks automatically once approved</Text>
                </View>
              </View>
            </View>
          )}

          {/* Application details */}
          <View style={styles.details}>
            <Text style={styles.detailsHeading}>APPLICATION DETAILS</Text>
            <DetailLine icon={<UserIcon size={16} color="#64748B" />} label="Applicant Name" value={applicantName} />
            <DetailLine icon={<Mail size={16} color="#64748B" />} label="Email" value={user?.email || ''} />
            {!!application?.workspace_name && (
              <DetailLine
                icon={<Building2 size={16} color="#64748B" />}
                label="Workspace / Property"
                value={application.workspace_name}
                valueColor={tp.accent('#FCD34D')}
              />
            )}
            {!!application?.role && (
              <DetailLine
                icon={<ShieldCheck size={16} color="#64748B" />}
                label="Requested Role"
                value={formatRoleLabel(application.role)}
                last
              />
            )}
          </View>

          {/* Actions */}
          <TouchableOpacity
            onPress={() => checkApprovalStatus(true)}
            disabled={isRefreshing || isCelebrating}
            activeOpacity={0.85}
            style={[styles.primaryBtnWrap, (isRefreshing || isCelebrating) && { opacity: 0.5 }]}
          >
            <LinearGradient colors={['#F59E0B', '#F97316']} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.primaryBtn}>
              {isRefreshing ? <ActivityIndicator size="small" color="#fff" /> : <RefreshCw size={16} color="#fff" />}
              <Text style={styles.primaryBtnText}>{isRefreshing ? 'Checking approval...' : 'Check Status Now'}</Text>
            </LinearGradient>
          </TouchableOpacity>

          <TouchableOpacity onPress={handleSignOut} disabled={isSigningOut} activeOpacity={0.8} style={styles.secondaryBtn}>
            {isSigningOut ? <ActivityIndicator size="small" color={tp.accent('#CBD5E1')} /> : <LogOut size={16} color={tp.accent('#94A3B8')} />}
            <Text style={styles.secondaryBtnText}>Sign Out / Switch Account</Text>
          </TouchableOpacity>

          <Text style={styles.footer}>This page automatically unlocks once an administrator approves your request.</Text>
        </View>
      </ScrollView>

      {/* Approved overlay */}
      {isCelebrating && (
        <View style={styles.overlay}>
          <View style={styles.overlayCard}>
            <View style={styles.overlayIcon}>
              <PartyPopper size={40} color={tp.accent('#34D399')} />
            </View>
            <Text style={styles.overlayTitle}>Access Approved! 🎉</Text>
            <Text style={styles.overlaySub}>
              Your account has been verified by your administrator. Redirecting you to your dashboard...
            </Text>
            <View style={styles.overlayLoading}>
              <ActivityIndicator size="small" color={tp.accent('#34D399')} />
              <Text style={styles.overlayLoadingText}>Launching workspace...</Text>
            </View>
          </View>
        </View>
      )}
    </View>
  );
}

function DetailLine({
  icon,
  label,
  value,
  valueColor: valueColorProp,
  last = false,
}: {
  icon: React.ReactNode;
  label: string;
  value: string;
  valueColor?: string;
  last?: boolean;
}) {
  const tp = useThemedPalette();
  const styles = useStyles();
  const valueColor = valueColorProp ?? tp.text;
  return (
    <View style={[styles.detailRow, !last && styles.detailRowBorder]}>
      <View style={styles.detailLabelWrap}>
        {icon}
        <Text style={styles.detailLabel}>{label}</Text>
      </View>
      <Text style={[styles.detailValue, { color: valueColor }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const makeStyles = (tp: ThemedPalette) => StyleSheet.create({
  container: { flex: 1, backgroundColor: tp.surface('#020617') },
  center: { justifyContent: 'center', alignItems: 'center' },
  loadingText: { color: tp.accent('#94A3B8'), marginTop: 12, fontFamily: 'Urbanist-Regular', fontSize: 14 },
  scroll: { paddingHorizontal: 16, flexGrow: 1, justifyContent: 'center' },
  card: {
    backgroundColor: tp.surface('rgba(15,23,42,0.85)'),
    borderColor: tp.line(0.1),
    borderWidth: 1,
    borderRadius: 28,
    padding: 24,
  },
  headerBlock: { alignItems: 'center', marginBottom: 24 },
  iconBox: {
    width: 80,
    height: 80,
    borderRadius: 24,
    backgroundColor: 'rgba(245,158,11,0.1)',
    borderColor: 'rgba(245,158,11,0.2)',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  badge: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: 'rgba(245,158,11,0.1)',
    borderColor: 'rgba(245,158,11,0.2)',
    borderWidth: 1,
    marginBottom: 12,
  },
  badgeText: { color: tp.accent('#FBBF24'), fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 1.5 },
  title: { color: tp.text, fontFamily: 'Poppins-SemiBold', fontSize: 24, textAlign: 'center', marginBottom: 8 },
  subtitle: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20, textAlign: 'center' },
  reasonBox: {
    marginTop: 16,
    alignSelf: 'stretch',
    padding: 14,
    borderRadius: 16,
    backgroundColor: 'rgba(244,63,94,0.08)',
    borderColor: 'rgba(244,63,94,0.25)',
    borderWidth: 1,
  },
  reasonLabel: { color: '#FB7185', fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 1, marginBottom: 4 },
  reasonText: { color: '#FECDD3', fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20 },
  stepper: {
    marginBottom: 24,
    padding: 16,
    borderRadius: 16,
    backgroundColor: tp.fill(0.03),
    borderColor: tp.line(0.05),
    borderWidth: 1,
    gap: 12,
  },
  stepRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stepDot: { width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  stepPing: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#FBBF24' },
  stepTextWrap: { flex: 1 },
  stepTitle: { color: tp.text, fontFamily: 'Urbanist-Bold', fontSize: 12 },
  stepSub: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 1 },
  details: {
    padding: 18,
    borderRadius: 16,
    backgroundColor: tp.fill(0.04),
    borderColor: tp.line(0.1),
    borderWidth: 1,
    marginBottom: 24,
  },
  detailsHeading: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 1, marginBottom: 8 },
  detailRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, gap: 12 },
  detailRowBorder: { borderBottomWidth: 1, borderBottomColor: tp.line(0.05) },
  detailLabelWrap: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  detailLabel: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Regular', fontSize: 13 },
  detailValue: { flexShrink: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 13, textAlign: 'right' },
  primaryBtnWrap: { borderRadius: 16, overflow: 'hidden', marginBottom: 12 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingVertical: 16 },
  primaryBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 15 },
  secondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: 16,
    backgroundColor: tp.fill(0.05),
    borderColor: tp.line(0.05),
    borderWidth: 1,
  },
  secondaryBtnText: { color: tp.accent('#CBD5E1'), fontFamily: 'Urbanist-SemiBold', fontSize: 14 },
  footer: { color: '#64748B', fontFamily: 'Urbanist-Regular', fontSize: 12, textAlign: 'center', marginTop: 20 },
  overlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: tp.dk('rgba(2,6,23,0.92)', 'rgba(248,250,252,0.96)'),
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  overlayCard: {
    width: '100%',
    maxWidth: 420,
    padding: 28,
    borderRadius: 28,
    backgroundColor: tp.surface('#0f172a'),
    borderColor: 'rgba(16,185,129,0.3)',
    borderWidth: 1,
    alignItems: 'center',
  },
  overlayIcon: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: 'rgba(16,185,129,0.2)',
    borderColor: 'rgba(16,185,129,0.3)',
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 20,
  },
  overlayTitle: { color: tp.text, fontFamily: 'Poppins-SemiBold', fontSize: 26, marginBottom: 8, textAlign: 'center' },
  overlaySub: { color: tp.accent('#94A3B8'), fontFamily: 'Urbanist-Regular', fontSize: 14, textAlign: 'center', marginBottom: 20, lineHeight: 20 },
  overlayLoading: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  overlayLoadingText: { color: tp.accent('#34D399'), fontFamily: 'Urbanist-Bold', fontSize: 14 },
});
const useStyles = createThemedStyles(makeStyles);
