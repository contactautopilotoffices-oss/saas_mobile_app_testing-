import React from 'react';
import {
  View,
  Text,
  Modal,
  StyleSheet,
  TouchableOpacity,
  Linking,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { haptics } from '@/lib/haptics';

export type PermissionType = 'camera' | 'photos' | 'audio' | 'location' | 'notifications';

export interface PermissionPromptModalProps {
  visible: boolean;
  type: PermissionType;
  permanentlyDenied?: boolean;
  onGrant: () => void;
  onDismiss: () => void;
  featureName?: string;
}

const PERMISSION_CONFIG: Record<
  PermissionType,
  {
    title: string;
    icon: keyof typeof Ionicons.glyphMap;
    color: string;
    description: (feature?: string) => string;
    benefits: string[];
  }
> = {
  camera: {
    title: 'Camera Access Required',
    icon: 'camera-outline',
    color: '#0284C7',
    description: (feature) =>
      feature
        ? `We need camera access for ${feature}. This lets you scan equipment tags and capture visual evidence.`
        : 'Camera access is required to scan QR barcodes on assets and capture evidence photos for maintenance requests.',
    benefits: [
      'Instant barcode & asset tag scanning',
      'Attach before/after photos to work orders',
    ],
  },
  photos: {
    title: 'Photo Library Access',
    icon: 'images-outline',
    color: '#0D9488',
    description: (feature) =>
      feature
        ? `Photo access is required for ${feature} to select and upload images from your device.`
        : 'Allow access to your photo library to attach existing photos, invoices, and documents to tickets and expenses.',
    benefits: [
      'Upload invoices, receipts, and proofs',
      'Select existing maintenance photos',
    ],
  },
  audio: {
    title: 'Microphone Access',
    icon: 'mic-outline',
    color: '#E11D48',
    description: (feature) =>
      feature
        ? `Microphone access is needed for ${feature} to record voice notes and commands.`
        : 'Microphone access is required to talk to the Cassandra AI assistant and record voice meeting notes.',
    benefits: [
      'Hands-free voice ticket raising',
      'Voice-to-text meeting summaries',
    ],
  },
  location: {
    title: 'Location Access',
    icon: 'location-outline',
    color: '#D97706',
    description: (feature) =>
      feature
        ? `Location access is required for ${feature} to verify your presence at the property.`
        : 'Location verification is needed for geo-fenced staff attendance, security patrols, and property check-ins.',
    benefits: [
      'One-tap geo-fenced attendance marking',
      'Security patrol checkpoint verification',
    ],
  },
  notifications: {
    title: 'Enable Notifications',
    icon: 'notifications-outline',
    color: '#708F96',
    description: (feature) =>
      feature
        ? `Stay updated on ${feature} with timely push alerts.`
        : 'Get real-time alerts when high-priority tickets are assigned, SLAs are approaching breach, or approvals arrive.',
    benefits: [
      'Critical SLA breach warnings',
      'Instant updates on ticket status changes',
    ],
  },
};

export default function PermissionPromptModal({
  visible,
  type,
  permanentlyDenied = false,
  onGrant,
  onDismiss,
  featureName,
}: PermissionPromptModalProps) {
  const { colors, isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const config = PERMISSION_CONFIG[type] || PERMISSION_CONFIG.camera;

  if (!visible) return null;

  function handleAction() {
    haptics.tap();
    if (permanentlyDenied) {
      Linking.openSettings().catch(() => {});
      onDismiss();
    } else {
      onGrant();
    }
  }

  function handleDismiss() {
    haptics.tap();
    onDismiss();
  }

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={handleDismiss}
    >
      <View style={styles.backdrop}>
        <View
          style={[
            styles.card,
            {
              backgroundColor: isDark ? '#1E2633' : '#FFFFFF',
              borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
              paddingBottom: Math.max(insets.bottom, 16) + 12,
            },
          ]}
        >
          {/* Header Icon */}
          <View
            style={[
              styles.iconCircle,
              { backgroundColor: config.color + '1A' },
            ]}
          >
            <Ionicons name={config.icon} size={32} color={config.color} />
          </View>

          {/* Title & Description */}
          <Text style={[styles.title, { color: colors.textPrimary }]}>{config.title}</Text>
          <Text style={[styles.description, { color: colors.textSecondary }]}>
            {config.description(featureName)}
          </Text>

          {/* Key Benefits */}
          <View
            style={[
              styles.benefitsList,
              { backgroundColor: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)' },
            ]}
          >
            {config.benefits.map((benefit, i) => (
              <View key={i} style={styles.benefitRow}>
                <Ionicons name="checkmark-circle" size={16} color="#10B981" style={{ marginRight: 8, marginTop: 1 }} />
                <Text style={[styles.benefitText, { color: colors.textPrimary }]}>{benefit}</Text>
              </View>
            ))}
          </View>

          {/* Action Buttons */}
          <TouchableOpacity
            style={[styles.primaryButton, { backgroundColor: colors.primaryFill || '#708F96' }]}
            onPress={handleAction}
            activeOpacity={0.8}
            accessibilityRole="button"
            accessibilityLabel={permanentlyDenied ? 'Open Settings' : 'Allow Access'}
          >
            <Text style={styles.primaryButtonText}>
              {permanentlyDenied ? 'Open Settings' : 'Allow Access'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.cancelButton}
            onPress={handleDismiss}
            activeOpacity={0.7}
            accessibilityRole="button"
            accessibilityLabel="Not Now"
          >
            <Text style={[styles.cancelButtonText, { color: colors.textSecondary }]}>Not Now</Text>
          </TouchableOpacity>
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
    padding: 20,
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
    shadowOpacity: 0.25,
    shadowRadius: 20,
    elevation: 8,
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
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
    textAlign: 'center',
    marginBottom: 8,
  },
  description: {
    fontFamily: 'Urbanist-Regular', fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
    marginBottom: 16,
  },
  benefitsList: {
    width: '100%',
    padding: 12,
    borderRadius: 14,
    marginBottom: 20,
    gap: 8,
  },
  benefitRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  benefitText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
    flex: 1,
  },
  primaryButton: {
    width: '100%',
    height: 48,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 8,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontFamily: 'Urbanist-Bold', fontSize: 15,
  },
  cancelButton: {
    paddingVertical: 10,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
  },
  cancelButtonText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
});
