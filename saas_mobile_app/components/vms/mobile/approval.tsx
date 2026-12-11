import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet, ActivityIndicator } from 'react-native';
import { CheckCircle2, X } from 'lucide-react-native';
import type { VisitorLog, ApprovalStatus } from '@/services/vmsService';
import { useTheme } from '@/context/ThemeContext';
import { readableTone } from '@/components/tenant/tenantGlass';

/**
 * Approval badge + actions shared by the admin, tenant and org visitor screens.
 * Labels / colours follow web VMSAdminDashboard (row badge) and TenantVisitorManagement.
 */

export const APPROVAL_COLORS = {
  pending: { text: '#F59E0B', bg: 'rgba(245,158,11,0.15)', border: 'rgba(245,158,11,0.35)' },
  approved: { text: '#10B981', bg: 'rgba(16,185,129,0.15)', border: 'rgba(16,185,129,0.35)' },
  rejected: { text: '#F43F5E', bg: 'rgba(244,63,94,0.15)', border: 'rgba(244,63,94,0.35)' },
  checked_out: { text: '#94A3B8', bg: 'rgba(148,163,184,0.15)', border: 'rgba(148,163,184,0.3)' },
} as const;

/** Web admin row: Checked Out > Pending Approval > Rejected > On Premise. */
export function getAdminStatusDisplay(v: Pick<VisitorLog, 'status' | 'approval_status'>) {
  if (v.status === 'checked_out') return { label: 'Checked Out', ...APPROVAL_COLORS.checked_out };
  if (v.approval_status === 'pending') return { label: 'Pending Approval', ...APPROVAL_COLORS.pending };
  if (v.approval_status === 'rejected') return { label: 'Rejected', ...APPROVAL_COLORS.rejected };
  return { label: 'On Premise', ...APPROVAL_COLORS.approved };
}

/** Web tenant card: missing approval_status counts as pending. */
export function getTenantStatusDisplay(v: Pick<VisitorLog, 'status' | 'approval_status' | 'checkout_time'>) {
  if (v.status === 'checked_out' || !!v.checkout_time) return { key: 'checked_out', label: 'Checked Out', ...APPROVAL_COLORS.checked_out };
  const s = v.approval_status || 'pending';
  if (s === 'pending') return { key: 'pending', label: 'Awaiting Approval', ...APPROVAL_COLORS.pending };
  if (s === 'approved') return { key: 'approved', label: 'Approved', ...APPROVAL_COLORS.approved };
  return { key: 'rejected', label: 'Rejected', ...APPROVAL_COLORS.rejected };
}

export function StatusPill({ label, text, bg, border }: { label: string; text: string; bg: string; border: string }) {
  // Amber / emerald / rose labels are too light on white; light mode uses a darker tone of the same hue.
  const { isDark } = useTheme();
  return (
    <View style={[styles.pill, { backgroundColor: bg, borderColor: border }]}>
      <View style={[styles.dot, { backgroundColor: text }]} />
      <Text style={[styles.pillText, { color: readableTone(text, isDark) }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function ApproveRejectButtons({
  onDecide,
  loading,
  large,
}: {
  onDecide: (status: ApprovalStatus) => void;
  loading?: boolean;
  large?: boolean;
}) {
  const { isDark } = useTheme();
  return (
    <View style={styles.btnRow}>
      <TouchableOpacity
        style={[styles.btn, large && styles.btnLarge, { backgroundColor: '#059669', borderColor: '#059669' }]}
        onPress={() => onDecide('approved')}
        disabled={loading}
        activeOpacity={0.8}
      >
        {loading ? (
          <ActivityIndicator size="small" color="#fff" />
        ) : (
          <>
            <CheckCircle2 size={large ? 16 : 13} color="#fff" />
            <Text style={[styles.btnText, large && styles.btnTextLarge, { color: '#fff' }]}>{large ? 'Approve Entry' : 'Approve'}</Text>
          </>
        )}
      </TouchableOpacity>
      <TouchableOpacity
        style={[styles.btn, large && styles.btnLarge, { backgroundColor: APPROVAL_COLORS.rejected.bg, borderColor: APPROVAL_COLORS.rejected.border }]}
        onPress={() => onDecide('rejected')}
        disabled={loading}
        activeOpacity={0.8}
      >
        <X size={large ? 16 : 13} color={readableTone(APPROVAL_COLORS.rejected.text, isDark)} />
        <Text style={[styles.btnText, large && styles.btnTextLarge, { color: readableTone(APPROVAL_COLORS.rejected.text, isDark) }]}>
          {large ? 'Reject Entry' : 'Reject'}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

/** "Logged by" line (web VMSAdminDashboard.tsx:558): creator name or Gate / Kiosk. */
export function loggedByLabel(v: Pick<VisitorLog, 'creator'>): string {
  return v.creator?.full_name || 'Gate / Kiosk';
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    borderWidth: 1,
  },
  dot: { width: 6, height: 6, borderRadius: 3 },
  pillText: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', letterSpacing: 0.4 },
  btnRow: { flexDirection: 'row', gap: 8 },
  btn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderWidth: 1,
  },
  btnLarge: { paddingVertical: 13, borderRadius: 14 },
  btnText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  btnTextLarge: { fontSize: 14 },
});
