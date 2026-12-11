/**
 * "Book a meeting room" entry for HR and CRM users (web sidebar "Book Meeting Room" -> /[orgId]/book-room).
 * Shown on screens outside a property (no-property landing, property selection). Renders nothing for anyone
 * else; the server still decides (GET /api/meeting-rooms/bookable-properties answers 403 to other roles).
 *
 *   <BookRoomEntryButton />
 *   const show = useShowBookRoomEntry();
 */
import React from 'react';
import { Text, StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import PressableScale from '@/components/ui/PressableScale';
import { useTheme } from '@/context';
import { useAuth } from '@/hooks/useAuth';
import { isCreditFreeBookingRole } from '@/services/meetingRoomService';

/** Same rule as web DashboardSidebar: the property role or the org role is an HR/CRM booking role. */
export function useShowBookRoomEntry(): boolean {
  const { membership } = useAuth();
  const propertyRole = membership?.properties?.[0]?.role;
  return isCreditFreeBookingRole(propertyRole) || isCreditFreeBookingRole(membership?.org_role);
}

export default function BookRoomEntryButton({ style }: { style?: StyleProp<ViewStyle> }) {
  const router = useRouter();
  const { colors, isDark } = useTheme();
  const show = useShowBookRoomEntry();
  if (!show) return null;
  const tint = colors.primary;
  return (
    <PressableScale
      onPress={() => router.push('/book-room' as never)}
      accessibilityRole="button"
      accessibilityLabel="Book a meeting room"
      style={[
        styles.btn,
        { backgroundColor: isDark ? 'rgba(112,143,150,0.16)' : 'rgba(90,122,129,0.10)', borderColor: isDark ? 'rgba(112,143,150,0.35)' : 'rgba(90,122,129,0.30)' },
        style,
      ]}
    >
      <Ionicons name="calendar-outline" size={18} color={tint} />
      <Text style={[styles.text, { color: tint }]}>Book a meeting room</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderWidth: 1, borderRadius: 12, minHeight: 46, paddingHorizontal: 16 },
  text: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
});
