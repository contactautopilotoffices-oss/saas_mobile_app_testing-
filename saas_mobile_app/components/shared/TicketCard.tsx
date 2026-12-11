// @ts-nocheck
import React, { useState, useEffect, useMemo, memo } from 'react';
import { useSharedTicker } from '@/hooks/useSharedTicker';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ViewStyle,
  Share,
  Platform,
} from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import * as FileSystem from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Ionicons } from '@expo/vector-icons';
import SafeBlurView from '@/components/ui/SafeBlurView';
import { useTheme } from '@/context';
import { getPriorityConfig, getStatusConfig } from '@/utils/StatusColors';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
import { resolveStorageUrl } from '@/lib/storageUrl';
export interface TicketCardProps {
  id: string;
  title: string;
  priority: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  status: 'ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'OPEN' | 'PENDING_VALIDATION';
  ticketNumber: string;
  createdAt: string;
  resolvedAt?: string | null;
  assignedTo?: string;
  assigneePhotoUrl?: string | null;
  photoUrl?: string;
  propertyName?: string;
  materialsOrdered?: boolean;
  escalationChain?: { name: string; avatar?: string | null }[];
  raisedByTenant?: boolean;
  /** Internal ticket (web #203 badge: lock icon + "Internal"). */
  isInternal?: boolean;
  onClick: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onShare?: () => void;
  onValidate?: () => void;
  onReject?: () => void;
  style?: ViewStyle;
  compact?: boolean;
  /** Shared ticker value from parent (incrementing counter). When provided, the card
   *  reads this value instead of running its own setInterval — eliminating N concurrent
   *  timers when N cards are rendered. */
  tick?: number;
  glass?: boolean;
  blurIntensity?: number;
  blurContent?: boolean;
  raisedByName?: string;
}

const TicketCard = memo(function TicketCard({
  id, title, priority, status, ticketNumber, createdAt, resolvedAt,
  assignedTo, assigneePhotoUrl, photoUrl, propertyName,
  materialsOrdered, escalationChain, raisedByTenant, isInternal,
  onClick, onEdit, onDelete, onShare, onValidate, onReject, style, compact,
  tick, glass, blurIntensity = 40, blurContent = false, raisedByName,
}: TicketCardProps) {
  const tp = useThemedPalette();
  const dateObj = useMemo(() => new Date(createdAt), [createdAt]);
  const resolvedObj = useMemo(() => resolvedAt ? new Date(resolvedAt) : null, [resolvedAt]);
  const dateStr = dateObj.toLocaleDateString('en-US', { day: '2-digit', month: 'short', year: 'numeric' });
  const timeStr = dateObj.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });

  const handleShare = async () => {
    if (onShare) { onShare(); return; }

    // Construct a comprehensive message
    const messageText = `🎫 Ticket: ${title}\n📋 ${ticketNumber}\n⏰ ${dateStr} ${timeStr}\n📊 Priority: ${priority} | Status: ${status.replace(/_/g, ' ')}${assignedTo ? `\n👤 Assigned: ${assignedTo}` : ''}`;

    try {
      if (photoUrl && (await Sharing.isAvailableAsync())) {
        // Download the image to share it as a file
        const fileUri = `${(FileSystem as any).cacheDirectory}share_${id.slice(0, 8)}.jpg`;
        const downloadResult = await (FileSystem as any).downloadAsync(resolveStorageUrl(photoUrl), fileUri);

        // Use Sharing.shareAsync for files (Expo Go compatible)
        await Sharing.shareAsync(downloadResult.uri, {
          dialogTitle: `Share Ticket ${ticketNumber}`,
          UTI: 'public.jpeg', // iOS specific hint
          mimeType: 'image/jpeg',
        });
      } else {
        // Fallback to standard text share
        await Share.share({
          message: messageText,
          title: `Ticket ${ticketNumber}`,
        });
      }
    } catch (error) {
      console.log('Share failed or cancelled', error);
    }
  };

  const isClosed = ['COMPLETED', 'CLOSED', 'RESOLVED'].includes(status?.toUpperCase() || '');
  const isCritical = priority?.toUpperCase() === 'CRITICAL' && !isClosed;

  // Fallback ticker for callers that do not pass `tick`. This used to be a
  // per-instance setInterval, so a screen rendering N cards ran N timers. The
  // shared ticker is a single app-wide interval that also stops while the app is
  // backgrounded, and subscribing is skipped entirely for a closed ticket.
  const internalTick = useSharedTicker(!isClosed && tick === undefined);

  // Elapsed time: reads from parent's shared tick if provided, otherwise uses internal tick.
  const elapsedSec = useMemo(
    () => {
      const end = (isClosed && resolvedObj) ? resolvedObj.getTime() : Date.now();
      return Math.max(0, Math.floor((end - dateObj.getTime()) / 1000));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tick ?? internalTick, dateObj, isClosed, resolvedObj]
  );

  const formatElapsed = (sec: number) => {
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    if (d > 0) return `${d}d ${h}h ${m}m`;
    if (h > 0) return `${h}h ${m}m ${s}s`;
    if (m > 0) return `${m}m ${s}s`;
    return `${s}s`;
  };

  const timerColor = isClosed ? '#94A3B8'
    : elapsedSec < 3600 ? '#10B981'
    : elapsedSec < 86400 ? '#F59E0B'
    : elapsedSec < 86400 * 3 ? '#F97316'
    : '#F43F5E';

  const { isDark, colors } = useTheme();
  const pStyle = getPriorityConfig(priority);
  // Map UPPER_CASE to lowercase for shared config
  const statusKey = status?.toLowerCase().replace(/_/g, '_') ?? 'open';
  const sStyle = getStatusConfig(statusKey);

  return (
    <TouchableOpacity
      style={[
        styles.card,
        {
          backgroundColor: glass 
            ? (isDark ? 'rgba(18, 18, 18, 0.55)' : 'rgba(255, 255, 255, 0.75)')
            : (isDark ? '#121212' : '#FFFFFF'),
          borderColor: glass
            ? (isDark ? 'rgba(255, 255, 255, 0.15)' : 'rgba(0, 0, 0, 0.05)')
            : (isDark ? 'rgba(255, 255, 255, 0.1)' : '#E2E8F0'),
          padding: compact ? 12 : 16, 
          gap: compact ? 8 : 12,
          borderWidth: 1.5,
        },
        isCritical && { borderWidth: 2, borderColor: '#EF4444' },
        raisedByTenant && !isCritical && { borderWidth: 2, borderColor: '#F59E0B' },
        style,
      ]}
      onPress={onClick}
      activeOpacity={0.7}
    >
      {glass && Platform.OS === 'ios' && (
        <SafeBlurView
          intensity={blurIntensity}
          tint={isDark ? 'dark' : 'light'}
          style={StyleSheet.absoluteFill}
        />
      )}
      {/* Header */}
      <View style={[styles.headerRow, { gap: compact ? 8 : 12 }]}>
        {photoUrl && (
          <ExpoImage source={{ uri: resolveStorageUrl(photoUrl) }} style={[styles.thumbnail, { backgroundColor: 'rgba(148,163,184,0.15)' }, compact && { width: 44, height: 44 }]} contentFit="cover" cachePolicy="memory-disk" transition={150} />
        )}
        <Text style={[styles.title, { fontFamily: 'Urbanist-Bold', color: colors.textPrimary }, compact && { fontSize: 14, lineHeight: 18 }]} numberOfLines={compact ? 1 : 2}>{title}</Text>
        <View style={styles.topActions}>
          {onEdit && (
            <TouchableOpacity 
              style={[
                styles.topIconBtn, 
                { backgroundColor: isDark ? 'rgba(112, 143, 150, 0.20)' : 'rgba(112, 143, 150, 0.12)' }, 
                compact && { width: 28, height: 28 }
              ]} 
              onPress={onEdit} 
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
            >
              <Ionicons name="create-outline" size={compact ? 14 : 16} color={colors.primary || '#708F96'} />
            </TouchableOpacity>
          )}
          <TouchableOpacity 
            style={[
              styles.topIconBtn, 
              { backgroundColor: isDark ? 'rgba(112, 143, 150, 0.20)' : 'rgba(112, 143, 150, 0.12)' }, 
              compact && { width: 28, height: 28 }
            ]} 
            onPress={handleShare} 
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Ionicons name="share-outline" size={compact ? 14 : 16} color={colors.primary || '#708F96'} />
          </TouchableOpacity>
        </View>
      </View>

      {/* Timing Pill */}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: isClosed ? (isDark ? 'rgba(148,163,184,0.15)' : '#F1F5F9') : 'rgba(245, 158, 11, 0.12)', alignSelf: 'flex-start', marginTop: 4 }}>
        <Ionicons name="timer-outline" size={12} color={isClosed ? '#94A3B8' : '#F59E0B'} />
        <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 12, color: isClosed ? '#94A3B8' : '#F59E0B' }}>
          {formatElapsed(elapsedSec)}
        </Text>
      </View>

      {/* Badges */}
      <View style={styles.badgeRow}>
        <View style={[styles.badge, { backgroundColor: pStyle.bg, borderColor: pStyle.bg }]}>
          <Text style={[styles.badgeText, { color: pStyle.text }]}>{priority}</Text>
        </View>
        <View style={[styles.badge, { backgroundColor: sStyle.bg, borderColor: sStyle.bg }]}>
          <Text style={[styles.badgeText, { color: sStyle.text }]}>{status.replace(/_/g, ' ')}</Text>
        </View>
        {isInternal && (
          <View style={[styles.badge, { backgroundColor: '#1D4E56', borderColor: '#1D4E56' }]}>
            <Ionicons name="lock-closed" size={10} color="#FFFFFF" />
            <Text style={[styles.badgeText, { color: '#FFFFFF' }]}>Internal</Text>
          </View>
        )}
        {materialsOrdered && (
          <View style={[styles.badge, { backgroundColor: 'rgba(59,130,246,0.1)', borderColor: 'rgba(59,130,246,0.3)' }]}>
            <Ionicons name="cube-outline" size={10} color="#3B82F6" />
            <Text style={[styles.badgeText, { color: '#3B82F6' }]}>Materials</Text>
          </View>
        )}
        {propertyName && (
          <View style={[styles.badge, { backgroundColor: isDark ? 'rgba(112,143,150,0.15)' : 'rgba(112,143,150,0.08)', borderColor: 'rgba(112,143,150,0.25)' }]}>
            <Ionicons name="business-outline" size={10} color={colors.primary || '#708F96'} />
            <Text style={[styles.badgeText, { color: colors.primary || '#708F96' }]}>{propertyName}</Text>
          </View>
        )}
      </View>

      {/* Raised By */}
      {raisedByName && (
        <View style={[styles.assigneeRow, { gap: compact ? 4 : 6, marginBottom: compact ? 2 : 4 }]}>
          <Text style={[styles.assigneeLabel, { color: colors.textSecondary }, compact && { fontSize: 11 }]}>Raised By:</Text>
          <Text style={[styles.assigneeName, { fontFamily: 'Urbanist-Bold', color: colors.textPrimary }, compact && { fontSize: 12 }]} numberOfLines={1}>{raisedByName}</Text>
        </View>
      )}

      {/* Assignee */}
      {assignedTo && status !== 'OPEN' && (
        <View style={[styles.assigneeRow, { gap: compact ? 4 : 6 }]}>
          <Text style={[styles.assigneeLabel, { color: colors.textSecondary }, compact && { fontSize: 11 }]}>Serving:</Text>
          {assigneePhotoUrl ? (
            <ExpoImage source={{ uri: assigneePhotoUrl }} style={[styles.assigneeAvatar, { backgroundColor: 'rgba(148,163,184,0.15)' }, compact && { width: 18, height: 18 }]} contentFit="cover" cachePolicy="memory-disk" transition={150} />
          ) : (
            <View style={[styles.assigneeInitials, { backgroundColor: colors.background, borderColor: colors.border }, compact && { width: 18, height: 18 }]}>
              <Text style={[styles.initialsText, { color: colors.primary }, compact && { fontSize: 10 }]}>
                {assignedTo.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
              </Text>
            </View>
          )}
          <Text style={[styles.assigneeName, { color: colors.textPrimary }, compact && { fontSize: 12 }]} numberOfLines={1}>{assignedTo}</Text>
        </View>
      )}

      {/* Escalation chain */}
      {escalationChain && escalationChain.length > 0 && (
        <View style={[styles.escalationRow, { gap: compact ? 3 : 4 }]}>
          <Text style={[styles.escalatedLabel, compact && { fontSize: 10, marginRight: 2 }]}>Escalated</Text>
          {escalationChain.slice(0, compact ? 4 : 6).map((person, i) => {
            const initials = person.name.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase();
            const isLast = i === Math.min(escalationChain.length, compact ? 4 : 6) - 1;
            return (
              <React.Fragment key={i}>
                <View style={[styles.escalationCircle, { width: compact ? 20 : 24, height: compact ? 20 : 24 }, isLast ? { borderColor: '#FCA5A5' } : { borderColor: colors.border, backgroundColor: colors.background }]}>
                  {person.avatar ? (
                    <ExpoImage source={{ uri: person.avatar }} style={{ width: compact ? 20 : 24, height: compact ? 20 : 24, borderRadius: compact ? 10 : 12, backgroundColor: 'rgba(148,163,184,0.15)' }} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                  ) : (
                    <Text style={[styles.escalationInitials, { fontSize: compact ? 7 : 8 }, isLast && { color: '#EF4444' }]}>{initials}</Text>
                  )}
                </View>
                {!isLast && <Ionicons name="chevron-forward" size={compact ? 8 : 10} color={tp.accent('#FCA5A5')} />}
              </React.Fragment>
            );
          })}
        </View>
      )}

      {/* Footer */}
      <View style={[styles.footer, { borderTopColor: colors.border, paddingTop: compact ? 8 : 10 }]}>
        <View style={styles.footerLeft}>
          <Text style={[styles.metaText, { fontFamily: 'Urbanist-Bold', color: colors.textSecondary }, compact && { fontSize: 10, marginBottom: 0 }]}>{ticketNumber} • {dateStr}</Text>
        </View>
        <TouchableOpacity style={[styles.viewBtn, compact && { paddingHorizontal: 10, paddingVertical: 5 }]} onPress={onClick}>
          <Text style={[styles.viewBtnText, compact && { fontSize: 10 }]}>View</Text>
        </TouchableOpacity>
      </View>

      {/* Validation actions */}
      {status === 'PENDING_VALIDATION' && (onValidate || onReject) && (
        <View style={[styles.validationRow, { borderTopColor: colors.border }]}>
          {onValidate && (
            <TouchableOpacity style={styles.validateBtn} onPress={onValidate}>
              <Ionicons name="checkmark-circle-outline" size={14} color="#FFF" />
              <Text style={styles.validateBtnText}>Looks Good</Text>
            </TouchableOpacity>
          )}
          {onReject && (
            <TouchableOpacity style={styles.rejectBtn} onPress={onReject}>
              <Ionicons name="close-circle-outline" size={14} color="#EF4444" />
              <Text style={styles.rejectBtnText}>Not Resolved</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
      <View 
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill, 
          { borderRadius: 16, overflow: 'hidden', opacity: blurContent ? 1 : 0 }
        ]}
      >
        {Platform.OS === 'ios' ? (
          <SafeBlurView intensity={100} tint={isDark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
        ) : (
          <View style={[StyleSheet.absoluteFill, { backgroundColor: isDark ? 'rgba(15, 23, 42, 0.85)' : 'rgba(255, 255, 255, 0.85)' }]} />
        )}
      </View>
    </TouchableOpacity>
  );
});

export default TicketCard;

const styles = StyleSheet.create({
  card: {
    borderRadius: 16, 
    borderWidth: 1,
    shadowColor: '#94A3B8', 
    shadowOffset: { width: 0, height: 2 }, 
    shadowOpacity: 0.12, 
    shadowRadius: 8, 
    elevation: 3,
  },
  headerRow: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  thumbnail: { width: 56, height: 56, borderRadius: 12 },
  title: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 15, lineHeight: 20 },
  topActions: { flexDirection: 'row', gap: 6, marginLeft: 4 },
  topIconBtn: { width: 30, height: 30, borderRadius: 8, justifyContent: 'center', alignItems: 'center' },
  badgeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1 },
  badgeText: { fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase' },
  assigneeRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  assigneeLabel: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  assigneeAvatar: { width: 20, height: 20, borderRadius: 10, borderWidth: 1 },
  assigneeInitials: { width: 20, height: 20, borderRadius: 10, justifyContent: 'center', alignItems: 'center', borderWidth: 1 },
  initialsText: { fontFamily: 'Urbanist-Bold', fontSize: 10 },
  assigneeName: { fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  escalationRow: { flexDirection: 'row', alignItems: 'center', gap: 4, flexWrap: 'wrap' },
  escalatedLabel: { fontFamily: 'Urbanist-SemiBold', fontSize: 10, color: '#EF4444', textTransform: 'uppercase', letterSpacing: 0.5, marginRight: 4 },
  escalationCircle: { width: 24, height: 24, borderRadius: 12, borderWidth: 1, justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  escalationInitials: { fontFamily: 'Urbanist-Bold', fontSize: 10 },
  footer: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, borderTopWidth: 1 },
  footerLeft: { flex: 1 },
  metaText: { fontFamily: 'Urbanist-Regular', fontSize: 10, marginBottom: 1 },
  timerRow: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  timerText: { fontFamily: 'Urbanist-Bold', fontSize: 10 },
  viewBtn: { paddingHorizontal: 14, paddingVertical: 7, backgroundColor: '#4F6E75', borderRadius: 10 },
  viewBtnText: { fontFamily: 'Urbanist-Bold', fontSize: 12, color: '#FFF' },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginLeft: 8 },
  iconBtn: { width: 34, height: 34, borderRadius: 10, backgroundColor: 'rgba(100,116,139,0.08)', justifyContent: 'center', alignItems: 'center' },
  validationRow: { flexDirection: 'row', gap: 8, paddingTop: 12, borderTopWidth: 1 },
  validateBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, backgroundColor: '#10B981', borderRadius: 12 },
  validateBtnText: { fontFamily: 'Urbanist-Bold', fontSize: 12, color: '#FFF' },
  rejectBtn: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, backgroundColor: 'rgba(239,68,68,0.06)', borderRadius: 12, borderWidth: 1, borderColor: 'rgba(239,68,68,0.2)' },
  rejectBtnText: { fontFamily: 'Urbanist-Bold', fontSize: 12, color: '#EF4444' },
});
