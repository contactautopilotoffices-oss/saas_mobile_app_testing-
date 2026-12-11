import React from 'react';
import { View, Text, StyleSheet, StyleProp, ViewStyle } from 'react-native';
import Animated, { FadeInUp, FadeOutUp } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';

export interface FormFieldErrorProps {
  error?: string | null;
  compact?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * FormFieldError — Inline form validation error message.
 * Provides accessible, immediate feedback right next to or below an invalid input field.
 */
export default function FormFieldError({ error, compact = false, style }: FormFieldErrorProps) {
  if (!error) return null;

  return (
    <Animated.View
      entering={FadeInUp.duration(180)}
      exiting={FadeOutUp.duration(120)}
      style={[styles.container, compact && styles.compact, style]}
      accessibilityRole="alert"
    >
      <Ionicons name="alert-circle" size={13} color="#EF4444" style={styles.icon} />
      <Text style={styles.errorText}>{error}</Text>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    marginBottom: 4,
    paddingHorizontal: 2,
  },
  compact: {
    marginTop: 2,
    marginBottom: 2,
  },
  icon: {
    marginRight: 4,
  },
  errorText: {
    color: '#EF4444',
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
    letterSpacing: 0.1,
  },
});
