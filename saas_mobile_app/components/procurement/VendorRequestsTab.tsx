// @ts-nocheck
/**
 * Procurement "Vendor Requests" tab — port of web ProcurementVendorTicketsTab.tsx:
 * tickets tagged by property admins as needing an external service vendor, filtered
 * Pending / Arranged / All, with "Mark Vendor Arranged" (or edit the details).
 * The requester email is sent by the DB outbox trigger, as on web.
 */
import React, { useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  FlatList,
  RefreshControl,
} from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import { LoadingState } from '@/components/ui/StateViews';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { listVendorTickets, markTicketVendorArranged, type VendorTicket } from '@/utils/api/mobileApi';
import { toneText } from './CatalogUi';

interface Props {
  propertyId?: string;
  organizationId?: string;
  /** Shows the Mark Vendor Arranged action (server re-checks). */
  canArrange: boolean;
  isDark: boolean;
}

type Filter = 'pending' | 'arranged' | 'all';

export default function VendorRequestsTab({ propertyId, organizationId, canArrange, isDark }: Props) {
  const queryClient = useQueryClient();
  const [filter, setFilter] = useState<Filter>('pending');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const textColor = isDark ? '#F1F5F9' : '#0F172A';
  const subtextColor = isDark ? '#94A3B8' : '#64748B';
  const borderColor = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)';
  // Plain surface per row (a blur per card is expensive while scrolling).
  const cardBg = isDark ? 'rgba(30,41,59,0.5)' : '#FFFFFF';

  // Rooted at the org so a "Mark arranged" invalidates both the per-property and
  // the all-properties view. propertyId undefined = all properties in scope.
  const ticketsQueryKey = ['procurement', organizationId ?? '', 'vendor-tickets', propertyId ?? 'all'];
  const {
    data: tickets = [],
    isLoading: loading,
    error: loadError,
    refetch,
  } = useServerQuery<VendorTicket[]>(
    ticketsQueryKey,
    () => listVendorTickets({ propertyId, organizationId }),
    { enabled: true }
  );
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  const pendingCount = useMemo(() => tickets.filter(t => t.vendor_procurement_status !== 'vendor_arranged').length, [tickets]);
  const visible = useMemo(
    () =>
      tickets.filter(t => {
        if (filter === 'pending') return t.vendor_procurement_status !== 'vendor_arranged';
        if (filter === 'arranged') return t.vendor_procurement_status === 'vendor_arranged';
        return true;
      }),
    [tickets, filter]
  );

  const submittingRef = useRef(false);
  const submit = async (ticket: VendorTicket) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const res = await markTicketVendorArranged(ticket.id, details.trim());
      setSelectedId(null);
      setDetails('');
      toast.success(res?.message || 'Vendor marked as arranged.');
      await queryClient.invalidateQueries({ queryKey: ['procurement', organizationId ?? '', 'vendor-tickets'] });
    } catch (err: any) {
      toast.fromError(err, 'Failed to update vendor status.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const filterBtn = (id: Filter, label: string, count?: number) => (
    <TouchableOpacity
      key={id}
      onPress={() => setFilter(id)}
      style={[styles.chip, { borderColor, backgroundColor: filter === id ? '#708F96' : 'transparent' }]}
    >
      <Text style={[styles.chipText, { color: filter === id ? '#FFF' : subtextColor }]}>
        {label}
        {count ? ` (${count})` : ''}
      </Text>
    </TouchableOpacity>
  );

  const renderItem = ({ item: t }: { item: VendorTicket }) => {
    const arranged = t.vendor_procurement_status === 'vendor_arranged';
    const isSelected = selectedId === t.id;
    return (
      <View style={[styles.card, { borderColor, backgroundColor: cardBg }]}>
        <View style={styles.rowBetween}>
          <Text style={[styles.ticketNo, { color: textColor }]}>{t.ticket_number}</Text>
          <View style={[styles.badge, { backgroundColor: arranged ? 'rgba(16,185,129,0.12)' : 'rgba(245,158,11,0.12)' }]}>
            <Text style={[styles.badgeText, { color: toneText(arranged ? '#10B981' : '#F59E0B', isDark) }]}>
              {arranged ? 'Vendor Arranged' : 'Pending'}
            </Text>
          </View>
        </View>
        <Text style={[styles.title, { color: textColor }]}>{t.title}</Text>
        <Text style={[styles.meta, { color: subtextColor }]}>
          {t.property?.name || ''}
          {t.floor_number ? ` • Floor ${t.floor_number}` : ''}
          {t.location ? ` • ${t.location}` : ''}
        </Text>
        {!!t.vendor_procurement_note && (
          <View style={[styles.noteBox, { borderColor }]}>
            <Text style={[styles.noteLabel, { color: subtextColor }]}>VENDOR REQUIREMENT</Text>
            <Text style={[styles.noteText, { color: textColor }]}>{t.vendor_procurement_note}</Text>
            <Text style={[styles.meta, { color: subtextColor, marginTop: 4 }]}>
              Tagged by {t.tagged_by_user?.full_name || t.creator?.full_name || 'Unknown'}
              {t.vendor_tagged_at ? ` • ${new Date(t.vendor_tagged_at).toLocaleString()}` : ''}
            </Text>
          </View>
        )}
        {arranged && !!t.vendor_arranged_details && (
          <View style={[styles.noteBox, { borderColor: 'rgba(16,185,129,0.3)' }]}>
            <Text style={[styles.noteLabel, { color: toneText('#10B981', isDark) }]}>ARRANGED DETAILS</Text>
            <Text style={[styles.noteText, { color: textColor }]}>{t.vendor_arranged_details}</Text>
            {!!t.vendor_arranged_at && (
              <Text style={[styles.meta, { color: subtextColor, marginTop: 4 }]}>{new Date(t.vendor_arranged_at).toLocaleString()}</Text>
            )}
          </View>
        )}

        {isSelected && (
          <View style={{ marginTop: 10 }}>
            <TextInput
              style={[styles.input, { borderColor, color: textColor, backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#F8FAFC' }]}
              placeholder="Vendor name, contact, visit date / time…"
              placeholderTextColor="#94A3B8"
              multiline
              value={details}
              onChangeText={setDetails}
            />
          </View>
        )}

        <View style={styles.actions}>
          <TouchableOpacity
            style={[styles.btn, { backgroundColor: isDark ? '#475569' : '#64748B' }]}
            onPress={() => router.push(`/property/${t.property_id || t.property?.id || propertyId}/tickets/${t.id}`)}
          >
            <Text style={styles.btnText}>View Ticket</Text>
          </TouchableOpacity>
          {canArrange &&
            (isSelected ? (
              <>
                <TouchableOpacity style={[styles.btn, { backgroundColor: '#94A3B8' }]} onPress={() => setSelectedId(null)}>
                  <Text style={styles.btnText}>Cancel</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={submitting}
                  style={[styles.btn, { backgroundColor: '#10B981', opacity: submitting ? 0.6 : 1 }]}
                  onPress={() => submit(t)}
                >
                  {submitting ? <ActivityIndicator size="small" color="#FFF" /> : <Text style={styles.btnText}>Confirm</Text>}
                </TouchableOpacity>
              </>
            ) : (
              <TouchableOpacity
                style={[styles.btn, { backgroundColor: '#1D4E56' }]}
                onPress={() => {
                  setSelectedId(t.id);
                  setDetails(arranged ? t.vendor_arranged_details || '' : '');
                }}
              >
                <Ionicons name="checkmark-circle-outline" size={14} color="#FFF" style={{ marginRight: 6 }} />
                <Text style={styles.btnText}>{arranged ? 'Edit Details' : 'Mark Vendor Arranged'}</Text>
              </TouchableOpacity>
            ))}
        </View>
      </View>
    );
  };

  return (
    <FlatList
      data={visible}
      keyExtractor={t => t.id}
      renderItem={renderItem}
      contentContainerStyle={{ padding: 20, paddingBottom: 60 }}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#708F96" />}
      ListHeaderComponent={
        <View>
          <View style={{ flexDirection: 'row', marginBottom: 12 }}>
            {filterBtn('pending', 'Pending Arrangement', pendingCount)}
            {filterBtn('arranged', 'Arranged')}
            {filterBtn('all', 'All')}
          </View>
          {!!loadError && (
            <TouchableOpacity onPress={() => refetch()} style={[styles.noteBox, { borderColor: 'rgba(239,68,68,0.4)', marginTop: 0, marginBottom: 12 }]}>
              <Text style={[styles.noteText, { color: toneText('#EF4444', isDark) }]}>
                {friendlyError(loadError, 'Failed to load vendor requests.')} Tap to retry.
              </Text>
            </TouchableOpacity>
          )}
        </View>
      }
      ListEmptyComponent={
        loading ? (
          <LoadingState variant="cards" count={3} style={{ paddingHorizontal: 0 }} />
        ) : !loadError ? (
          <Text style={{ color: subtextColor, textAlign: 'center', marginTop: 20 }}>No vendor requests.</Text>
        ) : null
      }
    />
  );
}

const styles = StyleSheet.create({
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1, marginRight: 8 },
  chipText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  card: { padding: 16, borderRadius: 20, borderWidth: 1, marginBottom: 14, overflow: 'hidden' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  ticketNo: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  title: { fontFamily: 'Urbanist-Bold', fontSize: 15, marginTop: 6 },
  meta: { fontFamily: 'Urbanist-Regular', fontSize: 12, marginTop: 2 },
  badge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  badgeText: { fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase' },
  noteBox: { borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 10 },
  noteLabel: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 0.5, marginBottom: 4 },
  noteText: { fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18 },
  input: { borderWidth: 1, borderRadius: 10, padding: 10, minHeight: 70, textAlignVertical: 'top', fontFamily: 'Urbanist-Regular', fontSize: 14 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  btn: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, paddingHorizontal: 14, borderRadius: 10 },
  btnText: { color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 12 },
});
