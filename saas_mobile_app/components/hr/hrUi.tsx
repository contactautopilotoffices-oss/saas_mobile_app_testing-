/**
 * Small shared HR display pieces: status chip, type badge, SLA chip, avatar, card section, date helpers.
 * Colours come in light + dark pairs (web HRTicketsContent getStatusDotBadge palette).
 *
 *   <HRStatusChip status={t.status} level={t.current_level} />
 *   <HRTypeBadge type={t.ticket_type} />
 *   <HRSlaChip ticket={t} />          // nothing when no TAT applies; "Awaiting employee confirmation" at pending_ack
 */
import React from 'react';
import { View, Text, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { hrAwaitingConfirmation, hrSlaApplies, hrStatusLabel, hrTypeLabel, isHrOverdue, type HRTicket } from '@/services/hrService';

export type HRTone = 'blue' | 'amber' | 'teal' | 'green' | 'purple' | 'red' | 'indigo' | 'slate';

const TONES: Record<HRTone, { light: { fg: string; bg: string }; dark: { fg: string; bg: string } }> = {
  blue: { light: { fg: '#1D4ED8', bg: '#DBEAFE' }, dark: { fg: '#93C5FD', bg: 'rgba(59,130,246,0.18)' } },
  amber: { light: { fg: '#92400E', bg: '#FEF3C7' }, dark: { fg: '#FCD34D', bg: 'rgba(245,158,11,0.18)' } },
  teal: { light: { fg: '#115E59', bg: '#CCFBF1' }, dark: { fg: '#5EEAD4', bg: 'rgba(20,184,166,0.18)' } },
  green: { light: { fg: '#047857', bg: '#D1FAE5' }, dark: { fg: '#6EE7B7', bg: 'rgba(16,185,129,0.18)' } },
  purple: { light: { fg: '#6D28D9', bg: '#EDE9FE' }, dark: { fg: '#C4B5FD', bg: 'rgba(139,92,246,0.2)' } },
  red: { light: { fg: '#B91C1C', bg: '#FEE2E2' }, dark: { fg: '#FCA5A5', bg: 'rgba(239,68,68,0.18)' } },
  indigo: { light: { fg: '#4338CA', bg: '#E0E7FF' }, dark: { fg: '#A5B4FC', bg: 'rgba(99,102,241,0.2)' } },
  slate: { light: { fg: '#475569', bg: '#F1F5F9' }, dark: { fg: '#CBD5E1', bg: 'rgba(148,163,184,0.18)' } },
};

export function useTone(tone: HRTone): { fg: string; bg: string } {
  const { isDark } = useTheme();
  return isDark ? TONES[tone].dark : TONES[tone].light;
}

export function statusTone(status: string | null | undefined): HRTone {
  switch (status) {
    case 'closed':
      return 'green';
    case 'pending_acknowledgement':
      return 'amber';
    case 'resolved':
      return 'teal';
    case 'in_progress':
      return 'blue';
    case 'escalated':
      return 'purple';
    case 'reopened':
      return 'red';
    case 'cancelled':
      return 'slate';
    default:
      return 'indigo';
  }
}

export function typeTone(type: string | null | undefined): HRTone {
  if (type === 'grievance') return 'amber';
  if (type === 'hr_query') return 'blue';
  if (type === 'confidential_feedback' || type === 'confidential') return 'purple';
  if (type === 'anonymous_feedback') return 'slate';
  return 'slate';
}

export function typeIcon(type: string | null | undefined): keyof typeof Ionicons.glyphMap {
  if (type === 'grievance') return 'people-outline';
  if (type === 'hr_query') return 'help-circle-outline';
  if (type === 'confidential_feedback' || type === 'confidential') return 'lock-closed-outline';
  if (type === 'anonymous_feedback') return 'eye-off-outline';
  return 'document-text-outline';
}

export function Pill({
  label,
  tone,
  icon,
  style,
}: {
  label: string;
  tone: HRTone;
  icon?: keyof typeof Ionicons.glyphMap;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useTone(tone);
  return (
    <View style={[styles.pill, { backgroundColor: c.bg }, style]}>
      {icon ? <Ionicons name={icon} size={11} color={c.fg} /> : null}
      <Text style={[styles.pillText, { color: c.fg }]} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
}

export function HRStatusChip({ status, level, style }: { status: string; level?: number | null; style?: StyleProp<ViewStyle> }) {
  return <Pill label={hrStatusLabel(status, level)} tone={statusTone(status)} style={style} />;
}

export function HRTypeBadge({ type, style }: { type: string; style?: StyleProp<ViewStyle> }) {
  return <Pill label={hrTypeLabel(type)} tone={typeTone(type)} icon={typeIcon(type)} style={style} />;
}

/**
 * "Overdue 2d" / "Due in 5h" — null when no TAT applies. Same rule as the list's Overdue filter
 * (hrSlaApplies / isHrOverdue in services/hrService), so a ticket in "Overdue" always shows an Overdue chip.
 * At pending_acknowledgement the countdown has stopped (web #165): "Awaiting employee confirmation".
 */
export function slaText(
  t: Pick<HRTicket, 'sla_due_at' | 'status' | 'has_next_level'>,
  now = Date.now()
): { text: string; overdue: boolean; awaiting?: boolean } | null {
  if (hrAwaitingConfirmation(t)) return { text: 'Awaiting employee confirmation', overdue: false, awaiting: true };
  if (!hrSlaApplies(t)) return null;
  const due = new Date(t.sla_due_at as string).getTime();
  const diff = due - now;
  const abs = Math.abs(diff);
  const days = Math.floor(abs / 86400000);
  const hours = Math.floor((abs % 86400000) / 3600000);
  const mins = Math.max(1, Math.floor((abs % 3600000) / 60000));
  const span = days > 0 ? `${days}d ${hours}h` : hours > 0 ? `${hours}h` : `${mins}m`;
  const overdue = isHrOverdue(t, now);
  return { text: overdue ? `Overdue ${span}` : `Due in ${span}`, overdue };
}

export function HRSlaChip({
  ticket,
  now,
  style,
}: {
  ticket: Pick<HRTicket, 'sla_due_at' | 'status' | 'has_next_level'>;
  now?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const s = slaText(ticket, now);
  if (!s) return null;
  if (s.awaiting) return <Pill label={s.text} tone="amber" icon="hourglass-outline" style={style} />;
  return <Pill label={s.text} tone={s.overdue ? 'red' : 'teal'} icon="time-outline" style={style} />;
}

export function Initials({ name, size = 36 }: { name?: string | null; size?: number }) {
  const { colors } = useTheme();
  const text = (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || '?';
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: colors.primaryFill }]}>
      <Text style={[styles.avatarText, { fontSize: size * 0.38 }]}>{text}</Text>
    </View>
  );
}

export function SectionCard({
  title,
  icon,
  children,
  style,
  right,
}: {
  title?: string;
  icon?: keyof typeof Ionicons.glyphMap;
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  right?: React.ReactNode;
}) {
  const { colors } = useTheme();
  return (
    <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }, style]}>
      {title ? (
        <View style={styles.cardHead}>
          {icon ? <Ionicons name={icon} size={15} color={colors.primary} /> : null}
          <Text style={[styles.cardTitle, { color: colors.textPrimary }]}>{title}</Text>
          <View style={{ flex: 1 }} />
          {right}
        </View>
      ) : null}
      {children}
    </View>
  );
}

export function formatHrDate(iso?: string | null, withTime = true): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const date = d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  if (!withTime) return date;
  const time = d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
  return `${date}, ${time}`;
}

/** File name to show for an attachment URL (last path segment without the upload prefix). */
export function attachmentName(url: string): string {
  try {
    const last = decodeURIComponent(url.split('?')[0].split('/').pop() || 'Attachment');
    return last.replace(/^\d{10,}_[a-z0-9]{4,8}_/i, '') || 'Attachment';
  } catch {
    return 'Attachment';
  }
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    alignSelf: 'flex-start',
  },
  pillText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  avatar: { alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: 'Urbanist-Bold', color: '#FFFFFF' },
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 10 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  cardTitle: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
});
