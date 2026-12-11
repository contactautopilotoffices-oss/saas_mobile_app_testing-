import React from 'react';
import {
  View,
  Text,
  Modal,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import Animated, { ZoomIn } from 'react-native-reanimated';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { haptics } from '@/lib/haptics';

export interface SuccessFeedbackProps {
  visible: boolean;
  title: string;
  message: string;
  primaryActionLabel?: string;
  onPrimaryAction: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
}

/**
 * SuccessFeedback — Standardized modal feedback for successful operations
 * across forms, bookings, inventory updates, and submissions.
 */
export default function SuccessFeedback({
  visible,
  title,
  message,
  primaryActionLabel = 'Done',
  onPrimaryAction,
  secondaryActionLabel,
  onSecondaryAction,
}: SuccessFeedbackProps) {
  const { colors, isDark } = useTheme();

  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={onPrimaryAction}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            {
              backgroundColor: isDark ? '#1E2633' : '#FFFFFF',
              borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
            },
          ]}
        >
          <Animated.View entering={ZoomIn.duration(250)} style={styles.iconCircle}>
            <Ionicons name="checkmark-circle" size={56} color="#10B981" />
          </Animated.View>

          <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
          <Text style={[styles.message, { color: colors.textSecondary }]}>{message}</Text>

          <View style={styles.actions}>
            {secondaryActionLabel && onSecondaryAction && (
              <TouchableOpacity
                style={[
                  styles.secondaryBtn,
                  { borderColor: isDark ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.12)' },
                ]}
                onPress={() => {
                  haptics.tap();
                  onSecondaryAction();
                }}
                activeOpacity={0.7}
              >
                <Text style={[styles.secondaryBtnText, { color: colors.textPrimary }]}>
                  {secondaryActionLabel}
                </Text>
              </TouchableOpacity>
            )}

            <TouchableOpacity
              style={[
                styles.primaryBtn,
                { backgroundColor: colors.primaryFill || '#708F96' },
                !secondaryActionLabel && { width: '100%' },
              ]}
              onPress={() => {
                haptics.tap();
                onPrimaryAction();
              }}
              activeOpacity={0.8}
            >
              <Text style={styles.primaryBtnText}>{primaryActionLabel}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 24,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 8,
  },
  iconCircle: {
    marginBottom: 16,
  },
  title: {
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
    textAlign: 'center',
    marginBottom: 8,
  },
  message: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginBottom: 24,
  },
  actions: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
  },
  primaryBtn: {
    flex: 1,
    height: 46,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-Bold', fontSize: 15,
  },
  secondaryBtn: {
    flex: 1,
    height: 46,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
});
