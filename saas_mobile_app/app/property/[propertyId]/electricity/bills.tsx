import React, { useState } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { Stack } from 'expo-router';
import { FileDown } from 'lucide-react-native';
import { useTheme, useAuth } from '@/context';
import { Colors } from '@/constants/Colors';
import DieselScreenHeader from '@/components/diesel/DieselScreenHeader';
import { EmptyState } from '@/components/ui/StateViews';
import ElectricityBillTracker from '@/components/electricity/ElectricityBillTracker';
import { ReportSheet } from '@/components/electricity/ElectricityBillPipeline';
import { canSeeElectricityBills } from '@/components/electricity/billAccess';

/**
 * Electricity bill tracker (web: the bill tabs of ElectricityAnalyticsDashboard and the
 * procurement Electricity tab). Org-scoped: the org comes from the membership, as web recovers
 * it on a property mount; the server re-resolves and re-authorises it (resolveElectricityAccess).
 * The header button is web's tab-bar "Report <month> · Download" (monthly PDF pack).
 */
export default function ElectricityBillsScreen() {
  const { theme } = useTheme();
  const colors = Colors[theme];
  const { membership } = useAuth();
  const orgId = membership?.org_id || '';
  const allowed = canSeeElectricityBills(membership);
  const [showReport, setShowReport] = useState(false);

  return (
    <View style={[styles.container, { backgroundColor: colors.background }]}>
      <Stack.Screen options={{ headerShown: false }} />
      <DieselScreenHeader
        title="Electricity Bills"
        subtitle="Cycle · Register · Validation · Disputes · Payments"
        colors={colors}
        right={allowed ? (
          <TouchableOpacity
            accessibilityLabel="Monthly report PDF"
            onPress={() => setShowReport(true)}
            style={[styles.headerBtn, { borderColor: colors.border }]}
          >
            <FileDown size={18} color={colors.text} />
          </TouchableOpacity>
        ) : undefined}
      />
      {allowed ? (
        <ElectricityBillTracker orgId={orgId} />
      ) : (
        <EmptyState title="Bill tracker not available" message="The electricity bill tracker is restricted to super admins, accounts and procurement." />
      )}
      {allowed ? <ReportSheet orgId={orgId} visible={showReport} onClose={() => setShowReport(false)} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  headerBtn: { width: 38, height: 38, borderRadius: 12, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
