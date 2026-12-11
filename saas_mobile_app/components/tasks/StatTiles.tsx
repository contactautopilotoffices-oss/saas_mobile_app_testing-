/**
 * Summary tiles (web StatCards / console tiles), 2×2 on a phone plus an optional progress row.
 *
 *   <StatTiles progress={{ done: 3, total: 8 }} tiles={[{ label: 'To do', value: 4, hue: 'zinc' }, ...]} />
 */
import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useTaskTheme, type Hue } from './theme';

export interface Tile { label: string; value: number; hue?: Hue; highlight?: boolean }

export default function StatTiles({ tiles, progress }: { tiles: Tile[]; progress?: { done: number; total: number } }) {
  const t = useTaskTheme();
  const pct = progress && progress.total > 0 ? Math.round((progress.done / progress.total) * 100) : 0;
  return (
    <View style={{ gap: 8 }}>
      {progress ? (
        <View style={[styles.progress, { backgroundColor: t.colors.surface, borderColor: t.colors.border }]}>
          <View style={{ flex: 1 }}>
            <Text style={[styles.label, { color: t.colors.textSecondary }]}>Progress</Text>
            <Text style={[styles.progressText, { color: t.colors.textPrimary }]}>{progress.done} of {progress.total} done</Text>
            <View style={[styles.track, { backgroundColor: t.fillStrong }]}>
              <View style={[styles.fillBar, { width: `${pct}%`, backgroundColor: t.success }]} />
            </View>
          </View>
          <Text style={[styles.pct, { color: t.colors.textPrimary }]}>{pct}%</Text>
        </View>
      ) : null}
      <View style={styles.grid}>
        {tiles.map((tile) => {
          const s = tile.hue ? t.hue(tile.hue) : null;
          const hl = tile.highlight && s;
          return (
            <View
              key={tile.label}
              style={[styles.tile, { backgroundColor: hl ? s!.bg : t.colors.surface, borderColor: hl ? s!.border : t.colors.border }]}
              accessible
              accessibilityLabel={`${tile.label}: ${tile.value}`}
            >
              <View style={styles.tileHead}>
                {s ? <View style={[styles.dot, { backgroundColor: s.bar }]} /> : null}
                <Text style={[styles.label, { color: hl ? s!.text : t.colors.textSecondary }]} numberOfLines={1}>{tile.label}</Text>
              </View>
              <Text style={[styles.value, { color: t.colors.textPrimary }]}>{tile.value}</Text>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  progress: { flexDirection: 'row', alignItems: 'center', gap: 14, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  progressText: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, marginTop: 2 },
  track: { height: 6, borderRadius: 3, marginTop: 8, overflow: 'hidden' },
  fillBar: { height: 6, borderRadius: 3 },
  pct: { fontFamily: 'Poppins-SemiBold', fontSize: 26 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: { flexBasis: '47%', flexGrow: 1, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, padding: 12 },
  tileHead: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.8, textTransform: 'uppercase', flexShrink: 1 },
  value: { fontFamily: 'Poppins-SemiBold', fontSize: 26, marginTop: 2 },
});
