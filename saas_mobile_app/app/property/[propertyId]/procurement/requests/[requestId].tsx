/**
 * Material request · Order tracker and quotes (Figma pending/12-02).
 * Same data and rules as the web ticket page Material Timeline + ProcurementComparativeFlow:
 *  - quotes (comparatives) compared cheapest first (L1, L2…); Approve / Negotiate only where the server
 *    says this user may act (can_act); prices only when the server sent them (it masks per role)
 *  - Mark received for admins, procurement and the requester on approved / ordered (server re-checks)
 *  - Delete for the requester while pending quotation / pending approval / rejected (web rule)
 *  - procurement's own steps (acknowledge, quote, order) stay in the Procurement module (⋯ menu)
 */
import React, { useMemo, useState } from 'react';
import SafeImage from '@/components/ui/SafeImage';
import { OpsSkeleton, OpsState, stateKind } from '@/components/ops/States';
import { ActivityIndicator, Alert, Linking, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Image as ExpoImage } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { ChevronLeft, ChevronRight, FileText, ImagePlus, MoreHorizontal, Package, PackageCheck, Ticket, Trash2, Store, ClipboardList } from 'lucide-react-native';
import { OC, OF, OR, TINT, shadowCard } from '@/components/ops/theme';
import PopoverMenu, { usePopoverAnchor } from '@/components/ops/PopoverMenu';
import { LightThemeScope } from '@/context/ThemeContext';
import { useAuth } from '@/hooks/useAuth';
import { toast, undoable } from '@/lib/toast';
import { showSuccess } from '@/components/ops/Motion';
import { useQueryClient } from '@tanstack/react-query';
import { haptics } from '@/lib/haptics';
import { resolveStorageUrl } from '@/lib/storageUrl';
import { actOnMaterialRequestComparative, deleteMaterialRequest, markMaterialRequestDelivered } from '@/utils/api/mobileApi';
import MrTracker from '@/components/procurement/mr/MrTracker';
import { daysSince, inr, mrNumber, mrStatusLabel, mrStep, mrTitle, useMaterialRequests } from '@/components/procurement/mr/mrShared';

export default function MaterialRequestRoute() {
  return (
    <LightThemeScope>
      <MaterialRequestScreen />
    </LightThemeScope>
  );
}

function MaterialRequestScreen() {
  const { propertyId, requestId } = useLocalSearchParams<{ propertyId: string; requestId: string }>();
  const insets = useSafeAreaInsets();
  const { membership, user } = useAuth();
  const { data: list = [], isLoading, refetch, error } = useMaterialRequests(propertyId);
  const r: any = list.find((x) => x.id === requestId);
  const menu = usePopoverAnchor();
  const queryClient = useQueryClient();
  const [acting, setActing] = useState<string | null>(null);
  const [comments, setComments] = useState<Record<string, string>>({});
  const [photos, setPhotos] = useState<string[]>([]);
  const [delivering, setDelivering] = useState(false);

  const propertyName = String(membership?.properties?.find((p: any) => p.id === propertyId)?.name ?? '').replace(/[\s,]+$/, '');
  const me = user?.id;
  // Same groups as the ticket page (web: admin / procurement / requester).
  const propRole = String(membership?.properties?.find((p: any) => p.id === propertyId)?.role ?? '').toLowerCase();
  const orgRole = String(membership?.org_role ?? '').toLowerCase();
  const isAdminLike = propRole === 'property_admin' || ['org_admin', 'org_super_admin', 'master_admin', 'admin', 'ops_super_admin'].includes(orgRole);
  const isProcurement = propRole.includes('procurement') || orgRole.includes('procurement');

  const comps = useMemo(
    () => [...(r?.comparatives ?? [])].sort((a: any, b: any) => (a.total_cost ?? Infinity) - (b.total_cost ?? Infinity)),
    [r?.comparatives],
  );

  if (!r) {
    return (
      <View style={[s.center, { paddingTop: insets.top }]}>
        {isLoading ? (
          <OpsSkeleton variant="detail" style={{ alignSelf: 'stretch', paddingHorizontal: 20 }} />
        ) : (
          <OpsState
            kind={error ? stateKind(error) : 'not_found'}
            title={error ? undefined : 'Request not found'}
            sub={error ? undefined : 'It was deleted, or it belongs to another property.'}
            onRetry={() => refetch()}
            onBack={() => router.back()}
          />
        )}
      </View>
    );
  }

  const step = mrStep(r.status);
  const off = step < 0;
  const raised = new Date(r.created_at);
  const age = daysSince(r.created_at);
  const items: any[] = Array.isArray(r.items) ? r.items : [];
  const canDelete = me === r.requested_by && ['pending_quotation', 'pending_approval', 'rejected'].includes(r.status);
  const canReceive = ['approved', 'ordered'].includes(r.status) && (isAdminLike || isProcurement || me === r.requested_by);
  const received: string[] = Array.isArray(r.delivery_photos) ? r.delivery_photos : [];

  const next = (() => {
    const pendingWith = comps.find((c: any) => c.status === 'pending_approval')?.approver_user?.full_name;
    switch (r.status) {
      case 'pending_quotation':
        return r.procurement_viewed_at ? `${r.assignee?.full_name ?? 'Procurement'} has seen it and is collecting quotes.` : `Sent to ${r.assignee?.full_name ?? 'procurement'}. Quotes come next.`;
      case 'negotiating':
        return 'A quote was sent back. Procurement is negotiating a better one.';
      case 'pending_approval':
      case 'quoted':
        return pendingWith ? `Waiting for ${pendingWith} to approve a quote.` : 'Quotes are in. Waiting for approval.';
      case 'approved':
        return 'Approved. Procurement will place the order.';
      case 'ordered':
        return 'Ordered. Mark it received when it arrives.';
      case 'delivered':
        return `Received${r.delivered_by_user?.full_name ? ` by ${r.delivered_by_user.full_name}` : ''}.`;
      case 'rejected':
        return 'This request was rejected.';
      default:
        return null;
    }
  })();

  const act = async (cid: string, status: 'approved' | 'rejected') => {
    if (acting) return;
    setActing(cid);
    try {
      await actOnMaterialRequestComparative(r.id, cid, status, (comments[cid] ?? '').trim());
      if (status === 'approved') showSuccess({ kind: 'approved', title: 'Quote approved', sub: 'Procurement can place the order' });
      else toast.success('Sent back for negotiation');
      refetch();
    } catch (e) {
      toast.fromError(e, "Couldn't update the quote.");
    } finally {
      setActing(null);
    }
  };

  const pickPhotos = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return toast.warning('Permission needed', 'Allow photo access to add received-item photos.');
    const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, quality: 0.7 });
    if (!res.canceled) setPhotos(res.assets.map((a) => a.uri));
  };
  const receive = () =>
    Alert.alert('Mark as received?', 'This marks the order delivered / received.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Mark received',
        onPress: async () => {
          setDelivering(true);
          try {
            await markMaterialRequestDelivered(r.id, photos);
            setPhotos([]);
            showSuccess({ kind: 'material', title: 'Marked as received', sub: mrNumber(r) });
            refetch();
          } catch (e) {
            toast.fromError(e, "Couldn't update the order.");
          } finally {
            setDelivering(false);
          }
        },
      },
    ]);
  // Delete with Undo: go back to the list with the request hidden; delete after 5 s unless Undo.
  const remove = () => {
    const key = ['procurement', propertyId ?? '', 'mr-list'];
    const before = queryClient.getQueryData(key) as any[] | undefined;
    queryClient.setQueryData(key, (old: any[] | undefined) => (old ?? []).filter((x: any) => x.id !== r.id));
    router.back();
    undoable({
      message: 'Material request deleted',
      run: async () => {
        await deleteMaterialRequest(r.id);
        queryClient.invalidateQueries({ queryKey: key });
      },
      onUndo: () => queryClient.setQueryData(key, before),
      failMessage: "Couldn't delete the request.",
    });
  };

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingTop: insets.top + 8, paddingBottom: insets.bottom + 120 }} showsVerticalScrollIndicator={false}>
        <View style={s.topRow}>
          <Pressable onPress={() => router.back()} style={s.round} accessibilityLabel="Back" hitSlop={6}>
            <ChevronLeft size={22} color={OC.text} />
          </Pressable>
          <Pressable ref={menu.ref} onPress={menu.open} style={s.round} accessibilityLabel="More actions" hitSlop={6}>
            <MoreHorizontal size={20} color={OC.text} />
          </Pressable>
        </View>
        <Text style={s.eyebrow} numberOfLines={1}>{[mrTitle(r), propertyName].filter(Boolean).join(' · ')}</Text>
        <Text style={s.number}>{mrNumber(r)}</Text>

        {/* Tracker */}
        <Animated.View entering={FadeInDown.duration(300)} style={s.card}>
          <View style={s.trackHead}>
            <Text style={[s.status, off && { color: OC.errorText }]}>{mrStatusLabel(r.status)}</Text>
            <Text style={s.raised}>
              Raised {raised.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
              {age != null ? ` · ${age === 0 ? 'today' : `${age} day${age === 1 ? '' : 's'} ago`}` : ''}
            </Text>
          </View>
          <View style={{ marginTop: 14 }}>
            <MrTracker step={off ? 0 : step} labels off={off} />
          </View>
          {next ? <Text style={s.next}>{next}</Text> : null}
          {inr(r.total_amount) ? (
            <View style={s.totalRow}>
              <Text style={s.totalLabel}>Order total</Text>
              <Text style={s.totalValue}>{inr(r.total_amount)}</Text>
            </View>
          ) : null}
        </Animated.View>

        {/* Items */}
        <Text style={s.section}>Items · {items.length}</Text>
        <Animated.View entering={FadeInDown.duration(300).delay(60)} style={[s.card, { padding: 0, marginTop: 8 }]}>
          {items.map((it, i) => {
            const total = it.total_price ?? (it.unit_price != null ? it.unit_price * it.quantity : null);
            return (
              <View key={i} style={[s.itemRow, i > 0 && s.itemDivider]}>
                <View style={s.itemIcon}>
                  {it.photo_url ? (
                    <SafeImage source={{ uri: resolveStorageUrl(it.photo_url) }} style={{ width: 44, height: 44 }} cachePolicy="memory-disk" />
                  ) : (
                    <Package size={18} color={OC.text} />
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={s.itemName} numberOfLines={2}>{it.name || it.item_name || 'Item'}</Text>
                  {total != null ? <Text style={s.itemSub}>{inr(total)}</Text> : null}
                </View>
                <Text style={s.itemQty}>{it.quantity} {it.unit || 'pcs'}</Text>
              </View>
            );
          })}
        </Animated.View>

        {/* Quotes compared */}
        {comps.length > 0 ? (
          <>
            <Text style={s.section}>Quotes compared</Text>
            <Animated.View entering={FadeInDown.duration(300).delay(120)} style={[s.card, { marginTop: 8 }]}>
              {comps.map((c: any, i: number) => {
                const tone = c.status === 'approved' ? TINT.green : c.status === 'rejected' ? TINT.red : null;
                return (
                  <View key={c.id} style={[i > 0 && s.quoteDivider]}>
                    <View style={s.quoteRow}>
                      <View style={[s.rank, i === 0 && s.rankTop]}>
                        <Text style={[s.rankText, i === 0 && { color: '#fff' }]}>L{i + 1}</Text>
                      </View>
                      <View style={{ flex: 1 }}>
                        <Text style={s.vendor} numberOfLines={1}>{(c.vendor_details || 'Quote').split('\n')[0]}</Text>
                        <Text style={s.quoteSub} numberOfLines={1}>
                          {tone ? (c.status === 'approved' ? 'Approved' : 'Sent back') : c.status === 'pending_approval' ? (c.approver_user?.full_name ? `Pending with ${c.approver_user.full_name}` : 'Pending approval') : String(c.status ?? '').replace(/_/g, ' ')}
                          {c.created_by_user?.full_name ? ` · by ${c.created_by_user.full_name.split(' ')[0]}` : ''}
                        </Text>
                      </View>
                      {c.total_cost != null ? <Text style={s.quotePrice}>{inr(c.total_cost)}</Text> : null}
                      {c.file_url ? (
                        <Pressable onPress={() => Linking.openURL(resolveStorageUrl(c.file_url))} hitSlop={8} style={s.fileBtn} accessibilityLabel="Open quote file">
                          <FileText size={15} color={OC.navy} />
                        </Pressable>
                      ) : null}
                    </View>
                    {c.notes ? <Text style={s.quoteNote}>{c.notes}</Text> : null}
                    {c.approver_comment ? <Text style={[s.quoteNote, { color: OC.warningText }]}>Comment: {c.approver_comment}</Text> : null}
                    {c.status === 'pending_approval' && c.can_act ? (
                      <View style={{ gap: 8, marginTop: 10 }}>
                        <TextInput
                          value={comments[c.id] ?? ''}
                          onChangeText={(t) => setComments((m) => ({ ...m, [c.id]: t }))}
                          placeholder="Comment (optional)"
                          placeholderTextColor={OC.textSoft}
                          multiline
                          style={s.input}
                        />
                        <View style={{ flexDirection: 'row', gap: 8 }}>
                          <Pressable disabled={!!acting} onPress={() => act(c.id, 'rejected')} style={[s.ghostBtn, { flex: 1 }]}>
                            <Text style={[s.ghostText, { color: OC.errorText }]}>Negotiate</Text>
                          </Pressable>
                          <Pressable
                            disabled={!!acting}
                            onPress={() =>
                              Alert.alert('Approve this quote?', c.total_cost != null ? `Approve ${inr(c.total_cost)} for this order.` : 'Approve this quote.', [
                                { text: 'Cancel', style: 'cancel' },
                                { text: 'Approve', onPress: () => act(c.id, 'approved') },
                              ])
                            }
                            style={[s.primaryBtn, { flex: 1.4 }]}
                          >
                            {acting === c.id ? <ActivityIndicator color="#fff" /> : <Text style={s.primaryText}>Approve cost</Text>}
                          </Pressable>
                        </View>
                      </View>
                    ) : null}
                  </View>
                );
              })}
            </Animated.View>
          </>
        ) : null}

        {/* Vendor (after ordering) */}
        {r.vendor_name ? (
          <View style={[s.card, s.linkRow]}>
            <View style={[s.itemIcon, { backgroundColor: '#E6EEF0' }]}>
              <Store size={18} color={OC.primaryDark} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.itemName}>{r.vendor_name}</Text>
              {r.vendor_contact || r.vendor_email ? <Text style={s.itemSub}>{[r.vendor_contact, r.vendor_email].filter(Boolean).join(' · ')}</Text> : null}
            </View>
          </View>
        ) : null}

        {/* Received photos */}
        {received.length > 0 ? (
          <>
            <Text style={s.section}>Received photos · {received.length}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
              {received.map((u, i) => (
                <Pressable key={i} onPress={() => Linking.openURL(resolveStorageUrl(u))}>
                  <SafeImage source={{ uri: resolveStorageUrl(u) }} style={s.photo} cachePolicy="memory-disk" />
                </Pressable>
              ))}
            </View>
          </>
        ) : null}

        {/* Mark received */}
        {canReceive ? (
          <View style={{ gap: 8, marginTop: 16 }}>
            <Pressable onPress={pickPhotos} style={s.dashed}>
              <ImagePlus size={16} color={OC.textMuted} />
              <Text style={s.dashedText}>{photos.length ? `${photos.length} photo(s) selected` : 'Add received item photos'}</Text>
            </Pressable>
            <Pressable onPress={receive} disabled={delivering} style={[s.primaryBtn, { backgroundColor: OC.success }]}>
              {delivering ? <ActivityIndicator color="#fff" /> : (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <PackageCheck size={17} color="#fff" />
                  <Text style={s.primaryText}>Mark received</Text>
                </View>
              )}
            </Pressable>
          </View>
        ) : null}

        {/* Ticket it belongs to */}
        {r.ticket_id ? (
          <Pressable onPress={() => router.push(`/property/${propertyId}/tickets/${r.ticket_id}` as any)} style={[s.card, s.linkRow]} accessibilityRole="button">
            <View style={[s.itemIcon, { backgroundColor: '#E6EEF0' }]}>
              <Ticket size={18} color={OC.primaryDark} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={s.itemSub}>For ticket {r.ticket?.ticket_number ?? ''}</Text>
              <Text style={s.itemName} numberOfLines={1}>{r.ticket?.title ?? 'Open ticket'}</Text>
            </View>
            <ChevronRight size={17} color={OC.textSoft} />
          </Pressable>
        ) : null}
      </ScrollView>

      <PopoverMenu
        {...menu.props}
        sections={[
          r.ticket_id ? [{ key: 'ticket', label: 'Open ticket', icon: Ticket, onPress: () => router.push(`/property/${propertyId}/tickets/${r.ticket_id}` as any) }] : [],
          [{ key: 'module', label: 'Open in Procurement', icon: ClipboardList, onPress: () => router.push(`/property/${propertyId}/procurement?tab=orders` as any) }],
          canDelete ? [{ key: 'delete', label: 'Delete request', icon: Trash2, danger: true, onPress: remove }] : [],
        ]}
      />
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, backgroundColor: OC.bg, alignItems: 'center', justifyContent: 'center' },
  topRow: { flexDirection: 'row', justifyContent: 'space-between' },
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  eyebrow: { fontFamily: OF.display, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', color: OC.textSoft, marginTop: 16 },
  number: { fontFamily: OF.display, fontSize: 30, lineHeight: 38, color: OC.text, marginTop: 2 },
  card: { backgroundColor: '#fff', borderRadius: OR.xl, padding: 16, marginTop: 14, ...shadowCard },
  trackHead: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  status: { fontFamily: OF.display, fontSize: 18, color: OC.text },
  raised: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  next: { fontFamily: OF.body, fontSize: 13, color: OC.primaryDark, backgroundColor: '#EEF3F4', borderRadius: 14, padding: 10, marginTop: 14 },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', borderTopWidth: 1, borderTopColor: OC.hairline, marginTop: 14, paddingTop: 12 },
  totalLabel: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  totalValue: { fontFamily: OF.display, fontSize: 18, color: OC.text },
  section: { fontFamily: OF.display, fontSize: 12, letterSpacing: 0.8, textTransform: 'uppercase', color: OC.textSoft, marginTop: 20 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14 },
  itemDivider: { borderTopWidth: 1, borderTopColor: OC.hairline },
  itemIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: OC.bg, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  itemName: { fontFamily: 'Urbanist-Bold', fontSize: 15, color: OC.text },
  itemSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 1 },
  itemQty: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  quoteRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  quoteDivider: { borderTopWidth: 1, borderTopColor: OC.hairline, marginTop: 12, paddingTop: 12 },
  rank: { width: 36, height: 28, borderRadius: 10, backgroundColor: '#E6EEF0', alignItems: 'center', justifyContent: 'center' },
  rankTop: { backgroundColor: OC.navy },
  rankText: { fontFamily: OF.display, fontSize: 13, color: OC.primaryDark },
  vendor: { fontFamily: 'Urbanist-Bold', fontSize: 15, color: OC.text },
  quoteSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 1 },
  quotePrice: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  fileBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: '#EEF3F4', alignItems: 'center', justifyContent: 'center' },
  quoteNote: { fontFamily: OF.bodyRegular, fontSize: 13, color: OC.textMuted, marginTop: 6, marginLeft: 48 },
  input: { backgroundColor: OC.bg, borderRadius: 14, padding: 10, minHeight: 44, fontFamily: OF.bodyRegular, fontSize: 14, color: OC.text },
  primaryBtn: { height: 48, borderRadius: 16, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  primaryText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  ghostBtn: { height: 48, borderRadius: 16, backgroundColor: TINT.red.bg, alignItems: 'center', justifyContent: 'center' },
  ghostText: { fontFamily: OF.display, fontSize: 14 },
  linkRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  photo: { width: 72, height: 72, borderRadius: 14, backgroundColor: OC.hairline },
  dashed: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 46, borderRadius: 16, borderWidth: 1, borderStyle: 'dashed', borderColor: OC.border },
  dashedText: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  emptyTitle: { fontFamily: OF.display, fontSize: 16, color: OC.text },
});
