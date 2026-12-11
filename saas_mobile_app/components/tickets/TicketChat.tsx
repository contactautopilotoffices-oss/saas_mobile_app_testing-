/**
 * Ticket chat feed (owner 2026-11-20 "make chat better", audit):
 *  - system messages (web isSystemMessage: "Material requested", "Material Request Status Updated",
 *    "Ticket Status Updated", "STATUS CHANGE:", user "system") are centred notes, not someone's bubble;
 *  - day separators, short times ("12:36 pm"), consecutive messages from one person grouped;
 *  - my bubbles in navy, others white with name + avatar, internal notes tagged (amber, lock);
 *  - an empty state with suggested openers that only fill the composer (never send).
 */
import React from 'react';
import SafeImage from '@/components/ui/SafeImage';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Lock, MessageCircle, Package, Info } from 'lucide-react-native';
import { OC, OF, OR, TINT } from '@/components/ops/theme';

export function isSystemChatMessage(c: any) {
  const t: string = c?.comment ?? '';
  return (
    t.includes('Material requested') ||
    t.includes('Material Request Status Updated') ||
    t.includes('Ticket Status Updated') ||
    t.startsWith('STATUS CHANGE:') ||
    String(c?.user?.full_name ?? '').toLowerCase() === 'system'
  );
}

const dayLabel = (d: Date) => {
  const today = new Date();
  const y = new Date();
  y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return 'Today';
  if (d.toDateString() === y.toDateString()) return 'Yesterday';
  return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
};
const timeLabel = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).toLowerCase();
const initials = (n?: string | null) => (n ?? '?').split(' ').map((w) => w[0]).join('').slice(0, 2).toUpperCase();

const SUGGESTIONS_STAFF = ['On my way', 'Need access to the area', 'Waiting for the part', 'Done, please check'];
const SUGGESTIONS_TENANT = ['Any update?', 'Please call me', 'It is still not working'];

export default function TicketChat({
  comments,
  meId,
  isTenant,
  renderText,
  onSuggest,
}: {
  comments: any[];
  meId?: string | null;
  isTenant: boolean;
  /** Renders the message text (MentionText from the screen, so @mentions stay highlighted). */
  renderText: (text: string, mine: boolean) => React.ReactNode;
  onSuggest: (text: string) => void;
}) {
  const list = comments
    .filter((c) => !(isTenant && c.is_internal))
    .slice()
    .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime());

  if (list.length === 0) {
    return (
      <View style={s.empty}>
        <View style={s.emptyIcon}>
          <MessageCircle size={22} color={OC.primaryDark} />
        </View>
        <Text style={s.emptyTitle}>No messages yet</Text>
        <Text style={s.emptySub}>Talk to the team about this request. Type @ to tag someone.</Text>
        <View style={s.suggestRow}>
          {(isTenant ? SUGGESTIONS_TENANT : SUGGESTIONS_STAFF).map((t) => (
            <Pressable key={t} onPress={() => onSuggest(t)} style={({ pressed }) => [s.suggest, pressed && { opacity: 0.7 }]}>
              <Text style={s.suggestText}>{t}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  }

  const rows: React.ReactNode[] = [];
  let lastDay = '';
  list.forEach((c, i) => {
    const d = new Date(c.created_at);
    const day = dayLabel(d);
    if (day !== lastDay) {
      lastDay = day;
      rows.push(
        <View key={`day-${day}-${i}`} style={s.dayWrap}>
          <Text style={s.day}>{day}</Text>
        </View>,
      );
    }
    const animate = i >= list.length - 6; // only the latest few slide in
    const enter = animate ? FadeInDown.duration(240).delay((i - (list.length - 6)) * 40) : undefined;

    if (isSystemChatMessage(c)) {
      const material = /material/i.test(c.comment ?? '');
      rows.push(
        <Animated.View key={c.id} entering={enter} style={s.sysWrap}>
          <View style={s.sys}>
            {material ? <Package size={13} color={OC.primaryDark} /> : <Info size={13} color={OC.primaryDark} />}
            <Text style={s.sysText}>{String(c.comment).replace(/^STATUS CHANGE:\s*/, '')}</Text>
            <Text style={s.sysTime}>{timeLabel(d)}</Text>
          </View>
        </Animated.View>,
      );
      return;
    }

    const mine = !!meId && c.user_id === meId;
    const prev = list[i - 1];
    const next = list[i + 1];
    const sameAsPrev = prev && !isSystemChatMessage(prev) && prev.user_id === c.user_id && dayLabel(new Date(prev.created_at)) === day && d.getTime() - new Date(prev.created_at).getTime() < 5 * 60_000;
    const sameAsNext = next && !isSystemChatMessage(next) && next.user_id === c.user_id && dayLabel(new Date(next.created_at)) === day && new Date(next.created_at).getTime() - d.getTime() < 5 * 60_000;
    const internal = !!c.is_internal;

    rows.push(
      <Animated.View key={c.id} entering={enter} style={[s.row, mine ? s.rowMine : s.rowOther, sameAsPrev && { marginTop: 2 }]}>
        {!mine ? (
          <View style={s.avatarSlot}>
            {!sameAsNext ? (
              c.user?.user_photo_url ? (
                <SafeImage source={{ uri: c.user.user_photo_url }} style={s.avatar} cachePolicy="memory-disk" iconSize={12} />
              ) : (
                <View style={[s.avatar, s.avatarFallback]}>
                  <Text style={s.avatarText}>{initials(c.user?.full_name)}</Text>
                </View>
              )
            ) : null}
          </View>
        ) : null}
        <View
          style={[
            s.bubble,
            mine ? s.bubbleMine : s.bubbleOther,
            internal && s.bubbleInternal,
            mine ? { borderBottomRightRadius: sameAsNext ? 18 : 6 } : { borderBottomLeftRadius: sameAsNext ? 18 : 6 },
          ]}
        >
          {!mine && !sameAsPrev ? (
            <Text style={s.author} numberOfLines={1}>
              {c.user?.full_name ?? 'Unknown'}
            </Text>
          ) : null}
          {internal ? (
            <View style={s.internalTag}>
              <Lock size={10} color={OC.warningText} />
              <Text style={s.internalText}>Internal note</Text>
            </View>
          ) : null}
          {renderText(c.comment ?? '', mine && !internal)}
          <Text style={[s.time, mine && !internal && { color: 'rgba(255,255,255,0.65)' }]}>{timeLabel(d)}</Text>
        </View>
      </Animated.View>,
    );
  });

  return <View style={s.feed}>{rows}</View>;
}

const s = StyleSheet.create({
  feed: { paddingHorizontal: 4, paddingTop: 4, paddingBottom: 8 },
  dayWrap: { alignItems: 'center', marginVertical: 10 },
  day: { fontFamily: OF.display, fontSize: 11, color: OC.textMuted, backgroundColor: '#fff', paddingHorizontal: 12, paddingVertical: 4, borderRadius: OR.pill, overflow: 'hidden', borderWidth: 1, borderColor: OC.hairline },
  sysWrap: { alignItems: 'center', marginVertical: 6, paddingHorizontal: 24 },
  sys: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: TINT.slate.bg, paddingHorizontal: 12, paddingVertical: 7, borderRadius: 14, maxWidth: '100%' },
  sysText: { flexShrink: 1, fontFamily: OF.body, fontSize: 12, color: OC.primaryDark, textAlign: 'center' },
  sysTime: { fontFamily: OF.body, fontSize: 11, color: OC.textSoft },
  row: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 10 },
  rowMine: { justifyContent: 'flex-end', paddingLeft: 48 },
  rowOther: { justifyContent: 'flex-start', paddingRight: 48 },
  avatarSlot: { width: 30, marginRight: 6 },
  avatar: { width: 28, height: 28, borderRadius: 14 },
  avatarFallback: { backgroundColor: OC.primary, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: OF.display, fontSize: 10, color: '#fff' },
  bubble: { borderRadius: 18, paddingHorizontal: 12, paddingTop: 8, paddingBottom: 6, maxWidth: '100%' },
  bubbleMine: { backgroundColor: OC.navy },
  bubbleOther: { backgroundColor: '#fff', borderWidth: 1, borderColor: OC.hairline },
  bubbleInternal: { backgroundColor: '#FFF8E8', borderWidth: 1, borderColor: '#FDE7B0' },
  author: { fontFamily: OF.display, fontSize: 12, color: OC.primaryDark, marginBottom: 2 },
  internalTag: { flexDirection: 'row', alignItems: 'center', gap: 4, marginBottom: 3 },
  internalText: { fontFamily: OF.body, fontSize: 11, color: OC.warningText },
  time: { alignSelf: 'flex-end', fontFamily: OF.body, fontSize: 11, color: OC.textSoft, marginTop: 3 },
  empty: { alignItems: 'center', paddingVertical: 28, paddingHorizontal: 16 },
  emptyIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: TINT.slate.bg, alignItems: 'center', justifyContent: 'center' },
  emptyTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text, marginTop: 12 },
  emptySub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 4, textAlign: 'center' },
  suggestRow: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, marginTop: 16 },
  suggest: { paddingHorizontal: 12, height: 34, borderRadius: OR.pill, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff', justifyContent: 'center' },
  suggestText: { fontFamily: OF.body, fontSize: 13, color: OC.text },
});
