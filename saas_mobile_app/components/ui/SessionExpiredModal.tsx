import React from 'react';
import {
  View,
  Text,
  Modal,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useTheme } from '@/context';
import { useSessionGuard } from '@/hooks/useSessionGuard';
import { useAuth } from '@/hooks/useAuth';
import { haptics } from '@/lib/haptics';
import { goToLogin } from '@/lib/goToLogin';

export default function SessionExpiredModal() {
  const { colors, isDark } = useTheme();
  const router = useRouter();
  const { isSessionExpired, resetSessionExpired, detail } = useSessionGuard();
  const { signOut } = useAuth();

  if (!isSessionExpired) return null;

  async function handleLoginAgain() {
    haptics.tap();
    resetSessionExpired();
    try {
      await signOut();
    } catch {
      // Ignore sign out failure
    }
    goToLogin();
  }

  return (
    <Modal
      visible={isSessionExpired}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => {}}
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
          <View style={[styles.iconCircle, { backgroundColor: 'rgba(239, 68, 68, 0.12)' }]}>
            <Ionicons name="lock-closed-outline" size={32} color="#EF4444" />
          </View>

          <Text style={[styles.title, { color: colors.textPrimary }]}>Session Expired</Text>
          {__DEV__ && detail ? (
            // Dev builds only: which request the server rejected (diagnosing 2026-11-24).
            <Text selectable style={{ fontSize: 11, color: colors.textTertiary ?? colors.textSecondary, textAlign: 'center', marginTop: 6 }}>{detail}</Text>
          ) : null}
          <Text style={[styles.description, { color: colors.textSecondary }]}>
            Your login session has ended. To protect your property data, please sign in again. Any unsaved drafts have been preserved locally on your device.
          </Text>

          <TouchableOpacity
            style={[styles.primaryButton, { backgroundColor: colors.primaryFill || '#708F96' }]}
            onPress={handleLoginAgain}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel="Sign In Again"
          >
            <Ionicons name="log-in-outline" size={18} color="#FFFFFF" style={{ marginRight: 6 }} />
            <Text style={styles.primaryButtonText}>Sign In Again</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
    zIndex: 999999,
  },
  card: {
    width: '100%',
    maxWidth: 380,
    borderRadius: 24,
    borderWidth: 1,
    padding: 24,
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.3,
    shadowRadius: 20,
    elevation: 10,
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  title: {
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
    textAlign: 'center',
    marginBottom: 8,
  },
  description: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginBottom: 24,
  },
  primaryButton: {
    width: '100%',
    height: 48,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-Bold', fontSize: 15,
  },
});
