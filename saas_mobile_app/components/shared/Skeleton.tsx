/**
 * shared/Skeleton — kept for existing imports; delegates to the single themed
 * base in components/ui/Skeleton (UI-thread shimmer, light + dark).
 *
 * `isDark` now defaults to the in-app theme (it used to default to light,
 * which drew near-invisible blocks on the dark app). Pass it only to force.
 *
 * Usage: import { Skeleton } from '@/components/shared/Skeleton';
 *        <Skeleton width="70%" height={14} borderRadius={6} />
 */
import React from 'react';
import { ViewStyle, DimensionValue, StyleProp } from 'react-native';
import BaseSkeleton from '@/components/ui/Skeleton';

interface SkeletonProps {
  width?: number | string;
  height?: number | string;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
  isDark?: boolean;
}

export const Skeleton = ({ width, height, borderRadius = 4, style, isDark }: SkeletonProps) => (
  <BaseSkeleton
    width={(width ?? '100%') as DimensionValue}
    height={(height ?? 20) as DimensionValue}
    borderRadius={borderRadius}
    style={style}
    isDark={isDark}
  />
);

export default Skeleton;
