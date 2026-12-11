import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useTenantGlass, readableTone, type TenantGlass } from '@/components/tenant/tenantGlass';
import { useQueryClient } from '@tanstack/react-query';
import { View, Text, StyleSheet, TouchableOpacity, TextInput, ActivityIndicator, ScrollView, RefreshControl } from 'react-native';
import { toast } from '@/lib/toast';
import { Check, ChevronRight, Clock, History, Pencil, User, X, Zap } from 'lucide-react-native';
import {
  getAdminMeetingRoomCreditsApi,
  getPropertyTenantsApi,
  getRefillRequestsApi,
  reviewRefillRequestApi,
  updateMeetingRoomCreditsApi,
  AdminCreditRecord,
  PropertyTenant,
  RefillRequest,
} from '@/services/meetingRoomService';
import CreditHistorySheet from './CreditHistorySheet';
import { useServerQuery } from '@/hooks/useServerQuery';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';

const NO_TENANTS: PropertyTenant[] = [];
const NO_CREDITS: AdminCreditRecord[] = [];
const NO_REQUESTS: RefillRequest[] = [];

interface AdminCreditsPanelProps {
  propertyId: string;
  /** Reports the number of pending refill requests so the screen can badge its tab. */
  onPendingCountChange?: (count: number) => void;
}

const STATUS_COLORS: Record<string, { bg: string; border: string; text: string }> = {
  pending: { bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.3)', text: '#F59E0B' },
  approved: { bg: 'rgba(16,185,129,0.12)', border: 'rgba(16,185,129,0.3)', text: '#10B981' },
  rejected: { bg: 'rgba(244,63,94,0.12)', border: 'rgba(244,63,94,0.3)', text: '#F43F5E' },
};

const formatDate = (iso?: string | null) =>
  iso ? new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '';

function StatusPill({ status }: { status: string }) {
  const g = useTenantGlass();
  const styles = useMemo(() => makeStyles(g), [g]);
  const c = STATUS_COLORS[status] ?? STATUS_COLORS.pending;
  return (
    <View style={[styles.pill, { backgroundColor: c.bg, borderColor: c.border }]}>
      <Text style={[styles.pillText, { color: readableTone(c.text, g.isDark) }]}>{status}</Text>
    </View>
  );
}

/**
 * Web AdminCreditsPanel: "Tenant Credits" (individual tenant quotas, inline edit) and
 * "Refill Requests" (pending approve/reject with hours + note, and approved/rejected history).
 */
export default function AdminCreditsPanel({ propertyId, onPendingCountChange }: AdminCreditsPanelProps) {
  const g = useTenantGlass();
  const styles = useMemo(() => makeStyles(g), [g]);
  const [section, setSection] = useState<'credits' | 'requests'>('credits');
  const [requestTab, setRequestTab] = useState<'pending' | 'history'>('pending');

  const [editHours, setEditHours] = useState<Record<string, string>>({});
  const [editRemaining, setEditRemaining] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);

  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [refillHours, setRefillHours] = useState<Record<string, string>>({});
  const [adminNote, setAdminNote] = useState<Record<string, string>>({});

  const [historyTarget, setHistoryTarget] = useState<{ userId: string; title: string } | null>(null);

  const queryClient = useQueryClient();
  const tenantsKey = ['meeting-rooms', propertyId, 'tenants'] as const;
  const creditsKey = ['meeting-rooms', propertyId, 'admin-credits'] as const;
  const pendingKey = ['meeting-rooms', propertyId, 'refill-requests', 'pending'] as const;
  const historyKey = ['meeting-rooms', propertyId, 'refill-requests', 'history'] as const;
  const enabled = !!propertyId;

  const tenantsQuery = useServerQuery<PropertyTenant[]>(
    tenantsKey,
    async () => {
      const res = await getPropertyTenantsApi(propertyId);
      if (res.error) throw new Error(res.error);
      return res.tenants ?? [];
    },
    { enabled }
  );
  const creditsQuery = useServerQuery<AdminCreditRecord[]>(
    creditsKey,
    async () => {
      const res = await getAdminMeetingRoomCreditsApi(propertyId);
      if (res.error) throw new Error(res.error);
      return res.credits ?? [];
    },
    { enabled }
  );
  const pendingQuery = useServerQuery<RefillRequest[]>(
    pendingKey,
    async () => {
      const res = await getRefillRequestsApi(propertyId, 'pending');
      if (res.error) throw new Error(res.error);
      return res.requests ?? [];
    },
    { enabled }
  );
  const historyQuery = useServerQuery<RefillRequest[]>(
    historyKey,
    async () => {
      const [approved, rejected] = await Promise.all([
        getRefillRequestsApi(propertyId, 'approved'),
        getRefillRequestsApi(propertyId, 'rejected'),
      ]);
      if (approved.error && rejected.error) throw new Error(approved.error);
      return [...(approved.requests ?? []), ...(rejected.requests ?? [])].sort(
        (a, b) => new Date(b.reviewed_at || b.created_at).getTime() - new Date(a.reviewed_at || a.created_at).getTime()
      );
    },
    // Only fetched once the History tab is opened, as before.
    { enabled: enabled && section === 'requests' && requestTab === 'history' }
  );

  const tenants = tenantsQuery.data ?? NO_TENANTS;
  const credits = creditsQuery.data ?? NO_CREDITS;
  const pending = pendingQuery.data ?? NO_REQUESTS;
  const history = historyQuery.data ?? NO_REQUESTS;
  const isLoading = tenantsQuery.isLoading || creditsQuery.isLoading || pendingQuery.isLoading;
  const isLoadingHistory = historyQuery.isLoading;
  const loadError = tenantsQuery.error?.message || creditsQuery.error?.message || '';
  const pendingError = pendingQuery.error?.message || '';
  const historyError = historyQuery.error?.message || '';

  const { refetch: refetchTenants } = tenantsQuery;
  const { refetch: refetchCredits } = creditsQuery;
  const { refetch: refetchPending } = pendingQuery;
  const { refetch: refetchHistory } = historyQuery;
  const refreshAll = useCallback(async () => {
    const jobs: Promise<unknown>[] = [refetchTenants(), refetchCredits(), refetchPending()];
    if (section === 'requests' && requestTab === 'history') jobs.push(refetchHistory());
    await Promise.all(jobs);
  }, [refetchTenants, refetchCredits, refetchPending, refetchHistory, section, requestTab]);
  const { refreshing, onRefresh } = usePullToRefresh(refreshAll);

  useEffect(() => {
    onPendingCountChange?.(pending.length);
  }, [pending.length, onPendingCountChange]);

  // Individual credit rows only (company credits live on the Companies tab).
  const creditFor = (tenantId: string) => credits.find((c) => c.user_id === tenantId && !c.company_id) ?? null;

  const stopEditing = (tenantId: string) => {
    setEditHours((prev) => {
      const n = { ...prev };
      delete n[tenantId];
      return n;
    });
    setEditRemaining((prev) => {
      const n = { ...prev };
      delete n[tenantId];
      return n;
    });
  };

  const handleSave = async (tenantId: string) => {
    const credit = creditFor(tenantId);
    const monthly = parseFloat(editHours[tenantId] ?? '');
    const remaining = parseFloat(editRemaining[tenantId] ?? '');
    if (isNaN(monthly) || monthly < 0 || (editRemaining[tenantId] !== '' && (isNaN(remaining) || remaining < 0))) {
      toast.warning('Invalid hours', 'Enter zero or a positive number of hours.');
      return;
    }

    // Send only what changed so an untouched balance is never overwritten; a new allocation always sends the quota.
    const monthlyChanged = !credit || monthly !== Number(credit.monthly_hours);
    const remainingChanged = !isNaN(remaining) && (credit ? remaining !== Number(credit.remaining_hours) : remaining > 0);
    if (!monthlyChanged && !remainingChanged) {
      stopEditing(tenantId);
      return;
    }

    if (savingId) return;
    setSavingId(tenantId);
    const res = await updateMeetingRoomCreditsApi({
      propertyId,
      userId: tenantId,
      monthlyHours: monthlyChanged ? monthly : undefined,
      remainingHours: remainingChanged ? remaining : undefined,
    });
    setSavingId(null);
    if (res.error) {
      toast.fromError(res.error, "Couldn't save the credits.");
      return;
    }
    toast.success('Credits updated');
    stopEditing(tenantId);
    queryClient.invalidateQueries({ queryKey: creditsKey });
  };

  const handleReview = async (requestId: string, action: 'approve' | 'reject') => {
    if (reviewingId) return;
    setReviewingId(requestId);
    const res = await reviewRefillRequestApi(
      requestId,
      action,
      parseFloat(refillHours[requestId] || '0') || undefined,
      adminNote[requestId] || undefined
    );
    setReviewingId(null);
    if (res.error) {
      toast.fromError(res.error, "Couldn't review the request.");
      return;
    }
    toast.success(action === 'approve' ? 'Refill approved' : 'Refill rejected');
    queryClient.setQueryData(pendingKey, (prev: RefillRequest[] | undefined) => (prev ?? []).filter((r) => r.id !== requestId));
    // Covers both the pending list and the approved/rejected history.
    queryClient.invalidateQueries({ queryKey: ['meeting-rooms', propertyId, 'refill-requests'] });
    queryClient.invalidateQueries({ queryKey: creditsKey });
  };

  const renderTenant = (tenant: PropertyTenant) => {
    const credit = creditFor(tenant.id);
    const isEditing = editHours[tenant.id] !== undefined;
    const monthly = Number(credit?.monthly_hours ?? 0);
    const remaining = Number(credit?.remaining_hours ?? 0);
    const usagePct = credit ? Math.min(100, (remaining / (monthly || 1)) * 100) : 0;
    const barColor = usagePct < 25 ? '#FB7185' : usagePct < 50 ? '#FBBF24' : '#34D399';

    return (
      <View key={tenant.id} style={styles.card}>
        <View style={styles.cardRow}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{tenant.full_name?.[0]?.toUpperCase() || '?'}</Text>
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.name} numberOfLines={1}>{tenant.full_name || 'Unknown'}</Text>
            <Text style={styles.email} numberOfLines={1}>{tenant.email}</Text>
          </View>
          {!isEditing && credit ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={styles.quota}>{monthly}h/mo</Text>
                <Text style={styles.email}>{remaining}h left</Text>
              </View>
              <TouchableOpacity
                style={styles.iconBtn}
                onPress={() => setHistoryTarget({ userId: tenant.id, title: tenant.full_name || tenant.email })}
              >
                <History size={16} color={g.pick('#94A3B8', '#64748B')} />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.iconBtn}
                onPress={() => {
                  setEditHours((p) => ({ ...p, [tenant.id]: String(monthly) }));
                  setEditRemaining((p) => ({ ...p, [tenant.id]: String(remaining) }));
                }}
              >
                <Pencil size={16} color={g.pick('#94A3B8', '#64748B')} />
              </TouchableOpacity>
            </View>
          ) : !isEditing ? (
            <TouchableOpacity
              style={styles.assignBtn}
              onPress={() => {
                setEditHours((p) => ({ ...p, [tenant.id]: '0' }));
                setEditRemaining((p) => ({ ...p, [tenant.id]: '0' }));
              }}
            >
              <Pencil size={12} color="#708F96" />
              <Text style={styles.assignText}>Assign Credits</Text>
            </TouchableOpacity>
          ) : null}
        </View>

        {isEditing && (
          <View style={styles.editBox}>
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <View style={{ flex: 1 }}>
                <Text style={styles.inputLabel}>Monthly Quota (h/mo)</Text>
                <TextInput
                  style={styles.input}
                  value={editHours[tenant.id]}
                  onChangeText={(v) => setEditHours((p) => ({ ...p, [tenant.id]: v }))}
                  keyboardType="decimal-pad"
                  placeholderTextColor={g.ink(0.25)}
                />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.inputLabel}>Current Balance (h left)</Text>
                <TextInput
                  style={styles.input}
                  value={editRemaining[tenant.id]}
                  onChangeText={(v) => setEditRemaining((p) => ({ ...p, [tenant.id]: v }))}
                  keyboardType="decimal-pad"
                  placeholderTextColor={g.ink(0.25)}
                />
              </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
              <TouchableOpacity
                style={[styles.primaryBtn, { flex: 1 }, savingId === tenant.id && { opacity: 0.6 }]}
                disabled={savingId === tenant.id}
                onPress={() => handleSave(tenant.id)}
              >
                {savingId === tenant.id ? <ActivityIndicator size="small" color="#FFF" /> : <Check size={14} color="#FFF" />}
                <Text style={styles.primaryBtnText}>Save Changes</Text>
              </TouchableOpacity>
              <TouchableOpacity style={styles.secondaryBtn} onPress={() => stopEditing(tenant.id)} accessibilityLabel="Cancel editing" hitSlop={8}>
                <X size={14} color={g.pick('#CBD5E1', '#475569')} />
              </TouchableOpacity>
            </View>
          </View>
        )}

        {credit && !isEditing && (
          <View style={{ marginTop: 12 }}>
            <View style={styles.barTrack}>
              <View style={[styles.barFill, { width: `${usagePct}%`, backgroundColor: barColor }]} />
            </View>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 4 }}>
              <Text style={styles.tiny}>{remaining}h remaining</Text>
              <Text style={styles.tiny}>{monthly}h/month</Text>
            </View>
          </View>
        )}
      </View>
    );
  };

  const renderPending = (req: RefillRequest) => (
    <View key={req.id} style={styles.card}>
      <View style={[styles.cardRow, { alignItems: 'flex-start' }]}>
        <View style={[styles.avatar, { backgroundColor: 'rgba(245,158,11,0.15)' }]}>
          <Text style={[styles.avatarText, { color: readableTone('#F59E0B', g.isDark) }]}>{req.tenant?.full_name?.[0]?.toUpperCase() || '?'}</Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.name} numberOfLines={1}>{req.tenant?.full_name || 'Tenant'}</Text>
          <Text style={styles.email} numberOfLines={1}>{req.tenant?.email}</Text>
          <Text style={styles.tiny}>{formatDate(req.created_at)}</Text>
        </View>
        <StatusPill status="pending" />
      </View>
      {req.reason ? <Text style={styles.quote}>"{req.reason}"</Text> : null}
      <View style={{ flexDirection: 'row', gap: 12, marginTop: 12 }}>
        <View style={{ flex: 1 }}>
          <Text style={styles.inputLabel}>Hours to add</Text>
          <TextInput
            style={styles.input}
            value={refillHours[req.id] || ''}
            onChangeText={(v) => setRefillHours((p) => ({ ...p, [req.id]: v }))}
            keyboardType="decimal-pad"
            placeholder="Monthly default"
            placeholderTextColor={g.ink(0.25)}
          />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.inputLabel}>Note (optional)</Text>
          <TextInput
            style={styles.input}
            value={adminNote[req.id] || ''}
            onChangeText={(v) => setAdminNote((p) => ({ ...p, [req.id]: v }))}
            placeholder="Admin note..."
            placeholderTextColor={g.ink(0.25)}
          />
        </View>
      </View>
      <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
        <TouchableOpacity
          style={[styles.primaryBtn, { flex: 1, backgroundColor: '#10B981' }, reviewingId === req.id && { opacity: 0.6 }]}
          disabled={reviewingId === req.id}
          onPress={() => handleReview(req.id, 'approve')}
        >
          {reviewingId === req.id ? <ActivityIndicator size="small" color="#FFF" /> : <Check size={14} color="#FFF" />}
          <Text style={styles.primaryBtnText}>Approve</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.secondaryBtn, { flex: 1, flexDirection: 'row', gap: 6 }, reviewingId === req.id && { opacity: 0.6 }]}
          disabled={reviewingId === req.id}
          onPress={() => handleReview(req.id, 'reject')}
        >
          <X size={14} color="#F43F5E" />
          <Text style={[styles.primaryBtnText, { color: readableTone('#F43F5E', g.isDark) }]}>Reject</Text>
        </TouchableOpacity>
      </View>
    </View>
  );

  const renderHistory = (req: RefillRequest) => (
    <View key={req.id} style={styles.card}>
      <View style={[styles.cardRow, { alignItems: 'flex-start' }]}>
        <View style={[styles.avatar, { backgroundColor: (STATUS_COLORS[req.status] ?? STATUS_COLORS.pending).bg }]}>
          <Text style={[styles.avatarText, { color: (STATUS_COLORS[req.status] ?? STATUS_COLORS.pending).text }]}>
            {req.tenant?.full_name?.[0]?.toUpperCase() || '?'}
          </Text>
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.name} numberOfLines={1}>{req.tenant?.full_name || 'Tenant'}</Text>
          <Text style={styles.email} numberOfLines={1}>{req.tenant?.email}</Text>
        </View>
        <StatusPill status={req.status} />
      </View>
      {req.reason ? <Text style={styles.small}>Request: "{req.reason}"</Text> : null}
      {req.admin_note ? <Text style={styles.small}>Note: "{req.admin_note}"</Text> : null}
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 8 }}>
        <Text style={styles.tiny}>Requested {formatDate(req.created_at)}</Text>
        {req.reviewed_at ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
            <ChevronRight size={10} color={g.pick('#94A3B8', '#64748B')} />
            <Text style={styles.tiny}>
              Reviewed {formatDate(req.reviewed_at)}
              {req.reviewer?.full_name ? ` by ${req.reviewer.full_name}` : ''}
            </Text>
          </View>
        ) : null}
      </View>
    </View>
  );

  const empty = (Icon: any, title: string, sub?: string) => (
    <View style={styles.empty}>
      <Icon size={32} color={g.ink(0.25)} />
      <Text style={styles.emptyTitle}>{title}</Text>
      {sub ? <Text style={styles.email}>{sub}</Text> : null}
    </View>
  );

  return (
    <View style={{ flex: 1 }}>
      <View style={styles.toggle}>
        <TouchableOpacity style={[styles.toggleBtn, section === 'credits' && styles.toggleBtnActive]} onPress={() => setSection('credits')}>
          <Zap size={14} color={section === 'credits' ? g.ink() : g.pick('#94A3B8', '#64748B')} />
          <Text style={[styles.toggleText, section === 'credits' && styles.toggleTextActive]}>Tenant Credits</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.toggleBtn, section === 'requests' && styles.toggleBtnActive]} onPress={() => setSection('requests')}>
          <Text style={[styles.toggleText, section === 'requests' && styles.toggleTextActive]}>Refill Requests</Text>
          {pending.length > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{pending.length}</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={{ padding: 16, paddingBottom: 80, gap: 12 }}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#708F96" />
        }
      >
        {isLoading ? (
          <ActivityIndicator color="#708F96" style={{ marginTop: 40 }} />
        ) : section === 'credits' ? (
          <>
            {loadError ? <Text style={styles.errorText}>{loadError}</Text> : null}
            {tenants.length === 0
              ? empty(User, 'No tenants in this property', 'Add tenants to the property first.')
              : tenants.map(renderTenant)}
          </>
        ) : (
          <>
            <View style={[styles.toggle, { marginHorizontal: 0, marginTop: 0, alignSelf: 'flex-start' }]}>
              <TouchableOpacity style={[styles.toggleBtn, requestTab === 'pending' && styles.toggleBtnActive]} onPress={() => setRequestTab('pending')}>
                <Text style={[styles.toggleText, requestTab === 'pending' && styles.toggleTextActive]}>Pending</Text>
                {pending.length > 0 && (
                  <View style={styles.badge}>
                    <Text style={styles.badgeText}>{pending.length}</Text>
                  </View>
                )}
              </TouchableOpacity>
              <TouchableOpacity style={[styles.toggleBtn, requestTab === 'history' && styles.toggleBtnActive]} onPress={() => setRequestTab('history')}>
                <Clock size={12} color={requestTab === 'history' ? g.ink() : g.pick('#94A3B8', '#64748B')} />
                <Text style={[styles.toggleText, requestTab === 'history' && styles.toggleTextActive]}>History</Text>
              </TouchableOpacity>
            </View>
            {requestTab === 'pending' && pendingError ? <Text style={styles.errorText}>{pendingError}</Text> : null}
            {requestTab === 'history' && historyError ? <Text style={styles.errorText}>{historyError}</Text> : null}
            {requestTab === 'pending'
              ? pending.length === 0
                ? empty(Check, 'No pending requests', 'All caught up!')
                : pending.map(renderPending)
              : isLoadingHistory
                ? <ActivityIndicator color="#708F96" style={{ marginTop: 24 }} />
                : history.length === 0
                  ? empty(Clock, 'No request history yet')
                  : history.map(renderHistory)}
          </>
        )}
      </ScrollView>

      <CreditHistorySheet
        visible={!!historyTarget}
        propertyId={propertyId}
        userId={historyTarget?.userId}
        title={historyTarget?.title ?? ''}
        onClose={() => setHistoryTarget(null)}
      />
    </View>
  );
}

const makeStyles = (g: TenantGlass) => StyleSheet.create({
  toggle: { flexDirection: 'row', marginHorizontal: 16, marginTop: 12, backgroundColor: g.pick('rgba(255,255,255,0.06)', 'rgba(15,23,42,0.06)'), borderRadius: 12, padding: 4, gap: 4 },
  toggleBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, flexGrow: 1 },
  toggleBtnActive: { backgroundColor: g.pick('rgba(255,255,255,0.12)', '#FFFFFF'), ...g.shadow },
  toggleText: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: g.pick('#94A3B8', '#475569'), textTransform: 'uppercase', letterSpacing: 0.5 },
  toggleTextActive: { color: g.ink() },
  badge: { minWidth: 16, height: 16, borderRadius: 8, backgroundColor: '#F43F5E', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 },
  badgeText: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: '#FFF' },
  card: { backgroundColor: g.glass(0.05), borderRadius: 16, borderWidth: 1, borderColor: g.line(0.1), padding: 14 },
  cardRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  avatar: { width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(112,143,150,0.2)', alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontSize: 15, fontFamily: 'Poppins-SemiBold', color: g.pick('#708F96', '#5A737A') },
  name: { fontSize: 14, fontFamily: 'Urbanist-Bold', color: g.ink() },
  email: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: g.pick('#94A3B8', '#475569') },
  quota: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: g.pick('#708F96', '#5A737A') },
  iconBtn: { padding: 8, borderRadius: 10, backgroundColor: g.glass(0.06), borderWidth: 1, borderColor: g.line(0.08) },
  assignBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1.5, borderStyle: 'dashed', borderColor: 'rgba(112,143,150,0.5)' },
  assignText: { fontSize: 11, fontFamily: 'Urbanist-Bold', color: g.pick('#708F96', '#5A737A'), textTransform: 'uppercase' },
  editBox: { marginTop: 12, padding: 12, borderRadius: 12, backgroundColor: g.recess(0.2), borderWidth: 1, borderColor: g.line(0.08) },
  inputLabel: { fontSize: 10, fontFamily: 'Urbanist-Bold', color: g.pick('#94A3B8', '#475569'), textTransform: 'uppercase', marginBottom: 6 },
  input: { backgroundColor: g.recess(0.25), borderWidth: 1, borderColor: g.line(0.1), borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, color: g.ink(), fontFamily: 'Urbanist-Bold', fontSize: 14 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, backgroundColor: '#4F6E75', paddingVertical: 11, borderRadius: 10 },
  primaryBtnText: { fontSize: 12, fontFamily: 'Urbanist-Bold', color: '#FFF', textTransform: 'uppercase', letterSpacing: 0.5 },
  secondaryBtn: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14, paddingVertical: 11, borderRadius: 10, backgroundColor: g.pick('rgba(255,255,255,0.08)', 'rgba(15,23,42,0.06)') },
  barTrack: { height: 6, borderRadius: 3, backgroundColor: g.pick('rgba(255,255,255,0.08)', 'rgba(15,23,42,0.08)'), overflow: 'hidden' },
  barFill: { height: '100%', borderRadius: 3 },
  tiny: { fontSize: 10, fontFamily: 'Urbanist-Medium', color: g.pick('#94A3B8', '#475569') },
  small: { fontSize: 12, fontFamily: 'Urbanist-Medium', color: g.pick('#CBD5E1', '#334155'), marginTop: 8, fontStyle: 'italic' },
  quote: { marginTop: 12, fontSize: 13, fontFamily: 'Urbanist-Medium', fontStyle: 'italic', color: g.pick('#E2E8F0', '#1E293B'), backgroundColor: g.pick('rgba(255,255,255,0.04)', 'rgba(15,23,42,0.04)'), padding: 10, borderRadius: 10 },
  pill: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, borderWidth: 1 },
  pillText: { fontSize: 10, fontFamily: 'Urbanist-Bold', textTransform: 'uppercase', letterSpacing: 0.5 },
  empty: { alignItems: 'center', paddingVertical: 40, gap: 8, borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: g.line(0.12) },
  emptyTitle: { fontSize: 14, fontFamily: 'Poppins-SemiBold', color: g.ink() },
  errorText: { fontSize: 13, fontFamily: 'Urbanist-SemiBold', color: g.pick('#F87171', '#B91C1C') },
});
