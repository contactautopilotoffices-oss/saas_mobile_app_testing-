/**
 * Ticket timeline from hr_ticket_audit_logs (newest first; actors already masked by the server).
 * Badges follow web's audit labels.
 *
 *   <HRTimeline logs={ticket.audit_logs} />
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { EmptyState } from '@/components/ui/StateViews';
import { hrStatusLabel, type HRAuditLog } from '@/services/hrService';
import { Pill, formatHrDate, type HRTone } from './hrUi';

function describe(log: HRAuditLog): { label: string; tone: HRTone; icon: keyof typeof Ionicons.glyphMap; detail?: string } {
  const a = (log.action || '').toUpperCase();
  const nv = (log.new_values || {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

  if (a === 'CREATED' || a === 'TICKET_CREATED') return { label: 'Created', tone: 'indigo', icon: 'add-circle-outline' };
  if (a.startsWith('AUTO_ESCALATED')) {
    const lvl = /L(\d+)/.exec(a)?.[1];
    return { label: 'Escalated', tone: 'purple', icon: 'trending-up-outline', detail: `Auto-escalated after SLA breach${lvl ? ` to Level ${lvl}` : ''}` };
  }
  if (a.startsWith('ESCALATED')) {
    const lvl = /L(\d+)/.exec(a)?.[1];
    const reason = str(nv.escalation_reason);
    return { label: 'Escalated', tone: 'purple', icon: 'trending-up-outline', detail: `${lvl ? `To Level ${lvl}` : 'Escalated'}${reason ? ` — ${reason}` : ''}` };
  }
  if (a.startsWith('RESOLVED')) return { label: 'Resolved', tone: 'teal', icon: 'checkmark-done-outline', detail: str(nv.resolution_note) };
  if (a === 'FORCE_CLOSED_BY_HR') return { label: 'Force Closed', tone: 'red', icon: 'close-circle-outline', detail: str(nv.resolution_note) || str(nv.force_close_note) };
  if (a === 'ACKNOWLEDGED_BY_CREATOR') return { label: 'Acknowledged', tone: 'green', icon: 'thumbs-up-outline', detail: str(nv.acknowledgement_note) };
  if (a === 'REOPENED') return { label: 'Reopened', tone: 'red', icon: 'refresh-outline' };
  if (a === 'PUBLIC_REPLY_ADDED') return { label: 'Reply', tone: 'blue', icon: 'chatbubble-outline', detail: str(nv.content_snippet) };
  if (a.includes('INTERNAL_NOTE')) return { label: 'Internal Note', tone: 'amber', icon: 'lock-closed-outline', detail: str(nv.content_snippet) };
  if (a === 'REASSIGNED') return { label: 'Reassigned', tone: 'indigo', icon: 'swap-horizontal-outline', detail: str(nv.note) || str(nv.reassign_note) };
  if (a === 'STATUS_UPDATE') {
    const st = str(nv.status);
    return { label: 'Status', tone: 'slate', icon: 'sync-outline', detail: st ? `Status → ${hrStatusLabel(st)}` : undefined };
  }
  return { label: a.replace(/_/g, ' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()) || 'Update', tone: 'slate', icon: 'ellipse-outline' };
}

export default function HRTimeline({ logs }: { logs: HRAuditLog[] }) {
  const { colors } = useTheme();
  if (!logs?.length) {
    return <EmptyState compact icon="time-outline" title="No activity yet" message="Updates to this ticket will appear here." />;
  }
  return (
    <View>
      {logs.map((log, idx) => {
        const d = describe(log);
        const last = idx === logs.length - 1;
        return (
          <View key={log.id || `${log.action}_${idx}`} style={styles.row}>
            <View style={styles.rail}>
              <View style={[styles.icon, { backgroundColor: colors.surfaceElevated, borderColor: colors.border }]}>
                <Ionicons name={d.icon} size={14} color={colors.primary} />
              </View>
              {!last ? <View style={[styles.line, { backgroundColor: colors.border }]} /> : null}
            </View>
            <View style={[styles.body, last && { paddingBottom: 0 }]}>
              <View style={styles.head}>
                <Pill label={d.label} tone={d.tone} />
                <Text style={[styles.time, { color: colors.textTertiary }]}>{formatHrDate(log.created_at)}</Text>
              </View>
              <Text style={[styles.actor, { color: colors.textSecondary }]} numberOfLines={1}>
                by {log.actor_name || 'System'}
              </Text>
              {d.detail ? (
                <Text style={[styles.detail, { color: colors.textPrimary }]} numberOfLines={4}>
                  {d.detail}
                </Text>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10 },
  rail: { alignItems: 'center', width: 28 },
  icon: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1 },
  line: { width: 2, flex: 1, minHeight: 12 },
  body: { flex: 1, paddingBottom: 16, gap: 3 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  time: { fontFamily: 'Urbanist-Regular', fontSize: 11 },
  actor: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  detail: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18 },
});
