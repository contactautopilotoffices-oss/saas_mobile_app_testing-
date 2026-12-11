import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet, ActivityIndicator } from 'react-native';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';

export interface SlowNetworkIndicatorProps {
  isLoading: boolean;
  thresholdMs?: number;
  message?: string;
  compact?: boolean;
}

/**
 * SlowNetworkIndicator — Appears only when a network operation exceeds a threshold
 * (default 3.5 seconds) to assure the user the app is still working.
 */
export default function SlowNetworkIndicator({
  isLoading,
  thresholdMs = 3500,
  message = 'Connecting is taking longer than usual...',
  compact = false,
}: SlowNetworkIndicatorProps) {
  const { colors, isDark } = useTheme();
  const [isSlow, setIsSlow] = useState(false);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    if (isLoading) {
      timer = setTimeout(() => {
        setIsSlow(true);
      }, thresholdMs);
    } else {
      setIsSlow(false);
    }
    return () => {
      if (timer) clearTimeout(timer);
    };
  }, [isLoading, thresholdMs]);

  if (!isLoading || !isSlow) return null;

  return (
    <Animated.View
      entering={FadeIn.duration(200)}
      exiting={FadeOut.duration(150)}
      style={[
        styles.container,
        {
          backgroundColor: isDark ? 'rgba(30, 41, 59, 0.9)' : 'rgba(241, 245, 249, 0.95)',
          borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
        },
        compact && styles.compact,
      ]}
    >
      <ActivityIndicator size="small" color={colors.primary || '#708F96'} style={{ marginRight: 8 }} />
      <Text style={[styles.text, { color: colors.textSecondary }]}>{message}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 8,
    paddingHorizontal: 14,
    borderRadius: 20,
    borderWidth: 1,
    alignSelf: 'center',
    marginVertical: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.08,
    shadowRadius: 2,
    elevation: 2,
  },
  compact: {
    paddingVertical: 4,
    paddingHorizontal: 10,
  },
  text: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
});
