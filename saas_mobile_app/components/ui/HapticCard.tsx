/**
 * HapticCard — press-and-hold ("dwell") card that expands to show more detail.
 *
 * Hold for 2 s → the card expands (success haptic); release while expanded →
 * it collapses (selection haptic). The dwell progress bar, scale and expand
 * animations all run on the UI thread (Reanimated): no JS intervals or
 * per-frame setState. Themed for light/dark.
 *
 * Props (unchanged): id, isExpanded, onActivate(id | null), baseContent,
 *                    expandedContent?, style?
 * HapticCardGrid: { children, style? } — manages which card is expanded.
 *
 * Usage:
 *   <HapticCardGrid>
 *     <HapticCard id="power" isExpanded={false} onActivate={() => {}}
 *       baseContent={<Kpi label="Power" value="412 kWh" />}
 *       expandedContent={<PowerBreakdown />} />
 *   </HapticCardGrid>
 */
import React, { useState, useRef, useCallback, useEffect } from 'react';
import { View, StyleSheet, Pressable, ViewStyle, StyleProp } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withSpring,
  withTiming,
  cancelAnimation,
  Easing,
  FadeIn,
  FadeOut,
  LinearTransition,
} from 'react-native-reanimated';
import { useTheme } from '@/context';
import { haptics } from '@/lib/haptics';

const DWELL_DURATION_MS = 2000;

interface HapticCardProps {
  id: string;
  isExpanded: boolean;
  onActivate: (id: string | null) => void;
  baseContent: React.ReactNode;
  expandedContent?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export const HapticCard: React.FC<HapticCardProps> = ({
  id,
  isExpanded,
  onActivate,
  baseContent,
  expandedContent,
  style,
}) => {
  const { isDark } = useTheme();
  const [isDwelling, setIsDwelling] = useState(false);
  const dwellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scale = useSharedValue(1);
  const dwell = useSharedValue(0);

  const clearTimer = useCallback(() => {
    if (dwellTimerRef.current) clearTimeout(dwellTimerRef.current);
    dwellTimerRef.current = null;
  }, []);

  useEffect(() => {
    scale.value = withSpring(isExpanded ? 1.02 : 1, { damping: 15, stiffness: 200 });
  }, [isExpanded, scale]);

  useEffect(() => () => clearTimer(), [clearTimer]);

  const handlePressIn = () => {
    if (isExpanded) return;
    setIsDwelling(true);
    haptics.select();
    dwell.value = 0;
    dwell.value = withTiming(1, { duration: DWELL_DURATION_MS, easing: Easing.linear });
    dwellTimerRef.current = setTimeout(() => {
      clearTimer();
      setIsDwelling(false);
      haptics.success();
      onActivate(id);
    }, DWELL_DURATION_MS);
  };

  const handlePressOut = () => {
    clearTimer();
    cancelAnimation(dwell);
    dwell.value = 0;
    setIsDwelling(false);
    if (isExpanded) {
      haptics.select();
      onActivate(null);
    }
  };

  const cardStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }));
  const progressStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: dwell.value }] }));

  const palette = isDark
    ? { bg: '#1E1E1E', border: 'rgba(255,255,255,0.08)', dwell: 'rgba(255,255,255,0.25)', track: 'rgba(255,255,255,0.06)', fill: '#8AA5AC', divider: 'rgba(255,255,255,0.06)' }
    : { bg: '#FFFFFF', border: '#F1F5F9', dwell: '#CBD5E1', track: '#F1F5F9', fill: '#94A3B8', divider: '#F1F5F9' };

  return (
    <Animated.View
      layout={LinearTransition.duration(250)}
      style={[
        styles.card,
        { backgroundColor: palette.bg, borderColor: palette.border },
        isExpanded && styles.expanded,
        isDwelling && { borderColor: palette.dwell, borderWidth: 2 },
        style,
        cardStyle,
      ]}
    >
      <Pressable onPressIn={handlePressIn} onPressOut={handlePressOut} accessibilityRole="button" accessibilityState={{ expanded: isExpanded }}>
        {isDwelling && (
          <View style={[styles.progressTrack, { backgroundColor: palette.track }]}>
            <Animated.View style={[styles.progressFill, { backgroundColor: palette.fill }, progressStyle]} />
          </View>
        )}

        <View style={styles.content}>{baseContent}</View>

        {isExpanded && expandedContent && (
          <Animated.View
            entering={FadeIn.duration(220)}
            exiting={FadeOut.duration(150)}
            style={[styles.expandedContent, { borderTopColor: palette.divider }]}
          >
            {expandedContent}
          </Animated.View>
        )}
      </Pressable>
    </Animated.View>
  );
};

interface HapticCardGridProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
}

export const HapticCardGrid: React.FC<HapticCardGridProps> = ({ children, style }) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const enhancedChildren = React.Children.map(children, (child) => {
    if (React.isValidElement<HapticCardProps>(child)) {
      const isExpanded = child.props.id === expandedId;
      return React.cloneElement(child, {
        isExpanded,
        onActivate: setExpandedId,
      });
    }
    return child;
  });

  return <View style={[styles.grid, style]}>{enhancedChildren}</View>;
};

const styles = StyleSheet.create({
  card: {
    borderRadius: 24,
    borderWidth: 1,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 3,
    elevation: 2,
  },
  expanded: {
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.15,
    shadowRadius: 24,
    elevation: 8,
  },
  content: {
    padding: 24,
  },
  expandedContent: {
    paddingHorizontal: 24,
    paddingBottom: 24,
    borderTopWidth: 1,
  },
  progressTrack: {
    height: 3,
    overflow: 'hidden',
  },
  progressFill: {
    height: 3,
    width: '100%',
    transformOrigin: 'left',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
  },
});

export default HapticCard;
