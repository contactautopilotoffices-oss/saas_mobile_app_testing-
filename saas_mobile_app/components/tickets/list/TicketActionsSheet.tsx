import React from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AppSheet from '@/components/ui/AppSheet';

interface TicketActionsSheetProps {
  visible: boolean;
  isDark: boolean;
  ticketNumber?: string | null;
  title?: string | null;
  canEdit: boolean;
  canDelete: boolean;
  onClose: () => void;
  onView: () => void;
  onEdit: () => void;
  onDelete: () => void;
}

/**
 * Bottom sheet opened from a list card's overflow button or long-press.
 * Mobile counterpart of the Edit / Delete icons on web's ticket cards
 * (TicketsView → TicketCard onEdit / onDelete).
 */
export default function TicketActionsSheet({
  visible, isDark, ticketNumber, title, canEdit, canDelete,
  onClose, onView, onEdit, onDelete,
}: TicketActionsSheetProps) {
  const textPrimary = isDark ? '#F0F4F8' : '#1A2332';
  const textSecondary = isDark ? '#A0AEC0' : '#64748B';
  const divider = isDark ? 'rgba(255,255,255,0.08)' : '#F1F5F9';

  const Row = ({ icon, label, color, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; color: string; onPress: () => void }) => (
    <TouchableOpacity style={[styles.row, { borderBottomColor: divider }]} onPress={onPress} activeOpacity={0.7}>
      <View style={[styles.rowIcon, { backgroundColor: `${color}1F` }]}>
        <Ionicons name={icon} size={18} color={color} />
      </View>
      <Text style={[styles.rowText, { color: color === '#EF4444' ? color : textPrimary }]}>{label}</Text>
      <Ionicons name="chevron-forward" size={16} color={textSecondary} />
    </TouchableOpacity>
  );

  return (
    <AppSheet visible={visible} onClose={onClose} showClose={false}>
      {!!ticketNumber && <Text style={[styles.ticketNumber, { color: textSecondary }]}>{ticketNumber}</Text>}
      {!!title && <Text style={[styles.title, { color: textPrimary }]} numberOfLines={2}>{title}</Text>}

      <View style={{ marginTop: 12 }}>
        <Row icon="open-outline" label="View details" color="#5A737A" onPress={onView} />
        {canEdit && <Row icon="create-outline" label="Edit request" color="#708F96" onPress={onEdit} />}
        {canDelete && <Row icon="trash-outline" label="Delete request" color="#EF4444" onPress={onDelete} />}
      </View>

      <TouchableOpacity
        style={[styles.cancelBtn, { backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9' }]}
        onPress={onClose}
      >
        <Text style={styles.cancelText}>Cancel</Text>
      </TouchableOpacity>
    </AppSheet>
  );
}

const styles = StyleSheet.create({
  ticketNumber: { fontFamily: 'Urbanist-Bold', fontSize: 11, textTransform: 'uppercase', letterSpacing: 0.5 },
  title: { fontFamily: 'Urbanist-Bold', fontSize: 16, marginTop: 4 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 14,
    borderBottomWidth: 1,
  },
  rowIcon: { width: 34, height: 34, borderRadius: 10, justifyContent: 'center', alignItems: 'center' },
  rowText: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 15 },
  cancelBtn: { marginTop: 16, paddingVertical: 12, alignItems: 'center', borderRadius: 12 },
  cancelText: { color: '#64748B', fontFamily: 'Urbanist-Bold', fontSize: 14 },
});
