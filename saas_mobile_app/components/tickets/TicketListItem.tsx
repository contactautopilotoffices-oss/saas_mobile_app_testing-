import React from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
} from 'react-native';
import { Image } from 'expo-image';
import { useTheme } from '@/context';
import { Ionicons } from '@expo/vector-icons';
import StatusBadge from './StatusBadge';
import { useSharedTicker } from '@/hooks/useSharedTicker';
import SafeBlurView from '@/components/ui/SafeBlurView';
import { isTicketSlaBreached } from '@/services/ticketService';
import TicketEscalationBadge from '@/components/escalation/TicketEscalationBadge';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
import { resolveStorageUrl } from '@/lib/storageUrl';
interface TicketListItemProps {
  id: string;
  title: string;
  status: string;
  priority: string;
  ticketNumber: string;
  createdAt: string;
  assignedTo?: string;
  assigneePhotoUrl?: string | null;
  photoUrl?: string;
  resolvedAt?: string | null;
  escalationChain?: { name: string; avatar?: string | null }[];
  hasMaterial?: boolean;
  materialCount?: number;
  /** Creator's name, shown as "Raised by" (web TicketCard). */
  raisedBy?: string | null;
  raisedByPhotoUrl?: string | null;
  slaDeadline?: string | null;
  slaBreached?: boolean | null;
  /** Creator is a tenant / super tenant of the ticket's property: amber border + CLIENT badge. */
  raisedByTenant?: boolean;
  /** Internal ticket (web #203): lock icon + INTERNAL badge. Tenants never receive these rows. */
  isInternal?: boolean;
  /** Shown when the list spans all properties. */
  propertyName?: string | null;
  onPress: () => void;
  /** When set, the card gets an overflow button and long-press opens the same actions. */
  onMorePress?: () => void;
}

const PRIORITY_CONFIG: Record<string, { bg: string; text: string; dot: string }> = {
  critical: { bg: 'rgba(244,63,94,0.12)', text: '#F43F5E', dot: '#F43F5E' },
  high:     { bg: 'rgba(249,115,22,0.12)', text: '#F97316', dot: '#F97316' },
  medium:   { bg: 'rgba(245,158,11,0.12)', text: '#F59E0B', dot: '#F59E0B' },
  low:      { bg: 'rgba(148,163,184,0.12)', text: '#94A3B8', dot: '#94A3B8' },
};

/** Compact "time left" for a future SLA deadline, e.g. "3h 20m", "2d 4h". */
function formatTimeLeft(deadlineMs: number, now: number): string {
  const sec = Math.max(0, Math.floor((deadlineMs - now) / 1000));
  const d = Math.floor(sec / 86400);
  const h = Math.floor((sec % 86400) / 3600);
  const m = Math.floor((sec % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function initialsOf(name: string): string {
  return name.split(' ').map((n) => n[0]).join('').slice(0, 2).toUpperCase();
}

function formatTimeAgo(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diffMs = now - then;
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHr  = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHr  / 24);
  if (diffDay > 0)  return `${diffDay}d ago`;
  if (diffHr  > 0)  return `${diffHr}h ago`;
  if (diffMin > 0)  return `${diffMin}m ago`;
  return 'Just now';
}

function TicketListItem({
  id, title, status, priority, ticketNumber,
  createdAt, resolvedAt, assignedTo, assigneePhotoUrl, photoUrl,
  escalationChain, hasMaterial, materialCount, raisedBy, raisedByPhotoUrl,
  slaDeadline, slaBreached, raisedByTenant, isInternal, propertyName, onPress, onMorePress,
}: TicketListItemProps) {
  const tp = useThemedPalette();
  const styles = useStyles();
  const isClosed = ['resolved', 'closed', 'completed'].includes(status?.toLowerCase() || '');
  const { isDark } = useTheme();
  // Card palette follows the in-app theme (was always dark).
  const t = isDark
    ? { card: 'rgba(15,23,42,0.65)', border: 'rgba(255,255,255,0.1)', title: '#FFFFFF', muted: '#94A3B8', label: 'rgba(255,255,255,0.45)', name: 'rgba(255,255,255,0.65)', divider: 'rgba(255,255,255,0.06)', chevron: 'rgba(255,255,255,0.4)', shadow: 0.2 }
    : { card: '#FFFFFF', border: 'rgba(15,23,42,0.08)', title: '#0F172A', muted: '#64748B', label: '#64748B', name: '#334155', divider: 'rgba(15,23,42,0.06)', chevron: 'rgba(15,23,42,0.35)', shadow: 0.08 };

  const dateObj = React.useMemo(() => new Date(createdAt), [createdAt]);
  const resolvedObj = React.useMemo(() => resolvedAt ? new Date(resolvedAt) : null, [resolvedAt]);

  // One shared interval for the whole app instead of one per row, and no
  // subscription at all for a closed ticket (its elapsed time is fixed). Each row
  // previously ran its own 1s timer firing TWO state updates, so a screen of 20
  // rows meant 40 re-renders every second, permanently.
  const tick = useSharedTicker(!isClosed);

  const timeAgo = React.useMemo(
    () => formatTimeAgo(createdAt),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [createdAt, tick]
  );

  const elapsedSec = React.useMemo(
    () => {
      const end = (isClosed && resolvedObj) ? resolvedObj.getTime() : Date.now();
      return Math.max(0, Math.floor((end - dateObj.getTime()) / 1000));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [tick, dateObj, isClosed, resolvedObj]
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

  const pCfg = PRIORITY_CONFIG[priority?.toLowerCase()] ?? PRIORITY_CONFIG.low;

  // Live SLA state, same rule as web's SLABadge; re-evaluated on the shared tick.
  const isPendingValidation = status?.toLowerCase() === 'pending_validation';
  const slaState = React.useMemo(
    () => {
      if (!slaDeadline && !slaBreached) return null;
      const now = Date.now();
      if (isTicketSlaBreached(status, slaDeadline, slaBreached, now)) {
        return { breached: true, label: 'LATE / BREACHED' };
      }
      const deadlineMs = slaDeadline ? new Date(slaDeadline).getTime() : NaN;
      const showLeft = !isClosed && !isPendingValidation && Number.isFinite(deadlineMs) && deadlineMs > now;
      return { breached: false, label: showLeft ? `WITHIN SLA · ${formatTimeLeft(deadlineMs, now)}` : 'WITHIN SLA' };
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [status, slaDeadline, slaBreached, isClosed, isPendingValidation, tick]
  );

  const isCritical = priority?.toLowerCase() === 'critical' && !isClosed;

  return (
    <TouchableOpacity
      style={[styles.cardWrapper, { shadowOpacity: t.shadow }]}
      onPress={onPress}
      onLongPress={onMorePress}
      delayLongPress={350}
      activeOpacity={0.7}
    >
      <View
        style={[
          styles.card,
          { backgroundColor: t.card, borderColor: t.border },
          // As on web: critical wins, otherwise a client-raised ticket gets the amber border
          isCritical ? styles.criticalCard : raisedByTenant ? styles.clientCard : null,
        ]}
      >
        {/* Left accent bar for priority */}
        <View style={[styles.priorityBar, { backgroundColor: pCfg.dot }]} />

        <View style={styles.content}>
          {/* Top row: ticket number + time */}
          <View style={styles.topRow}>
            <Text style={[styles.ticketNumber, { color: t.muted }]}>{ticketNumber}</Text>
            <View style={styles.topRowRight}>
              <Text style={[styles.timeAgo, { color: t.muted }]}>{timeAgo}</Text>
              {onMorePress && (
                <TouchableOpacity
                  onPress={onMorePress}
                  hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                  style={styles.moreBtn}
                  accessibilityRole="button"
                  accessibilityLabel="Request actions"
                >
                  <Ionicons name="ellipsis-horizontal" size={16} color={tp.accent('#94A3B8')} />
                </TouchableOpacity>
              )}
            </View>
          </View>

          {/* Title */}
          <Text style={[styles.title, { color: t.title }]} numberOfLines={2}>{title}</Text>

          {/* Badges row */}
          <View style={styles.badgesRow}>
            <StatusBadge status={status} size="sm" />
            {slaState && (
              <View style={[styles.slaBadge, slaState.breached ? styles.slaBadgeBreached : styles.slaBadgeOk]}>
                <Ionicons
                  name={slaState.breached ? 'alert-circle' : 'shield-checkmark-outline'}
                  size={10}
                  color={slaState.breached ? '#F87171' : '#34D399'}
                />
                <Text style={[styles.slaText, { color: slaState.breached ? '#F87171' : '#34D399' }]}>
                  {slaState.label}
                </Text>
              </View>
            )}
            {raisedByTenant && (
              <View style={styles.clientBadge}>
                <Ionicons name="person-outline" size={10} color="#F59E0B" />
                <Text style={styles.clientText}>CLIENT</Text>
              </View>
            )}
            {isInternal && (
              <View style={styles.internalBadge}>
                <Ionicons name="lock-closed" size={10} color="#FFFFFF" />
                <Text style={styles.internalText}>INTERNAL</Text>
              </View>
            )}
            <TicketEscalationBadge ticketId={id} variant="list" />
            {!!propertyName && (
              <View style={styles.propertyBadge}>
                <Ionicons name="business-outline" size={10} color={tp.accent('#A5B4FC')} />
                <Text style={styles.propertyText} numberOfLines={1}>{propertyName}</Text>
              </View>
            )}
            <View style={[styles.priorityBadge, { backgroundColor: pCfg.bg }]}>
              <View style={[styles.priorityDot, { backgroundColor: pCfg.dot }]} />
              <Text style={[styles.priorityText, { color: pCfg.text }]}>
                {priority?.toUpperCase()}
              </Text>
            </View>
            {hasMaterial && (
              <View style={styles.materialBadge}>
                <Ionicons name="cube-outline" size={10} color="#FFF" />
                <Text style={styles.materialText}>
                  MATERIAL {materialCount && materialCount > 1 ? `(${materialCount})` : ''}
                </Text>
              </View>
            )}
            {escalationChain && escalationChain.length > 0 && (
              <View style={styles.escalatedBadge}>
                <Ionicons name="arrow-up" size={10} color="#FFF" />
                <Text style={styles.escalatedText}>ESCALATED</Text>
              </View>
            )}
          </View>

          {/* Raised by (web TicketCard) */}
          {!!raisedBy && (
            <View style={styles.assigneeRow}>
              <Text style={[styles.rowLabel, { color: t.label }]}>Raised by</Text>
              {raisedByPhotoUrl ? (
                <Image source={{ uri: raisedByPhotoUrl }} style={styles.assigneeAvatar} cachePolicy="memory-disk" transition={150} />
              ) : (
                <View style={[styles.assigneeInitials, styles.raisedByInitials]}>
                  <Text style={[styles.assigneeInitialsText, { color: tp.accent('#A5B4FC') }]}>{initialsOf(raisedBy)}</Text>
                </View>
              )}
              <Text style={[styles.assigneeName, { flexShrink: 1, color: t.name }]} numberOfLines={1}>{raisedBy}</Text>
            </View>
          )}

          {/* Assignee row */}
          {assignedTo && (
            <View style={styles.assigneeRow}>
              {assigneePhotoUrl ? (
                <Image source={{ uri: assigneePhotoUrl }} style={styles.assigneeAvatar} cachePolicy="memory-disk" transition={150} />
              ) : (
                <View style={styles.assigneeInitials}>
                  <Text style={styles.assigneeInitialsText}>
                    {assignedTo.split(' ').map(n => n[0]).join('').slice(0, 2).toUpperCase()}
                  </Text>
                </View>
              )}
              <Text style={[styles.assigneeName, { color: t.name }]} numberOfLines={1}>{assignedTo}</Text>
            </View>
          )}

          {/* Escalation chain */}
          {escalationChain && escalationChain.length > 0 && (
            <View style={[styles.escalationWrap, { borderTopColor: t.divider }]}>
              <Text style={styles.escalatedLabel}>Escalated to:</Text>
              <ScrollView 
                horizontal 
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.escalationScroll} showsVerticalScrollIndicator={false}>
                {escalationChain.map((person, i) => {
                  const initials = person.name.split(' ').map((n: string) => n[0]).join('').slice(0, 2).toUpperCase();
                  const isLast = i === escalationChain.length - 1;
                  return (
                    <React.Fragment key={i}>
                      <View style={[styles.escAvatar, { borderColor: isLast ? '#FCA5A5' : '#E2E8F0' }]}>
                        {person.avatar ? (
                          <Image source={{ uri: person.avatar }} style={styles.escAvatarImg} cachePolicy="memory-disk" transition={150} />
                        ) : (
                          <View style={[styles.escInitials, { backgroundColor: isLast ? '#FEE2E2' : '#F1F5F9' }]}>
                            <Text style={[styles.escInitialsText, { color: isLast ? '#DC2626' : '#64748B' }]}>
                              {initials}
                            </Text>
                          </View>
                        )}
                      </View>
                      {!isLast && <Ionicons name="arrow-forward" size={10} color={tp.accent('#FCA5A5')} style={{ marginHorizontal: 2 }} />}
                    </React.Fragment>
                  );
                })}
              </ScrollView>
            </View>
          )}
        </View>

        {/* Right side: photo + chevron + timer pill */}
        <View style={styles.rightSide}>
          <View style={styles.rightSideTop}>
            {photoUrl && (
              <Image source={{ uri: resolveStorageUrl(photoUrl) }} style={[styles.ticketPhoto, { borderColor: t.border }]} contentFit="cover" cachePolicy="memory-disk" transition={150} />
            )}
            <Ionicons name="chevron-forward" size={16} color={t.chevron} style={{ alignSelf: 'center' }} />
          </View>
          <View style={{ flex: 1 }} />
          <View style={[styles.timerPill, isClosed ? styles.timerPillClosed : styles.timerPillOpen]}>
            <Ionicons name="timer-outline" size={12} color={isClosed ? '#94A3B8' : '#F59E0B'} />
            <Text style={[styles.timerPillText, { color: isClosed ? '#94A3B8' : '#F59E0B' }]}>
              {formatElapsed(elapsedSec)}
            </Text>
          </View>
        </View>
      </View>
    </TouchableOpacity>
  );
}

const makeStyles = (tp: ThemedPalette) => StyleSheet.create({
  cardWrapper: {
    marginHorizontal: 16,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 10,
    elevation: 3,
  },
  card: {
    backgroundColor: tp.surface('rgba(15,23,42,0.65)'),
    borderRadius: 18,
    flexDirection: 'row',
    alignItems: 'stretch',
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: tp.line(0.1),
  },
  criticalCard: {
    borderColor: '#F43F5E',
    borderWidth: 1.5,
  },
  clientCard: {
    borderColor: '#F59E0B',
    borderWidth: 1.5,
  },
  priorityBar: {
    width: 4,
  },
  content: {
    flex: 1,
    padding: 14,
    gap: 8,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  ticketNumber: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    color: tp.accent('#94A3B8'),
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  timeAgo: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 10,
    color: tp.accent('#94A3B8'),
  },
  topRowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  moreBtn: {
    paddingHorizontal: 2,
  },
  slaBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
    borderWidth: 1,
  },
  slaBadgeBreached: {
    backgroundColor: 'rgba(239,68,68,0.18)',
    borderColor: 'rgba(239,68,68,0.35)',
  },
  slaBadgeOk: {
    backgroundColor: 'rgba(16,185,129,0.15)',
    borderColor: 'rgba(16,185,129,0.25)',
  },
  slaText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    letterSpacing: 0.3,
  },
  clientBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(245,158,11,0.15)',
    borderWidth: 1,
    borderColor: 'rgba(245,158,11,0.35)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  clientText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    color: '#F59E0B',
    letterSpacing: 0.3,
  },
  internalBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#1D4E56',
    borderWidth: 1,
    borderColor: tp.isDark ? 'rgba(255,255,255,0.18)' : '#1E293B',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  internalText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    color: '#FFFFFF',
    letterSpacing: 0.3,
  },
  propertyBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    maxWidth: 160,
    backgroundColor: tp.isDark ? 'rgba(112,143,150,0.18)' : 'rgba(112,143,150,0.10)',
    borderWidth: 1,
    borderColor: 'rgba(112,143,150,0.25)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  propertyText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    color: tp.accent('#708F96'),
    flexShrink: 1,
  },
  rowLabel: {
    fontFamily: 'Urbanist-Medium', fontSize: 11,
    color: tp.ink(0.45),
  },
  raisedByInitials: {
    backgroundColor: 'rgba(112,143,150,0.15)',
  },
  title: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
    color: '#FFFFFF',
    lineHeight: 20,
  },
  badgesRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
  },
  priorityBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  priorityDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  priorityText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    letterSpacing: 0.3,
  },
  escalatedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#EF4444',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  escalatedText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    color: '#FFF',
    letterSpacing: 0.3,
  },
  materialBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: '#4F6E75',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  materialText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    color: '#FFF',
    letterSpacing: 0.3,
  },
  assigneeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  assigneeAvatar: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  assigneeInitials: {
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: 'rgba(59,130,246,0.15)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  assigneeInitialsText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    color: tp.accent('#60A5FA'),
  },
  assigneeName: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
    color: tp.ink(0.65),
  },
  escalationWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: tp.line(0.06),
  },
  escalatedLabel: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 10,
    color: tp.accent('#F87171'),
    flexShrink: 0,
  },
  escalationScroll: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingRight: 8,
  },
  escAvatar: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  escAvatarImg: {
    width: '100%',
    height: '100%',
  },
  escInitials: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  escInitialsText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
  },
  rightSide: {
    width: 90,
    paddingRight: 14,
    paddingVertical: 14,
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  rightSideTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 8,
  },
  ticketPhoto: {
    width: 44,
    height: 44,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: tp.line(0.1),
  },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    marginTop: 8,
  },
  timerPillClosed: {
    backgroundColor: 'rgba(148,163,184,0.15)',
  },
  timerPillOpen: {
    backgroundColor: 'rgba(245, 158, 11, 0.12)',
  },
  timerPillText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
  },
});
const useStyles = createThemedStyles(makeStyles);

/**
 * memo'd because the list screen holds a lot of local state (filters, modals,
 * search) and every one of those updates re-rendered every visible row.
 *
 * A custom comparator is required rather than the default shallow compare: the
 * parent builds a fresh `onPress` closure and a freshly derived
 * `escalationChain` array for each item on every render, so shallow equality
 * would always fail and memo would do nothing. `onPress` only ever navigates to
 * this row's id, so its identity is not meaningful; `escalationChain` is compared
 * by content.
 */
function escalationChainEqual(
  a: TicketListItemProps['escalationChain'],
  b: TicketListItemProps['escalationChain'],
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].name !== b[i].name || a[i].avatar !== b[i].avatar) return false;
  }
  return true;
}

export default React.memo(TicketListItem, (prev, next) =>
  prev.id === next.id &&
  prev.title === next.title &&
  prev.status === next.status &&
  prev.priority === next.priority &&
  prev.ticketNumber === next.ticketNumber &&
  prev.createdAt === next.createdAt &&
  prev.resolvedAt === next.resolvedAt &&
  prev.assignedTo === next.assignedTo &&
  prev.assigneePhotoUrl === next.assigneePhotoUrl &&
  prev.photoUrl === next.photoUrl &&
  prev.hasMaterial === next.hasMaterial &&
  prev.materialCount === next.materialCount &&
  prev.raisedBy === next.raisedBy &&
  prev.raisedByPhotoUrl === next.raisedByPhotoUrl &&
  prev.slaDeadline === next.slaDeadline &&
  prev.slaBreached === next.slaBreached &&
  prev.raisedByTenant === next.raisedByTenant &&
  prev.isInternal === next.isInternal &&
  prev.propertyName === next.propertyName &&
  // Only whether actions exist matters: the handler only ever acts on this row's id.
  !!prev.onMorePress === !!next.onMorePress &&
  escalationChainEqual(prev.escalationChain, next.escalationChain)
);
