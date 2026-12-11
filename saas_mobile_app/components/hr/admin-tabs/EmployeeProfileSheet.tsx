/**
 * EmployeeProfileSheet — quick profile of one employee record (web HREmployeeDirectory info modal +
 * org-tree workload inspector): identity, app link, manager, reportees, ticket workload.
 *
 *   <EmployeeProfileSheet
 *     employee={selected}            // null → hidden
 *     employees={allEmployees}
 *     onClose={() => setSelected(null)}
 *     onSelectEmployee={setSelected} // tap the manager to jump to their profile
 *     onEdit={(e) => …} onDelete={(e) => …}   // omit to hide the buttons
 *     onClosed={() => …}             // after the exit animation — open the next sheet here
 *   />
 *
 * Workload comes from the caller's visible ticket list (GET /api/hr/tickets, already scoped + masked).
 */
import React, { useMemo } from 'react';
import { View, Text, StyleSheet, Linking } from 'react-native';
import { useRouter } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import AppSheet from '@/components/ui/AppSheet';
import PressableScale from '@/components/ui/PressableScale';
import { toast } from '@/lib/toast';
import { useServerQuery } from '@/hooks/useServerQuery';
import { HRStatusChip, Initials, Pill, SectionCard } from '@/components/hr/hrUi';
import { InfoRow, StatTile } from './dirUi';
import {
  allReportees,
  directReportees,
  findManager,
  formatRole,
  hrDirectoryService,
  workloadFor,
  type HRDirEmployee,
} from '@/services/hrDirectoryService';
import { hrErrorMessage } from '@/services/hrService';

export const HR_ADMIN_TICKETS_KEY = ['hr', 'admin', 'tickets'] as const;

export default function EmployeeProfileSheet({
  employee,
  employees,
  onClose,
  onSelectEmployee,
  onEdit,
  onDelete,
  onClosed,
}: {
  employee: HRDirEmployee | null;
  employees: HRDirEmployee[];
  onClose: () => void;
  /** After the exit animation (open the next sheet from here). */
  onClosed?: () => void;
  onSelectEmployee?: (e: HRDirEmployee) => void;
  onEdit?: (e: HRDirEmployee) => void;
  onDelete?: (e: HRDirEmployee) => void;
}) {
  const { colors } = useTheme();
  const router = useRouter();
  const visible = !!employee;

  const ticketsQ = useServerQuery(HR_ADMIN_TICKETS_KEY, () => hrDirectoryService.getVisibleTickets(), {
    enabled: visible,
    staleTime: 60 * 1000,
  });

  const info = useMemo(() => {
    if (!employee) return null;
    const direct = directReportees(employee, employees);
    const total = allReportees(employee, employees);
    const manager = findManager(employee, employees);
    const work = workloadFor(employee.user_id, ticketsQ.data?.tickets ?? []);
    return { direct, total, manager, work };
  }, [employee, employees, ticketsQ.data]);

  const openUrl = (url: string) => {
    Linking.openURL(url).catch(() => toast.error('Could not open that on this phone.'));
  };

  const e = employee;
  const phone = e?.phone || e?.app_phone || '';
  const email = e?.email || e?.app_email || '';

  return (
    <AppSheet visible={visible} onClose={onClose} onClosed={onClosed} title={e?.full_name || 'Employee'} subtitle={e ? `Code ${e.employee_code}` : undefined} maxHeight="92%">
      {e && info ? (
        <View style={{ gap: 14 }}>
          <View style={styles.top}>
            <Initials name={e.full_name} size={52} />
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={[styles.name, { color: colors.textPrimary }]}>{e.full_name}</Text>
              <Text style={[styles.sub, { color: colors.textSecondary }]}>
                {e.designation || 'Staff'} • {e.department || 'Operations'}
              </Text>
              <View style={styles.pills}>
                {e.is_app_linked ? <Pill label="App linked" tone="green" icon="link-outline" /> : <Pill label="Not linked" tone="amber" icon="unlink-outline" />}
                {e.is_director_authority ? <Pill label="Director" tone="purple" /> : null}
                {e.is_hr_authority ? <Pill label="HR Head" tone="blue" /> : null}
                {e.is_hr_manager_authority ? <Pill label="HR Manager" tone="blue" /> : null}
              </View>
            </View>
          </View>

          {phone || email ? (
            <View style={styles.actions}>
              {phone ? (
                <PressableScale onPress={() => openUrl(`tel:${phone}`)} accessibilityRole="button" accessibilityLabel={`Call ${e.full_name}`} style={[styles.actionBtn, { borderColor: colors.border }]}>
                  <Ionicons name="call-outline" size={16} color={colors.primary} />
                  <Text style={[styles.actionText, { color: colors.textPrimary }]}>Call</Text>
                </PressableScale>
              ) : null}
              {email ? (
                <PressableScale onPress={() => openUrl(`mailto:${email}`)} accessibilityRole="button" accessibilityLabel={`Email ${e.full_name}`} style={[styles.actionBtn, { borderColor: colors.border }]}>
                  <Ionicons name="mail-outline" size={16} color={colors.primary} />
                  <Text style={[styles.actionText, { color: colors.textPrimary }]}>Email</Text>
                </PressableScale>
              ) : null}
            </View>
          ) : null}

          <SectionCard title="Employee record" icon="id-card-outline">
            <InfoRow icon="person-outline" label="Full name" value={`${e.first_name} ${e.last_name}`.trim() || e.full_name} />
            <InfoRow icon="barcode-outline" label="Employee code" value={e.employee_code} />
            <InfoRow icon="mail-outline" label="HR email" value={e.email} />
            <InfoRow icon="call-outline" label="Contact number" value={e.phone || e.app_phone} />
            <InfoRow icon="business-outline" label="Department" value={e.department} />
            <InfoRow icon="briefcase-outline" label="Designation & location" value={[e.designation, e.location].filter(Boolean).join(' • ')} />
          </SectionCard>

          <SectionCard title="App account" icon="phone-portrait-outline">
            <InfoRow icon="at-outline" label="App email" value={e.app_email} />
            <InfoRow icon="shield-checkmark-outline" label="App role" value={e.is_app_linked ? formatRole(e.app_role) : 'No app account linked'} />
          </SectionCard>

          <SectionCard title="Reporting" icon="git-network-outline">
            {info.manager ? (
              <PressableScale
                onPress={() => onSelectEmployee?.(info.manager as HRDirEmployee)}
                disabled={!onSelectEmployee}
                accessibilityRole="button"
                accessibilityLabel={`Reporting manager ${info.manager.full_name}`}
                style={styles.mgrRow}
              >
                <Initials name={info.manager.full_name} size={32} />
                <View style={{ flex: 1 }}>
                  <Text style={[styles.mgrLabel, { color: colors.textTertiary }]}>Reporting manager</Text>
                  <Text style={[styles.mgrName, { color: colors.textPrimary }]}>{info.manager.full_name}</Text>
                </View>
                {onSelectEmployee ? <Ionicons name="chevron-forward" size={16} color={colors.textTertiary} /> : null}
              </PressableScale>
            ) : (
              <InfoRow icon="person-circle-outline" label="Reporting manager" value={e.reporting_manager_name || e.reporting_manager_code || 'Unassigned'} />
            )}
            <View style={styles.stats}>
              <StatTile label="Direct" value={info.direct.length} tone="blue" />
              <StatTile label="Indirect" value={Math.max(0, info.total.length - info.direct.length)} tone="indigo" />
              <StatTile label="Total" value={info.total.length} tone="slate" />
            </View>
          </SectionCard>

          <SectionCard title="Ticket workload" icon="chatbox-ellipses-outline">
            {!e.user_id ? (
              <Text style={[styles.muted, { color: colors.textSecondary }]}>Not linked to an app account, so no tickets can be assigned.</Text>
            ) : ticketsQ.isLoading && !ticketsQ.data ? (
              <Text style={[styles.muted, { color: colors.textSecondary }]}>Loading tickets…</Text>
            ) : ticketsQ.isError && !ticketsQ.data ? (
              <PressableScale onPress={() => ticketsQ.refetch()} accessibilityRole="button" style={styles.retry}>
                <Text style={[styles.muted, { color: colors.error }]}>{hrErrorMessage(ticketsQ.error, 'Could not load tickets.')} Tap to retry.</Text>
              </PressableScale>
            ) : (
              <>
                <View style={styles.stats}>
                  <StatTile label="Assigned" value={info.work.assigned.length} tone="slate" />
                  <StatTile label="Pending" value={info.work.pending} tone="amber" />
                  <StatTile label="Resolved" value={info.work.resolved} tone="green" />
                </View>
                {info.work.assigned.length === 0 ? (
                  <Text style={[styles.muted, { color: colors.textSecondary }]}>No tickets directly assigned to {e.first_name || e.full_name}.</Text>
                ) : (
                  info.work.assigned.slice(0, 30).map((t) => (
                    <PressableScale
                      key={t.id}
                      onPress={() => {
                        onClose();
                        router.push(`/hr/${t.id}` as never);
                      }}
                      accessibilityRole="button"
                      accessibilityLabel={`Open ticket ${t.ticket_number}`}
                      style={[styles.ticket, { borderColor: colors.border, backgroundColor: colors.surfaceElevated }]}
                    >
                      <View style={styles.ticketHead}>
                        <Text style={[styles.ticketNum, { color: colors.primary }]} numberOfLines={1}>
                          #{t.ticket_number}
                        </Text>
                        <HRStatusChip status={t.status} level={t.current_level} />
                      </View>
                      <Text style={[styles.ticketSubject, { color: colors.textPrimary }]} numberOfLines={1}>
                        {t.subject}
                      </Text>
                      <Text style={[styles.ticketMeta, { color: colors.textTertiary }]}>Level {t.current_level}</Text>
                    </PressableScale>
                  ))
                )}
              </>
            )}
          </SectionCard>

          {onEdit || onDelete ? (
            <View style={styles.actions}>
              {onEdit ? (
                <PressableScale
                  onPress={() => {
                    onEdit(e);
                  }}
                  accessibilityRole="button"
                  accessibilityLabel={`Edit ${e.full_name}`}
                  style={[styles.bigBtn, { backgroundColor: colors.primaryFill }]}
                >
                  <Ionicons name="create-outline" size={18} color="#FFFFFF" />
                  <Text style={styles.bigBtnText}>Edit</Text>
                </PressableScale>
              ) : null}
              {onDelete ? (
                <PressableScale
                  haptic="warning"
                  onPress={() => onDelete(e)}
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${e.full_name}`}
                  style={[styles.bigBtn, styles.outlineBtn, { borderColor: colors.error }]}
                >
                  <Ionicons name="trash-outline" size={18} color={colors.error} />
                  <Text style={[styles.bigBtnText, { color: colors.error }]}>Remove</Text>
                </PressableScale>
              ) : null}
            </View>
          ) : null}
        </View>
      ) : null}
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  name: { fontFamily: 'Urbanist-Bold', fontSize: 17 },
  sub: { fontFamily: 'Urbanist-Regular', fontSize: 13 },
  pills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  actions: { flexDirection: 'row', gap: 10 },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 10,
    minHeight: 44,
  },
  actionText: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  mgrRow: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 },
  mgrLabel: { fontFamily: 'Urbanist-SemiBold', fontSize: 11 },
  mgrName: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  stats: { flexDirection: 'row', gap: 8 },
  muted: { fontFamily: 'Urbanist-Regular', fontSize: 13 },
  retry: { paddingVertical: 6 },
  ticket: { borderWidth: 1, borderRadius: 12, padding: 10, gap: 4 },
  ticketHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  ticketNum: { fontFamily: 'Urbanist-Bold', fontSize: 12, flexShrink: 1 },
  ticketSubject: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  ticketMeta: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
  bigBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: 12,
    paddingVertical: 12,
    minHeight: 46,
  },
  outlineBtn: { borderWidth: 1.5, backgroundColor: 'transparent' },
  bigBtnText: { color: '#FFFFFF', fontFamily: 'Urbanist-Bold', fontSize: 15 },
});
