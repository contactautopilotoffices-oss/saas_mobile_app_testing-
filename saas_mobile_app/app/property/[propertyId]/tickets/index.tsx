// @ts-nocheck
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  RefreshControl,
  ActivityIndicator,
  Modal,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  TextInput,
  Image,
  Alert,
  Pressable,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useGlobalSearchParams, useRouter, Stack } from 'expo-router';
import { CountUp } from '@/components/ui/motion';
import { SkeletonBar } from '@/components/ops/primitives';
import { useModuleBack } from '@/lib/useModuleBack';
import { Ionicons } from '@expo/vector-icons';
import { FlashList } from '@shopify/flash-list';
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { toast } from '@/lib/toast';
import { haptics } from '@/lib/haptics';
import { friendlyError } from '@/lib/errors';
import AppSheet from '@/components/ui/AppSheet';
import { serverApi } from '@/lib/serverApi';

import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/context';
import { Colors } from '@/constants/Colors';
import TicketListItem from '@/components/tickets/TicketListItem';
import TicketRow from '@/components/tickets/list/TicketRow';
import { ChevronLeft, Plus, Calendar, Filter, ChevronDown, X as XIcon, Ticket as TicketIcon } from 'lucide-react-native';
import { OpsEmpty, OpsState, stateKind } from '@/components/ops/States';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { FilterBar } from '@/components/ops/Filters';
import { LightThemeScope } from '@/context/ThemeContext';
import TicketListItemSkeleton from '@/components/tickets/TicketListItemSkeleton';
import MediaCaptureModal, { MediaFile } from '@/components/shared/MediaCaptureModal';
import { GlassCard } from '@/constants/designSystem';
import SafeBlurView from '@/components/ui/SafeBlurView';
import { RotatingBorder } from '@/components/shared/RotatingBorder';
import { TicketCreateModal } from '@/components/tickets/TicketCreateModal';
import { useServerQuery } from '@/hooks/useServerQuery';
import { useDebouncedValue } from '@/hooks/useDebouncedValue';
import { queryKeys } from '@/utils/queryKeys';
import { queryClient } from '@/utils/queryClient';
import {
  ticketService,
  canEditTicketContent,
  canDeleteTicket,
  floorLabel,
  type TicketPermissionContext,
} from '@/services/ticketService';
import TicketActionsSheet from '@/components/tickets/list/TicketActionsSheet';
import TicketEditModal from '@/components/tickets/list/TicketEditModal';
import { formatTicketNumber, isInternalTicket } from '@/components/tickets/ticketAccess';
import DateRangeSheet from '@/components/tickets/list/DateRangeSheet';



import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
type StatusFilter = 'all' | 'mine' | 'open' | 'waitlist' | 'pending' | 'sla' | 'closed';
type DateRangeFilter = 'all' | 'today' | 'week' | 'month' | 'custom';
type SortBy = 'newest' | 'oldest' | 'priority_high' | 'priority_low';
type MaterialFilter = 'all' | 'with_material' | 'without_material';
type TicketTypeFilter = 'all' | 'has_material' | 'internal' | 'client_raised' | 'vendor_tagged';
type PriorityFilter = 'all' | 'critical' | 'urgent' | 'high' | 'medium' | 'low';
type InternalFilter = 'all' | 'internal_only' | 'external_only';
type FloorFilter = 'all' | 'unspecified' | string;

const CATEGORIES = [
  { value: 'all', label: 'All Categories' },
  { value: 'technical', label: 'Technical' },
  { value: 'soft_services', label: 'Soft Service' },
  { value: 'plumbing', label: 'Plumbing' },
];

const SORT_OPTIONS: { value: SortBy; label: string }[] = [
  { value: 'newest', label: 'Newest First' },
  { value: 'oldest', label: 'Oldest First' },
  { value: 'priority_high', label: 'Priority: High → Low' },
  { value: 'priority_low', label: 'Priority: Low → High' },
];

const PRIORITY_ORDER: Record<string, number> = {
  critical: 0, urgent: 1, high: 2, medium: 3, low: 4,
};

const FILTER_TABS: { key: StatusFilter; label: string }[] = [
  { key: 'all',                label: 'All' },
  { key: 'mine',               label: 'My Tickets' },
  { key: 'open',               label: 'Opened' },
  { key: 'waitlist',           label: 'Waitlist' },
  { key: 'pending',            label: 'Pending Approval' },
  { key: 'sla',                label: 'SLA Breached' },
  { key: 'closed',             label: 'Closed' },
];

// Status buckets shared by the list filter and the tab counts. Values match the
// web app (`waitlist`, not `wait_list`). Pending validation is its own tab, as on web.
const OPEN_STATUSES = ['open', 'assigned', 'in_progress', 'waitlist', 'blocked', 'paused', 'work_started'];
const CLOSED_STATUSES = ['completed', 'resolved', 'closed'];

/** Same rule as the web `slaBreached=true` filter: past deadline or flagged, not paused, and still active. */
function slaBreachedFilters(): any[] {
  return [
    { op: 'or', expression: `sla_deadline.lt.${new Date().toISOString()},sla_breached.eq.true` },
    // Web 1758ab41: a paused SLA (material request / vendor tagged) is not breached.
    { op: 'not', column: 'sla_paused', operator: 'is', value: true },
    { op: 'not', column: 'status', operator: 'in', value: '(resolved,closed,completed)' },
  ];
}

const DATE_RANGES: { key: DateRangeFilter; label: string }[] = [
  { key: 'all',   label: 'All Time' },
  { key: 'today', label: 'Today' },
  { key: 'week', label: 'This Week' },
  { key: 'month', label: 'This Month' },
  { key: 'custom', label: 'Custom Range…' },
];

/** IST calendar date `offsetDays` before today, YYYY-MM-DD. */
function istDay(offsetDays: number): string {
  return new Date(Date.now() + 5.5 * 3600 * 1000 - offsetDays * 86400000).toISOString().slice(0, 10);
}

/**
 * created_at bounds for the date filter. Plain dates become IST day boundaries,
 * exactly like web's dateFrom / dateTo (`T00:00:00+05:30` / `T23:59:59+05:30`).
 * Either bound may be missing for an open-ended custom range.
 */
function dateBounds(range: DateRangeFilter, from: string, to: string): { gte?: string; lte?: string } {
  if (range === 'all') return {};
  if (range === 'custom') {
    return {
      gte: from ? `${from}T00:00:00+05:30` : undefined,
      lte: to ? `${to}T23:59:59+05:30` : undefined,
    };
  }
  const startDay = range === 'today' ? istDay(0) : range === 'week' ? istDay(7) : istDay(30);
  return { gte: `${startDay}T00:00:00+05:30`, lte: `${istDay(0)}T23:59:59+05:30` };
}

function dateBoundFilters(range: DateRangeFilter, from: string, to: string): any[] {
  const { gte, lte } = dateBounds(range, from, to);
  const out: any[] = [];
  if (gte) out.push({ op: 'gte', column: 'created_at', value: gte });
  if (lte) out.push({ op: 'lte', column: 'created_at', value: lte });
  return out;
}

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function shortDate(d: string): string {
  const [, m, day] = d.split('-').map(Number);
  return `${day} ${SHORT_MONTHS[(m ?? 1) - 1]}`;
}

/** Label for the date pill, e.g. "12 Oct – 20 Oct", "From 12 Oct". */
function customRangeLabel(from: string, to: string): string {
  if (from && to) return from === to ? shortDate(from) : `${shortDate(from)} – ${shortDate(to)}`;
  if (from) return `From ${shortDate(from)}`;
  if (to) return `Until ${shortDate(to)}`;
  return 'All Time';
}


const MATERIAL_FILTERS: { key: MaterialFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'with_material', label: 'Has Material' },
  { key: 'without_material', label: 'No Material' },
];

const TYPE_FILTERS: { key: TicketTypeFilter; label: string }[] = [
  { key: 'all', label: 'All Types' },
  { key: 'has_material', label: 'Has Material' },
  { key: 'internal', label: 'Internal' },
  { key: 'client_raised', label: 'Client Raised' },
  { key: 'vendor_tagged', label: 'Vendor tagged' },
];

const PRIORITY_FILTERS: { key: PriorityFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'critical', label: 'Critical' },
  { key: 'urgent', label: 'Urgent' },
  { key: 'high', label: 'High' },
  { key: 'medium', label: 'Medium' },
  { key: 'low', label: 'Low' },
];

const INTERNAL_FILTERS: { key: InternalFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'internal_only', label: 'Internal' },
  { key: 'external_only', label: 'External' },
];

// Fallback floor options, used only until (or if) the property's own floors load.
const FLOOR_FILTERS: { key: FloorFilter; label: string }[] = [
  { key: 'all', label: 'All Floors' },
  { key: 'unspecified', label: 'Not Set' },
  { key: '0', label: 'Ground Floor' },
  { key: '1', label: 'Floor 1' },
  { key: '2', label: 'Floor 2' },
  { key: '3', label: 'Floor 3' },
  { key: '4', label: 'Floor 4' },
  { key: '5', label: 'Floor 5' },
];

interface TicketEscalationLog {
  from_level: number;
  to_level: number | null;
  escalated_at: string;
  from_employee?: { full_name: string; user_photo_url?: string | null } | null;
  to_employee?: { full_name: string; user_photo_url?: string | null } | null;
}

interface Ticket {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  ticket_number: string;
  created_at: string;
  updated_at: string;
  property_id: string;
  organization_id: string;
  assignee: { id: string; full_name: string; user_photo_url?: string | null } | null;
  creator:  {
    id: string;
    full_name: string;
    user_photo_url?: string | null;
    property_memberships?: { role: string; property_id?: string | null }[];
  } | null;
  photo_before_url?: string | null;
  internal?: boolean | null;
  raised_by?: string | null;
  assigned_to?: string | null;
  work_started_at?: string | null;
  resolved_at?: string | null;
  sla_deadline?: string | null;
  sla_breached?: boolean | null;
  sla_paused?: boolean | null;
  sla_pause_reason?: string | null;
  needs_vendor_procurement?: boolean | null;
  floor_number?: number | string | null;
  property?: { name: string | null; ticketValidation?: { is_enabled: boolean | null }[] } | null;
  ticket_escalation_logs?: TicketEscalationLog[];
  material_requests?: { id: string; status: string }[];
}

function isTicketValidationEnabled(ticket: Ticket) {
  const features = ticket.property?.ticketValidation;
  return features?.length === 1 ? features[0].is_enabled === true : true;
}

const PAGE_SIZE = 20;
/** Delay between closing one modal and opening the next (see TicketActionsSheet usage). */
const MODAL_HANDOFF_MS = Platform.OS === 'ios' ? 350 : 0;

/** Figma ticket list (mst 04_04 / 04_05) in the light Ops design; reused sheets read useTheme(), so force light. */
export default function TicketsRoute() {
  return (
    <LightThemeScope>
      <TicketsScreen />
    </LightThemeScope>
  );
}

/**
 * The same list as a tab of the Figma Ops home (components/ops/OpsShell), kept alive between visits so
 * Home <-> Tickets switches at once instead of rebuilding this screen each time (owner 2026-11-23).
 */
export function EmbeddedTicketsList({ propertyId, onBack }: { propertyId: string; onBack: () => void }) {
  return (
    <LightThemeScope>
      <TicketsScreen embeddedPropertyId={propertyId} onBack={onBack} />
    </LightThemeScope>
  );
}

function TicketsScreen({ embeddedPropertyId, onBack }: { embeddedPropertyId?: string; onBack?: () => void } = {}) {
  if (__DEV__ && (globalThis as any).__tabTapAt) console.log(`[perf] tickets render +${Date.now() - (globalThis as any).__tabTapAt}ms after tap`);
  const styles = useStyles();
  const params = useGlobalSearchParams<{ propertyId: string; filter?: string; raisedBy?: string }>();
  const propertyId = embeddedPropertyId ?? params.propertyId;
  const filter = embeddedPropertyId ? undefined : params.filter;
  // ?raisedBy=me (client home's ticket counts): list only the tickets the signed-in user raised.
  const raisedByParam = embeddedPropertyId ? undefined : params.raisedBy;
  const router = useRouter();
  const routeBack = useModuleBack({ hardwareBack: !embeddedPropertyId });
  const moduleBack = onBack ?? routeBack;
  const isNeedsAttentionMode = filter === 'needs_attention';
  // Keep supabase for realtime subscriptions if any, else we can remove it later
  const { membership, user: authUser } = useAuth();
  // Same requester rule as the ticket detail screen: tenants and super tenants never see internal tickets.
  const isTenant = ['tenant', 'super_tenant'].includes(String(membership?.role ?? '').toLowerCase()) ||
    ['tenant', 'super_tenant'].includes(String(membership?.properties?.find((p: any) => p.id === propertyId)?.role ?? '').toLowerCase());
  const { theme } = useTheme();
  const colors = Colors[theme];
  const isDark = theme === 'dark';

  // Owner 2026-11-20: the list opens on open tickets (open / assigned / in progress / waitlist / blocked).
  // ?filter=sla|mine|closed|… opens that tab (the MST home's Overdue / Open / Closed counts).
  const [statusFilter, setStatusFilter] = useState<StatusFilter>(() =>
    FILTER_TABS.some((t) => t.key === filter) ? (filter as StatusFilter) : 'open',
  );
  const [dateRange, setDateRange] = useState<DateRangeFilter>('all');
  const [showDateFilter, setShowDateFilter] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showFilterModal, setShowFilterModal] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  // The input renders `searchQuery` so typing stays instant; only the network
  // query uses the debounced value. Previously every keystroke triggered a
  // refetch (which also re-ran the status counts).
  const debouncedSearch = useDebouncedValue(searchQuery, 350);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [sortBy, setSortBy] = useState<SortBy>('newest');
  const [raisedByFilter, setRaisedByFilter] = useState(() => (raisedByParam === 'me' && authUser?.id ? authUser.id : 'all'));
  // The Requests tab can already be mounted (client bottom nav), so a later ?filter= / ?raisedBy= still applies.
  // Opening it again without them (bottom nav) goes back to the default view instead of keeping the old filter.
  const hadRouteFilter = useRef(!!(filter || raisedByParam));
  useEffect(() => {
    if (!filter && !raisedByParam) {
      if (hadRouteFilter.current) {
        setStatusFilter('open');
        setRaisedByFilter('all');
      }
      hadRouteFilter.current = false;
      return;
    }
    hadRouteFilter.current = true;
    if (filter && FILTER_TABS.some((t) => t.key === filter)) setStatusFilter(filter as StatusFilter);
    if (raisedByParam === 'me' && authUser?.id) setRaisedByFilter(authUser.id);
    else setRaisedByFilter('all');
  }, [filter, raisedByParam, authUser?.id]);
  const [assignedToFilter, setAssignedToFilter] = useState('all');
  const [materialFilter, setMaterialFilter] = useState<MaterialFilter>('all');
  const [ticketTypeFilter, setTicketTypeFilter] = useState<TicketTypeFilter>('all');
  const [showTypeFilter, setShowTypeFilter] = useState(false);
  // Dropdowns hang from the bottom of the date/type filter row (measured), not a fixed offset.
  const [dropdownTop, setDropdownTop] = useState(180);
  // Custom date range (web dateFrom / dateTo), YYYY-MM-DD; used when dateRange === 'custom'
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showDateRangeSheet, setShowDateRangeSheet] = useState(false);
  // Floor filter (web floorNumber): 'all' | 'unspecified' | floor value
  const [floorFilter, setFloorFilter] = useState<FloorFilter>('all');
  // Card actions (web onEdit / onDelete)
  const [actionTicketId, setActionTicketId] = useState<string | null>(null);
  const [editingTicket, setEditingTicket] = useState<Ticket | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const insets = useSafeAreaInsets();
  const orgId = membership?.org_id ?? '';

  const hasActiveFilters = categoryFilter !== 'all' || searchQuery.trim() !== '' || sortBy !== 'newest' || raisedByFilter !== 'all' || assignedToFilter !== 'all' || floorFilter !== 'all';

  const isValidProperty = Boolean(propertyId && propertyId !== 'undefined' && propertyId !== 'null');
  const propertyLabel = useMemo(() => {
    if (!isValidProperty) return '';
    if (propertyId === 'all') return 'All properties';
    const raw = (membership?.properties ?? []).find((p: any) => p.id === propertyId)?.name ?? '';
    return String(raw).replace(/[\s,]+$/, '');
  }, [isValidProperty, propertyId, membership?.properties]);

  // Client-side hint for which card actions to offer; the server re-checks both.
  const permissionCtx = useMemo<TicketPermissionContext>(() => ({
    userId: authUser?.id,
    isMasterAdmin: authUser?.user_metadata?.is_master_admin === true,
    orgId: membership?.org_id ?? null,
    orgRole: membership?.org_role ?? null,
    properties: membership?.properties ?? [],
  }), [authUser?.id, authUser?.user_metadata?.is_master_admin, membership?.org_id, membership?.org_role, membership?.properties]);


  // Ids of the properties this screen shows ('all' = every membership property).
  // Memoised so the queries below key on the ids themselves, not on `membership`
  // object identity (which changes on foreground / token refresh).
  const scopePropertyIds = useMemo<string[]>(() => {
    if (!isValidProperty) return [];
    return propertyId === 'all' ? (membership?.properties?.map((p: any) => p.id) ?? []) : [propertyId];
  }, [isValidProperty, propertyId, membership?.properties]);
  const scopePropertyKey = scopePropertyIds.join(',');

  // Distinct floors of the shown properties' tickets, like web /api/tickets/filter-options.
  // Computed server-side (GET /api/tickets/floors) instead of downloading up to 5000
  // rows, and cached: it used to re-run in a useEffect on every `membership` change.
  const { data: floorOptions } = useServerQuery<{ floors: string[]; hasUnspecified: boolean } | null>(
    [...queryKeys.property.tickets(propertyId), 'floors', scopePropertyKey],
    async () => {
      const res = await serverApi.get<{ floors?: string[]; hasUnspecified?: boolean }>(
        '/api/tickets/floors',
        propertyId === 'all' ? { propertyIds: scopePropertyKey } : { propertyId }
      );
      if (res.error) throw new Error(res.error.message);
      return { floors: res.data?.floors ?? [], hasUnspecified: res.data?.hasUnspecified === true };
    },
    {
      enabled: isValidProperty && scopePropertyIds.length > 0,
      staleTime: 1000 * 60 * 30,
      // On failure keep the fallback options (floorChoices handles a missing value).
      retry: 0,
    }
  );

  const floorChoices = useMemo<{ key: FloorFilter; label: string }[]>(() => {
    if (!floorOptions) return FLOOR_FILTERS;
    return [
      { key: 'all', label: 'All Floors' },
      ...(floorOptions.hasUnspecified ? [{ key: 'unspecified', label: 'Unspecified' }] : []),
      ...floorOptions.floors.map((f) => ({ key: f, label: floorLabel(f) })),
    ];
  }, [floorOptions]);

  // Tenant / super-tenant users of the shown properties, for the "Client Raised" filter (web raisedByRole)
  const [tenantUserIds, setTenantUserIds] = useState<string[]>([]);
  useEffect(() => {
    if (ticketTypeFilter !== 'client_raised' || !isValidProperty) return;
    const propIds = propertyId === 'all' ? (membership?.properties?.map(p => p.id) ?? []) : [propertyId];
    if (propIds.length === 0) return;
    serverApi
      .query<{ user_id: string }[]>({
        table: 'property_memberships',
        action: 'select',
        select: 'user_id',
        filters: [
          { op: 'in', column: 'property_id', values: propIds },
          { op: 'in', column: 'role', values: ['tenant', 'super_tenant'] },
          { op: 'eq', column: 'is_active', value: true },
        ],
      })
      .then((res) => setTenantUserIds(Array.from(new Set((res.data ?? []).map((m) => m.user_id)))))
      .catch(() => setTenantUserIds([]));
  }, [ticketTypeFilter, propertyId, membership?.properties, isValidProperty]);

  const buildQueryParams = useCallback((offset: number, limit: number) => {
    if (!isValidProperty) return null;
    
    const propIds = propertyId === 'all' 
      ? (membership?.properties?.map(p => p.id) ?? [])
      : [propertyId];

    if (propIds.length === 0) return null;

    const queryFilters: any[] = [];
    
    if (propertyId === 'all') {
      queryFilters.push({ op: 'in', column: 'property_id', values: propIds });
    } else {
      queryFilters.push({ op: 'eq', column: 'property_id', value: propertyId });
    }

    if (isNeedsAttentionMode) {
      // Fetch all active tickets so we can client-side filter for needs attention
      // Not in resolved or closed
      // Since 'not in' is not directly supported by standard serverApi without custom logic,
      // we can fetch open, assigned, in_progress, etc.
      queryFilters.push({ op: 'in', column: 'status', values: ['open', 'assigned', 'in_progress', 'needs_approval'] });
    } else if (statusFilter === 'mine') {
      if (authUser?.id) {
        queryFilters.push({ op: 'or', expression: `assigned_to.eq.${authUser.id},raised_by.eq.${authUser.id}` });
      }
    } else if (statusFilter === 'open') {
      queryFilters.push({ op: 'in', column: 'status', values: OPEN_STATUSES });
    } else if (statusFilter === 'waitlist') {
      // Web status=waitlist
      queryFilters.push({ op: 'eq', column: 'status', value: 'waitlist' });
    } else if (statusFilter === 'pending') {
      queryFilters.push({ op: 'eq', column: 'status', value: 'pending_validation' });
    } else if (statusFilter === 'sla') {
      queryFilters.push(...slaBreachedFilters());
    } else if (statusFilter === 'closed') {
      queryFilters.push({ op: 'in', column: 'status', values: CLOSED_STATUSES });
    } else if (statusFilter !== 'all') {
      queryFilters.push({ op: 'eq', column: 'status', value: statusFilter });
    }

    // IST calendar days, like web (plain dates are treated as 00:00 / 23:59 IST)
    queryFilters.push(...dateBoundFilters(dateRange, dateFrom, dateTo));

    // Floor (web floorNumber). floor_number is an integer column, so "unspecified"
    // is NULL; web's extra `eq.""` arm can only ever match on a text column.
    if (floorFilter === 'unspecified') {
      queryFilters.push({ op: 'is', column: 'floor_number', value: null });
    } else if (floorFilter !== 'all') {
      queryFilters.push({ op: 'eq', column: 'floor_number', value: floorFilter });
    }

    // Advanced filters
    const categoryInner = categoryFilter !== 'all' ? '!inner' : '';
    if (categoryFilter !== 'all') {
      // NOTE: Inner join is required for filtering by a relation
      queryFilters.push({ op: 'eq', column: 'skill_group.code', value: categoryFilter });
    }
    if (raisedByFilter !== 'all') {
      queryFilters.push({ op: 'eq', column: 'raised_by', value: raisedByFilter });
    }
    if (assignedToFilter !== 'all') {
      queryFilters.push({ op: 'eq', column: 'assigned_to', value: assignedToFilter });
    }

    // Type filters run on the server like web, so results aren't limited to the loaded page
    if (ticketTypeFilter === 'internal') {
      queryFilters.push({ op: 'eq', column: 'internal', value: true });
    } else if (ticketTypeFilter === 'vendor_tagged') {
      // Web e86b8442 vendorTagged=true
      queryFilters.push({ op: 'eq', column: 'needs_vendor_procurement', value: true });
    } else if (ticketTypeFilter === 'client_raised') {
      // Web raisedByRole: creators who are tenants of these properties. No ids → match nothing.
      queryFilters.push({ op: 'in', column: 'raised_by', values: tenantUserIds.length > 0 ? tenantUserIds : ['00000000-0000-0000-0000-000000000000'] });
    }

    // Tenants must never see internal tickets
    if (isTenant) {
      queryFilters.push({ op: 'neq', column: 'internal', value: true });
    }

    if (debouncedSearch.trim()) {
      const q = debouncedSearch.toLowerCase().trim();
      queryFilters.push({ op: 'or', expression: `title.ilike.*${q}*,ticket_number.ilike.*${q}*,description.ilike.*${q}*` });
    }

    // Filter only the embedded settings so tickets without a setting still use the default.
    queryFilters.push({ op: 'eq', column: 'property.ticketValidation.feature_key', value: 'ticket_validation' });
    return {
      table: 'tickets',
      action: 'select',
      select: `id, title, description, status, priority, ticket_number, created_at, updated_at,
               property_id, organization_id, photo_before_url, internal, raised_by, assigned_to,
               work_started_at, resolved_at, sla_deadline, sla_breached, sla_paused, sla_pause_reason, needs_vendor_procurement, floor_number,
               property:properties(name, ticketValidation:property_features(is_enabled)),
               skill_group:skill_groups${categoryInner}(name, code),
               assignee:users!assigned_to(id, full_name, user_photo_url),
               creator:users!raised_by(id, full_name, user_photo_url, property_memberships!property_memberships_user_id_fkey(role, property_id)),
               ticket_escalation_logs(from_level, to_level, escalated_at,
                 from_employee:users!from_employee_id(full_name, user_photo_url),
                 to_employee:users!to_employee_id(full_name, user_photo_url)),
               material_requests${ticketTypeFilter === 'has_material' ? '!inner' : ''}(id, status)`,
      filters: queryFilters,
      orders: [{ column: 'created_at', ascending: sortBy === 'oldest' }],
      limit,
      offset,
    };
  }, [propertyId, statusFilter, dateRange, dateFrom, dateTo, floorFilter, authUser?.id, membership?.properties, isNeedsAttentionMode, categoryFilter, raisedByFilter, assignedToFilter, sortBy, isTenant, debouncedSearch, ticketTypeFilter, tenantUserIds]);

const defaultCounts: Record<StatusFilter, number> = {
  all: 0, mine: 0, open: 0, waitlist: 0, pending: 0, sla: 0, closed: 0,
};

const getStatusCounts = useCallback(async () => {
  if (!isValidProperty) return defaultCounts;
  try {
    if (scopePropertyIds.length === 0) return { ...defaultCounts };

    // ONE request: GET /api/tickets/counts runs the same seven head counts
    // (all / mine / open / waitlist / pending / sla / closed) in parallel on the
    // server, with the same property, IST date-range and tenant-internal rules.
    // It used to be seven separate /api/query calls, each re-authenticating.
    const { gte, lte } = dateBounds(dateRange, dateFrom, dateTo);
    const res = await serverApi.get<{ counts?: Partial<Record<StatusFilter, number>> }>('/api/tickets/counts', {
      ...(propertyId === 'all' ? { propertyIds: scopePropertyKey } : { propertyId }),
      gte,
      lte,
      // Tenants must never see internal tickets in counts either
      excludeInternal: isTenant ? '1' : undefined,
    });
    // A failed call must be an error, not zeros: returning defaultCounts cached "0 requests" as fresh
    // next to a full list. Throwing lets React Query retry and refetch on reconnect.
    if (res.error) {
      console.warn('[tickets] status counts failed:', res.error.message);
      throw new Error(res.error.message || 'Failed to load counts');
    }
    const c = res.data?.counts ?? {};
    return {
      all: c.all ?? 0,
      // "My Tickets" needs a signed-in user, as before
      mine: authUser?.id ? (c.mine ?? 0) : 0,
      open: c.open ?? 0,
      waitlist: c.waitlist ?? 0,
      pending: c.pending ?? 0,
      sla: c.sla ?? 0,
      closed: c.closed ?? 0,
    };
  } catch (err) {
    throw err;
  }
}, [propertyId, dateRange, dateFrom, dateTo, authUser?.id, scopePropertyIds, scopePropertyKey, isTenant]);

// Paging: the list key does NOT include a row limit. "Load more" fetches only the
// next PAGE_SIZE rows (offset/range) and appends them to this same cache entry.
// It used to raise `limit`, which changed the key and re-downloaded every row
// from offset 0. The cached shape stays `{ tickets, hasMore }` (+ `loaded`, the
// number of server rows requested so far) because utils/ticketing/ticketCache.ts
// patches lists by that shape; a useInfiniteQuery `{ pages }` entry would silently
// stop receiving those optimistic patches.
//
// A refetch (invalidation, staleness, realtime) reloads every row already loaded
// in one request, as before. Pull-to-refresh goes back to the first page.
const resetPagingRef = useRef(false);

const fetchRows = useCallback(async (offset: number, count: number) => {
  const qParams = buildQueryParams(offset, count);
  if (!qParams) return [] as Ticket[];

  const res = await serverApi.query<Ticket[]>(qParams as any);

  let items: Ticket[] = (res.data ?? []) as Ticket[];
  if (res.error && (res.error as any).code === 'PGRST116') {
    items = [];
  } else if (res.error) {
    throw new Error(res.error.message);
  }

  if (isTenant) {
    items = items.filter(t => !t.internal);
  }
  return items;
}, [buildQueryParams, isTenant]);

const fetchTickets = useCallback(async ({ queryKey }: { queryKey: readonly unknown[] }) => {
  if (!isValidProperty) return { tickets: [] as Ticket[], hasMore: false, loaded: 0 };
  try {
    const cached: any = queryClient.getQueryData(queryKey);
    const want = resetPagingRef.current ? PAGE_SIZE : Math.max(PAGE_SIZE, cached?.loaded ?? 0);
    resetPagingRef.current = false;

    const items = await fetchRows(0, want + 1);
    const hasMoreItems = items.length > want;
    return { tickets: items.slice(0, want), hasMore: hasMoreItems, loaded: want };
  } catch (err) {
    // Rethrow so React Query reports the failure. Returning an empty list here
    // made a broken query (e.g. PGRST201 on an ambiguous embed) look exactly like
    // "No Requests", and it was cached as if it were real data.
    console.error('Error fetching tickets:', err);
    throw err;
  }
}, [isValidProperty, fetchRows]);

// EVERY input that changes the server query belongs in the key. Previously
// category/raisedBy/assignedTo/sortBy/search were missing from it, so changing a
// filter wrote different data into the SAME cache entry and needed a hand-rolled
// refetch() effect to stay correct. With them in the key React Query refetches on
// its own, each filter combination is cached separately, and going back to a
// previous filter is instant instead of another round trip.
const listKey = [
    ...queryKeys.property.tickets(propertyId),
    statusFilter,
    dateRange,
    String(isNeedsAttentionMode),
    categoryFilter,
    raisedByFilter,
    assignedToFilter,
    sortBy,
    debouncedSearch,
    // These also change the server query, so they belong in the key too
    // (type filter and the client-raised id list were missing before).
    dateRange === 'custom' ? `${dateFrom}|${dateTo}` : '',
    String(floorFilter),
    ticketTypeFilter,
    ticketTypeFilter === 'client_raised' ? tenantUserIds.join(',') : '',
    'progress',
  ];
const { data, isLoading, isFetching, isError, error, isPlaceholderData, refetch } = useServerQuery(
  listKey,
  fetchTickets,
  {
    staleTime: 1000 * 60 * 5,
    enabled: isValidProperty,
    // `true`, not 'always': a cached filter combination paints immediately and
    // only refetches once it is stale.
    refetchOnMount: true,
    // Keep showing the previous page/filter's rows while the next one loads, so
    // the list never flashes empty when a filter changes.
    placeholderData: (prev: any) => prev,
  }
);

// Status counts live in their own cache entry, keyed WITHOUT `limit`, because
// paginating cannot change them. Folded into the list query they were recomputed
// (four count queries) every time the user tapped "Load more".
const { data: statusCountsData, refetch: refetchCounts } = useServerQuery(
  [
    ...queryKeys.property.tickets(propertyId),
    'status-counts',
    dateRange,
    dateRange === 'custom' ? `${dateFrom}|${dateTo}` : '',
    authUser?.id ?? 'anon',
  ],
  getStatusCounts,
  {
    staleTime: 1000 * 60 * 5,
    enabled: isValidProperty,
    refetchOnMount: true,
    placeholderData: (prev: any) => prev,
  }
);

const displayedTickets = useMemo(() => {
    let source: Ticket[] = data?.tickets ?? [];
    if (isNeedsAttentionMode) {
      source = source.filter((t: Ticket) => {
        // Critical priority always needs attention
        if (t.priority === 'critical') return true;
        // High priority + active status
        if (t.priority === 'high' && !['resolved', 'closed'].includes(t.status)) return true;
        // Client-raised ticket: creator is a tenant user (cross-referenced via property_memberships.role)
        // Only tickets where internal=false AND creator.role='tenant' are client-raised.
        // Property admin/staff tickets have internal=true or creator.role != 'tenant'.
        const creatorRoles = t.creator?.property_memberships;
        const isTenantCreator = creatorRoles?.some(m => m.role === 'tenant') ?? false;
        if (t.internal === false && isTenantCreator && !['resolved', 'closed'].includes(t.status)) return true;
        // Stale ticket (>3 days open with active status)
        const daysOpen = (Date.now() - new Date(t.created_at).getTime()) / (1000 * 60 * 60 * 24);
        if (daysOpen > 3 && ['open', 'assigned', 'in_progress'].includes(t.status)) return true;
        return false;
      });
    }
    // Type filter (has material / internal / client raised) is applied on the server in buildQueryParams

    // Legacy material filter compatibility just in case
    if (materialFilter === 'with_material') {
      source = source.filter((t: Ticket) => (t.material_requests?.length ?? 0) > 0);
    } else if (materialFilter === 'without_material') {
      source = source.filter((t: Ticket) => (t.material_requests?.length ?? 0) === 0);
    }
    
    let result = [...source];
    
    // Server handles search now, but we keep this as fallback for memory items
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter((t: Ticket) =>
        t.title.toLowerCase().includes(q) ||
        (t.ticket_number ?? '').toLowerCase().includes(q) ||
        (t.description ?? '').toLowerCase().includes(q)
      );
    }

    // Sort by priority (client-side since it's an enum string)
    if (sortBy === 'priority_high' || sortBy === 'priority_low') {
      result.sort((a, b) => {
        const pA = PRIORITY_ORDER[a.priority?.toLowerCase()] ?? 99;
        const pB = PRIORITY_ORDER[b.priority?.toLowerCase()] ?? 99;
        return sortBy === 'priority_high' ? pA - pB : pB - pA;
      });
    }

    return result;
  }, [data, isNeedsAttentionMode, searchQuery, materialFilter, ticketTypeFilter, sortBy]);

  // Seed the detail cache from rows we already hold, so tapping a ticket paints
  // instantly (from the list row) while the full detail loads.
  //
  //   - Only when there is no full entry yet. A seed is marked `__seed` and is
  //     written with `updatedAt: 1` so it is immediately stale: the detail screen
  //     paints it and fetches the real thing.
  //   - A FULL entry (loaded by the detail screen) is never overwritten and keeps
  //     its own updatedAt, so reopening a recently viewed ticket costs no request.
  //     The old code merged the row into it AND stamped `updatedAt: 1`, which made
  //     every detail permanently stale and refetched on every open.
  //   - If the list row shows the ticket changed since that full entry was loaded
  //     (different updated_at), the entry is only marked stale (no refetch now),
  //     so the next open revalidates.
  //
  // Keyed on `data` rather than `displayedTickets`: client-side filtering and
  // sorting produce a new array identity but no new ticket data to seed.
  useEffect(() => {
    const rows = data?.tickets;
    if (!rows?.length) return;

    for (const t of rows) {
      if (!t?.id) continue;
      const key = queryKeys.property.ticketDetail(t.id);
      const existing: any = queryClient.getQueryData(key);
      const validationEnabled = isTicketValidationEnabled(t);

      if (existing?.ticket && !existing.__seed) {
        const ticketChanged = t.updated_at && existing.ticket.updated_at && t.updated_at !== existing.ticket.updated_at;
        const validationChanged = t.property?.ticketValidation != null && existing.validationEnabled !== validationEnabled;
        if (ticketChanged || validationChanged) {
          const state = queryClient.getQueryState(key);
          if (state && !state.isInvalidated) {
            queryClient.invalidateQueries({ queryKey: key, exact: true, refetchType: 'none' });
          }
        }
        continue;
      }
      // Refresh an existing seed only when the row actually changed.
      if (
        existing?.__seed &&
        existing.validationEnabled === validationEnabled &&
        existing.ticket?.work_started_at === t.work_started_at &&
        (existing.ticket === t || (t.updated_at && existing.ticket?.updated_at === t.updated_at && existing.ticket?.status === t.status))
      ) continue;

      queryClient.setQueryData(
        key,
        {
          __seed: true,
          ticket: t,
          currentUserRole: null,
          comments: [],
          activities: [],
          escalationLogs: [],
          validationEnabled,
          userNameMap: {},
          availableMSTs: [],
          procurementRequests: [],
          procurementLogs: [],
          priceVisibilitySettings: [],
        },
        { updatedAt: 1 }
      );
    }
  }, [data, propertyId]);

const hasMore = data?.hasMore ?? false;
const statusCounts = statusCountsData ?? defaultCounts;
// Until real counts arrive, show no numbers rather than misleading zeros.
const countsReady = statusCountsData != null;

const [loadingMore, setLoadingMore] = useState(false);
const loadingMoreRef = useRef(false);

const loadMore = async () => {
  if (!hasMore || !propertyId || loadingMoreRef.current || isFetching) return;
  const key = listKey;
  const current: any = queryClient.getQueryData(key);
  if (!current?.tickets) return;
  const offset: number = current.loaded ?? current.tickets.length;

  loadingMoreRef.current = true;
  setLoadingMore(true);
  try {
    const items = await fetchRows(offset, PAGE_SIZE + 1);
    const page = items.slice(0, PAGE_SIZE);
    queryClient.setQueryData(key, (old: any) => {
      // A refetch replaced the entry meanwhile with a different row count: drop
      // this page rather than splice it at the wrong offset.
      if (!old?.tickets || (old.loaded ?? old.tickets.length) !== offset) return old;
      const seen = new Set(old.tickets.map((t: Ticket) => t.id));
      return {
        ...old,
        tickets: [...old.tickets, ...page.filter((t) => !seen.has(t.id))],
        hasMore: items.length > PAGE_SIZE,
        loaded: offset + PAGE_SIZE,
      };
    });
  } catch (err) {
    console.error('Error loading more tickets:', err);
  } finally {
    loadingMoreRef.current = false;
    setLoadingMore(false);
  }
};

// Tracked separately from isFetching so the pull-to-refresh spinner reflects a
// user gesture only, not every background revalidation.
const [isRefreshing, setIsRefreshing] = useState(false);

const onRefresh = useCallback(async () => {
  setIsRefreshing(true);
  try {
    // Back to the first page, like the old `setLimit(PAGE_SIZE)`.
    resetPagingRef.current = true;
    // Counts too: a pull must also replace stale / failed counts.
    await Promise.all([refetch(), refetchCounts()]);
  } finally {
    resetPagingRef.current = false;
    setIsRefreshing(false);
  }
}, [refetch, refetchCounts]);

// A new filter is loading while the previous filter's rows stay on screen.
const showUpdating = !!isPlaceholderData && isFetching && !isRefreshing && !loadingMore;

  // Users for Raised By / Assigned To filters. A cached query keyed only on the
  // property (it depends on nothing else), so revisiting the list costs nothing.
  const { data: filterUsersData } = useServerQuery<{ id: string; full_name: string }[]>(
    [...queryKeys.property.tickets(propertyId), 'filter-users'],
    async () => {
      const res = await serverApi.query<{ user_id: string; users?: { id: string; full_name: string } }>({
        table: 'property_memberships',
        action: 'select',
        select: 'user_id, users:user_id(id, full_name)',
        filters: [
          { op: 'eq', column: 'property_id', value: propertyId },
          { op: 'eq', column: 'is_active', value: true }
        ],
      });
      if (res.error) throw new Error(res.error.message);
      const users = (res.data ?? [])
        .map((m: any) => ({ id: m.users?.id, full_name: m.users?.full_name }))
        .filter((u: any) => u.id && u.full_name);
      // Deduplicate by id
      const seen = new Set<string>();
      return users.filter((u: any) => {
        if (seen.has(u.id)) return false;
        seen.add(u.id);
        return true;
      });
    },
    {
      enabled: isValidProperty && propertyId !== 'all',
      staleTime: 1000 * 60 * 30,
    }
  );
  const allUsers = useMemo(
    () => (isValidProperty && propertyId !== 'all' ? filterUsersData ?? [] : []),
    [filterUsersData, isValidProperty, propertyId]
  );

  // Override status filter to 'all' when entering needs-attention mode
  useEffect(() => {
    if (isNeedsAttentionMode && statusFilter !== 'all') {
      setStatusFilter('all');
    }
  }, [isNeedsAttentionMode]);

  // ---- Card actions: Edit / Delete (web TicketsView handleEditSubmit / handleDelete) ----
  const actionTicket = useMemo(
    () => (actionTicketId ? (data?.tickets ?? []).find((t: Ticket) => t.id === actionTicketId) ?? null : null),
    [actionTicketId, data]
  );

  /** Apply `fn` to every cached list page of this screen (status-count entries are skipped). */
  const updateCachedLists = useCallback((fn: (rows: Ticket[]) => Ticket[]) => {
    queryClient.setQueriesData(
      { queryKey: queryKeys.property.tickets(propertyId) },
      (old: any) => (old && Array.isArray(old.tickets) ? { ...old, tickets: fn(old.tickets) } : old)
    );
  }, [propertyId]);

  const savingEditRef = useRef(false);
  const handleEditSave = useCallback(async (title: string, description: string) => {
    if (!editingTicket || savingEditRef.current) return;
    savingEditRef.current = true;
    setSavingEdit(true);
    setEditError(null);
    const res = await ticketService.updateTicket(editingTicket.id, { title, description });
    savingEditRef.current = false;
    setSavingEdit(false);
    if (res.error) {
      setEditError(friendlyError(res.error, "Couldn't save your changes."));
      return;
    }
    const id = editingTicket.id;
    const patch = { title, ...(description ? { description } : {}) };
    updateCachedLists((rows) => rows.map((t) => (t.id === id ? { ...t, ...patch } : t)));
    queryClient.setQueryData(queryKeys.property.ticketDetail(id), (old: any) =>
      old?.ticket ? { ...old, ticket: { ...old.ticket, ...patch } } : old
    );
    setEditingTicket(null);
    // Revalidate every ticket list (other properties / "all" included)
    queryClient.invalidateQueries({ queryKey: ['tickets'] });
    toast.success('Request updated');
  }, [editingTicket, updateCachedLists]);

  const confirmDelete = useCallback((ticket: Ticket) => {
    Alert.alert(
      'Delete request',
      `Are you sure you want to delete ${ticket.ticket_number ? `#${ticket.ticket_number}` : 'this ticket'}? This cannot be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            const res = await ticketService.deleteTicket(ticket.id);
            if (res.error) {
              toast.fromError(res.error, "Couldn't delete this request.");
              return;
            }
            updateCachedLists((rows) => rows.filter((t) => t.id !== ticket.id));
            queryClient.removeQueries({ queryKey: queryKeys.property.ticketDetail(ticket.id) });
            // Lists and status counts
            queryClient.invalidateQueries({ queryKey: ['tickets'] });
            toast.success('Request deleted');
          },
        },
      ]
    );
  }, [updateCachedLists]);

  // useCallback: a fresh renderItem identity on every render defeats FlashList's
  // own memoisation, so any of this screen's many useState values changing
  // re-rendered every visible row. `router` and `propertyId` are the only things
  // it closes over, and both are stable.
  const renderTicket = useCallback(({ item, index }: { item: Ticket; index: number }) => {
    const logs = item.ticket_escalation_logs;
    let escalationChain: { name: string; avatar?: string | null }[] | undefined;
    if (logs && logs.length > 0) {
      const sorted = [...logs].sort(
        (a, b) => new Date(a.escalated_at).getTime() - new Date(b.escalated_at).getTime()
      );
      escalationChain = [];
      sorted.forEach((log, i) => {
        if (i === 0 && log.from_employee?.full_name) {
          escalationChain!.push({ name: log.from_employee.full_name, avatar: log.from_employee.user_photo_url ?? undefined });
        }
        if (log.to_employee?.full_name) {
          escalationChain!.push({ name: log.to_employee.full_name, avatar: log.to_employee.user_photo_url ?? undefined });
        }
      });
      if (escalationChain.length === 0) escalationChain = undefined;
    }
    const hasMaterial = (item.material_requests?.length ?? 0) > 0;
    const materialCount = item.material_requests?.length ?? 0;
    // Web TicketsView: creator is a tenant / super tenant of this ticket's property
    const raisedByTenant = (item.creator?.property_memberships ?? []).some(
      (m) => m.property_id === item.property_id && ['tenant', 'super_tenant'].includes(String(m.role ?? '').toLowerCase())
    );
    const hasActions = canEditTicketContent(permissionCtx, item) || canDeleteTicket(permissionCtx, item);
    const floor = (item as any).floor_number;
    const place = floor != null && String(floor).trim() !== '' ? `Floor ${floor}` : (item as any).location ?? null;
    return (
      <View>
      <TicketRow
        title={item.title}
        status={item.status}
        validationEnabled={isTicketValidationEnabled(item)}
        assigned={!!(item.assigned_to || item.assignee)}
        workStartedAt={item.work_started_at}
        priority={item.priority ?? 'medium'}
        ticketNumber={formatTicketNumber(item)}
        createdAt={item.created_at}
        updatedAt={item.updated_at}
        resolvedAt={item.resolved_at}
        assignedTo={item.assignee?.full_name}
        assignedPhoto={item.assignee?.user_photo_url}
        raisedBy={item.creator?.full_name}
        raisedByPhoto={item.creator?.user_photo_url}
        photoUrl={item.photo_before_url ?? undefined}
        slaDeadline={item.sla_deadline}
        slaBreached={item.sla_breached}
        slaPaused={item.sla_paused}
        slaPauseReason={item.sla_pause_reason}
        vendorTagged={item.needs_vendor_procurement}
        raisedByTenant={raisedByTenant}
        isInternal={isInternalTicket(item)}
        materialCount={materialCount}
        escalated={!!escalationChain && escalationChain.length > 1}
        escalationChain={escalationChain}
        place={place}
        propertyName={propertyId === 'all' ? item.property?.name : undefined}
        onPress={() => router.push(`/property/${propertyId}/tickets/${item.id}`)}
        onMorePress={hasActions ? () => setActionTicketId(item.id) : undefined}
      />
      </View>
    );
  }, [propertyId, router, permissionCtx]);

  const cardBg = isDark ? 'rgba(30,38,55,0.88)' : 'rgba(255,255,255,0.88)';
  const textPrimary = isDark ? '#F0F4F8' : '#1A2332';
  const textSecondary = isDark ? '#A0AEC0' : '#64748B';
  const borderColor = isDark ? 'rgba(80,100,130,0.30)' : 'rgba(180,195,210,0.35)';

  const advancedCount = [dateRange !== 'all', ticketTypeFilter !== 'all', categoryFilter !== 'all', sortBy !== 'newest', raisedByFilter !== 'all', assignedToFilter !== 'all', floorFilter !== 'all', materialFilter !== 'all'].filter(Boolean).length;
  const dateLabel = dateRange === 'custom' ? customRangeLabel(dateFrom, dateTo) : (DATE_RANGES.find((d) => d.key === dateRange)?.label ?? 'All Time');
  const typeLabel = TYPE_FILTERS.find((d) => d.key === ticketTypeFilter)?.label ?? 'All Types';

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      {embeddedPropertyId ? null : <Stack.Screen options={{ headerShown: false }} />}

      <View style={[styles.container, { paddingBottom: 0, backgroundColor: OC.bg }]}>
        <View style={[tl.head, { paddingTop: insets.top + 10 }]}>
          <View style={tl.headRow}>
            <Pressable onPress={moduleBack} style={tl.round} accessibilityRole="button" accessibilityLabel="Go back">
              <ChevronLeft size={22} color={OC.text} />
            </Pressable>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={tl.title}>{isNeedsAttentionMode ? 'Needs attention' : 'Tickets'}</Text>
              <Text style={tl.sub} numberOfLines={1}>
                {isNeedsAttentionMode
                  ? `${propertyLabel ? `${propertyLabel} · ` : ''}Critical, tenant & stale tickets`
                  : countsReady
                    ? `${propertyLabel ? `${propertyLabel} · ` : ''}${statusCounts[statusFilter] ?? 0} ${statusFilter === 'all' ? 'requests' : (FILTER_TABS.find((t) => t.key === statusFilter)?.label ?? '').toLowerCase()}${statusCounts.sla ? ` · ${statusCounts.sla} past SLA` : ''}`
                    : `${propertyLabel ? `${propertyLabel} · ` : ''}Counting requests…`}
              </Text>
            </View>
            <Pressable onPress={() => setShowCreateModal(true)} style={[tl.round, { backgroundColor: OC.navy }]} accessibilityLabel="Raise a request">
              <Plus size={22} color="#fff" />
            </Pressable>
          </View>

          <FilterBar query={searchQuery} onQuery={setSearchQuery} placeholder="Search title or ticket number" activeCount={advancedCount} onOpen={() => setShowFilterModal(true)} />

          {!isNeedsAttentionMode ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginHorizontal: -20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 8 }}>
              {FILTER_TABS.map((tab) => {
                const on = statusFilter === tab.key;
                const n = statusCounts[tab.key] ?? 0;
                const warn = (tab.key === 'sla' || tab.key === 'pending') && n > 0;
                return (
                  <Pressable
                    key={tab.key}
                    onPress={() => {
                      if (!on) haptics.select();
                      setStatusFilter(tab.key);
                    }}
                    style={[tl.tab, on && tl.tabOn]}
                    accessibilityRole="tab"
                    accessibilityState={{ selected: on }}
                  >
                    <Text style={[tl.tabText, on && { color: '#fff' }]}>{tab.label}</Text>
                    {/* Owner 2026-12-14 (loading animations): a shimmering spot while counts load, then the
                        number counts up instead of popping in. */}
                    {countsReady ? (
                      <View style={[tl.count, on ? { backgroundColor: 'rgba(255,255,255,0.22)' } : warn ? { backgroundColor: '#FDECEC' } : null]}>
                        <CountUp value={n} duration={600} style={[tl.countText, on ? { color: '#fff' } : warn ? { color: '#BE123C' } : null]} />
                      </View>
                    ) : (
                      <SkeletonBar width={22} height={16} style={{ marginLeft: 6, opacity: on ? 0.5 : 1 }} />
                    )}
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : null}

          {/* Owner 2026-11-20: date range and type moved into Filters; here only what is active, removable. */}
          {dateRange !== 'all' || ticketTypeFilter !== 'all' ? (
            <View style={tl.activeRow}>
              {dateRange !== 'all' ? (
                <Pressable onPress={() => { haptics.select(); setDateRange('all'); }} style={tl.activeChip} accessibilityLabel={`Remove ${dateLabel}`}>
                  <Calendar size={13} color={OC.primaryDark} />
                  <Text style={tl.activeText} numberOfLines={1}>{dateLabel}</Text>
                  <XIcon size={13} color={OC.primaryDark} />
                </Pressable>
              ) : null}
              {ticketTypeFilter !== 'all' ? (
                <Pressable onPress={() => { haptics.select(); setTicketTypeFilter('all'); }} style={tl.activeChip} accessibilityLabel={`Remove ${typeLabel}`}>
                  <Filter size={13} color={OC.primaryDark} />
                  <Text style={tl.activeText} numberOfLines={1}>{typeLabel}</Text>
                  <XIcon size={13} color={OC.primaryDark} />
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* Tap outside an open dropdown closes it */}
        {(showDateFilter || showTypeFilter) && (
          <Pressable
            style={[StyleSheet.absoluteFill, { zIndex: 90 }]}
            onPress={() => { setShowDateFilter(false); setShowTypeFilter(false); }}
            accessibilityLabel="Close filter menu"
          />
        )}

        {showDateFilter && (
          <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={[tl.drop, { top: dropdownTop, left: 20 }]}>
            {DATE_RANGES.map((opt) => {
              const on = dateRange === opt.key;
              return (
                <Pressable
                  key={opt.key}
                  style={[tl.dropRow, on && tl.dropRowOn]}
                  onPress={() => {
                    setShowDateFilter(false);
                    if (opt.key === 'custom') setShowDateRangeSheet(true);
                    else setDateRange(opt.key);
                  }}
                >
                  <Text style={[tl.dropText, on && { color: OC.text }]}>{opt.key === 'custom' && dateRange === 'custom' ? `Custom: ${customRangeLabel(dateFrom, dateTo)}` : opt.label}</Text>
                  {on ? <Ionicons name="checkmark" size={16} color={OC.primaryDark} /> : null}
                </Pressable>
              );
            })}
          </Animated.View>
        )}

        {showTypeFilter && (
          <Animated.View entering={FadeIn.duration(150)} exiting={FadeOut.duration(120)} style={[tl.drop, { top: dropdownTop, right: 20 }]}>
            {TYPE_FILTERS.map((type) => {
              const on = ticketTypeFilter === type.key;
              return (
                <Pressable key={type.key} style={[tl.dropRow, on && tl.dropRowOn]} onPress={() => { setTicketTypeFilter(type.key); setShowTypeFilter(false); }}>
                  <Text style={[tl.dropText, on && { color: OC.text }]}>{type.label}</Text>
                  {on ? <Ionicons name="checkmark" size={16} color={OC.primaryDark} /> : null}
                </Pressable>
              );
            })}
          </Animated.View>
        )}

        {/* Ticket List */}
        {isError && !isFetching && displayedTickets.length === 0 ? (
          <OpsState kind={stateKind(error)} title={stateKind(error) === 'error' ? "Couldn't load requests" : undefined} onRetry={() => refetch()} />
        ) : (!isValidProperty || isLoading || isFetching || !data) && displayedTickets.length === 0 ? (
          <ScrollView style={{ flex: 1, width: '100%' }} showsVerticalScrollIndicator={false} contentContainerStyle={styles.listContent}>
            {[1, 2, 3, 4, 5].map((i) => (
              <TicketListItemSkeleton key={i} />
            ))}
          </ScrollView>
        ) : displayedTickets.length === 0 ? (
          <OpsEmpty
            icon={TicketIcon}
            title={isNeedsAttentionMode ? 'Nothing needs attention' : statusFilter === 'open' ? 'No open requests' : statusFilter === 'all' ? 'No requests yet' : `No ${(FILTER_TABS.find((t) => t.key === statusFilter)?.label ?? '').toLowerCase()} requests`}
            sub={isNeedsAttentionMode ? 'No critical, client or stale tickets right now.' : 'New requests raised at this property show here.'}
            query={searchQuery}
            filtered={advancedCount > 0}
            onClear={() => {
              setSearchQuery('');
              setDateRange('all');
              setTicketTypeFilter('all');
              setCategoryFilter('all');
              setSortBy('newest');
              setRaisedByFilter('all');
              setAssignedToFilter('all');
              setMaterialFilter('all');
              setFloorFilter('all');
            }}
            action={{ label: 'Raise a request', onPress: () => setShowCreateModal(true) }}
          />
        ) : (
          <Animated.View key={`${statusFilter}|${dateRange}|${ticketTypeFilter}`} style={{ flex: 1, width: '100%' }}>
          {/* No entering animations here or on rows: in FlashList a recycled cell can keep opacity 0 on Android
              (2026-11-22 and 2026-11-24: blank space where the first ticket card should be). */}
          {showUpdating && (
            <Animated.View
              entering={FadeIn.duration(150)}
              exiting={FadeOut.duration(150)}
              pointerEvents="none"
              style={[styles.updatingPill, { backgroundColor: cardBg, borderColor }]}
            >
              <ActivityIndicator size="small" color={OC.primaryDark} />
              <Text style={[styles.updatingText, { color: textSecondary }]}>Updating…</Text>
            </Animated.View>
          )}
          <FlashList
            onLoad={() => { if (__DEV__ && (globalThis as any).__tabTapAt) { console.log(`[perf] tickets list drawn +${Date.now() - (globalThis as any).__tabTapAt}ms after tap`); (globalThis as any).__tabTapAt = 0; } }}
            data={displayedTickets}
            style={showUpdating ? { opacity: 0.6 } : undefined}
            renderItem={renderTicket}
            keyExtractor={(item) => item.id}
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.listContent}
            refreshControl={
              <RefreshControl
                // Only a user-initiated pull shows the spinner. Bound to
                // isFetching, every background refresh rendered as a full
                // pull-to-refresh, so the screen read as "loading" even with data
                // already on it.
                refreshing={isRefreshing}
                onRefresh={onRefresh}
                tintColor={OC.primary}
                colors={[OC.primaryDark]}
                progressBackgroundColor={isDark ? '#1E2633' : '#FFFFFF'}
              />
            }
            onEndReached={loadMore}
            onEndReachedThreshold={0.3}
            ListFooterComponent={
              loadingMore ? (
                <View style={styles.loadingMore}>
                  <ActivityIndicator size="small" color={OC.primaryDark} />
                </View>
              ) : hasMore ? (
                <TouchableOpacity style={styles.loadMoreBtn} onPress={loadMore}>
                  <Text style={styles.loadMoreBtnText}>Load More</Text>
                </TouchableOpacity>
              ) : null
            }
          />
          </Animated.View>
        )}


      </View>

        <TicketCreateModal
          isOpen={showCreateModal}
          onClose={() => setShowCreateModal(false)}
          propertyId={propertyId ?? ''}
          organizationId={orgId}
          role={(membership as any)?.role === 'org_super_admin' ? 'super_admin' : ((membership as any)?.role === 'property_admin' ? 'admin' : ((membership as any)?.role === 'tenant' ? 'tenant' : 'staff'))}
          onSuccess={() => refetch()}
        />

        {/* Filter sheet */}
        <AppSheet
          visible={showFilterModal}
          onClose={() => setShowFilterModal(false)}
          title="Filters"
          maxHeight="85%"
          footer={
                <View style={{ flexDirection: 'row', gap: 12 }}>
                  <TouchableOpacity
                    style={{ flex: 1, paddingVertical: 14, alignItems: 'center', backgroundColor: '#F1F5F9', borderRadius: 16 }}
                    onPress={() => {
                      setSearchQuery('');
                      setDateRange('all');
                      setTicketTypeFilter('all');
                      setCategoryFilter('all');
                      setSortBy('newest');
                      setRaisedByFilter('all');
                      setAssignedToFilter('all');
                      setMaterialFilter('all');
                      setFloorFilter('all');
                    }}
                  >
                    <Text style={{ color: '#64748B', fontFamily: 'Urbanist-Bold', fontSize: 14 }}>Clear All</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={{ flex: 1.5, paddingVertical: 14, alignItems: 'center', backgroundColor: OC.navy, borderRadius: 16 }}
                    onPress={() => {
                      setShowFilterModal(false);
                      refetch();
                    }}
                  >
                    <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 14 }}>{advancedCount ? `Show results · ${advancedCount} on` : 'Show results'}</Text>
                  </TouchableOpacity>
                </View>
          }
        >
                  {/* When */}
                  <View style={{ marginBottom: 16 }}>
                    <Text style={[styles.filterLabel, { color: textSecondary }]}>When</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {DATE_RANGES.map((opt) => {
                        const on = dateRange === opt.key;
                        return (
                          <Pressable
                            key={opt.key}
                            onPress={() => {
                              haptics.select();
                              if (opt.key === 'custom') { setShowFilterModal(false); setTimeout(() => setShowDateRangeSheet(true), 250); }
                              else setDateRange(opt.key);
                            }}
                            style={[tl.sheetChip, on && tl.sheetChipOn]}
                          >
                            <Text style={[tl.sheetChipText, on && { color: '#fff' }]}>
                              {opt.key === 'custom' && dateRange === 'custom' ? customRangeLabel(dateFrom, dateTo) : opt.label.replace('…', '')}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  {/* Type */}
                  <View style={{ marginBottom: 16 }}>
                    <Text style={[styles.filterLabel, { color: textSecondary }]}>Type</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {TYPE_FILTERS.filter((t) => t.key !== 'has_material').map((t) => {
                        const on = ticketTypeFilter === t.key;
                        return (
                          <Pressable key={t.key} onPress={() => { haptics.select(); setTicketTypeFilter(t.key); }} style={[tl.sheetChip, on && tl.sheetChipOn]}>
                            <Text style={[tl.sheetChipText, on && { color: '#fff' }]}>{t.key === 'all' ? 'All' : t.label}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  </View>

                  {/* Category */}
                  <View style={{ marginBottom: 16 }}>
                    <Text style={[styles.filterLabel, { color: textSecondary }]}>Category</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {CATEGORIES.map(cat => (
                        <TouchableOpacity
                          key={cat.value}
                          style={{
                            paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
                            backgroundColor: categoryFilter === cat.value
                              ? (isDark ? 'rgba(112,143,150,0.2)' : OC.primaryDark)
                              : (isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9'),
                            borderWidth: 1,
                            borderColor: categoryFilter === cat.value ? OC.primaryDark : (isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0'),
                          }}
                          onPress={() => setCategoryFilter(cat.value)}
                        >
                          <Text style={{
                            fontFamily: categoryFilter === cat.value ? 'Urbanist-Bold' : 'Urbanist-Medium', fontSize: 12,
                            color: categoryFilter === cat.value ? (isDark ? OC.primaryLight : '#FFFFFF') : textSecondary
                          }}>
                            {cat.label}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>

                  {/* Sort By */}
                  <View style={{ marginBottom: 16 }}>
                    <Text style={[styles.filterLabel, { color: textSecondary }]}>Sort By</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {SORT_OPTIONS.map(opt => (
                        <TouchableOpacity
                          key={opt.value}
                          style={{
                            paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
                            backgroundColor: sortBy === opt.value
                              ? (isDark ? 'rgba(112,143,150,0.2)' : OC.primaryDark)
                              : (isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9'),
                            borderWidth: 1,
                            borderColor: sortBy === opt.value ? OC.primaryDark : (isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0'),
                          }}
                          onPress={() => setSortBy(opt.value)}
                        >
                          <Text style={{
                            fontFamily: sortBy === opt.value ? 'Urbanist-Bold' : 'Urbanist-Medium', fontSize: 12,
                            color: sortBy === opt.value ? (isDark ? OC.primaryLight : '#FFFFFF') : textSecondary
                          }}>
                            {opt.label}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>

                  {/* Material Filter */}
                  <View style={{ marginBottom: 16 }}>
                    <Text style={[styles.filterLabel, { color: textSecondary }]}>Material</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                      {MATERIAL_FILTERS.map(opt => (
                        <TouchableOpacity
                          key={opt.key}
                          style={{
                            paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
                            backgroundColor: materialFilter === opt.key
                              ? (isDark ? 'rgba(112,143,150,0.2)' : OC.primaryDark)
                              : (isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9'),
                            borderWidth: 1,
                            borderColor: materialFilter === opt.key ? OC.primaryDark : (isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0'),
                          }}
                          onPress={() => setMaterialFilter(opt.key)}
                        >
                          <Text style={{
                            fontFamily: materialFilter === opt.key ? 'Urbanist-Bold' : 'Urbanist-Medium', fontSize: 12,
                            color: materialFilter === opt.key ? (isDark ? OC.primaryLight : '#FFFFFF') : textSecondary
                          }}>
                            {opt.label}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>

                  {/* Floor (web floorNumber filter) */}
                  {floorChoices.length > 1 && (
                    <View style={{ marginBottom: 16 }}>
                      <Text style={[styles.filterLabel, { color: textSecondary }]}>Floor</Text>
                      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {floorChoices.map(opt => {
                          const active = floorFilter === opt.key;
                          return (
                            <TouchableOpacity
                              key={opt.key}
                              style={{
                                flexDirection: 'row', alignItems: 'center', gap: 4,
                                paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
                                backgroundColor: active
                                  ? (isDark ? 'rgba(112,143,150,0.2)' : OC.primaryDark)
                                  : (isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9'),
                                borderWidth: 1,
                                borderColor: active ? OC.primaryDark : (isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0'),
                              }}
                              onPress={() => setFloorFilter(opt.key)}
                            >
                              {opt.key !== 'all' && (
                                <Ionicons name="business-outline" size={12} color={active ? (isDark ? OC.primaryLight : '#FFFFFF') : textSecondary} />
                              )}
                              <Text style={{
                                fontFamily: active ? 'Urbanist-Bold' : 'Urbanist-Medium', fontSize: 12,
                                color: active ? (isDark ? OC.primaryLight : '#FFFFFF') : textSecondary
                              }}>
                                {opt.label}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </View>
                  )}

                  {/* Raised By */}
                  {allUsers.length > 0 && (
                    <View style={{ marginBottom: 16 }}>
                      <Text style={[styles.filterLabel, { color: textSecondary }]}>Raised By</Text>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                        <TouchableOpacity
                          style={{
                            paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
                            backgroundColor: raisedByFilter === 'all'
                              ? (isDark ? 'rgba(112,143,150,0.2)' : OC.primaryDark)
                              : (isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9'),
                            borderWidth: 1,
                            borderColor: raisedByFilter === 'all' ? OC.primaryDark : (isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0'),
                          }}
                          onPress={() => setRaisedByFilter('all')}
                        >
                          <Text style={{
                            fontFamily: raisedByFilter === 'all' ? 'Urbanist-Bold' : 'Urbanist-Medium', fontSize: 12,
                            color: raisedByFilter === 'all' ? (isDark ? OC.primaryLight : '#FFFFFF') : textSecondary
                          }}>All</Text>
                        </TouchableOpacity>
                        {allUsers.map(u => (
                          <TouchableOpacity
                            key={u.id}
                            style={{
                              paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
                              backgroundColor: raisedByFilter === u.id
                                ? (isDark ? 'rgba(112,143,150,0.2)' : OC.primaryDark)
                                : (isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9'),
                              borderWidth: 1,
                              borderColor: raisedByFilter === u.id ? OC.primaryDark : (isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0'),
                            }}
                            onPress={() => setRaisedByFilter(u.id)}
                          >
                            <Text style={{
                              fontFamily: raisedByFilter === u.id ? 'Urbanist-Bold' : 'Urbanist-Medium', fontSize: 12,
                              color: raisedByFilter === u.id ? (isDark ? OC.primaryLight : '#FFFFFF') : textSecondary
                            }}>{u.full_name}</Text>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    </View>
                  )}

                  {/* Assigned To */}
                  {allUsers.length > 0 && (
                    <View style={{ marginBottom: 16 }}>
                      <Text style={[styles.filterLabel, { color: textSecondary }]}>Assigned To</Text>
                      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                        <TouchableOpacity
                          style={{
                            paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
                            backgroundColor: assignedToFilter === 'all'
                              ? (isDark ? 'rgba(112,143,150,0.2)' : OC.primaryDark)
                              : (isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9'),
                            borderWidth: 1,
                            borderColor: assignedToFilter === 'all' ? OC.primaryDark : (isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0'),
                          }}
                          onPress={() => setAssignedToFilter('all')}
                        >
                          <Text style={{
                            fontFamily: assignedToFilter === 'all' ? 'Urbanist-Bold' : 'Urbanist-Medium', fontSize: 12,
                            color: assignedToFilter === 'all' ? (isDark ? OC.primaryLight : '#FFFFFF') : textSecondary
                          }}>All</Text>
                        </TouchableOpacity>
                        {allUsers.map(u => (
                          <TouchableOpacity
                            key={u.id}
                            style={{
                              paddingHorizontal: 14, paddingVertical: 8, borderRadius: 20,
                              backgroundColor: assignedToFilter === u.id
                                ? (isDark ? 'rgba(112,143,150,0.2)' : OC.primaryDark)
                                : (isDark ? 'rgba(255,255,255,0.05)' : '#F1F5F9'),
                              borderWidth: 1,
                              borderColor: assignedToFilter === u.id ? OC.primaryDark : (isDark ? 'rgba(255,255,255,0.1)' : '#E2E8F0'),
                            }}
                            onPress={() => setAssignedToFilter(u.id)}
                          >
                            <Text style={{
                              fontFamily: assignedToFilter === u.id ? 'Urbanist-Bold' : 'Urbanist-Medium', fontSize: 12,
                              color: assignedToFilter === u.id ? (isDark ? OC.primaryLight : '#FFFFFF') : textSecondary
                            }}>{u.full_name}</Text>
                          </TouchableOpacity>
                        ))}
                      </ScrollView>
                    </View>
                  )}
        </AppSheet>

        {/* Custom date range (web dateFrom / dateTo) */}
        <DateRangeSheet
          visible={showDateRangeSheet}
          isDark={isDark}
          colors={colors}
          initialFrom={dateFrom}
          initialTo={dateTo}
          onClose={() => setShowDateRangeSheet(false)}
          onApply={(from, to) => {
            setShowDateRangeSheet(false);
            setDateFrom(from);
            setDateTo(to);
            // An empty range is the same as "All Time"
            setDateRange(from || to ? 'custom' : 'all');
          }}
        />

        {/* Card actions: overflow button / long-press */}
        <TicketActionsSheet
          visible={!!actionTicket}
          isDark={isDark}
          ticketNumber={actionTicket?.ticket_number}
          title={actionTicket?.title}
          canEdit={!!actionTicket && canEditTicketContent(permissionCtx, actionTicket)}
          canDelete={!!actionTicket && canDeleteTicket(permissionCtx, actionTicket)}
          onClose={() => setActionTicketId(null)}
          onView={() => {
            const id = actionTicket?.id;
            setActionTicketId(null);
            if (id) router.push(`/property/${propertyId}/tickets/${id}`);
          }}
          // iOS cannot present a modal / alert while another modal is still
          // dismissing, so the follow-up waits for the sheet's slide-out.
          onEdit={() => {
            const t = actionTicket;
            setActionTicketId(null);
            if (t) setTimeout(() => { setEditError(null); setEditingTicket(t); }, MODAL_HANDOFF_MS);
          }}
          onDelete={() => {
            const t = actionTicket;
            setActionTicketId(null);
            if (t) setTimeout(() => confirmDelete(t), MODAL_HANDOFF_MS);
          }}
        />

        <TicketEditModal
          visible={!!editingTicket}
          isDark={isDark}
          initialTitle={editingTicket?.title ?? ''}
          initialDescription={editingTicket?.description ?? ''}
          saving={savingEdit}
          error={editError}
          onClose={() => { if (!savingEdit) setEditingTicket(null); }}
          onSave={handleEditSave}
        />

    </View>
  );
}

const makeStyles = (tp: ThemedPalette) => StyleSheet.create({
  container: { flex: 1 },
  header: {
    paddingHorizontal: 20,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: tp.line(0.1),
  },
  headerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 20,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: tp.fill(0.1),
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitleMain: {
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
    letterSpacing: 0.5,
  },
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerAddBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: tp.fill(0.1),
    justifyContent: 'center',
    alignItems: 'center',
  },
  tabBarContainer: {
    marginTop: 0,
  },
  tabScroll: {
    gap: 8,
    flexDirection: 'row',
  },
  tab: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 14,
    flexDirection: 'row',
    alignItems: 'center',
  },
  tabText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 14,
  },
  countBadge: {
    marginLeft: 8,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    minWidth: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countBadgeText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
  },
  dateFilterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  dateFilterBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    borderWidth: 1,
    backgroundColor: tp.fill(0.05),
  },
  dateFilterLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
  },
  updatingPill: {
    position: 'absolute',
    top: 8,
    alignSelf: 'center',
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    elevation: 3,
  },
  updatingText: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  dateFilterDropdown: {
    position: 'absolute',
    top: 180,
    left: 20,
    right: 20,
    borderRadius: 16,
    borderWidth: 1,
    zIndex: 100,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.2,
    shadowRadius: 20,
    elevation: 10,
  },
  dateFilterOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  dateFilterOptionText: {
    fontSize: 14,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  listContent: {
    paddingTop: 4,
    paddingHorizontal: 16,
    paddingBottom: 110,
  },
  loadingMore: {
    paddingVertical: 16,
    alignItems: 'center',
  },
  loadMoreBtn: {
    marginVertical: 16,
    alignSelf: 'center',
    paddingHorizontal: 24,
    paddingVertical: 10,
    backgroundColor: OC.primaryDark,
    borderRadius: 20,
  },
  loadMoreBtnText: {
    color: '#FFF',
    fontFamily: 'Urbanist-Bold', fontSize: 13,
  },
  emptyState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 40,
  },
  emptyTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
    marginTop: 16,
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 24,
  },
  emptyCreateBtn: {
    paddingHorizontal: 24,
    paddingVertical: 12,
    backgroundColor: OC.primaryDark,
    borderRadius: 12,
  },
  emptyCreateBtnText: {
    color: '#FFF',
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  fab: {
    position: 'absolute',
    bottom: 24,
    right: 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: OC.primaryDark,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 6,
  },
  filterModalContent: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: 34,
    maxHeight: '85%',
  },
  filterLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 8,
  },
  modalContainer: { flex: 1 },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderBottomWidth: 1,
  },
  modalCloseBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: 'rgba(124,185,168,0.1)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  modalTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 16,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  modalForm: { flex: 1 },
  field: { marginBottom: 20 },
  label: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 8,
  },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    fontSize: 15,
  },
  textArea: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    fontSize: 15,
    height: 120,
    textAlignVertical: 'top',
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    flexWrap: 'wrap',
  },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
  },
  chipText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
  },
  mediaPlaceholder: {
    height: 100,
    borderStyle: 'dashed',
    borderWidth: 2,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  mediaPlaceholderText: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
  },
  mediaPreview: {
    height: 160,
    borderRadius: 12,
    overflow: 'hidden',
    position: 'relative',
  },
  previewImage: {
    width: '100%',
    height: '100%',
  },
  removeMedia: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  errorText: {
    color: '#EF4444',
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    textAlign: 'center',
    marginBottom: 16,
  },
  submitBtn: {
    flexDirection: 'row',
    backgroundColor: '#7CB9A8',
    padding: 18,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    marginTop: 8,
    marginBottom: 40,
  },
  submitBtnDisabled: {
    opacity: 0.5,
  },
  submitBtnText: {
    color: '#FFF',
    fontFamily: 'Urbanist-Bold', fontSize: 15,
    textTransform: 'uppercase',
    letterSpacing: 1,
  },
  successView: {
    alignItems: 'center',
    paddingVertical: 60,
  },
  successText: {
    fontFamily: 'Poppins-SemiBold', fontSize: 22,
    marginTop: 20,
    marginBottom: 8,
  },
  successSubtext: {
    fontSize: 14,
    textAlign: 'center',
  },
});
const useStyles = createThemedStyles(makeStyles);

/** Figma ticket list header (Ops design tokens). */
const tl = StyleSheet.create({
  activeRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  activeChip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 32, paddingHorizontal: 12, borderRadius: 999, backgroundColor: '#E6EEF0' },
  activeText: { fontFamily: 'Urbanist-Bold', fontSize: 13, color: OC.primaryDark, maxWidth: 180 },
  sheetChip: { paddingHorizontal: 14, height: 36, justifyContent: 'center', borderRadius: 999, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#E2E8F0' },
  sheetChipOn: { backgroundColor: OC.navy, borderColor: OC.navy },
  sheetChipText: { fontFamily: 'Urbanist-Bold', fontSize: 13, color: OC.textMuted },
  head: { paddingHorizontal: 20, paddingBottom: 12, gap: 14, backgroundColor: OC.bg },
  headRow: { flexDirection: 'row', alignItems: 'center' },
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  title: { fontFamily: OF.display, fontSize: 24, lineHeight: 30, color: OC.text },
  sub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  tab: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, borderRadius: 14, paddingLeft: 14, paddingRight: 8, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.hairline },
  tabOn: { backgroundColor: OC.navy, borderColor: OC.navy },
  tabText: { fontFamily: OF.display, fontSize: 13, color: OC.text },
  count: { minWidth: 24, height: 22, borderRadius: 11, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: '#F1F5F9' },
  countText: { fontFamily: OF.display, fontSize: 11, color: OC.textMuted },
  pillRow: { flexDirection: 'row', gap: 10 },
  pill: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6, height: 40, borderRadius: 14, paddingHorizontal: 12, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.hairline },
  pillOn: { borderColor: OC.primary, backgroundColor: '#F2F6F7' },
  pillText: { flex: 1, fontFamily: 'Urbanist-Bold', fontSize: 13, color: OC.textMuted },
  drop: { position: 'absolute', zIndex: 100, width: 230, backgroundColor: '#fff', borderRadius: 16, paddingVertical: 6, ...shadowCard, elevation: 8 },
  dropRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 11 },
  dropRowOn: { backgroundColor: '#F2F6F7' },
  dropText: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted },
});
