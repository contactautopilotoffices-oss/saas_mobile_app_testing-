/**
 * GlassCard — Reusable glassmorphism container
 *
 * rgba(255,255,255,0.06) bg + 1px rgba(255,255,255,0.1) border + 20px radius
 */

import React from 'react';
import { useTheme } from '@/context/ThemeContext';
import { View, StyleSheet, ViewStyle } from 'react-native';

interface GlassCardProps {
  children: React.ReactNode;
  style?: ViewStyle;
}

export const GlassCard: React.FC<GlassCardProps> = ({ children, style }) => {
  const { isDark } = useTheme();
  return <View style={[styles.card, !isDark && styles.cardLight, style]}>{children}</View>;
};

const styles = StyleSheet.create({
  card: {
    backgroundColor: 'rgba(255,255,255,0.06)',
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.10)',
  },
  // Light mode: light glass instead of white-on-dark
  cardLight: {
    backgroundColor: 'rgba(255,255,255,0.8)',
    borderColor: 'rgba(0,0,0,0.06)',
  },
});

export default GlassCard;
