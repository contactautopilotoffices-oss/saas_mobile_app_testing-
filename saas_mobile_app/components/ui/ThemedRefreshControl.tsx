import React from 'react';
import { RefreshControl, RefreshControlProps } from 'react-native';
import { useTheme } from '@/context';

export interface ThemedRefreshControlProps extends RefreshControlProps {}

/**
 * Standard Pull-To-Refresh for Autopilot Mobile.
 * Automatically injects iOS `tintColor`, Android spinner `colors`, and
 * Android circle background `progressBackgroundColor` from the active theme.
 * This guarantees Dark Mode will never flash a white background or generic blue spinner.
 */
export function ThemedRefreshControl({
  tintColor,
  colors: colorsProp,
  progressBackgroundColor,
  ...rest
}: ThemedRefreshControlProps) {
  const { colors } = useTheme();
  const primary = colors.primary || '#708F96';
  const surface = colors.surface || '#1E1E1E';

  return (
    <RefreshControl
      tintColor={tintColor ?? primary}
      colors={colorsProp ?? [primary]}
      progressBackgroundColor={progressBackgroundColor ?? surface}
      {...rest}
    />
  );
}

/**
 * Hook returning standardized theme props to spread onto an existing <RefreshControl />
 * Example:
 *   const refreshProps = useThemedRefreshProps();
 *   <RefreshControl refreshing={refreshing} onRefresh={onRefresh} {...refreshProps} />
 */
export function useThemedRefreshProps() {
  const { colors } = useTheme();
  const primary = colors.primary || '#708F96';
  const surface = colors.surface || '#1E1E1E';

  return {
    tintColor: primary,
    colors: [primary],
    progressBackgroundColor: surface,
  };
}

export default ThemedRefreshControl;
