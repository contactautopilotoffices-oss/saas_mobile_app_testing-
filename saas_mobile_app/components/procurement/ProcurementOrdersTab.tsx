// @ts-nocheck
/**
 * Procurement "All Orders" tab — port of web ProcurementRequestList.tsx (order workflow):
 * acknowledge, review & quote (vendor + items, total recomputed by the server), comparative
 * history / upload / approve, Mark as Ordered, confirm delivery with photos, delete.
 *
 * Buttons follow web's gates; the server re-checks every action
 * (requests/[id] PATCH / DELETE, requests/[id]/comparatives POST / PATCH).
 */
import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
} from 'react-native';
import { Image } from 'expo-image';
import { resolveStorageUrl } from '@/lib/storageUrl';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import IconButton from '@/components/ui/IconButton';
import { toast } from '@/lib/toast';
import { LoadingState, EmptyState } from '@/components/ui/StateViews';
import { pickDocument, openDocumentUrl } from '@/components/ppm/mobile/pickDocument';
import {
  acknowledgeMaterialRequest,
  actOnMaterialRequestComparative,
  deleteMaterialRequest,
  markMaterialRequestDelivered,
  markMaterialRequestOrdered,
  submitMaterialRequestQuotation,
  uploadMaterialRequestComparative,
} from '@/utils/api/mobileApi';
import type { MaterialRequest } from '@/services/procurementService';
import ComparativeApproverPicker from './ComparativeApproverPicker';
import { toneText } from './CatalogUi';

export interface OrderRoles {
  /** web ProcurementRequestList isProcurementUser */
  isProcurementUser: boolean;
  /** org_super_admin / master_admin (org role) or master-admin profile */
  isSuperAdmin: boolean;
  /** org_super_admin / master_admin / procurement org role: may delete any request (web DELETE) */
  isHOAdmin: boolean;
  /** web canMarkDelivered: site team / admin, not pure procurement */
  canMarkDelivered: boolean;
}

interface Props {
  requests: MaterialRequest[];
  loading: boolean;
  onRefresh: () => void | Promise<void>;
  propertyId: string;
  userId?: string;
  roles: OrderRoles;
  isDark: boolean;
  /** HO (all properties) view: show the property name on each card */
  showProperty?: boolean;
}

const STATUS_LABELS: Record<string, string> = {
  pending_quotation: 'Pending Quotation',
  pending_approval: 'Waiting for Approval',
  quoted: 'Quoted',
  approved: 'Approved',
  rejected: 'Rejected',
  negotiating: 'Negotiating',
  ordered: 'Ordered',
  delivered: 'Received',
  cancelled: 'Cancelled',
};

const statusLabel = (s: string) => STATUS_LABELS[s] || String(s || '').replace(/_/g, ' ');

function statusColors(status: string) {
  switch (status) {
    case 'pending_quotation':
    case 'pending_approval':
      return { bg: 'rgba(245,158,11,0.12)', fg: '#F59E0B' };
    case 'quoted':
    case 'approved':
      return { bg: 'rgba(16,185,129,0.12)', fg: '#10B981' };
    case 'ordered':
      return { bg: 'rgba(59,130,246,0.12)', fg: '#3B82F6' };
    case 'delivered':
      return { bg: 'rgba(34,197,94,0.12)', fg: '#22C55E' };
    case 'rejected':
    case 'negotiating':
      return { bg: 'rgba(244,63,94,0.12)', fg: '#F43F5E' };
    default:
      return { bg: 'rgba(100,116,139,0.12)', fg: '#64748B' };
  }
}

// Expand / collapse and the rows below it move smoothly (UI thread).
const CARD_LAYOUT = LinearTransition.duration(220);
// Stable keys for quote rows that can be added / removed.
let quoteRowSeq = 0;
const quoteRowKey = () => `q${++quoteRowSeq}`;

const money = (n: any) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const fmtTime = (d?: string | null) => (d ? new Date(d).toLocaleString() : '');
const fmtStep = (d?: string | null) =>
  d
    ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true })
    : '';

/** Web ProcurementRequestList getStatusStep: how far along the 5-step timeline a request is. */
function statusStep(status: string): number {
  switch (status) {
    case 'pending_quotation':
      return 1;
    case 'pending_approval':
    case 'quoted':
      return 2;
    case 'approved':
      return 3;
    case 'ordered':
      return 4;
    case 'delivered':
      return 5;
    default:
      return 0;
  }
}

/** Order timeline (web ProcurementRequestList expanded card): requested -> delivered with times. */
function OrderTimeline({ req, status, subtextColor, isDark }) {
  const step = statusStep(status);
  const steps = [
    { label: 'Requested', time: req.created_at },
    { label: 'Pending', time: req.procurement_viewed_at },
    { label: 'Approved', time: (req.comparatives || []).find((c) => c.status === 'approved')?.action_at },
    { label: 'Ordered', time: req.ordered_at },
    { label: 'Delivered', time: req.delivered_at },
  ];
  const off = isDark ? 'rgba(255,255,255,0.08)' : '#E2E8F0';
  return (
    <View style={{ marginBottom: 12 }}>
      <View style={{ flexDirection: 'row', gap: 4 }}>
        {steps.map((s, idx) => {
          const reached = step >= idx + 1;
          return (
            <View key={s.label} style={{ flex: 1, alignItems: 'center' }}>
              <Text style={[styles.stepLabel, { color: reached ? toneText('#708F96', isDark) : subtextColor, opacity: reached ? 1 : 0.6 }]} numberOfLines={1}>
                {s.label.toUpperCase()}
              </Text>
              {reached && !!s.time && (
                <Text style={[styles.stepTime, { color: subtextColor }]} numberOfLines={2}>
                  {fmtStep(s.time)}
                </Text>
              )}
            </View>
          );
        })}
      </View>
      <View style={{ flexDirection: 'row', gap: 4, marginTop: 6 }}>
        {[1, 2, 3, 4, 5].map((i) => (
          <View key={i} style={[styles.stepBar, { backgroundColor: step >= i ? '#708F96' : off }]} />
        ))}
      </View>
      <Text style={[styles.small, { color: subtextColor, marginTop: 6 }]}>
        Requested by {req.requester?.full_name || 'Unknown'}
        {status === 'delivered' && req.delivered_by_user?.full_name ? ` • Delivered by ${req.delivered_by_user.full_name}` : ''}
        {status === 'pending_quotation' ? ' • Awaiting quotation' : ''}
        {req.vendor_name ? ` • Vendor: ${req.vendor_name}` : ''}
      </Text>
    </View>
  );
}

/** Statuses from which web allows uploading a new comparative. */
const COMPARATIVE_UPLOAD_STATUSES = new Set(['pending_quotation', 'pending', 'negotiating', 'quoted', 'requested']);

export default function ProcurementOrdersTab({
  requests,
  loading,
  onRefresh,
  propertyId,
  userId,
  roles,
  isDark,
  showProperty,
}: Props) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [floorFilter, setFloorFilter] = useState<string>('all');

  const textColor = isDark ? '#F1F5F9' : '#0F172A';
  const subtextColor = isDark ? '#94A3B8' : '#64748B';
  const borderColor = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)';

  // Web floor filter: floors present on the loaded requests (+ "unspecified").
  const { floors, hasUnspecified } = useMemo(() => {
    const vals = requests.map(r => r.ticket?.floor_number).filter(v => v !== null && v !== undefined && String(v) !== '');
    const uniq = Array.from(new Set(vals.map(String))).sort((a, b) => Number(a) - Number(b));
    return {
      floors: uniq,
      hasUnspecified: requests.some(r => r.ticket?.floor_number == null || String(r.ticket?.floor_number) === ''),
    };
  }, [requests]);

  const statuses = useMemo(() => Array.from(new Set(requests.map(r => r.status))), [requests]);

  const visible = useMemo(
    () =>
      requests.filter(r => {
        if (statusFilter !== 'all' && r.status !== statusFilter) return false;
        if (floorFilter === 'all') return true;
        const f = r.ticket?.floor_number;
        if (floorFilter === 'unspecified') return f == null || String(f) === '';
        return String(f) === floorFilter;
      }),
    [requests, statusFilter, floorFilter]
  );

  const { refreshing, onRefresh: onPullRefresh } = usePullToRefresh(onRefresh);
  const onToggle = useCallback((id: string) => setExpandedId(prev => (prev === id ? null : id)), []);

  const chip = (label: string, active: boolean, onPress: () => void) => (
    <TouchableOpacity
      key={label}
      onPress={onPress}
      style={[styles.chip, { borderColor, backgroundColor: active ? '#708F96' : 'transparent' }]}
    >
      <Text style={[styles.chipText, { color: active ? '#FFF' : subtextColor }]}>{label}</Text>
    </TouchableOpacity>
  );

  const header = (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }}>
        {chip('All statuses', statusFilter === 'all', () => setStatusFilter('all'))}
        {statuses.map(s => chip(statusLabel(s), statusFilter === s, () => setStatusFilter(s)))}
      </ScrollView>
      {(floors.length > 0 || hasUnspecified) && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
          {chip('All floors', floorFilter === 'all', () => setFloorFilter('all'))}
          {floors.map(f => chip(`Floor ${f}`, floorFilter === f, () => setFloorFilter(f)))}
          {hasUnspecified && chip('Unspecified', floorFilter === 'unspecified', () => setFloorFilter('unspecified'))}
        </ScrollView>
      )}
    </View>
  );

  const renderItem = ({ item: req }) => (
    <OrderCard
      req={req}
      expanded={expandedId === req.id}
      onToggle={onToggle}
      onChanged={onRefresh}
      propertyId={propertyId}
      userId={userId}
      roles={roles}
      isDark={isDark}
      showProperty={showProperty}
    />
  );

  return (
    <Animated.FlatList
      style={{ flex: 1 }}
      data={loading && requests.length === 0 ? [] : visible}
      keyExtractor={req => req.id}
      renderItem={renderItem}
      extraData={expandedId}
      itemLayoutAnimation={CARD_LAYOUT}
      ListHeaderComponent={header}
      contentContainerStyle={{ padding: 20, paddingBottom: 60 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onPullRefresh} tintColor="#708F96" />}
      keyboardShouldPersistTaps="handled"
      initialNumToRender={8}
      windowSize={7}
      ListEmptyComponent={
        loading ? (
          <LoadingState variant="cards" count={4} style={{ paddingHorizontal: 0 }} />
        ) : (
          <EmptyState compact icon="cube-outline" title="No orders" />
        )
      }
    />
  );
}

const OrderCard = memo(function OrderCard({ req, expanded, onToggle, onChanged, propertyId, userId, roles, isDark, showProperty }) {
  const textColor = isDark ? '#F1F5F9' : '#0F172A';
  const subtextColor = isDark ? '#94A3B8' : '#64748B';
  const borderColor = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.05)';
  const inputBg = isDark ? 'rgba(255,255,255,0.05)' : '#F8FAFC';
  const cardBg = isDark ? 'rgba(30,41,59,0.5)' : '#FFFFFF';

  const [busy, setBusy] = useState<string | null>(null);

  // Quotation form (web: procurement can edit items + add vendor on a pending request)
  const [editingQuote, setEditingQuote] = useState(false);
  const [vendorName, setVendorName] = useState('');
  const [vendorContact, setVendorContact] = useState('');
  const [vendorEmail, setVendorEmail] = useState('');
  const [quoteItems, setQuoteItems] = useState<any[]>([]);

  // Comparative upload
  const [compFile, setCompFile] = useState<any>(null);
  const [compPrice, setCompPrice] = useState('');
  const [compNotes, setCompNotes] = useState('');
  const [compApproverId, setCompApproverId] = useState('');
  // Approver comment on approve / negotiate (web approverComment, optional).
  const [approverComment, setApproverComment] = useState('');

  // Delivery photos
  const [deliveryPhotos, setDeliveryPhotos] = useState<string[]>([]);

  useEffect(() => {
    if (!expanded) return;
    setVendorName(req.vendor_name || '');
    setVendorContact(req.vendor_contact || '');
    setVendorEmail(req.vendor_email || '');
    setQuoteItems(
      (req.items || []).map((i: any) => ({
        _key: quoteRowKey(),
        name: i.name || '',
        quantity: Number(i.quantity) || 1,
        unit_price: i.unit_price == null ? 0 : Number(i.unit_price),
        photo_url: i.photo_url || null,
        description: i.description || null,
        links: i.links || null,
        catalog_item_id: i.catalog_item_id || null,
      }))
    );
    setEditingQuote(false);
  }, [expanded, req.id]);

  const isAssigned = !!userId && req.assignee_uid === userId;
  const isRequester = !!userId && req.requested_by === userId;
  const status = String(req.status || '');

  const canAcknowledge = roles.isProcurementUser && !req.procurement_viewed_at && status !== 'delivered' && status !== 'ordered';
  const canQuote = status === 'pending_quotation' && roles.isProcurementUser;
  // Web server rule for comparative upload: the assignee or an org super admin.
  const canUploadComparative = COMPARATIVE_UPLOAD_STATUSES.has(status.toLowerCase()) && (isAssigned || roles.isSuperAdmin);
  const canMarkOrdered = status === 'quoted' && roles.isProcurementUser;
  const canDeliver = (status === 'ordered' || status === 'approved') && (roles.canMarkDelivered || isRequester);
  const canDelete = (status === 'pending_quotation' || status === 'rejected') && (isRequester || roles.isHOAdmin);

  const quoteTotal = quoteItems.reduce((acc, i) => acc + (Number(i.quantity) || 0) * (Number(i.unit_price) || 0), 0);

  const busyRef = useRef(false);
  const run = async (key: string, fn: () => Promise<any>, success?: string) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(key);
    try {
      await fn();
      if (success) toast.success(success);
      await onChanged();
    } catch (err: any) {
      toast.fromError(err, 'Action failed. Please try again.');
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  };

  const handleAcknowledge = () => run('ack', () => acknowledgeMaterialRequest(req.id), 'Request acknowledged.');

  const handleSubmitQuote = () => {
    if (!vendorName.trim()) return toast.warning('Vendor name is required');
    if (quoteItems.length === 0) return toast.warning('At least one item is required');
    if (quoteItems.some(i => !String(i.name).trim())) return toast.warning('All items must have a name');
    run(
      'quote',
      () =>
        submitMaterialRequestQuotation(req.id, {
          vendor_name: vendorName.trim(),
          vendor_contact: vendorContact.trim(),
          vendor_email: vendorEmail.trim(),
          items: quoteItems.map(i => ({
            name: String(i.name).trim(),
            quantity: Number(i.quantity) || 0,
            unit_price: Number(i.unit_price) || 0,
            photo_url: i.photo_url,
            description: i.description,
            links: i.links,
            catalog_item_id: i.catalog_item_id,
          })),
        }),
      'Quotation submitted.'
    );
  };

  const pickComparativeFile = async () => {
    try {
      const doc = await pickDocument({ extensions: ['pdf', 'jpg', 'jpeg', 'png', 'xlsx', 'xls'], maxBytes: 20 * 1024 * 1024 });
      if (doc) setCompFile(doc);
    } catch (err: any) {
      toast.fromError(err, 'Could not pick the file.');
    }
  };

  const handleUploadComparative = () => {
    // Web baf5ef6f: a file OR a note is required; the total cost and the approver are optional.
    if (!compFile && !compNotes.trim()) return toast.warning('Please attach a file or add a note to send for approval');
    const cost = compPrice.trim() ? parseFloat(compPrice) : null;
    if (cost !== null && !Number.isFinite(cost)) return toast.warning('Enter a valid total cost');
    run(
      'comp',
      async () => {
        await uploadMaterialRequestComparative(req.id, {
          file: compFile || null,
          total_cost: cost,
          notes: compNotes.trim(),
          approver_uid: compApproverId || null,
        });
        setCompFile(null);
        setCompPrice('');
        setCompNotes('');
      },
      'Comparative sent for approval.'
    );
  };

  const handleComparativeDecision = (compId: string, decision: 'approved' | 'rejected') => {
    Alert.alert(
      decision === 'approved' ? 'Approve Cost' : 'Negotiate / Reject',
      decision === 'approved'
        ? 'Approve this comparative? The request will be marked approved.'
        : 'Reject this comparative? The request goes back to negotiation.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: decision === 'approved' ? 'Approve' : 'Reject',
          style: decision === 'approved' ? 'default' : 'destructive',
          onPress: () =>
            run(
              decision === 'approved' ? `c2:${compId}` : `c:${compId}`,
              async () => {
                await actOnMaterialRequestComparative(req.id, compId, decision, approverComment.trim());
                setApproverComment('');
              },
              `Comparative ${decision === 'approved' ? 'approved' : 'rejected'} successfully!`
            ),
        },
      ]
    );
  };

  const handleMarkOrdered = () =>
    Alert.alert('Mark as Ordered', 'Mark this request as ordered?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Mark Ordered', onPress: () => run('ordered', () => markMaterialRequestOrdered(req.id), 'Request marked as Ordered.') },
    ]);

  const pickDeliveryPhotos = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (perm.status !== 'granted') return toast.warning('Permission required', 'Please allow access to photos.');
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsMultipleSelection: true,
      quality: 0.7,
    });
    if (!result.canceled) setDeliveryPhotos(result.assets.map(a => a.uri));
  };

  const handleDeliver = () =>
    run(
      'deliver',
      async () => {
        await markMaterialRequestDelivered(req.id, deliveryPhotos);
        setDeliveryPhotos([]);
      },
      'Request marked as Received.'
    );

  const handleDelete = () =>
    Alert.alert('Delete Material Request', 'Are you sure you want to delete this request? This cannot be undone.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Yes, Delete', style: 'destructive', onPress: () => run('delete', () => deleteMaterialRequest(req.id), 'Material request deleted.') },
    ]);

  const updateQuoteItem = (idx: number, field: string, value: any) =>
    setQuoteItems(prev => prev.map((it, i) => (i === idx ? { ...it, [field]: value } : it)));

  const sc = statusColors(status);
  const input = [styles.input, { backgroundColor: inputBg, borderColor, color: textColor }];
  const btn = (key: string, label: string, color: string, onPress: () => void, icon?: string, disabled?: boolean) => (
    <TouchableOpacity
      key={key}
      disabled={!!busy || disabled}
      style={[styles.btn, { backgroundColor: color, opacity: busy || disabled ? 0.6 : 1 }]}
      onPress={onPress}
    >
      {busy === key ? (
        <ActivityIndicator size="small" color="#FFF" />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={14} color="#FFF" style={{ marginRight: 6 }} /> : null}
          <Text style={styles.btnText}>{label}</Text>
        </>
      )}
    </TouchableOpacity>
  );

  return (
    <TouchableOpacity activeOpacity={0.85} onPress={() => onToggle(req.id)}>
      <Animated.View layout={CARD_LAYOUT} style={[styles.card, { borderColor, backgroundColor: cardBg }]}>
        <View style={styles.rowBetween}>
          <View style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}>
            <Text style={[styles.ticketNo, { color: textColor }]} numberOfLines={1}>
              {req.ticket?.ticket_number || 'REQ'}
            </Text>
            {!req.procurement_viewed_at && status === 'pending_quotation' && (
              <View style={styles.newDot} />
            )}
            <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={subtextColor} style={{ marginLeft: 6 }} />
          </View>
          <View style={[styles.badge, { backgroundColor: sc.bg }]}>
            <Text style={[styles.badgeText, { color: toneText(sc.fg, isDark) }]}>{statusLabel(status)}</Text>
          </View>
        </View>
        <Text style={[styles.title, { color: textColor }]} numberOfLines={expanded ? 3 : 1}>
          {req.ticket?.title || 'Material request'}
        </Text>
        <View style={styles.rowBetween}>
          <Text style={[styles.meta, { color: subtextColor }]}>
            {showProperty && req.property?.name ? `${req.property.name} • ` : ''}
            {req.requester?.full_name || 'Unknown'}
            {status === 'delivered' && req.delivered_by_user?.full_name ? ` • Delivered by ${req.delivered_by_user.full_name}` : ''}
          </Text>
          <Text style={[styles.meta, { color: subtextColor }]}>{new Date(req.created_at).toLocaleDateString()}</Text>
        </View>

        {expanded && (
          <Animated.View entering={FadeIn.duration(180)} exiting={FadeOut.duration(120)} style={{ marginTop: 12 }}>
            <View style={styles.divider} />

            <OrderTimeline req={req} status={status} subtextColor={subtextColor} isDark={isDark} />

            <Section title="Request Details" color={textColor}>
              <Text style={[styles.detail, { color: subtextColor }]}>
                <Text style={{ fontFamily: 'Urbanist-Bold' }}>Assigned to: </Text>
                {req.assignee?.full_name || 'Unassigned'}
                {'\n'}
                <Text style={{ fontFamily: 'Urbanist-Bold' }}>Account: </Text>
                {req.budget_type === 'rnm' ? 'Repair & Maintenance' : req.budget_type === 'general' ? 'General' : req.budget_type || '—'}
                {req.ticket?.floor_number != null && String(req.ticket.floor_number) !== '' ? `\nFloor: ${req.ticket.floor_number}` : ''}
                {req.ticket?.description ? `\n${req.ticket.description}` : ''}
              </Text>
            </Section>

            {(req.items || []).length > 0 && (
              <Section title="Items Requested" color={textColor}>
                {req.items.map((item, idx) => (
                  <View key={idx} style={{ marginBottom: 6 }}>
                    <View style={styles.rowBetween}>
                      <Text style={[styles.detail, { color: subtextColor, flex: 1 }]}>• {item.name || 'Item'}</Text>
                      <Text style={[styles.detail, { fontFamily: 'Urbanist-SemiBold', color: textColor }]}>
                        {item.quantity}
                        {item.unit_price != null ? ` × ${money(item.unit_price)}` : ''}
                      </Text>
                    </View>
                    {!!item.description && <Text style={[styles.small, { color: subtextColor }]}>{item.description}</Text>}
                    {!!item.photo_url && <Image source={{ uri: resolveStorageUrl(item.photo_url) }} style={styles.thumb} cachePolicy="memory-disk" transition={150} />}
                  </View>
                ))}
              </Section>
            )}

            {req.total_amount != null && Number(req.total_amount) > 0 && (
              <Section title="Total" color={textColor}>
                <Text style={[styles.detail, { fontFamily: 'Urbanist-Bold', color: toneText('#10B981', isDark) }]}>{money(req.total_amount)}</Text>
              </Section>
            )}

            {!!req.vendor_name && (
              <Section title="Vendor" color={textColor}>
                <Text style={[styles.detail, { color: subtextColor }]}>
                  {req.vendor_name}
                  {req.vendor_contact ? `\n${req.vendor_contact}` : ''}
                  {req.vendor_email ? `\n${req.vendor_email}` : ''}
                </Text>
              </Section>
            )}

            {/* Web ProcurementDashboard "View Quotation"; openDocumentUrl resolves relative /api/storage links */}
            {!!req.quotation_file_url && (
              <Section title="Quotation" color={textColor}>
                <TouchableOpacity onPress={() => openDocumentUrl(req.quotation_file_url!)}>
                  <Text style={{ color: toneText('#708F96', isDark), fontFamily: 'Urbanist-Bold', fontSize: 12 }}>View Quotation File</Text>
                </TouchableOpacity>
              </Section>
            )}

            {!!req.notes && (
              <Section title="Notes" color={textColor}>
                <Text style={[styles.detail, { color: subtextColor }]}>{req.notes}</Text>
              </Section>
            )}

            {canAcknowledge && (
              <View style={styles.actions}>{btn('ack', 'Acknowledge', '#3B82F6', handleAcknowledge, 'eye-outline')}</View>
            )}

            {/* PROCUREMENT ACTION: Review & Quote (pending requests) */}
            {canQuote && (
              <Section title={editingQuote ? 'Edit Quotation' : 'Review & Quote'} color="#708F96">
                {!editingQuote ? (
                  <>
                    <Text style={[styles.small, { color: subtextColor }]}>
                      Edit to review items, adjust prices, add vendor details, and submit the final quotation.
                    </Text>
                    <View style={styles.actions}>{btn('editq', 'Edit', '#708F96', () => setEditingQuote(true), 'create-outline')}</View>
                  </>
                ) : (
                  <View>
                    <TextInput style={input} placeholder="Vendor Name *" placeholderTextColor="#94A3B8" value={vendorName} onChangeText={setVendorName} />
                    <TextInput style={input} placeholder="Vendor Contact" placeholderTextColor="#94A3B8" value={vendorContact} onChangeText={setVendorContact} />
                    <TextInput
                      style={input}
                      placeholder="Vendor Email"
                      placeholderTextColor="#94A3B8"
                      keyboardType="email-address"
                      autoCapitalize="none"
                      value={vendorEmail}
                      onChangeText={setVendorEmail}
                    />
                    <View style={[styles.rowBetween, { marginTop: 6 }]}>
                      <Text style={[styles.small, { fontFamily: 'Urbanist-Bold', color: subtextColor }]}>QUOTATION ITEMS</Text>
                      <TouchableOpacity
                        onPress={() => setQuoteItems(prev => [...prev, { _key: quoteRowKey(), name: '', quantity: 1, unit_price: 0, photo_url: null }])}
                      >
                        <Text style={{ color: toneText('#708F96', isDark), fontFamily: 'Urbanist-Bold', fontSize: 12 }}>+ Add Item</Text>
                      </TouchableOpacity>
                    </View>
                    {quoteItems.map((item, idx) => (
                      <View key={item._key || idx} style={[styles.quoteItem, { borderColor }]}>
                        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                          <TextInput
                            style={[input, { flex: 1, marginBottom: 0 }]}
                            placeholder="Item name"
                            placeholderTextColor="#94A3B8"
                            value={item.name}
                            onChangeText={v => updateQuoteItem(idx, 'name', v)}
                          />
                          <IconButton
                            icon="trash-outline"
                            size={18}
                            color="#F43F5E"
                            haptic="warning"
                            accessibilityLabel="Remove item"
                            onPress={() => setQuoteItems(prev => prev.filter((_, i) => i !== idx))}
                          />
                        </View>
                        <View style={{ flexDirection: 'row', gap: 8, marginTop: 6, alignItems: 'center' }}>
                          <TextInput
                            style={[input, { width: 70, marginBottom: 0 }]}
                            placeholder="Qty"
                            placeholderTextColor="#94A3B8"
                            keyboardType="decimal-pad"
                            value={String(item.quantity ?? '')}
                            onChangeText={v => updateQuoteItem(idx, 'quantity', parseFloat(v) || 0)}
                          />
                          <TextInput
                            style={[input, { flex: 1, marginBottom: 0 }]}
                            placeholder="Unit Price ₹"
                            placeholderTextColor="#94A3B8"
                            keyboardType="decimal-pad"
                            value={item.unit_price ? String(item.unit_price) : ''}
                            onChangeText={v => updateQuoteItem(idx, 'unit_price', parseFloat(v) || 0)}
                          />
                          <Text style={[styles.detail, { color: subtextColor, minWidth: 70, textAlign: 'right' }]}>
                            {money((Number(item.quantity) || 0) * (Number(item.unit_price) || 0))}
                          </Text>
                        </View>
                      </View>
                    ))}
                    <View style={[styles.rowBetween, { marginTop: 8 }]}>
                      <Text style={[styles.small, { fontFamily: 'Urbanist-Bold', color: subtextColor }]}>QUOTATION TOTAL</Text>
                      <Text style={{ color: toneText('#708F96', isDark), fontFamily: 'Urbanist-Bold', fontSize: 16 }}>{money(quoteTotal)}</Text>
                    </View>
                    <View style={styles.actions}>
                      {btn('cancelq', 'Cancel', isDark ? '#475569' : '#94A3B8', () => setEditingQuote(false))}
                      {btn('quote', 'Submit Quotation', '#0F172A', handleSubmitQuote, 'clipboard-outline')}
                    </View>
                  </View>
                )}
              </Section>
            )}

            {/* COMPARATIVE HISTORY & ACTIONS */}
            <Section title="Comparative History" color={textColor}>
              {(req.comparatives || []).length === 0 && (
                <Text style={[styles.small, { color: subtextColor }]}>No comparatives uploaded yet.</Text>
              )}
              {(req.comparatives || []).map(c => {
                const cc = statusColors(c.status);
                return (
                  <View key={c.id} style={[styles.compCard, { borderColor }]}>
                    <View style={styles.rowBetween}>
                      <View style={[styles.badge, { backgroundColor: cc.bg }]}>
                        <Text style={[styles.badgeText, { color: toneText(cc.fg, isDark) }]}>{statusLabel(c.status)}</Text>
                      </View>
                      {c.file_url ? (
                        <TouchableOpacity onPress={() => openDocumentUrl(c.file_url)}>
                          <Text style={{ color: toneText('#708F96', isDark), fontFamily: 'Urbanist-Bold', fontSize: 12 }}>View File</Text>
                        </TouchableOpacity>
                      ) : (
                        <Text style={{ color: subtextColor, fontFamily: 'Urbanist-Bold', fontSize: 12 }}>Note Only</Text>
                      )}
                    </View>
                    <Text style={[styles.detail, { fontFamily: 'Urbanist-Bold', color: textColor, marginTop: 6 }]}>
                      {c.total_cost != null ? `Total Cost: ${money(c.total_cost)}` : 'Total Cost: Not specified'}
                    </Text>
                    {!!c.notes && <Text style={[styles.small, { color: subtextColor }]}>{c.notes}</Text>}
                    {!!c.vendor_details && <Text style={[styles.small, { color: subtextColor }]}>{c.vendor_details}</Text>}
                    <Text style={[styles.small, { color: subtextColor, marginTop: 4 }]}>
                      Uploaded by {c.created_by_user?.full_name || 'Procurement User'} ({fmtTime(c.created_at)})
                    </Text>
                    {!!c.action_by_user && !!c.action_at && (
                      <Text style={[styles.small, { color: subtextColor }]}>
                        {c.status === 'rejected' ? 'Rejected' : 'Approved'} by {c.action_by_user.full_name} ({fmtTime(c.action_at)})
                      </Text>
                    )}
                    {!!c.approver_user && (
                      <Text style={[styles.small, { fontFamily: 'Urbanist-Bold', color: c.status === 'pending_approval' ? '#F59E0B' : subtextColor }]}>
                        Assigned Approver: {c.approver_user.full_name}
                      </Text>
                    )}
                    {!!c.approver_comment && (
                      <Text style={[styles.small, { color: subtextColor }]}>
                        <Text style={{ fontFamily: 'Urbanist-Bold' }}>Approver Comment: </Text>
                        {c.approver_comment}
                      </Text>
                    )}
                    {c.status === 'pending_approval' && c.can_act && (
                      <View style={{ marginTop: 8 }}>
                        <TextInput
                          style={[input, { height: 60, textAlignVertical: 'top' }]}
                          placeholder="Add comment or reason for approval / negotiation (optional)..."
                          placeholderTextColor="#94A3B8"
                          multiline
                          value={approverComment}
                          onChangeText={setApproverComment}
                        />
                        <View style={[styles.actions, { marginTop: 0 }]}>
                          {btn(`c:${c.id}`, 'Negotiate / Reject', '#F43F5E', () => handleComparativeDecision(c.id, 'rejected'))}
                          {btn(
                            `c2:${c.id}`,
                            // Web: an admin acting on a comparative assigned to someone else is an override.
                            c.approver_uid && c.approver_uid !== userId ? 'Approve (Super Admin Override)' : 'Approve Cost',
                            '#10B981',
                            () => handleComparativeDecision(c.id, 'approved'),
                            c.approver_uid && c.approver_uid !== userId ? 'shield-checkmark-outline' : undefined
                          )}
                        </View>
                      </View>
                    )}
                  </View>
                );
              })}

              {canUploadComparative && (
                <View style={[styles.uploadBox, { borderColor }]}>
                  <Text style={[styles.small, { fontFamily: 'Urbanist-Bold', color: toneText('#708F96', isDark), marginBottom: 6 }]}>SEND FOR APPROVAL / ADD COMPARATIVE</Text>
                  <ComparativeApproverPicker
                    organizationId={req.organization_id || ''}
                    propertyId={req.property_id || req.property?.id || ''}
                    value={compApproverId}
                    onChange={setCompApproverId}
                    isDark={isDark}
                  />
                  <TouchableOpacity style={[styles.fileBtn, { borderColor }]} onPress={pickComparativeFile}>
                    <Ionicons name="attach-outline" size={16} color={subtextColor} />
                    <Text style={[styles.small, { color: compFile ? textColor : subtextColor, marginLeft: 6, flex: 1 }]} numberOfLines={1}>
                      {compFile ? compFile.name : 'Upload File / Image (Optional)'}
                    </Text>
                    {compFile ? (
                      <TouchableOpacity onPress={() => setCompFile(null)} accessibilityLabel="Clear file" hitSlop={8}>
                        <Text style={{ color: '#F43F5E', fontFamily: 'Urbanist-Bold', fontSize: 12 }}>Clear</Text>
                      </TouchableOpacity>
                    ) : null}
                  </TouchableOpacity>
                  <TextInput
                    style={input}
                    placeholder="Total Comparative Cost ₹ (Optional)"
                    placeholderTextColor="#94A3B8"
                    keyboardType="decimal-pad"
                    value={compPrice}
                    onChangeText={setCompPrice}
                  />
                  <TextInput
                    style={[input, { height: 60, textAlignVertical: 'top' }]}
                    placeholder="Notes / Vendor info / Reason (Required if no file attached)"
                    placeholderTextColor="#94A3B8"
                    multiline
                    value={compNotes}
                    onChangeText={setCompNotes}
                  />
                  <View style={styles.actions}>
                    {btn('comp', 'Send for Approval', '#0F172A', handleUploadComparative, 'cloud-upload-outline', !compFile && !compNotes.trim())}
                  </View>
                </View>
              )}
            </Section>

            {canMarkOrdered && (
              <View style={styles.actions}>{btn('ordered', 'Mark as Ordered', '#0F172A', handleMarkOrdered, 'car-outline')}</View>
            )}

            {canDeliver && (
              <View style={[styles.uploadBox, { borderColor: 'rgba(16,185,129,0.35)' }]}>
                <Text style={[styles.small, { fontFamily: 'Urbanist-Bold', color: toneText('#10B981', isDark), marginBottom: 6 }]}>CONFIRM DELIVERY RECEIPT</Text>
                <TouchableOpacity style={[styles.fileBtn, { borderColor }]} onPress={pickDeliveryPhotos}>
                  <Ionicons name="images-outline" size={16} color={subtextColor} />
                  <Text style={[styles.small, { color: subtextColor, marginLeft: 6 }]}>
                    {deliveryPhotos.length > 0
                      ? `${deliveryPhotos.length} photo${deliveryPhotos.length > 1 ? 's' : ''} selected`
                      : 'Upload received item photos'}
                  </Text>
                </TouchableOpacity>
                <View style={styles.actions}>{btn('deliver', 'Mark as Received', '#10B981', handleDeliver, 'checkmark-done-outline')}</View>
              </View>
            )}

            {(req.delivery_photos || []).length > 0 && (
              <Section title="Delivery Photos" color={textColor}>
                <ScrollView horizontal>
                  {req.delivery_photos.map(url => (
                    <TouchableOpacity key={url} onPress={() => openDocumentUrl(url)}>
                      <Image source={{ uri: resolveStorageUrl(url) }} style={[styles.thumb, { marginRight: 8 }]} cachePolicy="memory-disk" transition={150} />
                    </TouchableOpacity>
                  ))}
                </ScrollView>
              </Section>
            )}

            <View style={styles.actions}>
              {canDelete && btn('delete', 'Delete Request', '#F43F5E', handleDelete, 'trash-outline')}
              {!!req.ticket_id &&
                btn('view', 'View Ticket', isDark ? '#475569' : '#64748B', () =>
                  router.push(`/property/${req.property_id || req.property?.id || propertyId}/tickets/${req.ticket_id}`)
                )}
            </View>
          </Animated.View>
        )}
      </Animated.View>
    </TouchableOpacity>
  );
});

function Section({ title, color, children }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={[styles.sectionTitle, { color }]}>{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, borderWidth: 1, marginRight: 8 },
  chipText: { fontFamily: 'Urbanist-Bold', fontSize: 12 },
  card: { padding: 16, borderRadius: 20, borderWidth: 1, marginBottom: 14, overflow: 'hidden' },
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  ticketNo: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  newDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#3B82F6', marginLeft: 6 },
  title: { fontFamily: 'Urbanist-SemiBold', fontSize: 14, marginTop: 6, marginBottom: 4 },
  meta: { fontFamily: 'Urbanist-Regular', fontSize: 12 },
  badge: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  badgeText: { fontFamily: 'Urbanist-Bold', fontSize: 10, textTransform: 'uppercase' },
  divider: { height: 1, backgroundColor: 'rgba(150,150,150,0.2)', marginBottom: 12 },
  sectionTitle: { fontFamily: 'Urbanist-Bold', fontSize: 12, marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 },
  detail: { fontFamily: 'Urbanist-Regular', fontSize: 14, lineHeight: 20 },
  small: { fontFamily: 'Urbanist-Regular', fontSize: 12, lineHeight: 17 },
  thumb: { width: 72, height: 72, borderRadius: 10, marginTop: 4 },
  input: { borderWidth: 1, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontFamily: 'Urbanist-Regular', fontSize: 14, marginBottom: 8 },
  quoteItem: { borderWidth: 1, borderRadius: 12, padding: 10, marginTop: 8 },
  compCard: { borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 8 },
  uploadBox: { borderWidth: 1, borderStyle: 'dashed', borderRadius: 12, padding: 12, marginTop: 8, marginBottom: 8 },
  fileBtn: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 10, padding: 10, marginBottom: 8 },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, marginTop: 8 },
  stepLabel: { fontFamily: 'Urbanist-Bold', fontSize: 10, letterSpacing: 0.5 },
  stepTime: { fontFamily: 'Urbanist-Regular', fontSize: 10, marginTop: 2, textAlign: 'center' },
  stepBar: { flex: 1, height: 5, borderRadius: 3 },
  btn: { flexDirection: 'row', alignItems: 'center', paddingVertical: 9, paddingHorizontal: 14, borderRadius: 10 },
  btnText: { color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 12 },
});
