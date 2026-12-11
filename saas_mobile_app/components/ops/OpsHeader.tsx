/**
 * Home header (Figma 02_01 look, existing app's "Hey, {name}" pattern):
 * avatar with online dot, "Hey, {first name}", one quiet line with designation and today's date,
 * bell with an unread count, and the navy "+" (create speed dial).
 * Audit 2026-11-20: the raw full name ("harsh patil HO") and a separate role pill read as noise;
 * a first-name greeting plus one context line is calmer and tells the user where they are in time.
 */
import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { Image } from 'expo-image';
import { Bell, Plus } from 'lucide-react-native';
import { OC, OF, shadowCard } from './theme';
import Tap from '@/components/ui/Tap';

const titleCase = (w: string) => (w ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w);

/** First word of the name, title-cased ("harsh patil HO" → "Harsh"); emails fall back to the part before @. */
export function firstName(name: string) {
  const clean = (name || '').split('@')[0].trim();
  const first = clean.split(/\s+/)[0] ?? '';
  return titleCase(first) || 'there';
}

function todayLabel() {
  return new Date().toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

export default function OpsHeader({
  name,
  role,
  photoUrl,
  unread,
  onBell,
  onCreate,
  onAvatar,
}: {
  name: string;
  role: string;
  photoUrl?: string | null;
  unread?: number;
  onBell: () => void;
  onCreate: () => void;
  onAvatar?: () => void;
}) {
  const initials = (name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase())
    .join('');
  const count = unread && unread > 0 ? (unread > 99 ? '99+' : String(unread)) : null;
  const dateStr = todayLabel();
  return (
    <View style={s.row}>
      <Tap onPress={onAvatar} style={s.avatarWrap} accessibilityLabel="Profile" hitSlop={6}>
        {photoUrl ? (
          <Image source={{ uri: photoUrl }} style={s.avatar} contentFit="cover" />
        ) : (
          <View style={[s.avatar, { backgroundColor: OC.primaryDark, alignItems: 'center', justifyContent: 'center' }]}>
            <Text style={{ fontFamily: OF.display, color: '#fff', fontSize: 16 }}>{initials}</Text>
          </View>
        )}
        <View style={s.online} />
      </Tap>
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={s.hey} numberOfLines={1} accessibilityRole="header">
          Hey, {firstName(name)}
        </Text>
        <View style={s.metaRow}>
          {role ? (
            <View style={s.rolePill}>
              <Text style={s.roleText} numberOfLines={1}>
                {role}
              </Text>
            </View>
          ) : null}
          <Text style={s.dateText} numberOfLines={1}>
            {role ? `· ${dateStr}` : dateStr}
          </Text>
        </View>
      </View>
      <Tap onPress={onBell} style={[s.round, s.bell]} accessibilityLabel={count ? `Notifications, ${count} unread` : 'Notifications'} hitSlop={4}>
        <Bell size={20} color={OC.text} strokeWidth={2} />
        {count ? (
          <View style={s.badge}>
            <Text style={s.badgeText}>{count}</Text>
          </View>
        ) : null}
      </Tap>
      <Tap onPress={onCreate} style={[s.round, s.plus]} accessibilityLabel="Create new" hitSlop={4}>
        <Plus size={22} color="#fff" strokeWidth={2.4} />
      </Tap>
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  avatarWrap: { width: 46, height: 46 },
  avatar: { width: 46, height: 46, borderRadius: 23, borderWidth: 2, borderColor: '#fff' },
  online: { position: 'absolute', right: 0, bottom: 1, width: 12, height: 12, borderRadius: 6, backgroundColor: OC.success, borderWidth: 2, borderColor: '#fff' },
  hey: { fontFamily: OF.display, fontSize: 22, color: OC.text, lineHeight: 27 },
  metaRow: { flexDirection: 'row', alignItems: 'center', marginTop: 3, gap: 6 },
  rolePill: { flexShrink: 1, backgroundColor: '#DCE6EA', borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 },
  roleText: { fontFamily: OF.body, fontSize: 11, color: OC.navy, lineHeight: 14 },
  dateText: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, lineHeight: 15 },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', marginLeft: 10 },
  bell: { backgroundColor: '#fff', ...shadowCard },
  plus: { backgroundColor: OC.navy },
  badge: { position: 'absolute', top: -2, right: -2, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: OC.error, borderWidth: 2, borderColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  badgeText: { fontFamily: OF.display, fontSize: 10, color: '#fff', lineHeight: 12 },
});
