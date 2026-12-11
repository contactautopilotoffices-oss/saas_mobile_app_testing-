// @ts-nocheck
import { LightThemeScope } from '@/context/ThemeContext';
import React, { useState } from 'react';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, ActivityIndicator, Alert } from 'react-native';
import { useQuery } from '@tanstack/react-query';
import { getReportCapabilities, reportErrorMessage, sendWhatsAppSummary } from '@/services/reportsService';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useModuleBack } from '@/lib/useModuleBack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import {
  BarChart2,
  FileText,
  List,
  ChevronRight,
  LayoutDashboard,
  ArrowLeft,
  Activity,
  MessageCircle,
  Building2,
} from 'lucide-react-native';
import SafeBlurView from '@/components/ui/SafeBlurView';
import { LinearGradient } from 'expo-linear-gradient';

interface ReportCardProps {
  title: string;
  description: string;
  icon: React.ReactNode;
  onPress: () => void;
  color?: string;
}

function ReportCard({ title, description, icon, onPress, color = '#708F96' }: ReportCardProps) {
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  // Light mode: near-opaque white card with a dark hairline on the light page gradient.
  const bg = isDark ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.78)';
  const border = isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(26, 35, 50, 0.08)';

  return (
    <TouchableOpacity
      style={[styles.card, { backgroundColor: bg, borderColor: border, borderWidth: 1 }]}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <View style={[styles.iconWrap, { backgroundColor: color + '18' }]}>
        {icon}
      </View>
      <View style={styles.cardContent}>
        <Text style={[styles.cardTitle, { color: theme === 'dark' ? '#F8FAFC' : '#1A2332' }]}>{title}</Text>
        <Text style={[styles.cardDesc, { color: isDark ? '#708F96' : '#56707A' }]}>{description}</Text>
      </View>
      <ChevronRight size={18} color={color} strokeWidth={1.5} />
    </TouchableOpacity>
  );
}

// Owner 2026-11-20: old screens render in the light Ops look like the rest of the app.
export default function ReportsScreenRoute() {
  return (
    <LightThemeScope>
      <ReportsScreen />
    </LightThemeScope>
  );
}

function ReportsScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const moduleBack = useModuleBack();
  const { theme } = useTheme();
  const colors = Colors[theme];
  const insets = useSafeAreaInsets();
  const isDark = theme === 'dark';

  // Which org-level reports this user may open (web: Reports tab, org super admins only).
  // Display only; the report routes check the same rules.
  const { data: caps } = useQuery({
    queryKey: ['reports-capabilities', propertyId],
    queryFn: () => getReportCapabilities(propertyId),
    enabled: !!propertyId,
    staleTime: 1000 * 60 * 10,
  });
  const [waStatus, setWaStatus] = useState<'idle' | 'loading' | 'success' | 'error'>('idle');
  const [waInfo, setWaInfo] = useState('');

  // Web WhatsAppSummaryCard: open-tickets summary to all org super admins
  const sendSummary = () => {
    Alert.alert('Send WhatsApp summary?', 'Sends a live open-tickets summary to all Org Super Admins via WhatsApp.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Send',
        onPress: async () => {
          setWaStatus('loading');
          setWaInfo('');
          try {
            const res = await sendWhatsAppSummary(propertyId, caps?.organizationId);
            setWaInfo(`Sent to ${res.sent} of ${res.recipients} admin${res.recipients !== 1 ? 's' : ''} — ${res.open_tickets} open ticket${res.open_tickets !== 1 ? 's' : ''} reported.`);
            setWaStatus('success');
            setTimeout(() => setWaStatus('idle'), 8000);
          } catch (e) {
            setWaInfo(reportErrorMessage(e, 'Failed to send report'));
            setWaStatus('error');
          }
        },
      },
    ]);
  };


  return (
    <View style={[styles.container, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <LinearGradient 
        colors={isDark ? ['#0F1521', '#121824', '#090d16'] : ['#F8FAFC', '#F1F5F9', '#EEF2F6']} 
        style={StyleSheet.absoluteFill} 
      />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerRow}>
            <TouchableOpacity onPress={moduleBack} activeOpacity={0.7} style={[styles.backBtn, !isDark && { backgroundColor: 'rgba(0,0,0,0.05)' }]}>
              <ArrowLeft size={22} color={isDark ? '#F8FAFC' : '#1A2332'} />
            </TouchableOpacity>
            <Text style={[styles.title, { color: isDark ? '#F8FAFC' : '#1A2332' }]}>Reports</Text>
          </View>
          <Text style={[styles.subtitle, { color: isDark ? '#708F96' : '#56707A' }]}>
            Property analytics and performance insights
          </Text>
        </View>

        {/* Report Cards */}
        <View style={styles.section}>
          <Text style={[styles.sectionTitle, { color: isDark ? '#708F96' : '#56707A' }]}>
            AVAILABLE REPORTS
          </Text>

          {/* Web: Reports tab opens on "Property report" (PropertyOverviewReport, #195).
              The report route checks access itself; tenants / vendors get a "no access" message. */}
          <ReportCard
            title="Property Report"
            description="Every module in one place: health scorecard, findings, charts. One property or all properties"
            icon={<Building2 size={22} color="#64748B" strokeWidth={1.5} />}
            onPress={() => router.push(`/property/${propertyId}/reports/property-overview`)}
            color="#64748B"
          />

          <ReportCard
            title="Executive Summary"
            description="Any month range: KPIs, monthly table, floor × category, top categories"
            icon={<LayoutDashboard size={22} color="#708F96" strokeWidth={1.5} />}
            onPress={() => router.push(`/property/${propertyId}/reports/executive-summary`)}
            color="#708F96"
          />

          <ReportCard
            title="Requests Report"
            description="Ticket volume, floor & category breakdown by month"
            icon={<FileText size={22} color="#22C55E" strokeWidth={1.5} />}
            onPress={() => router.push(`/property/${propertyId}/reports/requests`)}
            color="#22C55E"
          />

          <ReportCard
            title="Snag Reports"
            description="Bulk-imported defect reports with closure tracking"
            icon={<BarChart2 size={22} color="#F97316" strokeWidth={1.5} />}
            onPress={() => router.push(`/property/${propertyId}/reports/snags`)}
            color="#F97316"
          />

          {caps?.canViewAppUsage && (
            <ReportCard
              title="App Usage"
              description="Module adoption by property, SPOCs and most active users"
              icon={<Activity size={22} color="#3B82F6" strokeWidth={1.5} />}
              onPress={() => router.push(`/property/${propertyId}/reports/app-usage`)}
              color="#3B82F6"
            />
          )}
        </View>

        {caps?.canSendWhatsAppSummary && (
          <View style={styles.waCard}>
            <View style={[styles.iconWrap, { backgroundColor: '#10B98118' }]}>
              <MessageCircle size={22} color="#10B981" strokeWidth={1.5} />
            </View>
            <View style={styles.cardContent}>
              <Text style={[styles.cardTitle, { color: isDark ? '#F8FAFC' : '#1A2332' }]}>Send Ticket Report on WhatsApp</Text>
              <Text style={[styles.cardDesc, { color: isDark ? '#708F96' : '#56707A' }]}>
                Sends a live open-tickets summary to all Org Super Admins via WhatsApp instantly.
              </Text>
              {waStatus === 'success' && <Text style={[styles.waMsg, { color: isDark ? '#10B981' : '#047857' }]}>{waInfo}</Text>}
              {waStatus === 'error' && <Text style={[styles.waMsg, { color: '#EF4444' }]}>{waInfo}</Text>}
            </View>
            <TouchableOpacity onPress={sendSummary} disabled={waStatus === 'loading'} style={styles.waBtn} activeOpacity={0.75}>
              {waStatus === 'loading' ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={styles.waBtnText}>Send</Text>}
            </TouchableOpacity>
          </View>
        )}

        {/* Info banner */}
        <View style={[styles.infoBanner, { backgroundColor: isDark ? '#1E2535' : '#F8FAFC', borderColor: isDark ? '#2D3748' : '#E2E8F0' }]}>
          <List size={16} color="#708F96" strokeWidth={1.5} />
          <Text style={[styles.infoText, { color: isDark ? '#708F96' : '#56707A' }]}>
            Reports pull live data from your property's tickets. Data refreshes each time you open a report.
          </Text>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollContent: { padding: 20, paddingBottom: 100 },
  header: { marginBottom: 24 },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginBottom: 8 },
  backBtn: { width: 36, height: 36, borderRadius: 10, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.08)' },
  title: { fontSize: 28, fontFamily: 'Poppins-Bold', marginBottom: 4 },
  subtitle: { fontSize: 14, fontFamily: 'Urbanist-Regular' },
  section: { gap: 12 },
  sectionTitle: {
    fontFamily: 'Poppins-SemiBold',
    fontSize: 10,
    letterSpacing: 1,
    marginBottom: 4,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    gap: 14,
  },
  iconWrap: {
    width: 44,
    height: 44,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  cardContent: { flex: 1 },
  cardTitle: { fontFamily: 'Poppins-SemiBold', fontSize: 15, marginBottom: 2 },
  cardDesc: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginTop: 20,
  },
  waCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(16,185,129,0.35)',
    backgroundColor: 'rgba(16,185,129,0.06)',
    padding: 14,
    marginTop: 16,
  },
  waMsg: { fontFamily: 'Urbanist-Bold', fontSize: 12, marginTop: 4 },
  waBtn: { backgroundColor: '#10B981', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 9, minWidth: 64, alignItems: 'center' },
  waBtnText: { color: '#FFFFFF', fontFamily: 'Poppins-SemiBold', fontSize: 12 },
  infoText: { flex: 1, fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 18 },
});
