import React, { useState, useRef, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TouchableWithoutFeedback,
  Animated,
  StyleProp,
  ViewStyle,
  Modal,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import * as haptics from '@/lib/haptics';

export interface QuickActionItem {
  id: string;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  backgroundColor: string;
  color?: string;
  onPress: () => void;
}

export interface QuickActionSpeedDialProps {
  propertyId: string;
  onOpenSearch?: () => void;
  style?: StyleProp<ViewStyle>;
  bottomOffset?: number;
}

export default function QuickActionSpeedDial({
  propertyId,
  onOpenSearch,
  style,
  bottomOffset = 84, // Sits comfortably above bottom navigation
}: QuickActionSpeedDialProps) {
  const router = useRouter();
  const { isDark } = useTheme();
  const insets = useSafeAreaInsets();
  const [isOpen, setIsOpen] = useState(false);

  // Animation values
  const anim = useRef(new Animated.Value(0)).current;

  const actions: QuickActionItem[] = [
    {
      id: 'search',
      label: 'Omni-Search',
      icon: 'search-outline',
      backgroundColor: '#0EA5E9',
      onPress: () => {
        if (onOpenSearch) onOpenSearch();
      },
    },
    {
      id: 'ticket',
      label: 'Raise Ticket',
      icon: 'ticket-outline',
      backgroundColor: '#2563EB',
      onPress: () => {
        router.push(`/property/${propertyId}/tickets`);
      },
    },
    {
      id: 'stock',
      label: 'Add Stock',
      icon: 'cube-outline',
      backgroundColor: '#059669',
      onPress: () => {
        router.push(`/property/${propertyId}/stock`);
      },
    },
    {
      id: 'checklist',
      label: 'SOP / Checklist',
      icon: 'checkbox-outline',
      backgroundColor: '#D97706',
      onPress: () => {
        router.push(`/property/${propertyId}/checklist`);
      },
    },
    {
      id: 'scan',
      label: 'Scan QR / Barcode',
      icon: 'scan-outline',
      backgroundColor: '#475569',
      onPress: () => {
        router.push(`/property/${propertyId}/stock`);
      },
    },
  ];

  const toggleOpen = () => {
    const toValue = isOpen ? 0 : 1;
    haptics.tap();
    Animated.spring(anim, {
      toValue,
      friction: 6,
      tension: 40,
      useNativeDriver: true,
    }).start();
    setIsOpen(!isOpen);
  };

  const handleActionPress = (action: QuickActionItem) => {
    haptics.select();
    // Close speed dial first
    Animated.timing(anim, {
      toValue: 0,
      duration: 180,
      useNativeDriver: true,
    }).start(() => {
      setIsOpen(false);
      action.onPress();
    });
  };

  const rotation = anim.interpolate({
    inputRange: [0, 1],
    outputRange: ['0deg', '45deg'],
  });

  const backdropOpacity = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 1],
  });

  const bottomPos = insets.bottom + bottomOffset;

  return (
    <>
      {/* Backdrop overlay */}
      {isOpen && (
        <TouchableWithoutFeedback onPress={toggleOpen}>
          <Animated.View
            style={[
              StyleSheet.absoluteFill,
              styles.backdrop,
              { opacity: backdropOpacity },
            ]}
          />
        </TouchableWithoutFeedback>
      )}

      {/* Floating Speed Dial Container */}
      <View
        pointerEvents="box-none"
        style={[
          styles.container,
          { bottom: bottomPos },
          style,
        ]}
      >
        {/* Action Items Column */}
        {actions.map((action, index) => {
          const itemOffset = (actions.length - index) * 62;
          const translateY = anim.interpolate({
            inputRange: [0, 1],
            outputRange: [itemOffset, 0],
          });
          const itemScale = anim.interpolate({
            inputRange: [0, 0.4, 1],
            outputRange: [0.3, 0.6, 1],
          });
          const itemOpacity = anim.interpolate({
            inputRange: [0, 0.2, 1],
            outputRange: [0, 0.5, 1],
          });

          return (
            <Animated.View
              key={action.id}
              pointerEvents={isOpen ? 'auto' : 'none'}
              style={[
                styles.actionRow,
                {
                  opacity: itemOpacity,
                  transform: [{ translateY }, { scale: itemScale }],
                },
              ]}
            >
              {/* Action Label */}
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={() => handleActionPress(action)}
                style={[
                  styles.labelPill,
                  {
                    backgroundColor: isDark ? 'rgba(30, 41, 59, 0.94)' : 'rgba(255, 255, 255, 0.96)',
                    borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : 'rgba(0, 0, 0, 0.08)',
                  },
                ]}
              >
                <Text
                  style={[
                    styles.labelText,
                    { color: isDark ? '#F1F5F9' : '#0F172A' },
                  ]}
                >
                  {action.label}
                </Text>
              </TouchableOpacity>

              {/* Action Icon Button */}
              <TouchableOpacity
                activeOpacity={0.85}
                onPress={() => handleActionPress(action)}
                style={[
                  styles.actionButton,
                  { backgroundColor: action.backgroundColor },
                ]}
              >
                <Ionicons
                  name={action.icon}
                  size={20}
                  color={action.color || '#FFFFFF'}
                />
              </TouchableOpacity>
            </Animated.View>
          );
        })}

        {/* Main Floating Trigger Button */}
        <TouchableOpacity
          activeOpacity={0.88}
          onPress={toggleOpen}
          accessibilityRole="button"
          accessibilityLabel="Quick actions speed dial"
          style={[
            styles.fab,
            {
              backgroundColor: isOpen ? '#EF4444' : '#708F96',
            },
          ]}
        >
          <Animated.View style={{ transform: [{ rotate: rotation }] }}>
            <Ionicons name="add" size={28} color="#FFFFFF" />
          </Animated.View>
        </TouchableOpacity>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    zIndex: 998,
  },
  container: {
    position: 'absolute',
    right: 20,
    alignItems: 'flex-end',
    zIndex: 999,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 12,
  },
  labelPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    marginRight: 10,
    borderWidth: 1,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 5,
    elevation: 4,
  },
  labelText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
    letterSpacing: 0.2,
  },
  actionButton: {
    width: 46,
    height: 46,
    borderRadius: 23,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.22,
    shadowRadius: 6,
    elevation: 5,
  },
  fab: {
    width: 56,
    height: 56,
    borderRadius: 28,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.3,
    shadowRadius: 8,
    elevation: 8,
  },
});
