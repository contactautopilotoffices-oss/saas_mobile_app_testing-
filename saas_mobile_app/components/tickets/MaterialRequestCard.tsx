/**
 * One material request on a ticket, same content as the web ticket page "Material Timeline"
 * (saas_one app/tickets/[ticketId]/page.tsx + ProcurementComparativeFlow):
 *  - Order #, status, "Seen by Procurement", requester and a status line
 *    (awaiting quotation / pending from approver / vendor / ordered or delivered by)
 *  - total only for users who may see prices
 *  - web 5-step progress: Requested → Pending → Approved → Ordered → Delivered, with step times
 *  - vendor details, items (expand), received-item photos
 *  - delete for the requester while pending quotation / pending approval / rejected
 *  - mark delivered (+ photos) for admins, procurement and the requester on approved / ordered
 *  - quotes (comparatives): approve or negotiate where the server says this user can act (can_act)
 */
import React, { useState } from 'react';
import SafeImage from '@/components/ui/SafeImage';
import { ActivityIndicator, Alert, Linking, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Image as ExpoImage } from 'expo-image';
import { ChevronDown, ChevronUp, Eye, FileText, ImagePlus, PackageCheck, Trash2, Store } from 'lucide-react-native';
import { OC, OF, TINT } from '@/components/ops/theme';
import { resolveStorageUrl } from '@/lib/storageUrl';
import Tap from '@/components/ui/Tap';

const STEPS = [
  { key: 'pending_quotation', label: 'Requested' },
  { key: 'pending_approval', label: 'Pending' },
  { key: 'approved', label: 'Approved' },
  { key: 'ordered', label: 'Ordered' },
  { key: 'delivered', label: 'Delivered' },
];
// Web statusMap: quoted counts as approved, negotiating as requested, rejected/cancelled off the track.
const STEP_INDEX: Record<string, number> = {
  pending_quotation: 0, negotiating: 0, pending_approval: 1, quoted: 2, approved: 2, ordered: 3, delivered: 4, rejected: -1, cancelled: -1,
};

const STATUS_TINT: Record<string, { bg: string; fg: string }> = {
  delivered: TINT.green,
  ordered: TINT.blue,
  approved: TINT.purple,
  quoted: TINT.purple,
  rejected: TINT.red,
  cancelled: TINT.red,
};

const shortTime = (iso?: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const statusLabel = (s?: string) => (s === 'pending_quotation' ? 'Pending quotation' : String(s ?? '').replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase()));
const inr = (n: any) => `₹${Number(n).toLocaleString('en-IN')}`;

export interface MaterialRequestCardProps {
  req: any;
  canSeePrices: boolean;
  canDelete: boolean;
  deleting?: boolean;
  onDelete: () => void;
  canMarkDelivered: boolean;
  deliveryPhotoCount: number;
  delivering?: boolean;
  onPickPhotos: () => void;
  onMarkDelivered: () => void;
  actingComparativeId?: string | null;
  onComparative: (comparativeId: string, status: 'approved' | 'rejected', comment: string) => void;
}

export default function MaterialRequestCard(p: MaterialRequestCardProps) {
  const { req } = p;
  const [open, setOpen] = useState(false);
  const [comments, setComments] = useState<Record<string, string>>({});
  const items: any[] = Array.isArray(req.items) ? req.items : [];
  const comps: any[] = Array.isArray(req.comparatives) ? req.comparatives : [];
  const idx = STEP_INDEX[req.status] ?? 0;
  const off = idx < 0;
  const tint = STATUS_TINT[req.status] ?? TINT.amber;

  // Web status line
  const pendingFrom = req.status === 'pending_approval'
    ? (comps.find((c) => c.status === 'pending_approval')?.approver_user?.full_name ?? null)
    : null;
  const line = [
    req.requester?.full_name ? `By ${req.requester.full_name}` : null,
    req.service_description ? String(req.service_description).slice(0, 40) + (String(req.service_description).length > 40 ? '…' : '') : null,
    req.status === 'pending_quotation' ? 'Awaiting quotation' : null,
    pendingFrom ? `Pending from ${pendingFrom}` : null,
    req.status === 'quoted' && req.vendor_name ? `Vendor: ${req.vendor_name}` : null,
    req.status === 'ordered' && req.assignee?.full_name ? `Ordered by ${req.assignee.full_name}` : null,
    req.status === 'delivered' && (req.delivered_by_user?.full_name || req.assignee?.full_name) ? `Delivered by ${req.delivered_by_user?.full_name || req.assignee?.full_name}` : null,
  ].filter(Boolean).join(' · ');

  const stepTime: Record<string, string | null> = {
    pending_quotation: req.created_at,
    pending_approval: req.procurement_viewed_at,
    approved: comps.find((c) => c.status === 'approved')?.action_at ?? null,
    ordered: req.ordered_at,
    delivered: req.delivered_at,
  };
  const seen = shortTime(req.procurement_viewed_at);
  const photos: string[] = Array.isArray(req.delivery_photos) ? req.delivery_photos : [];

  return (
    <View style={m.card}>
      <View style={m.head}>
        <View style={{ flex: 1 }}>
          <Text style={m.order}>Order #{String(req.id).slice(0, 8).toUpperCase()}</Text>
          {line ? <Text style={m.sub} numberOfLines={2}>{line}</Text> : null}
        </View>
        <View style={[m.pill, { backgroundColor: tint.bg }]}>
          <Text style={[m.pillText, { color: tint.fg }]}>{statusLabel(req.status)}</Text>
        </View>
        {p.canDelete ? (
          p.deleting ? (
            <ActivityIndicator size="small" color={OC.error} style={{ marginLeft: 8 }} />
          ) : (
            <Tap onPress={p.onDelete} hitSlop={8} style={m.trash} accessibilityLabel="Delete material request">
              <Trash2 size={16} color={OC.error} />
            </Tap>
          )
        ) : null}
      </View>

      <View style={m.metaRow}>
        {seen ? (
          <View style={[m.chip, { backgroundColor: TINT.green.bg }]}>
            <Eye size={12} color={OC.successText} />
            <Text style={[m.chipText, { color: OC.successText }]}>Seen by procurement · {seen}</Text>
          </View>
        ) : null}
        {p.canSeePrices && req.total_amount != null ? <Text style={m.total}>{inr(req.total_amount)}</Text> : null}
      </View>

      {/* Web progress */}
      <View style={m.track}>
        {STEPS.map((s, i) => {
          const on = !off && i <= idx;
          const cur = !off && i === idx;
          const t = on ? shortTime(stepTime[s.key]) : null;
          return (
            <View key={s.key} style={{ flex: 1, alignItems: 'center' }}>
              <View style={[m.bar, { backgroundColor: off ? TINT.red.bg : on ? (cur ? OC.navy : OC.primary) : OC.hairline }]} />
              <Text style={[m.stepLabel, on && { color: OC.text }]} numberOfLines={1}>{s.label}</Text>
              {t ? <Text style={m.stepTime} numberOfLines={1}>{t}</Text> : null}
            </View>
          );
        })}
      </View>

      {(req.vendor_name || req.vendor_contact) ? (
        <View style={m.box}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Store size={13} color={OC.textMuted} />
            <Text style={m.boxLabel}>Vendor details</Text>
          </View>
          {req.vendor_name ? <Text style={m.boxMain}>{req.vendor_name}</Text> : null}
          {req.vendor_contact ? <Text style={m.boxSub}>{req.vendor_contact}</Text> : null}
          {req.vendor_email ? <Text style={m.boxSub}>{req.vendor_email}</Text> : null}
        </View>
      ) : null}

      {items.length > 0 ? (
        <Tap onPress={() => setOpen((o) => !o)} style={m.expand}>
          {open ? <ChevronUp size={14} color={OC.textMuted} /> : <ChevronDown size={14} color={OC.textMuted} />}
          <Text style={m.expandText}>{open ? 'Hide items' : `View ${items.length} item${items.length === 1 ? '' : 's'}`}</Text>
        </Tap>
      ) : null}
      {open && items.map((it, i) => {
        const total = p.canSeePrices ? (it.total_price ?? (it.unit_price != null ? it.unit_price * it.quantity : null)) : null;
        return (
          <View key={i} style={m.item}>
            <View style={m.thumb}>
              {it.photo_url ? (
                <SafeImage cachePolicy="memory-disk" source={{ uri: resolveStorageUrl(it.photo_url) }} style={{ width: 40, height: 40 }} />
              ) : (
                <Text style={m.thumbText}>{String(it.name || it.item_name || 'I')[0].toUpperCase()}</Text>
              )}
            </View>
            <View style={{ flex: 1 }}>
              <Text style={m.itemName} numberOfLines={1}>{it.name || it.item_name || 'Item'}</Text>
              <Text style={m.sub}>Qty {it.quantity} {it.unit || 'units'}</Text>
            </View>
            {total != null ? <Text style={m.itemPrice}>{inr(total)}</Text> : null}
          </View>
        );
      })}

      {/* Quotes (web ProcurementComparativeFlow) */}
      {comps.length > 0 ? (
        <View style={{ marginTop: 12, gap: 8 }}>
          <Text style={m.section}>Quotes</Text>
          {comps.map((c) => {
            const ct = c.status === 'approved' ? TINT.green : c.status === 'rejected' ? TINT.red : TINT.amber;
            const acting = p.actingComparativeId === c.id;
            return (
              <View key={c.id} style={m.box}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={[m.pill, { backgroundColor: ct.bg }]}>
                    <Text style={[m.pillText, { color: ct.fg }]}>{c.status === 'rejected' ? 'Negotiating' : statusLabel(c.status)}</Text>
                  </View>
                  {p.canSeePrices && c.total_cost != null ? <Text style={[m.boxMain, { flex: 1 }]}>{inr(c.total_cost)}</Text> : <View style={{ flex: 1 }} />}
                  {c.file_url ? (
                    <Tap onPress={() => Linking.openURL(resolveStorageUrl(c.file_url))} style={m.fileBtn} hitSlop={6}>
                      <FileText size={13} color={OC.navy} />
                      <Text style={m.fileText}>File</Text>
                    </Tap>
                  ) : null}
                </View>
                {c.approver_user?.full_name ? <Text style={m.boxSub}>Approver: {c.approver_user.full_name}</Text> : null}
                {c.vendor_details ? <Text style={m.boxSub}>{c.vendor_details}</Text> : null}
                {c.notes ? <Text style={m.boxSub}>{c.notes}</Text> : null}
                {c.approver_comment ? <Text style={[m.boxSub, { color: OC.warningText }]}>Comment: {c.approver_comment}</Text> : null}
                <Text style={m.stepTime}>
                  Uploaded by {c.created_by_user?.full_name || 'Procurement'}{shortTime(c.created_at) ? ` · ${shortTime(c.created_at)}` : ''}
                  {c.action_by_user?.full_name ? `  ·  ${c.status === 'rejected' ? 'Sent back' : 'Approved'} by ${c.action_by_user.full_name}` : ''}
                </Text>
                {c.status === 'pending_approval' && c.can_act ? (
                  <View style={{ marginTop: 8, gap: 8 }}>
                    <TextInput
                      value={comments[c.id] ?? ''}
                      onChangeText={(t) => setComments((s) => ({ ...s, [c.id]: t }))}
                      placeholder="Comment for approval or negotiation (optional)"
                      placeholderTextColor={OC.textSoft}
                      multiline
                      style={m.input}
                    />
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      <Tap
                        disabled={acting}
                        onPress={() => p.onComparative(c.id, 'rejected', comments[c.id] ?? '')}
                        style={[m.btn, { backgroundColor: TINT.red.bg }]}
                      >
                        <Text style={[m.btnText, { color: OC.errorText }]}>Negotiate</Text>
                      </Tap>
                      <Tap
                        disabled={acting}
                        onPress={() =>
                          Alert.alert('Approve this quote?', p.canSeePrices && c.total_cost != null ? `Approve ${inr(c.total_cost)} for this order.` : 'Approve this quote for the order.', [
                            { text: 'Cancel', style: 'cancel' },
                            { text: 'Approve', onPress: () => p.onComparative(c.id, 'approved', comments[c.id] ?? '') },
                          ])
                        }
                        style={[m.btn, { backgroundColor: OC.navy, flex: 1.4 }]}
                      >
                        {acting ? <ActivityIndicator size="small" color="#fff" /> : <Text style={[m.btnText, { color: '#fff' }]}>Approve cost</Text>}
                      </Tap>
                    </View>
                  </View>
                ) : null}
              </View>
            );
          })}
        </View>
      ) : null}

      {photos.length > 0 ? (
        <View style={{ marginTop: 12 }}>
          <Text style={m.section}>Received item photos ({photos.length})</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 6 }}>
            {photos.map((u, i) => (
              <Tap key={i} onPress={() => Linking.openURL(resolveStorageUrl(u))}>
                <SafeImage source={{ uri: resolveStorageUrl(u) }} style={m.photo} cachePolicy="memory-disk" />
              </Tap>
            ))}
          </View>
        </View>
      ) : null}

      {p.canMarkDelivered ? (
        <View style={{ marginTop: 12, gap: 8 }}>
          <Tap onPress={p.onPickPhotos} style={m.dashed}>
            <ImagePlus size={15} color={OC.textMuted} />
            <Text style={m.expandText}>{p.deliveryPhotoCount > 0 ? `${p.deliveryPhotoCount} photo(s) selected` : 'Add received item photos'}</Text>
          </Tap>
          <Tap
            disabled={p.delivering}
            onPress={() =>
              Alert.alert('Mark as received?', 'This marks the order delivered / received.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Mark received', onPress: p.onMarkDelivered },
              ])
            }
            style={[m.btn, { backgroundColor: OC.success, opacity: p.delivering ? 0.6 : 1 }]}
          >
            {p.delivering ? <ActivityIndicator size="small" color="#fff" /> : (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <PackageCheck size={16} color="#fff" />
                <Text style={[m.btnText, { color: '#fff' }]}>Mark delivered / received</Text>
              </View>
            )}
          </Tap>
        </View>
      ) : null}
    </View>
  );
}

const m = StyleSheet.create({
  card: { backgroundColor: OC.card, borderRadius: 24, borderWidth: 1, borderColor: OC.border, padding: 14, marginBottom: 12 },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: 8 },
  order: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  sub: { fontFamily: OF.bodyRegular, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  pill: { paddingHorizontal: 9, paddingVertical: 4, borderRadius: 8 },
  pillText: { fontFamily: OF.body, fontSize: 11 },
  trash: { width: 30, height: 30, borderRadius: 10, backgroundColor: TINT.red.bg, alignItems: 'center', justifyContent: 'center' },
  metaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 8, gap: 8, flexWrap: 'wrap' },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 999 },
  chipText: { fontFamily: OF.body, fontSize: 11 },
  total: { fontFamily: OF.display, fontSize: 16, color: OC.successText, marginLeft: 'auto' },
  track: { flexDirection: 'row', gap: 4, marginTop: 12 },
  bar: { height: 5, borderRadius: 3, alignSelf: 'stretch' },
  stepLabel: { fontFamily: OF.body, fontSize: 10, color: OC.textSoft, marginTop: 5 },
  stepTime: { fontFamily: OF.bodyRegular, fontSize: 10, color: OC.textSoft, marginTop: 2 },
  box: { backgroundColor: OC.bg, borderRadius: 12, padding: 10, marginTop: 10, gap: 3 },
  boxLabel: { fontFamily: OF.body, fontSize: 11, color: OC.textMuted, textTransform: 'uppercase', letterSpacing: 0.5 },
  boxMain: { fontFamily: OF.display, fontSize: 13, color: OC.text },
  boxSub: { fontFamily: OF.bodyRegular, fontSize: 12, color: OC.textMuted },
  expand: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, marginTop: 12, paddingVertical: 9, borderRadius: 12, backgroundColor: OC.bg },
  expandText: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted },
  item: { flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 8 },
  thumb: { width: 40, height: 40, borderRadius: 10, backgroundColor: OC.bg, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  thumbText: { fontFamily: OF.display, fontSize: 15, color: OC.textMuted },
  itemName: { fontFamily: OF.body, fontSize: 14, color: OC.text },
  itemPrice: { fontFamily: OF.display, fontSize: 13, color: OC.successText },
  section: { fontFamily: OF.body, fontSize: 11, color: OC.textMuted, textTransform: 'uppercase', letterSpacing: 0.6 },
  fileBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8, backgroundColor: '#fff' },
  fileText: { fontFamily: OF.body, fontSize: 11, color: OC.navy },
  input: { backgroundColor: '#fff', borderRadius: 10, borderWidth: 1, borderColor: OC.border, padding: 10, minHeight: 44, fontFamily: OF.bodyRegular, fontSize: 13, color: OC.text },
  btn: { flex: 1, height: 42, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontFamily: OF.display, fontSize: 13 },
  photo: { width: 64, height: 64, borderRadius: 10, backgroundColor: OC.bg },
  dashed: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10, borderRadius: 12, borderWidth: 1, borderStyle: 'dashed', borderColor: OC.border },
});
