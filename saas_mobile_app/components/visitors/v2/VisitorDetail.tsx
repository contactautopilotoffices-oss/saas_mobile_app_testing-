/**
 * Figma 02 Visitors · 02 "Visitor detail": photo hero, info card, VISIT timeline, bottom action bar.
 * Web rules: Approve / Reject Entry (VMSAdminDashboard.tsx:826 — pending or unset, shown only when the server's
 * can_approve flag is true; host "change decision" from TenantVisitorManagement), staff Check out = force-checkout.
 * Swaps: "Approved by host 10:22" → approval status only (no decision time stored); "Call host" → none (no host phone);
 * "Floor 6 · Kiosk · Gate 1" → host + "Logged by" (no floor / gate data).
 */
import React from 'react';
import { View, Text, Pressable, StyleSheet, ScrollView, Modal, StatusBar } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Image as ExpoImage } from 'expo-image';
import { ChevronLeft, Clock, Building2, LogOut, Check, X } from 'lucide-react-native';
import type { ApprovalStatus, VisitorLog } from '@/services/vmsService';
import { loggedByLabel } from '@/components/vms/mobile/approval';
import { AppToast } from '@/components/ui/AppToast';
import { Initials } from '@/components/ops/DetailParts';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { visitorStatus, categoryLabel, hm, duration, PrimaryButton } from './parts';

export function VisitorDetail({
  visitor,
  visible,
  onClose,
  hostView,
  onCheckout,
  checkoutLoading,
  approval,
}: {
  visitor: VisitorLog | null;
  visible: boolean;
  onClose: () => void;
  hostView?: boolean;
  /** Staff force check-out; omitted for hosts. */
  onCheckout?: () => void;
  checkoutLoading?: boolean;
  approval?: { onDecide: (s: ApprovalStatus) => void; loading?: boolean };
}) {
  const insets = useSafeAreaInsets();
  if (!visitor) return null;
  const v = visitor;
  const st = visitorStatus(v, hostView);
  const isOut = st.key === 'out';
  const pendingLike = v.approval_status === 'pending' || !v.approval_status;
  // Admin: pending/unset + server can_approve (web isUserHost / staff rule). Host: any not-checked-out own visitor.
  const canDecide = !!approval && (hostView ? !isOut && v.can_approve !== false : !!v.can_approve);
  const showDecision = canDecide && pendingLike;
  const showChange = canDecide && !pendingLike && !!hostView;
  const canCheckout = !!onCheckout && v.status === 'checked_in';

  const rows: [string, string][] = [
    ['Coming from', v.coming_from || '-'],
    ['Whom to meet', v.whom_to_meet || '-'],
    ['Mobile', v.mobile || '-'],
    ['Category', categoryLabel(v.category)],
  ];
  if (v.purpose) rows.push(['Purpose', v.purpose[0].toUpperCase() + v.purpose.slice(1)]);

  const approvalLine =
    v.approval_status === 'approved' ? 'Approved by host' : v.approval_status === 'rejected' ? 'Rejected by host' : v.approval_status === 'pending' ? 'Waiting for host approval' : 'No host approval needed';

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={{ flex: 1, backgroundColor: OC.bg }}>
        <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 120 }} showsVerticalScrollIndicator={false}>
          {/* Hero */}
          <View style={s.hero}>
            {v.photo_url ? (
              <ExpoImage source={{ uri: v.photo_url }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" transition={150} />
            ) : (
              <LinearGradient colors={['#9AA9AE', '#DCE4E7', '#5E7279']} style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}>
                <Initials name={v.name || 'Visitor'} size={150} color="rgba(26,35,50,0.55)" />
              </LinearGradient>
            )}
            <LinearGradient colors={['rgba(0,0,0,0.25)', 'rgba(0,0,0,0)', 'rgba(16,24,32,0.85)']} locations={[0, 0.35, 1]} style={StyleSheet.absoluteFill} />
            <View style={[s.heroTop, { paddingTop: insets.top + 10 }]}>
              <Pressable onPress={onClose} style={s.glass} accessibilityRole="button" accessibilityLabel="Back">
                <ChevronLeft size={22} color="#fff" />
              </Pressable>
            </View>
            <View style={{ flex: 1 }} />
            <View style={s.chips}>
              <View style={[s.chip, { backgroundColor: '#fff' }]}>
                <Text style={[s.chipText, { color: st.key === 'in' ? OC.text : st.color }]}>{st.long}</Text>
              </View>
              {!isOut ? (
                <View style={[s.chip, { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
                  <Text style={[s.chipText, { color: '#fff' }]}>In since {hm(v.checkin_time)}</Text>
                </View>
              ) : (
                <View style={[s.chip, { backgroundColor: 'rgba(255,255,255,0.22)' }]}>
                  <Text style={[s.chipText, { color: '#fff' }]}>Stayed {duration(v.checkin_time, v.checkout_time)}</Text>
                </View>
              )}
            </View>
            <Text style={s.name} numberOfLines={2}>
              {v.name}
            </Text>
            <Text style={s.meta} selectable>
              {categoryLabel(v.category)} · {v.visitor_id}
            </Text>
          </View>

          <View style={{ paddingHorizontal: 20, marginTop: 14, gap: 14 }}>
            <View style={s.card}>
              {rows.map(([k, val], i) => (
                <View key={k} style={[s.kv, i > 0 && s.kvLine]}>
                  <Text style={s.k}>{k}</Text>
                  <Text style={s.val} numberOfLines={2} selectable={k === 'Mobile'}>
                    {val}
                  </Text>
                </View>
              ))}
            </View>

            <Text style={s.section}>VISIT</Text>
            <View style={s.card}>
              <View style={s.visitRow}>
                <View style={s.iconTile}>
                  <Clock size={20} color={OC.text} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.visitTitle}>
                    Checked in {new Date(v.checkin_time).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, {hm(v.checkin_time)}
                  </Text>
                  <Text style={s.visitSub}>{approvalLine}</Text>
                </View>
              </View>
              {isOut ? (
                <View style={[s.visitRow, s.kvLine]}>
                  <View style={s.iconTile}>
                    <LogOut size={20} color={OC.text} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={s.visitTitle}>Checked out {hm(v.checkout_time) || '-'}</Text>
                    <Text style={s.visitSub}>Stayed {duration(v.checkin_time, v.checkout_time)}</Text>
                  </View>
                </View>
              ) : null}
              <View style={[s.visitRow, s.kvLine]}>
                <View style={s.iconTile}>
                  <Building2 size={20} color={OC.text} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.visitTitle} numberOfLines={1}>
                    {v.whom_to_meet || 'General visit'}
                  </Text>
                  <Text style={s.visitSub}>Logged by {loggedByLabel(v)}</Text>
                </View>
              </View>
            </View>
          </View>
        </ScrollView>

        {/* Bottom action bar */}
        {showDecision || showChange || canCheckout ? (
          <View style={[s.bar, { paddingBottom: insets.bottom + 12 }]}>
            {canCheckout && (showDecision || showChange) ? (
              <Pressable onPress={onCheckout} disabled={checkoutLoading} style={s.square} accessibilityRole="button" accessibilityLabel="Check out visitor">
                <LogOut size={20} color={OC.text} />
              </Pressable>
            ) : null}
            {showDecision ? (
              <>
                <PrimaryButton label="Reject Entry" tone="danger" icon={X} onPress={() => approval!.onDecide('rejected')} loading={approval!.loading} style={{ flex: 1 }} />
                <PrimaryButton label="Approve Entry" tone="navy" icon={Check} onPress={() => approval!.onDecide('approved')} loading={approval!.loading} style={{ flex: 1.2 }} />
              </>
            ) : showChange ? (
              <PrimaryButton
                label={v.approval_status === 'approved' ? 'Change to Reject' : 'Change to Approve'}
                tone="ghost"
                onPress={() => approval!.onDecide(v.approval_status === 'approved' ? 'rejected' : 'approved')}
                loading={approval!.loading}
                style={{ flex: 1 }}
              />
            ) : (
              <PrimaryButton label="Check out" tone="navy" icon={LogOut} onPress={onCheckout!} loading={checkoutLoading} style={{ flex: 1 }} />
            )}
          </View>
        ) : null}
      </View>
      <AppToast />
    </Modal>
  );
}

const s = StyleSheet.create({
  hero: { height: 420, paddingHorizontal: 20, paddingBottom: 22, backgroundColor: OC.heroFrom, overflow: 'hidden' },
  heroTop: { flexDirection: 'row', justifyContent: 'space-between' },
  glass: { width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.22)', alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', gap: 8, marginBottom: 10, flexWrap: 'wrap' },
  chip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
  chipText: { fontFamily: OF.display, fontSize: 13 },
  name: { fontFamily: OF.display, fontSize: 30, lineHeight: 36, color: '#fff' },
  meta: { fontFamily: OF.body, fontSize: 14, color: 'rgba(255,255,255,0.8)', marginTop: 4 },
  card: { backgroundColor: '#fff', borderRadius: 24, paddingHorizontal: 16, ...shadowCard },
  kv: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 15, gap: 12 },
  kvLine: { borderTopWidth: 1, borderTopColor: OC.hairline },
  k: { fontFamily: OF.body, fontSize: 15, color: OC.textMuted },
  val: { flexShrink: 1, textAlign: 'right', fontFamily: OF.displayMedium, fontSize: 15, color: OC.text },
  section: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.4, color: OC.textSoft, marginTop: 6, marginLeft: 4 },
  visitRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14, gap: 14 },
  iconTile: { width: 46, height: 46, borderRadius: 14, backgroundColor: '#F1F4F6', alignItems: 'center', justifyContent: 'center' },
  visitTitle: { fontFamily: OF.displayMedium, fontSize: 16, color: OC.text },
  visitSub: { fontFamily: OF.body, fontSize: 14, color: OC.textSoft, marginTop: 2 },
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 12, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: OC.hairline },
  square: { width: 56, height: 56, borderRadius: 18, backgroundColor: '#EEF2F4', alignItems: 'center', justifyContent: 'center' },
});
