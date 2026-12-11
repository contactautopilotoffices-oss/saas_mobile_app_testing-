/**
 * Figma 04 Stock 01 hero: "LAST 7 DAYS · +63 net change · +184 Added · 121 Taken · 126 Items" on a shelf picture.
 * There is no shelf photo asset, so the shelf is drawn (muted jars on two shelves) behind a dark-to-grey gradient.
 * Numbers come from GET /api/stock/movements for the last 7 days (the list the property uses):
 * Added = sum of 'add' quantities, Taken = sum of 'remove' quantities, net = Added − Taken
 * (recounts / 'adjust' rows are not stock moved in or out, so they are left out of both).
 */
import React from 'react';
import { View, Text, StyleSheet, Pressable } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { History } from 'lucide-react-native';
import { OF } from '@/components/ops/theme';
import { fmtQty } from './stockLook';

const JARS_TOP = ['#3E6E8E', '#8A6A3A', '#4C7A5C', '#8E5A5E', null, '#4F86A8', '#8C7BB0'];
const JARS_BOTTOM: { c: string; h: number }[] = [
  { c: '#6E5434', h: 0.62 },
  { c: '#46705A', h: 0.95 },
  { c: '#3E6E8E', h: 0.7 },
  { c: '#9A5C62', h: 0.88 },
  { c: '#B98A3E', h: 0.74 },
];

export default function StockHero({
  added,
  taken,
  items,
  loading,
  onPress,
}: {
  added: number;
  taken: number;
  items: number;
  loading?: boolean;
  onPress?: () => void;
}) {
  const net = added - taken;
  const netText = `${net > 0 ? '+' : net < 0 ? '−' : ''}${fmtQty(Math.abs(net))}`;
  return (
    <Pressable onPress={onPress} disabled={!onPress} accessibilityRole="button" accessibilityLabel="Stock history, last 7 days">
      <View style={s.card}>
        {/* Drawn shelf */}
        <View style={s.shelfTop}>
          {JARS_TOP.map((c, i) => (
            <View key={i} style={[s.jarTop, { backgroundColor: c ?? 'transparent' }]} />
          ))}
        </View>
        <View style={[s.plank, { top: 74 }]} />
        <View style={s.shelfBottom}>
          {JARS_BOTTOM.map((j, i) => (
            <View key={i} style={[s.jar, { backgroundColor: j.c, height: `${j.h * 100}%` }]} />
          ))}
        </View>
        <View style={[s.plank, { bottom: 22 }]} />
        <LinearGradient
          colors={['rgba(30,43,51,0.96)', 'rgba(51,70,78,0.78)', 'rgba(203,212,217,0.55)']}
          locations={[0, 0.5, 1]}
          start={{ x: 0, y: 0.5 }}
          end={{ x: 1, y: 0.5 }}
          style={StyleSheet.absoluteFill}
        />
        <View style={s.content}>
          <View style={s.topRow}>
            <Text style={s.eyebrow}>LAST 7 DAYS</Text>
            {onPress ? <History size={15} color="rgba(255,255,255,0.7)" /> : null}
          </View>
          <View style={s.bigRow}>
            <Text style={s.big}>{loading ? '…' : netText}</Text>
            <Text style={s.bigUnit}>net change</Text>
          </View>
          <View style={s.stats}>
            {[
              { v: loading ? '…' : `+${fmtQty(added)}`, l: 'Added' },
              { v: loading ? '…' : fmtQty(taken), l: 'Taken' },
              { v: String(items), l: 'Items' },
            ].map((x) => (
              <View key={x.l} style={{ marginRight: 26 }}>
                <Text style={s.statV}>{x.v}</Text>
                <Text style={s.statL}>{x.l}</Text>
              </View>
            ))}
          </View>
        </View>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  card: { height: 196, borderRadius: 26, overflow: 'hidden', backgroundColor: '#3A4A52' },
  shelfTop: { position: 'absolute', top: 0, left: 50, right: 28, height: 52, flexDirection: 'row', justifyContent: 'space-between' },
  jarTop: { width: 42, height: 52, borderBottomLeftRadius: 8, borderBottomRightRadius: 8 },
  plank: { position: 'absolute', left: 24, right: 0, height: 9, backgroundColor: '#5D6A70' },
  shelfBottom: { position: 'absolute', left: 50, right: 46, bottom: 31, height: 104, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  jar: { width: 42, borderTopLeftRadius: 9, borderTopRightRadius: 9 },
  content: { flex: 1, paddingHorizontal: 20, paddingTop: 18 },
  topRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  eyebrow: { fontFamily: OF.display, fontSize: 12, letterSpacing: 1.2, color: 'rgba(255,255,255,0.75)' },
  bigRow: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 2 },
  big: { fontFamily: OF.display, fontSize: 36, lineHeight: 46, color: '#fff' },
  bigUnit: { fontFamily: OF.body, fontSize: 17, color: 'rgba(255,255,255,0.82)', marginLeft: 8, marginBottom: 7 },
  stats: { flexDirection: 'row', marginTop: 14 },
  statV: { fontFamily: OF.display, fontSize: 20, color: '#fff' },
  statL: { fontFamily: OF.body, fontSize: 13, color: 'rgba(255,255,255,0.72)', marginTop: -2 },
});
