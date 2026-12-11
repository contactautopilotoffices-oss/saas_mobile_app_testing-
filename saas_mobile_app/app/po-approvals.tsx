/**
 * PO Approvals — org-level screen (web OrgAdminDashboard tab 'po-approvals').
 *
 * Gated like web: rawOrgRole = (membership?.org_role || '').toLowerCase();
 * isOrgSuperAdmin = rawOrgRole.includes('org_super_admin'). Everyone else sees an access message
 * (the server enforces the same rule on every /api/po-approver route).
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import IconButton from '@/components/ui/IconButton';
import { EmptyState } from '@/components/ui/StateViews';
import PoApprovals from '@/components/procurement/finance/approvals/PoApprovals';

export default function PoApprovalsScreen() {
  const { colors } = useTheme();
  const router = useRouter();
  const { membership } = useAuth() as any;
  const rawOrgRole = String(membership?.org_role || '').toLowerCase();
  const isOrgSuperAdmin = rawOrgRole.includes('org_super_admin');
  const orgId: string | undefined = membership?.org_id || undefined;

  return (
    <SafeAreaView style={[styles.safe, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
      <View style={styles.header}>
        <IconButton icon="arrow-back" accessibilityLabel="Back" onPress={() => router.back()} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.kicker, { color: colors.textTertiary }]}>PROCUREMENT FINANCE</Text>
          <Text style={[styles.title, { color: colors.textPrimary }]}>PO Approvals</Text>
        </View>
      </View>
      {isOrgSuperAdmin && orgId ? (
        <PoApprovals orgId={orgId} />
      ) : (
        <EmptyState
          icon="lock-closed-outline"
          title="No access"
          message={
            isOrgSuperAdmin
              ? 'Your account has no organisation, so there is nothing to approve.'
              : 'PO Approvals is for the organisation super admin.'
          }
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, paddingVertical: 8 },
  kicker: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 1 },
  title: { fontFamily: 'Poppins-SemiBold', fontSize: 22 },
});
