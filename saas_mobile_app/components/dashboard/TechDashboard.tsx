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
import { useThemedPalette, type ThemedPalette } from '@/components/shared/themedPalette';
import { useServerQuery } from '@/hooks/useServerQuery';
import { queryKeys } from '@/utils/queryKeys';
import { queryClient } from '@/utils/queryClient';
import { serverApi } from '@/lib/serverApi';
import WeatherBackground from '@/components/dashboard/WeatherBackground';
import GlobalNavigationDrawer from '@/components/shared/GlobalNavigationDrawer';
import { TicketCreateModal } from '@/components/tickets/TicketCreateModal';
import DashboardPropertySwitcher from '@/components/dashboard/DashboardPropertySwitcher';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { LoadingState } from '@/components/ui/StateViews';

interface TechDashboardProps {
  propertyId: string;
}

export default function TechDashboard({ propertyId }: TechDashboardProps) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, membership } = useAuth();
  const { colors, isDark } = useTheme();
  const tp = useThemedPalette();

  const [refreshing, setRefreshing] = useState(false);
  const [showDrawer, setShowDrawer] = useState(false);
  const [showCreateTicket, setShowCreateTicket] = useState(false);

  const orgId = membership?.org_id || '';
  const currentProperty = useMemo(() => {
    return membership?.properties?.find((p: any) => p.id === propertyId);
  }, [membership, propertyId]);

  const canSwitchProperty = (membership?.properties?.length ?? 0) > 1;

  // Fetch tickets for summary
  const { data: ticketsData, isLoading: isTicketsLoading, refetch: refetchTickets } = useServerQuery(
    ['tech-dashboard-tickets', propertyId],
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
  const resolvedCount = tickets.filter((t: any) => t.status === 'resolved' || t.status === 'closed').length;

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([
      refetchTickets(),
      queryClient.invalidateQueries({ queryKey: queryKeys.tickets.all }),
    ]);
    setRefreshing(false);
  }, [refetchTickets]);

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
              <Text style={[styles.title, { color: tp.text }]}>Tech Console</Text>
              <View style={[styles.techPill, { backgroundColor: '#06B6D420', borderColor: '#06B6D4' }]}>
                <Ionicons name="code-slash" size={11} color="#06B6D4" style={{ marginRight: 4 }} />
                <Text style={[styles.techPillText, { color: '#06B6D4' }]}>TECH</Text>
              </View>
            </View>
            <Text style={[styles.subTitle, { color: tp.subtext }]} numberOfLines={1}>
              {currentProperty?.name || 'Organization Workspace'}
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
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#06B6D4" />}
      >
        {/* Quick Actions Bar */}
        <Animated.View entering={FadeInUp.duration(300)} style={styles.quickActionsContainer}>
          <TouchableOpacity
            style={[styles.primaryActionBtn, { backgroundColor: '#06B6D4' }]}
            onPress={() => setShowCreateTicket(true)}
            activeOpacity={0.8}
          >
            <Ionicons name="add-circle" size={18} color="#FFFFFF" />
            <Text style={styles.primaryActionText}>New Request</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.secondaryActionBtn, { backgroundColor: tp.fill(0.12), borderColor: tp.line(0.25) }]}
            onPress={() => navigateTo('/tasks')}
            activeOpacity={0.8}
          >
            <Ionicons name="checkbox-outline" size={16} color="#6366F1" />
            <Text style={[styles.secondaryActionText, { color: tp.text }]}>Tasks</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.secondaryActionBtn, { backgroundColor: tp.fill(0.12), borderColor: tp.line(0.25) }]}
            onPress={() => navigateTo('/meetings')}
            activeOpacity={0.8}
          >
            <Ionicons name="mic-outline" size={16} color="#EC4899" />
            <Text style={[styles.secondaryActionText, { color: tp.text }]}>Meetings</Text>
          </TouchableOpacity>
        </Animated.View>

        {/* Requests & Operations KPI Strip */}
        <Animated.View entering={FadeInUp.delay(100).duration(300)} style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={[styles.sectionTitle, { color: tp.text }]}>Operations Overview</Text>
            <TouchableOpacity onPress={() => navigateTo('tickets')} style={styles.seeAllBtn}>
              <Text style={[styles.seeAllText, { color: '#06B6D4' }]}>View All Requests</Text>
              <Ionicons name="chevron-forward" size={14} color="#06B6D4" />
            </TouchableOpacity>
          </View>

          <View style={styles.kpiRow}>
            <TouchableOpacity
              style={[styles.kpiCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.15) }]}
              onPress={() => navigateTo('tickets')}
            >
              <View style={[styles.kpiIconBox, { backgroundColor: '#3B82F615' }]}>
                <Ionicons name="ticket-outline" size={18} color="#3B82F6" />
              </View>
              <Text style={[styles.kpiValue, { color: tp.text }]}>{tickets.length}</Text>
              <Text style={[styles.kpiLabel, { color: tp.subtext }]}>Total</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.kpiCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.15) }]}
              onPress={() => navigateTo('tickets')}
            >
              <View style={[styles.kpiIconBox, { backgroundColor: '#F59E0B15' }]}>
                <Ionicons name="time-outline" size={18} color="#F59E0B" />
              </View>
              <Text style={[styles.kpiValue, { color: tp.text }]}>{openCount}</Text>
              <Text style={[styles.kpiLabel, { color: tp.subtext }]}>Open</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.kpiCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.15) }]}
              onPress={() => navigateTo('tickets')}
            >
              <View style={[styles.kpiIconBox, { backgroundColor: '#8B5CF615' }]}>
                <Ionicons name="sync-outline" size={18} color="#8B5CF6" />
              </View>
              <Text style={[styles.kpiValue, { color: tp.text }]}>{inProgressCount}</Text>
              <Text style={[styles.kpiLabel, { color: tp.subtext }]}>In Progress</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.kpiCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.15) }]}
              onPress={() => navigateTo('tickets')}
            >
              <View style={[styles.kpiIconBox, { backgroundColor: '#10B98115' }]}>
                <Ionicons name="checkmark-done-outline" size={18} color="#10B981" />
              </View>
              <Text style={[styles.kpiValue, { color: tp.text }]}>{resolvedCount}</Text>
              <Text style={[styles.kpiLabel, { color: tp.subtext }]}>Resolved</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>

        {/* Tech Team Hub */}
        <Animated.View entering={FadeInUp.delay(150).duration(300)} style={styles.section}>
          <Text style={[styles.sectionTitle, { color: tp.text, marginBottom: 12 }]}>Tech & Collaboration</Text>
          <View style={styles.cardGrid}>
            <TouchableOpacity
              style={[styles.hubCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.18) }]}
              onPress={() => navigateTo('/tasks')}
              activeOpacity={0.7}
            >
              <LinearGradient colors={['#6366F120', 'transparent']} style={StyleSheet.absoluteFill} />
              <View style={[styles.hubIconCircle, { backgroundColor: '#6366F1' }]}>
                <Ionicons name="clipboard-outline" size={20} color="#FFFFFF" />
              </View>
              <Text style={[styles.hubCardTitle, { color: tp.text }]}>Task Manager</Text>
              <Text style={[styles.hubCardSubtitle, { color: tp.subtext }]}>Track sprints, dependencies, daily tasks</Text>
              <View style={styles.hubFooter}>
                <Text style={[styles.hubFooterText, { color: '#6366F1' }]}>Launch Board</Text>
                <Ionicons name="arrow-forward" size={14} color="#6366F1" />
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.hubCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.18) }]}
              onPress={() => navigateTo('/meetings')}
              activeOpacity={0.7}
            >
              <LinearGradient colors={['#EC489920', 'transparent']} style={StyleSheet.absoluteFill} />
              <View style={[styles.hubIconCircle, { backgroundColor: '#EC4899' }]}>
                <Ionicons name="mic-outline" size={20} color="#FFFFFF" />
              </View>
              <Text style={[styles.hubCardTitle, { color: tp.text }]}>Meeting Assistant</Text>
              <Text style={[styles.hubCardSubtitle, { color: tp.subtext }]}>Audio AI recorder & task extractor</Text>
              <View style={styles.hubFooter}>
                <Text style={[styles.hubFooterText, { color: '#EC4899' }]}>Start Session</Text>
                <Ionicons name="arrow-forward" size={14} color="#EC4899" />
              </View>
            </TouchableOpacity>
          </View>
          {/* Owner 2026-11-17 (web 6e828548): Meeting Room = the booking screen HR, CRM, IT and Design use
              (property, then room and slot; no credits — 'tech' is a credit-free booking role). */}
          <View style={[styles.cardGrid, { marginTop: 12 }]}>
            <TouchableOpacity
              style={[styles.hubCard, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.18) }]}
              onPress={() => navigateTo('/book-room')}
              activeOpacity={0.7}
            >
              <LinearGradient colors={['#8B5CF620', 'transparent']} style={StyleSheet.absoluteFill} />
              <View style={[styles.hubIconCircle, { backgroundColor: '#8B5CF6' }]}>
                <Ionicons name="calendar-outline" size={20} color="#FFFFFF" />
              </View>
              <Text style={[styles.hubCardTitle, { color: tp.text }]}>Meeting Room</Text>
              <Text style={[styles.hubCardSubtitle, { color: tp.subtext }]}>Book a room at any property, no credits needed</Text>
              <View style={styles.hubFooter}>
                <Text style={[styles.hubFooterText, { color: '#8B5CF6' }]}>Book Room</Text>
                <Ionicons name="arrow-forward" size={14} color="#8B5CF6" />
              </View>
            </TouchableOpacity>
          </View>
        </Animated.View>

        {/* Utilities & Maintenance Grid */}
        <Animated.View entering={FadeInUp.delay(200).duration(300)} style={styles.section}>
          <Text style={[styles.sectionTitle, { color: tp.text, marginBottom: 12 }]}>Utilities & Infrastructure</Text>
          <View style={styles.utilityGrid}>
            <TouchableOpacity
              style={[styles.utilityTile, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.15) }]}
              onPress={() => navigateTo('water')}
            >
              <View style={[styles.utilityIconBox, { backgroundColor: '#0EA5E920' }]}>
                <Ionicons name="water-outline" size={20} color="#0EA5E9" />
              </View>
              <Text style={[styles.utilityTitle, { color: tp.text }]}>Water</Text>
              <Text style={[styles.utilitySub, { color: tp.subtext }]}>Logger & Analytics</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.utilityTile, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.15) }]}
              onPress={() => navigateTo('diesel')}
            >
              <View style={[styles.utilityIconBox, { backgroundColor: '#F9731620' }]}>
                <Ionicons name="flame-outline" size={20} color="#F97316" />
              </View>
              <Text style={[styles.utilityTitle, { color: tp.text }]}>Diesel</Text>
              <Text style={[styles.utilitySub, { color: tp.subtext }]}>Fuel Tracking</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.utilityTile, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.15) }]}
              onPress={() => navigateTo('electricity')}
            >
              <View style={[styles.utilityIconBox, { backgroundColor: '#EAB30820' }]}>
                <Ionicons name="flash-outline" size={20} color="#EAB308" />
              </View>
              <Text style={[styles.utilityTitle, { color: tp.text }]}>Electricity</Text>
              <Text style={[styles.utilitySub, { color: tp.subtext }]}>Meter Readings</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.utilityTile, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.15) }]}
              onPress={() => navigateTo('ppm')}
            >
              <View style={[styles.utilityIconBox, { backgroundColor: '#8B5CF620' }]}>
                <Ionicons name="calendar-clear-outline" size={20} color="#8B5CF6" />
              </View>
              <Text style={[styles.utilityTitle, { color: tp.text }]}>PPM</Text>
              <Text style={[styles.utilitySub, { color: tp.subtext }]}>Maintenance</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.utilityTile, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.15) }]}
              onPress={() => navigateTo('assets')}
            >
              <View style={[styles.utilityIconBox, { backgroundColor: '#10B98120' }]}>
                <Ionicons name="hardware-chip-outline" size={20} color="#10B981" />
              </View>
              <Text style={[styles.utilityTitle, { color: tp.text }]}>Assets</Text>
              <Text style={[styles.utilitySub, { color: tp.subtext }]}>Hardware & Equipment</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.utilityTile, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.15) }]}
              onPress={() => navigateTo('visitors')}
            >
              <View style={[styles.utilityIconBox, { backgroundColor: '#64748B20' }]}>
                <Ionicons name="people-outline" size={20} color="#64748B" />
              </View>
              <Text style={[styles.utilityTitle, { color: tp.text }]}>Visitors</Text>
              <Text style={[styles.utilitySub, { color: tp.subtext }]}>VMS & Security</Text>
            </TouchableOpacity>
          </View>
        </Animated.View>

        {/* Recent Tickets Section */}
        <Animated.View entering={FadeInUp.delay(250).duration(300)} style={styles.section}>
          <Text style={[styles.sectionTitle, { color: tp.text, marginBottom: 12 }]}>Recent Active Requests</Text>
          {isTicketsLoading ? (
            <LoadingState variant="list" count={3} style={{ paddingHorizontal: 0 }} />
          ) : tickets.length === 0 ? (
            <View style={[styles.emptyBox, { backgroundColor: tp.fill(0.05), borderColor: tp.line(0.12) }]}>
              <Ionicons name="checkmark-circle-outline" size={32} color="#10B981" />
              <Text style={[styles.emptyText, { color: tp.subtext }]}>No open requests at this property</Text>
            </View>
          ) : (
            <View style={styles.ticketsList}>
              {tickets.slice(0, 4).map((ticket: any) => {
                const isDone = ticket.status === 'resolved' || ticket.status === 'closed';
                const categoryLabel = ticket.category && typeof ticket.category === 'object'
                  ? ticket.category.name || ticket.category.code || ticket.category.id
                  : ticket.category;
                return (
                  <TouchableOpacity
                    key={ticket.id}
                    style={[styles.ticketRow, { backgroundColor: tp.fill(0.08), borderColor: tp.line(0.14) }]}
                    onPress={() => navigateTo(`tickets/${ticket.id}`)}
                    activeOpacity={0.7}
                  >
                    <View style={styles.ticketMain}>
                      <View style={styles.ticketBadgeRow}>
                        <Text style={[styles.ticketNum, { color: '#06B6D4' }]}>
                          #{ticket.ticket_number || ticket.id?.slice(0, 6)}
                        </Text>
                        <View style={[styles.statusTag, { backgroundColor: isDone ? '#10B98120' : '#F59E0B20' }]}>
                          <Text style={[styles.statusTagText, { color: isDone ? '#10B981' : '#F59E0B' }]}>
                            {ticket.status || 'open'}
                          </Text>
                        </View>
                      </View>
                      <Text style={[styles.ticketTitle, { color: tp.text }]} numberOfLines={1}>
                        {ticket.title || ticket.issue_description || 'Maintenance Request'}
                      </Text>
                      {categoryLabel && (
                        <Text style={[styles.ticketMeta, { color: tp.subtext }]}>
                          Category: {categoryLabel}
                        </Text>
                      )}
                    </View>
                    <Ionicons name="chevron-forward" size={18} color={tp.subtext} />
                  </TouchableOpacity>
                );
              })}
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
        role="tech"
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
  techPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    borderWidth: 1,
  },
  techPillText: {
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
    shadowColor: '#06B6D4',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 6,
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
  kpiRow: {
    flexDirection: 'row',
    gap: 8,
  },
  kpiCard: {
    flex: 1,
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
  },
  kpiIconBox: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  kpiValue: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
  },
  kpiLabel: {
    fontFamily: 'Urbanist-Medium', fontSize: 11,
    marginTop: 2,
  },
  cardGrid: {
    flexDirection: 'row',
    gap: 12,
  },
  hubCard: {
    flex: 1,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    overflow: 'hidden',
  },
  hubIconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 10,
  },
  hubCardTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
    marginBottom: 4,
  },
  hubCardSubtitle: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
    lineHeight: 15,
    marginBottom: 12,
  },
  hubFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  hubFooterText: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
  },
  utilityGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  utilityTile: {
    width: (Dimensions.get('window').width - 32 - 20) / 3,
    padding: 12,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
  },
  utilityIconBox: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  utilityTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    textAlign: 'center',
  },
  utilitySub: {
    fontFamily: 'Urbanist-Regular', fontSize: 10,
    textAlign: 'center',
    marginTop: 2,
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
    marginBottom: 2,
  },
  ticketMeta: {
    fontFamily: 'Urbanist-Regular', fontSize: 11,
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

