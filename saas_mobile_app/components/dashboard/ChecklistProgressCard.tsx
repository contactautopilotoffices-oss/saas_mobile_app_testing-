// @ts-nocheck
/**
 * ChecklistProgressCard — Horizontal linear progress bars for Day and Night shifts.
 */

import React, { useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { SPACING, CARD_SURFACES } from '@/constants/designSystem';
import SafeBlurView from '@/components/ui/SafeBlurView';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
interface ChecklistItem {
  id: string;
  title: string;
  completed: boolean;
  shift?: 'day' | 'night';
}

interface ChecklistStats {
  day: { total: number; completed: number };
  night: { total: number; completed: number };
}

interface ChecklistProgressCardProps {
  stats?: ChecklistStats;
  items?: ChecklistItem[];
  delay?: number;
  onPress?: () => void;
  // Legacy props for backward compatibility
  completed?: number;
  total?: number;
  style?: any;
  updatedAt?: number;
}

const ProgressBar = ({ label, completed, total, color, emptyColor: emptyColorProp }: { label: string, completed: number, total: number, color: string, emptyColor?: string }) => {
  const tp = useThemedPalette();
  const styles = useStyles();
  const emptyColor = emptyColorProp ?? tp.fill(0.08);
  const percent = total > 0 ? Math.min(completed / total, 1) : 0;
  const pctDisplay = Math.round(percent * 100);

  return (
    <View style={styles.barContainer}>
      <View style={styles.barHeader}>
        <Text style={[styles.barLabel, { color }]}>{label}</Text>
        <Text style={styles.barValue}>
          {completed}<Text style={styles.barValueMuted}>/{total}</Text>
        </Text>
        <Text style={[styles.barPct, { color }]}>{pctDisplay}%</Text>
      </View>
      <View style={[styles.track, { backgroundColor: emptyColor }]}>
        <View style={[styles.fill, { width: `${pctDisplay}%`, backgroundColor: color }]} />
      </View>
    </View>
  );
};

export const ChecklistProgressCard: React.FC<ChecklistProgressCardProps> = ({
  stats,
  items = [],
  delay = 200,
  onPress,
  completed = 0,
  total = 0,
  style,
  updatedAt,
}) => {
  const tp = useThemedPalette();
  const styles = useStyles();
  const [expanded, setExpanded] = useState(false);

  const toggleExpand = () => {
    setExpanded(!expanded);
  };

  const hasStats = !!stats;
  const dayStats = stats?.day || { total: total, completed: completed }; // fallback to legacy if stats missing
  const nightStats = stats?.night || { total: 0, completed: 0 };

  const dayItems = items.filter(i => i.shift !== 'night');
  const nightItems = items.filter(i => i.shift === 'night');

  return (
    <Animated.View entering={FadeInUp.delay(delay).duration(420)} style={[styles.wrapper, style]}>
      <TouchableOpacity onPress={onPress} onLongPress={toggleExpand} activeOpacity={0.92} style={styles.card}>
        <SafeBlurView intensity={20} tint={tp.blurTint} style={StyleSheet.absoluteFill} />

        <View style={styles.cardHeader}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Ionicons name="clipboard-outline" size={16} color="#10B981" />
            <Text style={styles.cardTitle}>Checklist</Text>
          </View>
          <Text style={styles.cardTitleMuted}>All</Text>
        </View>

        <View style={styles.barsWrapper}>
          <ProgressBar label="Day" completed={dayStats.completed} total={dayStats.total} color="#F59E0B" />
          {hasStats && nightStats.total > 0 && (
            <ProgressBar label="Night" completed={nightStats.completed} total={nightStats.total} color="#6366F1" />
          )}
        </View>

        {/* Expanded Items */}
        {expanded && items && items.length > 0 && (
          <View style={styles.expandedContainer}>
            {dayItems.length > 0 && (
              <View style={styles.shiftGroup}>
                <Text style={styles.shiftGroupTitle}>☀️ Day Shift</Text>
                {dayItems.map((item) => (
                  <View key={item.id} style={styles.itemRow}>
                    <Ionicons 
                      name={item.completed ? "checkmark-circle" : "ellipse-outline"} 
                      size={18} 
                      color={item.completed ? "#F59E0B" : "rgba(255,255,255,0.3)"} 
                    />
                    <Text style={[styles.itemTitle, item.completed && styles.itemTitleCompleted]} numberOfLines={2}>
                      {item.title}
                    </Text>
                  </View>
                ))}
              </View>
            )}

            {nightItems.length > 0 && (
              <View style={styles.shiftGroup}>
                <Text style={[styles.shiftGroupTitle, { color: tp.accent('#818CF8'), marginTop: 12 }]}>🌙 Night Shift</Text>
                {nightItems.map((item) => (
                  <View key={item.id} style={styles.itemRow}>
                    <Ionicons 
                      name={item.completed ? "checkmark-circle" : "ellipse-outline"} 
                      size={18} 
                      color={item.completed ? "#6366F1" : "rgba(255,255,255,0.3)"} 
                    />
                    <Text style={[styles.itemTitle, item.completed && styles.itemTitleCompleted]} numberOfLines={2}>
                      {item.title}
                    </Text>
                  </View>
                ))}
              </View>
            )}
          </View>
        )}
        {updatedAt ? (
          <Text style={{ fontFamily: 'Urbanist-Medium', fontSize: 10, color: tp.ink(0.3), marginTop: 8, textAlign: 'right' }}>
            Updated {new Date(updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </Text>
        ) : null}
      </TouchableOpacity>
    </Animated.View>
  );
};

const makeStyles = (tp: ThemedPalette) => StyleSheet.create({
  wrapper: {
    marginTop: SPACING.md,
    marginHorizontal: SPACING.xl,
  },
  card: {
    borderRadius: CARD_SURFACES.cardRadius,
    backgroundColor: CARD_SURFACES.cardBg,
    borderWidth: 1,
    borderColor: CARD_SURFACES.cardBorder,
    padding: 16,
    marginBottom: 12,
    overflow: 'hidden',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  cardTitle: {
    color: tp.text,
    fontFamily: 'Urbanist-Bold', fontSize: 14,
    letterSpacing: 0.3,
  },
  cardTitleMuted: {
    color: tp.ink(0.5),
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
  barsWrapper: {
    gap: 16,
  },
  barContainer: {
    width: '100%',
  },
  barHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  barLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    width: 60,
  },
  barValue: {
    flex: 1,
    textAlign: 'center',
    color: tp.text,
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
  barValueMuted: {
    color: tp.ink(0.4),
  },
  barPct: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    width: 40,
    textAlign: 'right',
  },
  track: {
    height: 6,
    width: '100%',
    borderRadius: 3,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 3,
  },
  expandedContainer: {
    marginTop: 20,
    paddingTop: 16,
    borderTopWidth: 1,
    borderTopColor: tp.line(0.1),
  },
  shiftGroup: {
    gap: 8,
  },
  shiftGroupTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    color: tp.accent('#FCD34D'),
    letterSpacing: 1,
    marginBottom: 4,
    textTransform: 'uppercase',
  },
  itemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 4,
  },
  itemTitle: {
    color: tp.text,
    fontFamily: 'Urbanist-Medium', fontSize: 13,
    flex: 1,
  },
  itemTitleCompleted: {
    color: tp.ink(0.4),
    textDecorationLine: 'line-through',
  },
});
const useStyles = createThemedStyles(makeStyles);

export default ChecklistProgressCard;
