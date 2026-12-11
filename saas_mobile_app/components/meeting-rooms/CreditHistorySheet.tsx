import React, { useEffect, useMemo, useState } from 'react';
import { useTenantGlass, readableTone, type TenantGlass } from '@/components/tenant/tenantGlass';
import { View, Text, StyleSheet, Modal, Pressable, TouchableOpacity, FlatList, ActivityIndicator } from 'react-native';
import { ArrowDownRight, ArrowUpRight, CalendarDays, Clock, RefreshCcw, User } from 'lucide-react-native';
import { getCreditHistoryApi, CreditLogEntry } from '@/services/meetingRoomService';
import IconButton from '@/components/ui/IconButton';

interface Props {
  visible: boolean;
  propertyId: string;
  companyId?: string;
  userId?: string;
  title: string;
  onClose: () => void;
}

const isReset = (action: string) => action === 'reset' || action === 'monthly_reset';

// Web CompanyCreditHistory labels, plus the action names the credit RPCs and routes actually write.
function getActionLabel(action: string): string {
  switch (action) {
    case 'reset':
    case 'monthly_reset':
      return 'Monthly Reset';
    case 'assigned':
      return 'Admin Adjustment';
    case 'spent':
    case 'deducted':
      return 'Room Booking';
    case 'refunded':
      return 'Booking Refund';
    case 'refilled':
    case 'manual_refill':
      return 'Credit Refill';
    case 'request_approved':
      return 'Refill Approved';
    default:
      return action;
  }
}

function formatWhen(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** Credit history for a company or a tenant (web CompanyCreditHistory). */
export default function CreditHistorySheet({ visible, propertyId, companyId, userId, title, onClose }: Props) {
  const g = useTenantGlass();
  const styles = useMemo(() => makeStyles(g), [g]);
  const [logs, setLogs] = useState<CreditLogEntry[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible || !propertyId) return;
    let cancelled = false;
    setIsLoading(true);
    setError('');
    getCreditHistoryApi({ propertyId, companyId, userId })
      .then((res) => {
        if (cancelled) return;
        if (res.error) setError(res.error);
        setLogs(res.logs ?? []);
      })
      .finally(() => {
        if (!cancelled) setIsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, propertyId, companyId, userId]);

  const renderItem = ({ item }: { item: CreditLogEntry }) => {
    const changed = Number(item.hours_changed);
    const reset = isReset(item.action);
    const tint = reset ? '#3B82F6' : changed > 0 ? '#10B981' : '#F43F5E';
    const Icon = reset ? RefreshCcw : changed > 0 ? ArrowUpRight : ArrowDownRight;
    return (
      <View style={styles.row}>
        <View style={styles.rowTop}>
          <View style={styles.rowLeft}>
            <View style={[styles.iconBox, { backgroundColor: `${tint}22` }]}>
              <Icon size={16} color={tint} />
            </View>
            <View style={{ flexShrink: 1 }}>
              <Text style={styles.actionLabel}>{getActionLabel(item.action)}</Text>
              <Text style={styles.metaText}>{formatWhen(item.created_at)}</Text>
            </View>
          </View>
          <View style={{ alignItems: 'flex-end' }}>
            <Text style={[styles.changeText, { color: readableTone(changed > 0 ? '#10B981' : '#F43F5E', g.isDark) }]}>
              {changed > 0 ? '+' : ''}
              {changed}h
            </Text>
            <Text style={styles.metaText}>Balance: {Number(item.hours_after)}h</Text>
          </View>
        </View>
        {item.notes ? <Text style={styles.notes}>"{item.notes}"</Text> : null}
        <View style={styles.byRow}>
          <User size={11} color={g.pick('#94A3B8', '#64748B')} />
          <Text style={styles.byText}>Performed by: {item.performed_by_user?.full_name || 'System Auto'}</Text>
        </View>
      </View>
    );
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={styles.overlay} onPress={onClose}>
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.header}>
            <View style={styles.headerIcon}>
              <Clock size={20} color={g.pick('#94A3B8', '#64748B')} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={styles.title}>Credit History</Text>
              <Text style={styles.subtitle} numberOfLines={1}>
                {title}
              </Text>
            </View>
            <IconButton accessibilityLabel="Close" onPress={onClose} size={18} color={g.pick('#94A3B8', '#64748B')} style={styles.closeBtn} />
          </View>

          {isLoading ? (
            <View style={styles.center}>
              <ActivityIndicator color="#708F96" />
              <Text style={styles.metaText}>Loading history...</Text>
            </View>
          ) : error ? (
            <View style={styles.center}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : (
            <FlatList
              data={logs}
              keyExtractor={(item) => item.id}
              renderItem={renderItem}
              contentContainerStyle={{ padding: 16, gap: 10 }}
              ListEmptyComponent={
                <View style={styles.center}>
                  <CalendarDays size={40} color={g.ink(0.2)} />
                  <Text style={styles.emptyTitle}>No history found</Text>
                  <Text style={styles.metaText}>Actions will appear here</Text>
                </View>
              }
            />
          )}
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const makeStyles = (g: TenantGlass) => StyleSheet.create({
  overlay: { flex: 1, backgroundColor: g.overlay(0.65), justifyContent: 'center', padding: 16 },
  sheet: { backgroundColor: g.pick('#1E293B', '#FFFFFF'), borderRadius: 24, maxHeight: '80%', overflow: 'hidden', borderWidth: 1, borderColor: g.line(0.1) },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 16, borderBottomWidth: 1, borderBottomColor: g.line(0.1) },
  headerIcon: { width: 40, height: 40, borderRadius: 12, backgroundColor: g.pick('rgba(255,255,255,0.06)', 'rgba(15,23,42,0.05)'), alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 18, fontFamily: 'Poppins-SemiBold', color: g.ink() },
  subtitle: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: g.pick('#94A3B8', '#475569'), textTransform: 'uppercase', letterSpacing: 1 },
  closeBtn: { padding: 8, borderRadius: 12, backgroundColor: g.pick('rgba(255,255,255,0.06)', 'rgba(15,23,42,0.05)') },
  center: { alignItems: 'center', justifyContent: 'center', paddingVertical: 48, gap: 8 },
  row: { backgroundColor: g.recess(0.2), borderRadius: 16, padding: 14, borderWidth: 1, borderColor: g.line(0.06) },
  rowTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  rowLeft: { flexDirection: 'row', alignItems: 'center', gap: 10, flexShrink: 1 },
  iconBox: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  actionLabel: { fontSize: 13, fontFamily: 'Urbanist-Bold', color: g.ink(), textTransform: 'uppercase' },
  metaText: { fontSize: 11, fontFamily: 'Urbanist-Medium', color: g.pick('#94A3B8', '#475569') },
  changeText: { fontSize: 14, fontFamily: 'Poppins-SemiBold' },
  notes: { marginTop: 10, fontSize: 12, fontFamily: 'Urbanist-Medium', fontStyle: 'italic', color: g.ink(0.75), backgroundColor: g.pick('rgba(255,255,255,0.04)', 'rgba(15,23,42,0.04)'), padding: 10, borderRadius: 12 },
  byRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10 },
  byText: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: g.pick('#94A3B8', '#475569'), textTransform: 'uppercase', letterSpacing: 0.5 },
  emptyTitle: { fontSize: 15, fontFamily: 'Poppins-SemiBold', color: g.ink() },
  errorText: { fontSize: 13, fontFamily: 'Urbanist-SemiBold', color: g.pick('#F87171', '#B91C1C'), textAlign: 'center', paddingHorizontal: 16 },
});
