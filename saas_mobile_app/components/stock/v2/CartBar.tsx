/** Figma 04 Stock 02 floating bar: "3 items · Stock OUT / Tap to review   [Review ›]". */
import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import Animated, { FadeInDown, FadeOutDown } from 'react-native-reanimated';
import { Box, ChevronRight } from 'lucide-react-native';
import { OC, OF, shadowFloat } from '@/components/ops/theme';
import type { Direction } from '@/components/stock/move/moveStockTypes';

export default function CartBar({ count, direction, problems, bottom, onReview }: { count: number; direction: Direction; problems: number; bottom: number; onReview: () => void }) {
  if (count === 0) return null;
  return (
    <Animated.View entering={FadeInDown.duration(220)} exiting={FadeOutDown.duration(180)} style={[s.wrap, { bottom }]}>
      <Pressable onPress={onReview} style={s.bar} accessibilityRole="button" accessibilityLabel={`${count} items, stock ${direction}. Review the move order`}>
        <View style={s.icon}>
          <Box size={20} color="#fff" />
        </View>
        <View style={{ flex: 1, marginLeft: 12 }}>
          <Text style={s.title} numberOfLines={1}>
            {count} {count === 1 ? 'item' : 'items'} · Stock {direction}
          </Text>
          <Text style={[s.sub, problems > 0 && { color: '#FCA5A5' }]} numberOfLines={1}>
            {problems > 0 ? `${problems} to fix before moving` : 'Tap to review'}
          </Text>
        </View>
        <View style={s.review}>
          <Text style={s.reviewText}>Review</Text>
          <ChevronRight size={16} color={OC.navy} />
        </View>
      </Pressable>
    </Animated.View>
  );
}

const s = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16 },
  bar: { flexDirection: 'row', alignItems: 'center', backgroundColor: OC.navy, borderRadius: 26, padding: 10, ...shadowFloat },
  icon: { width: 44, height: 44, borderRadius: 14, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  sub: { fontFamily: OF.body, fontSize: 13, color: 'rgba(255,255,255,0.7)' },
  review: { flexDirection: 'row', alignItems: 'center', gap: 2, backgroundColor: '#fff', borderRadius: 16, paddingHorizontal: 16, height: 44 },
  reviewText: { fontFamily: OF.display, fontSize: 15, color: OC.navy },
});
