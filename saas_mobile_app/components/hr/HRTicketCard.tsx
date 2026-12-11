/**
 * One HR ticket row in the list: number, type, status, level, SLA, subject, submitter (already masked) and handler.
 *
 *   <HRTicketCard ticket={t} onPress={() => router.push(`/hr/${t.id}`)} />
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import PressableScale from '@/components/ui/PressableScale';
import type { HRTicket } from '@/services/hrService';
import { HRStatusChip, HRTypeBadge, HRSlaChip, Pill } from './hrUi';

function HRTicketCardInner({ ticket, onPress, now }: { ticket: HRTicket; onPress: () => void; now?: number }) {
  const { colors } = useTheme();
  const submitter = ticket.employee_snapshot?.name || ticket.raised_by?.full_name || 'Employee';
  const category = ticket.category?.category_name;

  return (
    <PressableScale
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`HR ticket ${ticket.ticket_number}: ${ticket.subject}`}
      style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}
    >
      <View style={styles.headRow}>
        <Text style={[styles.number, { color: colors.textSecondary }]} numberOfLines={1}>
          {ticket.ticket_number}
        </Text>
        <HRStatusChip status={ticket.status} level={ticket.current_level} />
      </View>

      <Text style={[styles.subject, { color: colors.textPrimary }]} numberOfLines={2}>
        {ticket.subject}
      </Text>
      {category ? (
        <Text style={[styles.category, { color: colors.textSecondary }]} numberOfLines={1}>
          {category}
          {ticket.category?.sub_category_name ? ` — ${ticket.category.sub_category_name}` : ''}
        </Text>
      ) : null}

      <View style={styles.chips}>
        <HRTypeBadge type={ticket.ticket_type} />
        <Pill label={`L${ticket.current_level || 1}`} tone="slate" icon="git-branch-outline" />
        <HRSlaChip ticket={ticket} now={now} />
        {ticket.relation?.needs_my_action ? <Pill label="Your action" tone="amber" icon="flash-outline" /> : null}
      </View>

      <View style={[styles.footer, { borderTopColor: colors.border }]}>
        <View style={styles.footItem}>
          <Ionicons name={ticket.is_anonymous ? 'eye-off-outline' : 'person-outline'} size={13} color={colors.textTertiary} />
          <Text style={[styles.footText, { color: colors.textSecondary }]} numberOfLines={1}>
            {submitter}
          </Text>
        </View>
        <View style={[styles.footItem, { justifyContent: 'flex-end' }]}>
          <Ionicons name="shield-checkmark-outline" size={13} color={colors.textTertiary} />
          <Text style={[styles.footText, { color: colors.textSecondary }]} numberOfLines={1}>
            {ticket.current_level_owner || 'Unassigned'}
          </Text>
        </View>
      </View>
    </PressableScale>
  );
}

export const HRTicketCard = React.memo(HRTicketCardInner);
export default HRTicketCard;

const styles = StyleSheet.create({
  card: { borderWidth: 1, borderRadius: 14, padding: 14, gap: 6 },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  number: { fontFamily: 'Urbanist-Bold', fontSize: 12, flexShrink: 1 },
  subject: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  category: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 2 },
  footer: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 4,
    paddingTop: 8,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  footItem: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4 },
  footText: { fontFamily: 'Urbanist-Regular', fontSize: 12, flexShrink: 1 },
});
