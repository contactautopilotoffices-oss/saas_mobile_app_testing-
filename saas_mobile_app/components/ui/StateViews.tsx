/**
 * StateViews — Complete themed state system for React Native screens & lists.
 * Covers:
 *   1. EmptyState: When a request succeeds but returns no data.
 *   2. NoSearchResults: When a user query matches 0 rows with clear action & hints.
 *   3. ErrorState: User-friendly error messaging with smart categorization & retry.
 *   4. LoadingState: Contextual skeleton layouts matching cards, lists, or detail screens.
 *   5. CachedDataBadge: Subtle pill indicating data is rendered from offline cache.
 */

import React from 'react';
import { View, Text, StyleSheet, StyleProp, ViewStyle, ActivityIndicator, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/context';
import { friendlyError } from '@/lib/errors';
import PressableScale from './PressableScale';
import Skeleton, { useSkeletonColors } from './Skeleton';
import { haptics } from '@/lib/haptics';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { Float } from './motion';

type IconProp = keyof typeof Ionicons.glyphMap | React.ReactNode;

function renderIcon(icon: IconProp | undefined, color: string, bg: string) {
  if (!icon) return null;
  if (typeof icon === 'string') {
    return (
      <View style={[styles.iconCircle, { backgroundColor: bg }]}>
        <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={28} color={color} />
      </View>
    );
  }
  return icon;
}

function ActionButton({
  label,
  onPress,
  busy,
  variant = 'primary',
}: {
  label: string;
  onPress: () => void;
  busy?: boolean;
  variant?: 'primary' | 'secondary';
}) {
  const { colors, isDark } = useTheme();
  const isPrimary = variant === 'primary';

  return (
    <PressableScale
      onPress={onPress}
      disabled={busy}
      accessibilityLabel={label}
      style={[
        styles.button,
        isPrimary
          ? { backgroundColor: colors.primaryFill || '#708F96' }
          : {
              backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
              borderWidth: 1,
              borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
            },
      ]}
    >
      {busy ? (
        <ActivityIndicator size="small" color="#FFFFFF" />
      ) : (
        <Text
          style={[
            styles.buttonText,
            { color: isPrimary ? '#FFFFFF' : colors.textPrimary },
          ]}
        >
          {label}
        </Text>
      )}
    </PressableScale>
  );
}

// ============================================================================
// 1. EmptyState
// ============================================================================

export interface EmptyStateProps {
  icon?: IconProp;
  title: string;
  message?: string;
  description?: string;
  action?: React.ReactNode;
  actionLabel?: string;
  onAction?: () => void;
  onEmptyAction?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}

export function EmptyState({
  icon,
  title,
  message,
  description,
  action,
  actionLabel,
  onAction,
  onEmptyAction,
  secondaryActionLabel,
  onSecondaryAction,
  style,
  compact,
}: EmptyStateProps) {
  const { colors, isDark } = useTheme();
  const textMessage = message || description;
  const handlePrimary = onAction || onEmptyAction;

  return (
    // Owner 2026-12-14 (loading animations): fades up in, and the icon drifts gently.
    <Animated.View entering={FadeInDown.duration(320)} style={[styles.wrap, compact && styles.compact, style]} accessibilityRole="summary">
      <Float>
        {renderIcon(
          icon || 'cube-outline',
          colors.textTertiary,
          isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)'
        )}
      </Float>
      <Text style={[styles.title, { color: colors.textPrimary }]}>{title}</Text>
      {textMessage ? <Text style={[styles.message, { color: colors.textSecondary }]}>{textMessage}</Text> : null}

      {action ? (
        <View style={styles.actionRow}>{action}</View>
      ) : (actionLabel || secondaryActionLabel) && (
        <View style={styles.actionRow}>
          {secondaryActionLabel && onSecondaryAction && (
            <ActionButton
              label={secondaryActionLabel}
              onPress={onSecondaryAction}
              variant="secondary"
            />
          )}
          {actionLabel && handlePrimary && (
            <ActionButton label={actionLabel} onPress={handlePrimary} variant="primary" />
          )}
        </View>
      )}
    </Animated.View>
  );
}

// ============================================================================
// 2. NoSearchResults
// ============================================================================

export interface NoSearchResultsProps {
  query: string;
  onClear?: () => void;
  suggestions?: string[];
  onSelectSuggestion?: (term: string) => void;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}

export function NoSearchResults({
  query,
  onClear,
  suggestions,
  onSelectSuggestion,
  style,
  compact,
}: NoSearchResultsProps) {
  const { colors, isDark } = useTheme();

  return (
    <View style={[styles.wrap, compact && styles.compact, style]} accessibilityRole="summary">
      <View
        style={[
          styles.iconCircle,
          { backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)' },
        ]}
      >
        <Ionicons name="search-outline" size={28} color={colors.textTertiary} />
      </View>

      <Text style={[styles.title, { color: colors.textPrimary }]}>
        No results for &ldquo;{query.trim()}&rdquo;
      </Text>

      <Text style={[styles.message, { color: colors.textSecondary }]}>
        Check your spelling or try searching with different keywords.
      </Text>

      {/* Suggested search chips */}
      {suggestions && suggestions.length > 0 && onSelectSuggestion && (
        <View style={styles.suggestionsContainer}>
          <Text style={[styles.suggestionsLabel, { color: colors.textTertiary }]}>
            Try searching:
          </Text>
          <View style={styles.chipsRow}>
            {suggestions.map((term, i) => (
              <TouchableOpacity
                key={i}
                style={[
                  styles.chip,
                  {
                    backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)',
                    borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.08)',
                  },
                ]}
                onPress={() => {
                  haptics.select();
                  onSelectSuggestion(term);
                }}
              >
                <Text style={[styles.chipText, { color: colors.textPrimary }]}>{term}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      )}

      {onClear && (
        <ActionButton label="Clear Search" onPress={onClear} variant="primary" />
      )}
    </View>
  );
}

// ============================================================================
// 3. ErrorState
// ============================================================================

export interface ErrorStateProps {
  error?: unknown;
  message?: string;
  fallback?: string;
  title?: string;
  onRetry?: () => void;
  retrying?: boolean;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  style?: StyleProp<ViewStyle>;
  compact?: boolean;
}

export function ErrorState({
  error,
  message,
  fallback = "We couldn't load this information. Please try again.",
  title,
  onRetry,
  retrying,
  secondaryActionLabel,
  onSecondaryAction,
  style,
  compact,
}: ErrorStateProps) {
  const { colors, isDark } = useTheme();

  const errStr = (
    error instanceof Error
      ? error.message
      : typeof error === 'string'
      ? error
      : (error as any)?.message ?? ''
  ).toLowerCase();

  const isNetwork =
    errStr.includes('network') ||
    errStr.includes('failed to fetch') ||
    errStr.includes('timeout') ||
    errStr.includes('offline');

  const isAuth =
    errStr.includes('unauthorized') ||
    errStr.includes('401') ||
    errStr.includes('jwt') ||
    errStr.includes('expired');

  let resolvedIcon: keyof typeof Ionicons.glyphMap = 'alert-circle-outline';
  let resolvedTitle = title ?? "Couldn't load information";
  let iconColor = colors.error || '#EF4444';

  if (isNetwork) {
    resolvedIcon = 'cloud-offline-outline';
    resolvedTitle = title ?? 'No Internet Connection';
    iconColor = '#F59E0B';
  } else if (isAuth) {
    resolvedIcon = 'lock-closed-outline';
    resolvedTitle = title ?? 'Authentication Required';
    iconColor = '#6366F1';
  }

  const resolvedText = message ?? friendlyError(error, fallback);

  return (
    <View style={[styles.wrap, compact && styles.compact, style]} accessibilityRole="alert">
      {renderIcon(resolvedIcon, iconColor, iconColor + '1A')}
      <Text style={[styles.title, { color: colors.textPrimary }]}>{resolvedTitle}</Text>
      <Text style={[styles.message, { color: colors.textSecondary }]}>{resolvedText}</Text>

      <View style={styles.actionRow}>
        {secondaryActionLabel && onSecondaryAction && (
          <ActionButton
            label={secondaryActionLabel}
            onPress={onSecondaryAction}
            variant="secondary"
          />
        )}
        {onRetry && (
          <ActionButton
            label="Try Again"
            onPress={onRetry}
            busy={retrying}
            variant="primary"
          />
        )}
      </View>
    </View>
  );
}

// ============================================================================
// 4. LoadingState
// ============================================================================

export interface LoadingStateProps {
  variant?: 'list' | 'cards' | 'detail';
  count?: number;
  style?: StyleProp<ViewStyle>;
}

export function LoadingState({ variant = 'list', count = 5, style }: LoadingStateProps) {
  const { card } = useSkeletonColors();
  const rows = Array.from({ length: count });

  if (variant === 'detail') {
    return (
      <View style={[styles.loadingWrap, style]} accessibilityLabel="Loading" accessibilityRole="progressbar">
        <Skeleton height={180} borderRadius={16} />
        <Skeleton height={22} width="60%" style={{ marginTop: 16 }} />
        <Skeleton height={14} width="40%" style={{ marginTop: 8 }} />
        <Skeleton height={14} width="92%" style={{ marginTop: 24 }} />
        <Skeleton height={14} width="86%" style={{ marginTop: 8 }} />
        <Skeleton height={14} width="90%" style={{ marginTop: 8 }} />
      </View>
    );
  }

  return (
    <View style={[styles.loadingWrap, style]} accessibilityLabel="Loading" accessibilityRole="progressbar">
      {rows.map((_, i) =>
        variant === 'cards' ? (
          <View key={i} style={[styles.cardRow, { backgroundColor: card }]}>
            <Skeleton height={16} width="55%" />
            <Skeleton height={12} width="85%" style={{ marginTop: 10 }} />
            <View style={styles.inline}>
              <Skeleton height={22} width={70} borderRadius={11} />
              <Skeleton height={22} width={90} borderRadius={11} />
            </View>
          </View>
        ) : (
          <View key={i} style={[styles.listRow, { backgroundColor: card }]}>
            <Skeleton width={44} height={44} borderRadius={12} />
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Skeleton height={15} width="70%" />
              <Skeleton height={12} width="40%" style={{ marginTop: 8 }} />
            </View>
          </View>
        )
      )}
    </View>
  );
}

// ============================================================================
// 5. CachedDataBadge
// ============================================================================

export interface CachedDataBadgeProps {
  timestamp?: number | string | Date;
  onRefresh?: () => void;
  style?: StyleProp<ViewStyle>;
}

export function CachedDataBadge({ timestamp, onRefresh, style }: CachedDataBadgeProps) {
  const { isDark } = useTheme();

  return (
    <TouchableOpacity
      style={[
        styles.cachedPill,
        {
          backgroundColor: isDark ? 'rgba(245, 158, 11, 0.12)' : '#FEF3C7',
          borderColor: isDark ? 'rgba(245, 158, 11, 0.25)' : '#FDE68A',
        },
        style,
      ]}
      onPress={onRefresh}
      disabled={!onRefresh}
      activeOpacity={0.7}
    >
      <Ionicons name="cloud-offline" size={13} color="#D97706" style={{ marginRight: 5 }} />
      <Text style={styles.cachedText}>Showing cached data</Text>
      {onRefresh && (
        <Ionicons name="refresh" size={12} color="#D97706" style={{ marginLeft: 6 }} />
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  wrap: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48, paddingHorizontal: 24, gap: 8 },
  compact: { paddingVertical: 20 },
  iconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  title: { fontSize: 16, fontFamily: 'Urbanist-Bold', textAlign: 'center' },
  message: { fontSize: 13, fontFamily: 'Urbanist-Medium', textAlign: 'center', lineHeight: 19, maxWidth: 320 },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 12,
  },
  button: {
    minHeight: 44,
    minWidth: 120,
    paddingHorizontal: 20,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontSize: 14, fontFamily: 'Urbanist-Bold' },
  loadingWrap: { padding: 16, gap: 12 },
  listRow: { flexDirection: 'row', alignItems: 'center', padding: 14, borderRadius: 14 },
  cardRow: { padding: 16, borderRadius: 16 },
  inline: { flexDirection: 'row', gap: 8, marginTop: 14 },
  suggestionsContainer: {
    alignItems: 'center',
    marginTop: 8,
    marginBottom: 4,
    width: '100%',
  },
  suggestionsLabel: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
    marginBottom: 6,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
  },
  chipText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
  cachedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 20,
    borderWidth: 1,
    marginVertical: 6,
  },
  cachedText: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    color: '#D97706',
  },
});
