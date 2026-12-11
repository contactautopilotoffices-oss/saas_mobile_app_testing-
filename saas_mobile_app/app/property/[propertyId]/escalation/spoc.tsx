/**
 * Escalation SPOCs — web /[orgId]/settings/escalation (SpocMatrix, org-wide only).
 * Reached from the escalation screen header (org admins). Who gets notified when
 * something is raised as critical, per domain and escalation level.
 */

import React, { useMemo } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import IconButton from '@/components/ui/IconButton';
import { useGlobalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { ChevronLeft } from 'lucide-react-native';
import SafeBlurView from '@/components/ui/SafeBlurView';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import SpocMatrix from '@/components/escalation/SpocMatrix';

export default function EscalationSpocScreen() {
  const { organizationId } = useGlobalSearchParams<{ propertyId: string; organizationId?: string }>();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { theme } = useTheme();
  const { membership } = useAuth();
  const isDark = theme === 'dark';
  const styles = useMemo(() => makeStyles(isDark), [isDark]);
  const orgId = (organizationId as string) || membership?.org_id || '';

  return (
    <View style={{ flex: 1 }}>
      <LinearGradient colors={isDark ? ['#0f172a', '#1e1b4b', '#0f172a'] : ['#eef2f6', '#f8fafc', '#ffffff']} style={StyleSheet.absoluteFill} />
      <SafeBlurView intensity={80} tint={isDark ? 'dark' : 'light'} style={[styles.header, { paddingTop: insets.top + 10 }]}>
        <View style={styles.headerTop}>
          <IconButton accessibilityLabel="Go back" style={styles.backBtn} onPress={() => router.back()}>
            <ChevronLeft size={22} color={isDark ? '#FFFFFF' : '#1D1D1F'} />
          </IconButton>
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={styles.headerTitle}>Escalation SPOCs</Text>
            <Text style={styles.headerSub}>Per domain and level, organization-wide</Text>
          </View>
          <View style={{ width: 40 }} />
        </View>
      </SafeBlurView>
      {orgId ? (
        <SpocMatrix organizationId={orgId} />
      ) : (
        <View style={styles.empty}><Text style={styles.emptyText}>No organization selected</Text></View>
      )}
    </View>
  );
}

const makeStyles = (isDark: boolean) => StyleSheet.create({
  header: { paddingHorizontal: 16, paddingBottom: 16, borderBottomWidth: 1.5, borderBottomColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)', zIndex: 10 },
  headerTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  backBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)', alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 20, fontFamily: 'Poppins-SemiBold', color: isDark ? '#FFFFFF' : '#1D1D1F' },
  headerSub: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: isDark ? '#94A3B8' : '#4B5563', marginTop: 2 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyText: { color: isDark ? '#94A3B8' : '#4B5563', fontFamily: 'Urbanist-Medium' },
});
