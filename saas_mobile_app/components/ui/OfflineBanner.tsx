import React, { useEffect, useState, useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Platform } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { useTheme } from '@/context';
import { haptics } from '@/lib/haptics';

export default function OfflineBanner() {
  const insets = useSafeAreaInsets();
  const { isOffline } = useNetworkStatus();
  const { isDark } = useTheme();

  // Track if we just came back online to display a brief "Back online" state
  const [showReconnected, setShowReconnected] = useState(false);
  const wasOfflineRef = useRef(false);

  const translateY = useSharedValue(-100);

  useEffect(() => {
    if (isOffline) {
      wasOfflineRef.current = true;
      setShowReconnected(false);
      translateY.value = withTiming(0, {
        duration: 300,
        easing: Easing.out(Easing.ease),
      });
    } else if (wasOfflineRef.current) {
      // Just reconnected
      wasOfflineRef.current = false;
      setShowReconnected(true);
      translateY.value = withTiming(0, { duration: 250 });

      const timer = setTimeout(() => {
        translateY.value = withTiming(-100, {
          duration: 350,
          easing: Easing.in(Easing.ease),
        }, () => {
          setShowReconnected(false);
        });
      }, 2500);

      return () => clearTimeout(timer);
    } else {
      translateY.value = withTiming(-100, { duration: 250 });
    }
  }, [isOffline, translateY]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));

  if (!isOffline && !showReconnected) {
    return null;
  }

  const isReconnected = showReconnected && !isOffline;

  const bgColor = isReconnected
    ? (isDark ? '#064E3B' : '#ECFDF5')
    : (isDark ? '#451A03' : '#FFFBEB');

  const borderColor = isReconnected
    ? (isDark ? '#059669' : '#A7F3D0')
    : (isDark ? '#D97706' : '#FDE68A');

  const textColor = isReconnected
    ? (isDark ? '#6EE7B7' : '#065F46')
    : (isDark ? '#FCD34D' : '#92400E');

  const iconName: keyof typeof Ionicons.glyphMap = isReconnected
    ? 'checkmark-circle-outline'
    : 'cloud-offline-outline';

  const message = isReconnected
    ? 'Back online · Syncing data'
    : 'Offline mode · Viewing cached data';

  return (
    <Animated.View
      style={[
        styles.container,
        {
          paddingTop: Math.max(insets.top, 8) + 4,
          backgroundColor: bgColor,
          borderColor: borderColor,
        },
        animatedStyle,
      ]}
      pointerEvents="box-none"
    >
      <View style={styles.content}>
        <Ionicons name={iconName} size={15} color={textColor} style={{ marginRight: 6 }} />
        <Text style={[styles.text, { color: textColor }]}>{message}</Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 99999,
    borderBottomWidth: 1,
    paddingBottom: 8,
    paddingHorizontal: 16,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 4,
  },
  content: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  text: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    letterSpacing: 0.2,
  },
});
