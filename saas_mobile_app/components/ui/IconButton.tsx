/**
 * IconButton — icon-only button with a 44×44 minimum touch target, hitSlop,
 * press feedback (PressableScale) and an accessibility label. Use it for close
 * (×) buttons, header icons, overflow menus, etc.
 *
 * Props:
 *   icon?: Ionicons name (default 'close')   OR   children: any icon element
 *   onPress, accessibilityLabel (required — e.g. "Close", "Filter")
 *   size?: icon size (22)        color?: icon colour (theme textPrimary)
 *   variant?: 'plain' | 'tinted' (subtle round background)   (default 'plain')
 *   haptic?: same as PressableScale (default 'tap')   disabled?, style?, hitSlop? (8)
 *
 * Usage:
 *   import IconButton from '@/components/ui/IconButton';
 *   <IconButton accessibilityLabel="Close" onPress={onClose} />
 *   <IconButton icon="filter" variant="tinted" accessibilityLabel="Filter" onPress={openFilters} />
 *   <IconButton accessibilityLabel="Menu" onPress={toggle}><Menu size={20} color={c} /></IconButton>
 */
import React from 'react';
import { StyleSheet, StyleProp, ViewStyle, Insets } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import PressableScale from './PressableScale';
import type { HapticKind } from '@/lib/haptics';

export interface IconButtonProps {
  icon?: keyof typeof Ionicons.glyphMap;
  children?: React.ReactNode;
  onPress?: () => void;
  accessibilityLabel: string;
  size?: number;
  color?: string;
  variant?: 'plain' | 'tinted';
  haptic?: HapticKind | false;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  hitSlop?: number | Insets;
  testID?: string;
}

export const MIN_TOUCH = 44;

export function IconButton({
  icon = 'close',
  children,
  onPress,
  accessibilityLabel,
  size = 22,
  color,
  variant = 'plain',
  haptic = 'tap',
  disabled,
  style,
  hitSlop = 8,
  testID,
}: IconButtonProps) {
  const { colors, isDark } = useTheme();
  const tint = variant === 'tinted'
    ? { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.06)' }
    : null;

  return (
    <PressableScale
      onPress={onPress}
      disabled={disabled}
      haptic={haptic}
      hitSlop={hitSlop}
      scaleTo={0.9}
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      style={[styles.base, tint, style]}
    >
      {children ?? <Ionicons name={icon} size={size} color={color ?? colors.textPrimary} />}
    </PressableScale>
  );
}

export default IconButton;

const styles = StyleSheet.create({
  base: {
    minWidth: MIN_TOUCH,
    minHeight: MIN_TOUCH,
    borderRadius: MIN_TOUCH / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
