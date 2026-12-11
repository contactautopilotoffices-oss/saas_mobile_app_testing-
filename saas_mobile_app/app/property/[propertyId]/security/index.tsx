// @ts-nocheck
/**
 * Security Dashboard - Simplified Security Officer Portal
 *
 * Features (matching web app):
 * - Overview: KPI stats, security alerts
 * - Visitor Management: View visitor logs
 * - Security Incidents: View/report incidents
 * - Quick access to Diesel and SOPs
 */

import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  Alert,
  Modal,
  Image,
  StatusBar,
} from 'react-native';
import { useRouter, useGlobalSearchParams, Stack } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context/ThemeContext';
import { vmsService } from '@/services/vmsService';
import { ticketService } from '@/services/ticketService';
import SafeBlurView from '@/components/ui/SafeBlurView';
import SignOutModal from '@/components/ui/SignOutModal';
import FeedbackSheet from '@/components/feedback/FeedbackSheet';
import NotificationModal from '@/components/notifications/NotificationModal';
import CassandraSessionModal from '@/components/cassandra/CassandraSessionModal';
import { AutopilotLogo } from '@/components/ui/AutopilotLogo';
import {
  Shield,
  Users,
  AlertTriangle,
  Ticket as TicketIcon,
  ClipboardList,
  Siren,
  ChevronRight,
  UserCheck,
  Clock,
  Fuel,
  Eye,
  Settings,
  Home,
  FileText,
  Box,
  Settings2,
} from 'lucide-react-native';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';

// ─── Types ───────────────────────────────────────────────────────────────────

interface KpiStats {
  activeVisitors: number;
  incidentsToday: number;
  securityAlerts: number;
  openTickets: number;
}

interface VisitorLog {
  id: string;
  visitor_id: string;
  name: string;
  mobile?: string;
  category: string;
  whom_to_meet: string;
  checkin_time: string;
  checkout_time?: string;
  status: 'checked_in' | 'checked_out';
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2) {
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }
  return name.slice(0, 2).toUpperCase();
}

function useSecurityStyles() {
  const { colors, isDark } = useTheme();
  const styles = useMemo(() => makeStyles(colors, isDark), [colors, isDark]);
  return { styles, colors, isDark };
}

// ─── KPI Card Component ──────────────────────────────────────────────────────

function KpiCard({ label, value, icon, color, delay }: {
  label: string;
  value: number | string;
  icon: React.ReactNode;
  color: string;
  delay: number;
}) {
  const { styles } = useSecurityStyles();
  return (
    <Animated.View entering={FadeInUp.delay(delay).duration(400)} style={styles.kpiCard}>
      <View style={[styles.kpiIconWrap, { backgroundColor: color + '20' }]}>
        {icon}
      </View>
      <Text style={styles.kpiValue}>{value}</Text>
      <Text style={styles.kpiLabel}>{label}</Text>
    </Animated.View>
  );
}

// ─── Visitor Row Component ─────────────────────────────────────────────────

function VisitorRow({ visitor, delay }: { visitor: VisitorLog; delay: number }) {
  const isActive = visitor.status === 'checked_in';
  const { styles, colors, isDark } = useSecurityStyles();

  return (
    <Animated.View entering={FadeInUp.delay(delay).duration(400)}>
      <LinearGradient
        colors={isDark ? ['rgba(255,255,255,0.06)', 'rgba(255,255,255,0.02)'] : ['#FFFFFF', '#FFFFFF']}
        style={styles.visitorRow}
      >
        <View style={[styles.visitorAvatar, { backgroundColor: isActive ? 'rgba(16,185,129,0.2)' : isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)' }]}>
          <UserCheck size={18} color={isActive ? '#10B981' : isDark ? 'rgba(255,255,255,0.4)' : colors.textSecondary} />
        </View>
        <View style={styles.visitorInfo}>
          <Text style={styles.visitorName}>{visitor.name}</Text>
          <Text style={styles.visitorMeta}>
            Meeting: {visitor.whom_to_meet}
          </Text>
          <Text style={styles.visitorTime}>
            {new Date(visitor.checkin_time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </Text>
        </View>
        <View style={styles.visitorStatus}>
          <Text style={[styles.statusBadge, { color: isActive ? (isDark ? '#10B981' : '#047857') : '#64748B' }]}>
            {isActive ? 'Active' : 'Left'}
          </Text>
        </View>
      </LinearGradient>
    </Animated.View>
  );
}

// ─── Quick Action Button ───────────────────────────────────────────────────

function QuickAction({ label, icon, color, bgColor, onPress, delay }: {
  label: string;
  icon: React.ReactNode;
  color: string;
  bgColor: string;
  onPress: () => void;
  delay: number;
}) {
  const { styles, colors, isDark } = useSecurityStyles();
  return (
    <Animated.View entering={FadeInUp.delay(delay).duration(400)} style={styles.quickActionWrap}>
      <TouchableOpacity
        style={[styles.quickAction, { backgroundColor: bgColor }]}
        onPress={onPress}
        activeOpacity={0.75}
      >
        <View style={[styles.quickActionIcon, { backgroundColor: color + '20' }]}>
          {icon}
        </View>
        <Text style={[styles.quickActionLabel, { color: isDark ? color : colors.textPrimary }]}>{label}</Text>
      </TouchableOpacity>
    </Animated.View>
  );
}

// ─── Main Screen ───────────────────────────────────────────────────────────

export default function SecurityDashboard() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, signOut, membership } = useAuth();
  const { styles, colors, isDark } = useSecurityStyles();

  const [showDrawer, setShowDrawer] = useState(false);
  const [showSignOut, setShowSignOut] = useState(false);
  const [showFeedback, setShowFeedback] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showChat, setShowChat] = useState(false);

  const fullName = user?.user_metadata?.full_name || 'Officer';
  const firstName = fullName.split(' ')[0];
  const initials = getInitials(fullName);

  const drawerSections = [
    {
      title: 'SECURITY',
      items: [
        { label: 'Overview', route: 'security', icon: 'shield-outline' as const },
        { label: 'Requests', route: 'tickets?category=security_incident', icon: 'ticket-outline' as const },
        { label: 'Check In / Out', route: 'security/checkin', icon: 'log-in-outline' as const, color: '#10b981' },
        { label: 'Visitor Registry', route: 'visitors', icon: 'people-outline' as const },
        { label: 'Diesel', route: 'diesel', icon: 'flame-outline' as const },
        { label: 'Water', route: 'water', icon: 'water-outline' as const },
        { label: 'Checklists', route: 'checklist', icon: 'clipboard-outline' as const },
      ]
    },
    {
      title: 'SYSTEM',
      items: [
        { label: 'Settings', route: 'settings', icon: 'settings-outline' as const },
        { label: 'Profile', route: 'profile', icon: 'person-outline' as const },
      ]
    }
  ];

  // ── Fetch Data ──────────────────────────────────────────────────────────
  const fetchStats = useCallback(async () => {
    if (!propertyId) return { stats: { activeVisitors: 0, incidentsToday: 0, securityAlerts: 0, openTickets: 0 }, visitors: [] as VisitorLog[] };

    try {
      // Fetch today's visitors
      const visitorsRes = await vmsService.getVisitorLogs(propertyId, { dateFilter: 'today' });
      const visitors: VisitorLog[] = visitorsRes.success ? visitorsRes.data ?? [] : [];
      const activeVisitors = visitors.filter(v => v.status === 'checked_in').length;

      // Fetch security incidents
      let incidentsToday = 0;
      try {
        const incidentRes = await ticketService.getTickets({
          propertyId,
          status: 'open',
          category: 'security_incident',
        });
        if (incidentRes.success && incidentRes.data) {
          incidentsToday = incidentRes.data.length;
        }
      } catch {}

      // Fetch open tickets
      let openTickets = 0;
      try {
        const ticketsRes = await ticketService.getTickets({ propertyId, status: 'open' });
        if (ticketsRes.success && ticketsRes.data) {
          openTickets = ticketsRes.data.length;
        }
      } catch {}

      return {
        stats: { activeVisitors, incidentsToday, securityAlerts: incidentsToday, openTickets },
        visitors: visitors.slice(0, 10),
      };
    } catch (err) {
      console.error('[Security] Fetch error:', err);
      return { stats: { activeVisitors: 0, incidentsToday: 0, securityAlerts: 0, openTickets: 0 }, visitors: [] as VisitorLog[] };
    }
  }, [propertyId]);

  const { data, isLoading, refetch } = useServerQuery(
    queryKeys.property.security(propertyId),
    fetchStats,
    { staleTime: 1000 * 60, refetchOnMount: true }
  );

  const stats = data?.stats ?? { activeVisitors: 0, incidentsToday: 0, securityAlerts: 0, openTickets: 0 };
  const visitors = data?.visitors ?? [];

  // ── SOS Emergency ───────────────────────────────────────────────────────
  const handleSOS = () => {
    Alert.alert(
      'Emergency SOS',
      'This will create an emergency security ticket. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Send SOS',
          style: 'destructive',
          onPress: async () => {
            try {
              await ticketService.createTicket({
                propertyId: propertyId!,
                organizationId: membership?.org_id || '',
                title: 'EMERGENCY - Security Alert',
                description: 'Emergency SOS triggered from mobile app',
                category: 'security_incident',
                priority: 'urgent',
              });
              Alert.alert('SOS Sent', 'Emergency ticket created. Help is being dispatched.');
            } catch (err: any) {
              Alert.alert('Error', err.message);
            }
          },
        },
      ]
    );
  };

  return (
    <View style={{ flex: 1, backgroundColor: isDark ? '#0F1521' : colors.background }}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <Stack.Screen options={{ headerShown: false }} />
      <LinearGradient colors={isDark ? ['#0F1521', '#121824', '#090d16'] : ['#F8FAFC', '#F1F5F9', '#EEF2F6']} style={StyleSheet.absoluteFill} />

      {/* Modern Header - Same as other pages */}
      <Animated.View entering={FadeInUp.duration(500)} style={[styles.header, { paddingTop: insets.top + 16 }]}>
          <View style={styles.headerLeft}>
            <TouchableOpacity style={styles.iconPill} onPress={() => setShowDrawer(true)} activeOpacity={0.8}>
              <Ionicons name="menu" size={22} color={isDark ? '#FFFFFF' : colors.textPrimary} />
            </TouchableOpacity>

            <View style={[styles.avatarCircle, user?.user_metadata?.avatar_url && { backgroundColor: 'transparent' }]}>
              {user?.user_metadata?.avatar_url ? (
                <Image resizeMethod="resize" 
                  source={{ uri: user.user_metadata.avatar_url }} 
                  style={{ width: '100%', height: '100%', borderRadius: 100 }} 
                />
              ) : (
                <Text style={styles.avatarText}>{initials}</Text>
              )}
            </View>

            <View style={{ flexShrink: 1 }}>
              <Text style={styles.headerGreeting} numberOfLines={1}>
                Hey, {firstName}
              </Text>
              <Text style={styles.headerProperty} numberOfLines={1}>
                Security Portal
              </Text>
            </View>
          </View>

          <View style={styles.headerRight}>
            <TouchableOpacity 
              style={styles.iconPill} 
              activeOpacity={0.8}
              onPress={() => setShowNotifications(true)}
            >
              <Ionicons name="notifications-outline" size={22} color={isDark ? '#FFFFFF' : colors.textPrimary} />
              {stats.securityAlerts > 0 && <View style={styles.notificationDot} />}
            </TouchableOpacity>
          </View>
      </Animated.View>

      {/* Live Badge */}
      <View style={styles.liveBadge}>
        <View style={styles.liveDot} />
        <Text style={styles.liveText}>LIVE</Text>
      </View>

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 80 }]}
        refreshControl={<RefreshControl refreshing={isLoading} onRefresh={refetch} tintColor={isDark ? '#fff' : colors.primary} />}
        showsVerticalScrollIndicator={false}
      >
        {/* KPIs */}
        <View style={styles.kpiRow}>
          <KpiCard
            label="Active Visitors"
            value={stats.activeVisitors}
            icon={<Users size={20} color="#3B82F6" />}
            color="#3B82F6"
            delay={0}
          />
          <KpiCard
            label="Incidents"
            value={stats.incidentsToday}
            icon={<AlertTriangle size={20} color="#F59E0B" />}
            color="#F59E0B"
            delay={80}
          />
        </View>
        <View style={styles.kpiRow}>
          <KpiCard
            label="Security Alerts"
            value={stats.securityAlerts}
            icon={<Siren size={20} color="#EF4444" />}
            color="#EF4444"
            delay={160}
          />
          <KpiCard
            label="Open Tickets"
            value={stats.openTickets}
            icon={<TicketIcon size={20} color="#10B981" />}
            color="#10B981"
            delay={240}
          />
        </View>

        {/* Quick Actions */}
        <Text style={styles.sectionTitle}>Quick Access</Text>
        <View style={styles.quickActions}>
          <QuickAction
            label="Check In / Out"
            icon={<UserCheck size={22} color="#10B981" />}
            color="#10B981"
            bgColor="rgba(16,185,129,0.15)"
            onPress={() => router.push(`/property/${propertyId}/visitors` as any)}
            delay={280}
          />
          <QuickAction
            label="Visitors"
            icon={<Users size={22} color="#3B82F6" />}
            color="#3B82F6"
            bgColor="rgba(59,130,246,0.15)"
            onPress={() => router.push(`/property/${propertyId}/visitors` as any)}
            delay={300}
          />
        </View>
        <View style={styles.quickActions}>
          <QuickAction
            label="Incidents"
            icon={<AlertTriangle size={22} color="#F59E0B" />}
            color="#F59E0B"
            bgColor="rgba(245,158,11,0.15)"
            onPress={() => router.push(`/property/${propertyId}/tickets?category=security_incident` as any)}
            delay={360}
          />
        </View>
        <View style={styles.quickActions}>
          <QuickAction
            label="Diesel"
            icon={<Fuel size={22} color="#6B7280" />}
            color="#6B7280"
            bgColor="rgba(107,114,128,0.15)"
            onPress={() => router.push(`/property/${propertyId}/diesel` as any)}
            delay={420}
          />
          <QuickAction
            label="SOPs"
            icon={<ClipboardList size={22} color="#8B5CF6" />}
            color="#8B5CF6"
            bgColor="rgba(139,92,246,0.15)"
            onPress={() => router.push(`/property/${propertyId}/checklist` as any)}
            delay={480}
          />
        </View>

        {/* SOS Button */}
        <Animated.View entering={FadeInUp.delay(520).duration(400)}>
          <TouchableOpacity style={styles.sosBtn} onPress={handleSOS} activeOpacity={0.8}>
            <Siren size={22} color="#EF4444" />
            <Text style={styles.sosText}>EMERGENCY SOS</Text>
          </TouchableOpacity>
        </Animated.View>

        {/* Recent Visitors */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Recent Visitors</Text>
          <TouchableOpacity onPress={() => router.push(`/property/${propertyId}/visitors` as any)}>
            <Text style={styles.seeAll}>View All</Text>
          </TouchableOpacity>
        </View>

        {visitors.length === 0 ? (
          <Animated.View entering={FadeInUp.delay(560).duration(400)} style={styles.emptyState}>
            <Users size={40} color={isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.15)'} />
            <Text style={styles.emptyTitle}>No visitors today</Text>
            <Text style={styles.emptySub}>Visitor logs will appear here</Text>
          </Animated.View>
        ) : (
          visitors.slice(0, 5).map((v, i) => (
            <VisitorRow key={v.id} visitor={v} delay={560 + i * 60} />
          ))
        )}
      </ScrollView>

      {/* Bottom Nav is handled by GlobalBottomNav in _layout.tsx */}

      {/* Modals */}
      <SignOutModal visible={showSignOut} onClose={() => setShowSignOut(false)} onSignOut={signOut} />
      <FeedbackSheet visible={showFeedback} onClose={() => setShowFeedback(false)} propertyId={propertyId} />
      <CassandraSessionModal visible={showChat} onClose={() => setShowChat(false)} orgId={membership?.org_id || ''} propertyId={propertyId!} />
      
      <NotificationModal 
        visible={showNotifications} 
        onClose={() => setShowNotifications(false)} 
        propertyId={propertyId!} 
        role="tenant"
      />

      {/* Drawer */}
      <Modal visible={showDrawer} transparent animationType="fade" onRequestClose={() => setShowDrawer(false)}>
        <View style={{ flex: 1, flexDirection: 'row' }}>
          <View style={[styles.drawerPanel, { paddingTop: insets.top + 16, backgroundColor: isDark ? '#0a0a0a' : colors.surface }]}>
            <View style={styles.drawerHeader}>
              <View style={styles.drawerLogoContainer}>
                <AutopilotLogo size={54} variant={isDark ? 'light' : 'dark'} />
              </View>
              <TouchableOpacity onPress={() => setShowDrawer(false)} style={styles.drawerCloseBtn}>
                <Ionicons name="close" size={24} color={isDark ? '#FFFFFF' : colors.textPrimary} />
              </TouchableOpacity>
            </View>
            <View style={styles.drawerBadge}>
              <Text style={styles.drawerBadgeText}>SECURITY</Text>
            </View>
            <ScrollView showsVerticalScrollIndicator={false} style={{ flex: 1, marginTop: 12 }}>
              {drawerSections.map((section, idx) => (
                <View key={section.title} style={{ marginBottom: 16 }}>
                  <Text style={styles.drawerSectionLabel}>{section.title}</Text>
                  {section.items.map((item) => (
                    <TouchableOpacity
                      key={item.label}
                      style={styles.drawerItem}
                      onPress={() => {
                        setShowDrawer(false);
                        router.push(`/property/${propertyId}/${item.route}` as any);
                      }}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 16 }}>
                        <Ionicons name={item.icon as any} size={20} color={item.color || (isDark ? 'rgba(255,255,255,0.6)' : colors.textSecondary)} />
                        <Text style={[styles.drawerItemLabel, item.color && { color: item.color }]}>{item.label}</Text>
                      </View>
                      <Ionicons name="chevron-forward" size={16} color={isDark ? 'rgba(255,255,255,0.3)' : colors.textTertiary} />
                    </TouchableOpacity>
                  ))}
                </View>
              ))}
            </ScrollView>
            <View style={[styles.drawerFooter, { paddingBottom: Math.max(insets.bottom, 16) }]}>
              {/* Web FeedbackModal: bug report sheet, opened once the drawer modal has closed. */}
              <TouchableOpacity
                style={[styles.signOutBtn, { marginBottom: 18 }]}
                onPress={() => {
                  setShowDrawer(false);
                  setTimeout(() => setShowFeedback(true), 320);
                }}
              >
                <Ionicons name="bug-outline" size={20} color={isDark ? 'rgba(255,255,255,0.6)' : colors.textSecondary} />
                <Text style={styles.drawerItemLabel}>Report a bug</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.signOutBtn}
                onPress={() => {
                  setShowDrawer(false);
                  setShowSignOut(true);
                }}
              >
                <Ionicons name="log-out-outline" size={20} color="#EF4444" />
                <Text style={styles.signOutText}>Sign Out</Text>
              </TouchableOpacity>
            </View>
          </View>
          <TouchableOpacity style={styles.drawerOverlay} activeOpacity={1} onPress={() => setShowDrawer(false)} />
        </View>
      </Modal>

    </View>
  );
}

// ─── Styles ──────────────────────────────────────────────────────────────────

const makeStyles = (colors: any, isDark: boolean) => StyleSheet.create({
  container: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)',
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  iconPill: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
  },
  avatarCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#4F6E75',
    justifyContent: 'center',
    alignItems: 'center',
  },
  avatarText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontFamily: 'Poppins-SemiBold',
  },
  headerGreeting: {
    fontSize: 13,
    color: isDark ? 'rgba(255,255,255,0.6)' : colors.textSecondary,
    fontFamily: 'Urbanist-Medium',
  },
  headerProperty: {
    fontSize: 16,
    color: isDark ? '#FFFFFF' : colors.textPrimary,
    fontFamily: 'Poppins-SemiBold',
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  notificationDot: {
    position: 'absolute',
    top: 10,
    right: 10,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#EF4444',
  },
  settingsBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.04)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  liveBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(16,185,129,0.12)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    alignSelf: 'flex-start',
    marginHorizontal: 16,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.25)',
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#10B981' },
  liveText: { fontFamily: 'Urbanist-Bold', fontSize: 10, color: isDark ? '#10B981' : '#047857', letterSpacing: 1 },
  scroll: { flex: 1 },
  scrollContent: { padding: 16, paddingTop: 8, gap: 14 },
  kpiRow: { flexDirection: 'row', gap: 10 },
  kpiCard: {
    flex: 1,
    borderRadius: 16,
    padding: 16,
    backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : colors.surface,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
  },
  kpiIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 10,
  },
  kpiValue: { fontFamily: 'Poppins-Bold', fontSize: 28, color: isDark ? '#FFFFFF' : colors.textPrimary },
  kpiLabel: { fontSize: 11, color: isDark ? 'rgba(255,255,255,0.5)' : colors.textSecondary, marginTop: 4 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 8 },
  sectionTitle: { fontFamily: 'Urbanist-Bold', fontSize: 16, color: isDark ? '#FFFFFF' : colors.textPrimary },
  seeAll: { fontSize: 12, color: isDark ? '#708F96' : colors.primaryDark },
  quickActions: { flexDirection: 'row', gap: 10, marginTop: 4 },
  quickActionWrap: { flex: 1 },
  quickAction: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 14,
  },
  quickActionIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
  },
  quickActionLabel: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  sosBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    paddingVertical: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.3)',
    backgroundColor: 'rgba(239,68,68,0.1)',
    marginTop: 8,
  },
  sosText: { fontFamily: 'Urbanist-Bold', fontSize: 14, color: isDark ? '#EF4444' : '#B91C1C' },
  emptyState: { alignItems: 'center', paddingVertical: 40, gap: 8 },
  emptyTitle: { fontFamily: 'Urbanist-SemiBold', fontSize: 16, color: isDark ? 'rgba(255,255,255,0.6)' : colors.textSecondary },
  emptySub: { fontSize: 13, color: isDark ? 'rgba(255,255,255,0.4)' : colors.textSecondary },
  visitorRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
    marginBottom: 8,
  },
  visitorAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
  },
visitorInfo: { flex: 1 },
  visitorName: { fontFamily: 'Urbanist-SemiBold', fontSize: 15, color: isDark ? '#FFFFFF' : colors.textPrimary },
  visitorMeta: { fontSize: 12, color: isDark ? 'rgba(255,255,255,0.5)' : colors.textSecondary, marginTop: 2 },
  visitorTime: { fontSize: 11, color: isDark ? 'rgba(255,255,255,0.4)' : colors.textSecondary, marginTop: 2 },
  visitorStatus: { alignItems: 'flex-end' },
  statusBadge: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  drawerOverlay: { flex: 1, backgroundColor: isDark ? 'rgba(0,0,0,0.6)' : 'rgba(0,0,0,0.35)' },
  drawerPanel: { width: '80%', maxWidth: 320, backgroundColor: isDark ? '#0a0a0a' : colors.surface, borderRightWidth: 1, borderRightColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' },
  drawerHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingBottom: 24, borderBottomWidth: 1, borderBottomColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)', marginBottom: 8, gap: 8 },
  drawerBadge: {
    backgroundColor: 'rgba(59, 130, 246, 0.15)',
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 12,
    alignSelf: 'flex-start',
    marginLeft: 24,
    marginBottom: 8,
  },
  drawerBadgeText: {
    color: isDark ? '#3B82F6' : '#1D4ED8',
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    letterSpacing: 1.2,
  },
  drawerLogoContainer: {
    marginTop: -8,
  },
  drawerCloseBtn: { padding: 4 },
  drawerSectionLabel: {
    fontSize: 12,
    fontFamily: 'Urbanist-Bold',
    color: isDark ? 'rgba(255,255,255,0.4)' : colors.textSecondary,
    letterSpacing: 1.2,
    marginBottom: 8,
    marginLeft: 24,
  },
  drawerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 24,
  },
  drawerItemLabel: { color: isDark ? '#FFFFFF' : colors.textPrimary, fontSize: 15, fontFamily: 'Urbanist-SemiBold' },
  drawerFooter: { padding: 20, borderTopWidth: 1, borderTopColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)' },
  signOutBtn: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  signOutText: { color: '#EF4444', fontSize: 15, fontFamily: 'Urbanist-SemiBold' },
  bottomNav: {
    flexDirection: 'row',
    paddingTop: 8,
    paddingHorizontal: 8,
    borderTopWidth: 1,
    borderTopColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)',
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
  },
  bottomNavInner: {
    flex: 1,
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'center',
  },
  navItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 6,
    gap: 4,
  },
  activeDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#3B82F6',
    position: 'absolute',
    top: 0,
  },
  navLabel: { fontFamily: 'Urbanist-SemiBold', fontSize: 10, color: '#708F96' },
  navLabelActive: { color: '#3B82F6' },
});
