// @ts-nocheck
'use client';

import React, { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  ActivityIndicator,
  StatusBar,
  Dimensions,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useRouter } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context/ThemeContext';
import { useThemedPalette } from '@/components/shared/themedPalette';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryClient } from '@/utils/queryClient';
import { serverApi } from '@/lib/serverApi';
import WeatherBackground from '@/components/dashboard/WeatherBackground';
import GlobalNavigationDrawer from '@/components/shared/GlobalNavigationDrawer';
import { TicketCreateModal } from '@/components/tickets/TicketCreateModal';
import DashboardPropertySwitcher from '@/components/dashboard/DashboardPropertySwitcher';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { LoadingState } from '@/components/ui/StateViews';

export type ConsoleDepartment = 'it' | 'design';

interface DepartmentConsoleProps {
  department: ConsoleDepartment;
  propertyId: string;
}

const DEPT_CONFIG = {
  it: {
    name: 'IT',
    title: 'IT Console',
    color: '#3B82F6',
    canRaiseTickets: false,
    tagline: 'Hardware, Assets & Tech Requests',
  },
  design: {
    name: 'Design',
    title: 'Design Console',
    color: '#EC4899',
    canRaiseTickets: true,
    tagline: 'Creative Ops, Rooms & Meetings',
  },
};

export default function DepartmentConsole({ department, propertyId }: DepartmentConsoleProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, membership } = useAuth();
  const { isDark } = useTheme();
  const tp = useThemedPalette();

  const [refreshing, setRefreshing] = useState(false);
  const [showDrawer, setShowDrawer] = useState(false);
  const [showCreateTicket, setShowCreateTicket] = useState(false);

  const dept = DEPT_CONFIG[department] || DEPT_CONFIG.it;
  const orgId = membership?.org_id || '';
  const currentProperty = useMemo(() => {
    return membership?.properties?.find((p: any) => p.id === propertyId);
  }, [membership, propertyId]);

  const canSwitchProperty = (membership?.properties?.length ?? 0) > 1;

  // Fetch tickets for summary
  const { data: ticketsData, isLoading: isTicketsLoading, refetch: refetchTickets } = useServerQuery(
    ['dept-console-tickets', department, propertyId],
    async () => {
      try {
        const res = await serverApi.get<{ tickets: any[] }>(`/api/tickets?propertyId=${encodeURIComponent(propertyId)}&limit=10`);
        return res.data?.tickets || [];
      } catch (e) {
        return [];
      }
    },
    { staleTime: 60000 },
  );

  const tickets = ticketsData || [];
  const openCount = tickets.filter((t: any) => t.status === 'open' || t.status === 'pending').length;
  const inProgressCount = tickets.filter((t: any) => t.status === 'in_progress').length;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([
      refetchTickets(),
      queryClient.invalidateQueries({ queryKey: ['assets', propertyId] }),
    ]);
    setRefreshing(false);
  }, [refetchTickets, propertyId]);

  const navigateTo = (route: string) => {
    if (route.startsWith('/')) {
      router.push(route as any);
    } else {
      router.push(`/property/${propertyId}/${route}` as any);
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <WeatherBackground condition={undefined} />

      {/* Top Header */}
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <View style={styles.headerLeft}>
          <TouchableOpacity
            onPress={() => setShowDrawer(true)}
            style={[styles.iconButton, { backgroundColor: tp.fill(0.1), borderColor: tp.line(0.2) }]}
            accessibilityLabel="Open Navigation Menu"
          >
            <Ionicons name="menu-outline" size={22} color={tp.text} />
          </TouchableOpacity>
          <View>
            <View style={styles.badgeRow}>
              <Text style={[styles.title, { color: tp.text }]}>{dept.title}</Text>
              <View style={[styles.deptPill, { backgroundColor: `${dept.color}20`, borderColor: dept.color }]}>
                <Text style={[styles.deptPillText, { color: dept.color }]}>{dept.name.toUpperCase()}</Text>
              </View>
            </View>
            <Text style={[styles.subTitle, { color: tp.subtext }]} numberOfLines={1}>
              {currentProperty?.name || 'Department Hub'}
            </Text>
          </View>
        </View>

        <View style={styles.headerRight}>
          <DashboardPropertySwitcher
            canSwitchProperty={canSwitchProperty}
            propertyPhoto={currentProperty?.image_url}
            propertyId={propertyId}
            orgId={orgId}
          />
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: insets.bottom + 80 }]}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={dept.color} />}
      >
        {/* Quick Action Button for Design & IT */}
        <Animated.View entering={FadeInUp.duration(300)} style={styles.quickActionsContainer}>
          {dept.canRaiseTickets ? (
            <TouchableOpacity
              style={[styles.primaryActionBtn, { backgroundColor: dept.color }]}
              onPress={() => setShowCreateTicket(true)}
              activeOpacity={0.8}
            >
              <Ionicons name="add-circle" size={18} color="#FFFFFF" />
              <Text style={styles.primaryActionText}>Raise Ticket</Text>
            </TouchableOpacity>
          ) : (
            <TouchableOpacity
              style={[styles.primaryActionBtn, { backgroundColor: dept.color }]}
              onPress={() => navigateTo('assets')}
              activeOpacity={0.8}
            >
              <Ionicons name="hardware-chip-outline" size={18} color="#FFFFFF" />
              <Text style={styles.primaryActionText}>Manage Assets</Text>
            </TouchableOpacity>
          )}

          <TouchableOpacity
            style={[styles.secondaryActionBtn, { backgroundColor: tp.fill(0.12), borderColor: tp.line(0.25) }]}
            onPress={() => navigateTo('/book-room')}
            activeOpacity={0.8}
          >
            <Ionicons name="calendar-outline" size={16} color={dept.color} />
            <Text style={[styles.secondaryActionText, { color: tp.text }]}>Book Room</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.secondaryActionBtn, { backgroundColor: tp.fill(0.12), borderColor: tp.line(0.25) }]}
            onPress={() => navigateTo('/tasks')}
            activeOpacity={0.8}
          >
            <Ionicons name="clipboard-outline" size={16} color="#6366F1" />
            <Text style={[styles.secondaryActionText, { color: tp.text }]}>Tasks</Text>
          </TouchableOpacity>
        </Animated.View>

        {/* Work Modules for IT */}
        {department === 'it' && (
          <Animated.View entering={FadeInUp.delay(100).duration(300)} style={styles.section}>
            <Text style={[styles.sectionTitle, { color: tp.text, marginBottom: 12 }]}>IT Operations</Text>
            <View style={styles.moduleGrid}>
              <TouchableOpacity
                style={[styles.moduleCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.18) }]}
                onPress={() => navigateTo('assets')}
                activeOpacity={0.7}
              >
                <LinearGradient colors={['#3B82F620', 'transparent']} style={StyleSheet.absoluteFill} />
                <View style={[styles.iconBox, { backgroundColor: '#3B82F6' }]}>
                  <Ionicons name="cube-outline" size={20} color="#FFFFFF" />
                </View>
                <Text style={[styles.moduleTitle, { color: tp.text }]}>Asset Management</Text>
                <Text style={[styles.moduleSub, { color: tp.subtext }]}>Hardware, IT equipment, assignees & status</Text>
                <View style={styles.cardFooter}>
                  <Text style={[styles.footerText, { color: '#3B82F6' }]}>Open Register</Text>
                  <Ionicons name="arrow-forward" size={13} color="#3B82F6" />
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.moduleCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.18) }]}
                onPress={() => navigateTo('tickets')}
                activeOpacity={0.7}
              >
                <LinearGradient colors={['#10B98120', 'transparent']} style={StyleSheet.absoluteFill} />
                <View style={[styles.iconBox, { backgroundColor: '#10B981' }]}>
                  <Ionicons name="ticket-outline" size={20} color="#FFFFFF" />
                </View>
                <Text style={[styles.moduleTitle, { color: tp.text }]}>Requests & Support</Text>
                <Text style={[styles.moduleSub, { color: tp.subtext }]}>Assigned IT tickets, issues & resolutions</Text>
                <View style={styles.cardFooter}>
                  <Text style={[styles.footerText, { color: '#10B981' }]}>View Requests</Text>
                  <Ionicons name="arrow-forward" size={13} color="#10B981" />
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.moduleCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.18) }]}
                onPress={() => navigateTo('/book-room')}
                activeOpacity={0.7}
              >
                <LinearGradient colors={['#8B5CF620', 'transparent']} style={StyleSheet.absoluteFill} />
                <View style={[styles.iconBox, { backgroundColor: '#8B5CF6' }]}>
                  <Ionicons name="door-open-outline" size={20} color="#FFFFFF" />
                </View>
                <Text style={[styles.moduleTitle, { color: tp.text }]}>Meeting Rooms</Text>
                <Text style={[styles.moduleSub, { color: tp.subtext }]}>Credit-free room bookings for IT meetings</Text>
                <View style={styles.cardFooter}>
                  <Text style={[styles.footerText, { color: '#8B5CF6' }]}>Book Room</Text>
                  <Ionicons name="arrow-forward" size={13} color="#8B5CF6" />
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.moduleCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.18) }]}
                onPress={() => navigateTo('/hr')}
                activeOpacity={0.7}
              >
                <LinearGradient colors={['#F59E0B20', 'transparent']} style={StyleSheet.absoluteFill} />
                <View style={[styles.iconBox, { backgroundColor: '#F59E0B' }]}>
                  <Ionicons name="shield-checkmark-outline" size={20} color="#FFFFFF" />
                </View>
                <Text style={[styles.moduleTitle, { color: tp.text }]}>Grievances & HR</Text>
                <Text style={[styles.moduleSub, { color: tp.subtext }]}>Submit or track personal grievances & tickets</Text>
                <View style={styles.cardFooter}>
                  <Text style={[styles.footerText, { color: '#F59E0B' }]}>Open HR Portal</Text>
                  <Ionicons name="arrow-forward" size={13} color="#F59E0B" />
                </View>
              </TouchableOpacity>
            </View>
          </Animated.View>
        )}

        {/* Work Modules for Design */}
        {department === 'design' && (
          <Animated.View entering={FadeInUp.delay(100).duration(300)} style={styles.section}>
            <Text style={[styles.sectionTitle, { color: tp.text, marginBottom: 12 }]}>Design Workspace</Text>
            <View style={styles.moduleGrid}>
              <TouchableOpacity
                style={[styles.moduleCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.18) }]}
                onPress={() => navigateTo('/book-room')}
                activeOpacity={0.7}
              >
                <LinearGradient colors={['#EC489920', 'transparent']} style={StyleSheet.absoluteFill} />
                <View style={[styles.iconBox, { backgroundColor: '#EC4899' }]}>
                  <Ionicons name="door-open-outline" size={20} color="#FFFFFF" />
                </View>
                <Text style={[styles.moduleTitle, { color: tp.text }]}>Meeting Rooms</Text>
                <Text style={[styles.moduleSub, { color: tp.subtext }]}>Credit-free room bookings for design reviews</Text>
                <View style={styles.cardFooter}>
                  <Text style={[styles.footerText, { color: '#EC4899' }]}>Book Space</Text>
                  <Ionicons name="arrow-forward" size={13} color="#EC4899" />
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.moduleCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.18) }]}
                onPress={() => navigateTo('/meetings')}
                activeOpacity={0.7}
              >
                <LinearGradient colors={['#8B5CF620', 'transparent']} style={StyleSheet.absoluteFill} />
                <View style={[styles.iconBox, { backgroundColor: '#8B5CF6' }]}>
                  <Ionicons name="mic-outline" size={20} color="#FFFFFF" />
                </View>
                <Text style={[styles.moduleTitle, { color: tp.text }]}>Meeting Assistant</Text>
                <Text style={[styles.moduleSub, { color: tp.subtext }]}>Record client feedback & extract action items</Text>
                <View style={styles.cardFooter}>
                  <Text style={[styles.footerText, { color: '#8B5CF6' }]}>Start AI Notes</Text>
                  <Ionicons name="arrow-forward" size={13} color="#8B5CF6" />
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.moduleCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.18) }]}
                onPress={() => navigateTo('/tasks')}
                activeOpacity={0.7}
              >
                <LinearGradient colors={['#6366F120', 'transparent']} style={StyleSheet.absoluteFill} />
                <View style={[styles.iconBox, { backgroundColor: '#6366F1' }]}>
                  <Ionicons name="clipboard-outline" size={20} color="#FFFFFF" />
                </View>
                <Text style={[styles.moduleTitle, { color: tp.text }]}>Design Tasks</Text>
                <Text style={[styles.moduleSub, { color: tp.subtext }]}>Department task manager without WhatsApp alerts</Text>
                <View style={styles.cardFooter}>
                  <Text style={[styles.footerText, { color: '#6366F1' }]}>Open Tasks</Text>
                  <Ionicons name="arrow-forward" size={13} color="#6366F1" />
                </View>
              </TouchableOpacity>

              <TouchableOpacity
                style={[styles.moduleCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.18) }]}
                onPress={() => navigateTo('/hr')}
                activeOpacity={0.7}
              >
                <LinearGradient colors={['#F59E0B20', 'transparent']} style={StyleSheet.absoluteFill} />
                <View style={[styles.iconBox, { backgroundColor: '#F59E0B' }]}>
                  <Ionicons name="shield-checkmark-outline" size={20} color="#FFFFFF" />
                </View>
                <Text style={[styles.moduleTitle, { color: tp.text }]}>Grievances & HR</Text>
                <Text style={[styles.moduleSub, { color: tp.subtext }]}>Support, grievances & company policies</Text>
                <View style={styles.cardFooter}>
                  <Text style={[styles.footerText, { color: '#F59E0B' }]}>Open HR</Text>
                  <Ionicons name="arrow-forward" size={13} color="#F59E0B" />
                </View>
              </TouchableOpacity>
            </View>
          </Animated.View>
        )}

        {/* Requests Activity */}
        <Animated.View entering={FadeInUp.delay(180).duration(300)} style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: tp.text }]}>Active Requests</Text>
            <TouchableOpacity onPress={() => navigateTo('tickets')} style={styles.seeAllBtn}>
              <Text style={[styles.seeAllText, { color: dept.color }]}>All Requests</Text>
              <Ionicons name="chevron-forward" size={14} color={dept.color} />
            </TouchableOpacity>
          </View>

          {isTicketsLoading ? (
            <LoadingState variant="list" count={3} style={{ paddingHorizontal: 0 }} />
          ) : tickets.length === 0 ? (
            <View style={[styles.emptyBox, { backgroundColor: tp.fill(0.05), borderColor: tp.line(0.12) }]}>
              <Ionicons name="checkmark-circle-outline" size={32} color="#10B981" />
              <Text style={[styles.emptyText, { color: tp.subtext }]}>No pending requests right now</Text>
            </View>
          ) : (
            <View style={styles.ticketsList}>
              {tickets.slice(0, 3).map((ticket: any) => (
                <TouchableOpacity
                  key={ticket.id}
                  style={[styles.ticketRow, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.14) }]}
                  onPress={() => navigateTo(`tickets/${ticket.id}`)}
                  activeOpacity={0.7}
                >
                  <View style={styles.ticketMain}>
                    <View style={styles.ticketBadgeRow}>
                      <Text style={[styles.ticketNum, { color: dept.color }]}>
                        #{ticket.ticket_number || ticket.id?.slice(0, 6)}
                      </Text>
                      <View style={[styles.statusTag, { backgroundColor: `${dept.color}20` }]}>
                        <Text style={[styles.statusTagText, { color: dept.color }]}>
                          {ticket.status || 'open'}
                        </Text>
                      </View>
                    </View>
                    <Text style={[styles.ticketTitle, { color: tp.text }]} numberOfLines={1}>
                      {ticket.title || ticket.issue_description || 'Department Request'}
                    </Text>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={tp.subtext} />
                </TouchableOpacity>
              ))}
            </View>
          )}
        </Animated.View>
      </ScrollView>

      {/* Global Navigation Drawer */}
      <GlobalNavigationDrawer
        visible={showDrawer}
        onClose={() => setShowDrawer(false)}
        propertyId={propertyId}
      />

      {/* Ticket Create Modal */}
      <TicketCreateModal
        isOpen={showCreateTicket}
        onClose={() => setShowCreateTicket(false)}
        propertyId={propertyId}
        organizationId={orgId}
        role={department}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  title: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
    letterSpacing: -0.3,
  },
  deptPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  deptPillText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    letterSpacing: 0.5,
  },
  subTitle: {
    fontFamily: 'Urbanist-Medium', fontSize: 12,
    marginTop: 1,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: 8,
  },
  quickActionsContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    marginBottom: 20,
  },
  primaryActionBtn: {
    flex: 1.4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 44,
    borderRadius: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.2,
    shadowRadius: 5,
    elevation: 3,
  },
  primaryActionText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  secondaryActionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 44,
    borderRadius: 12,
    borderWidth: 1,
  },
  secondaryActionText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  section: {
    marginBottom: 24,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  sectionTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 16,
    letterSpacing: -0.2,
  },
  seeAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  seeAllText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
  moduleGrid: {
    gap: 12,
  },
  moduleCard: {
    padding: 16,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  iconBox: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  moduleTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
    marginBottom: 4,
  },
  moduleSub: {
    fontFamily: 'Urbanist-Regular', fontSize: 12,
    lineHeight: 16,
    marginBottom: 14,
  },
  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  footerText: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
  },
  ticketsList: {
    gap: 8,
  },
  ticketRow: {
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    gap: 12,
  },
  ticketMain: {
    flex: 1,
  },
  ticketBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  ticketNum: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
  },
  statusTag: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  statusTagText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    textTransform: 'uppercase',
  },
  ticketTitle: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
  },
  emptyBox: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    borderRadius: 14,
    borderWidth: 1,
    gap: 8,
  },
  emptyText: {
    fontFamily: 'Urbanist-Medium', fontSize: 13,
  },
});

