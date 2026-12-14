// @ts-nocheck

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  StyleSheet,
  ActivityIndicator,
  TextInput,
  Image,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Dimensions,
  Modal,
  StatusBar,
  Share,
  RefreshControl,
  Keyboard,
  Pressable,
  Linking,
} from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { BusySweep, useFillIn } from '@/components/ui/motion';
import { LinearGradient } from 'expo-linear-gradient';
import { AtSign, PackagePlus, Store, UserCog, Search, PauseCircle, ChevronLeft, ChevronRight, MoreHorizontal, Send, Clock, Check, Users, Package, ClipboardList, Tag, QrCode, FileText, Trash2, XCircle, Phone, MessageCircle, MapPin, Plus, Play } from 'lucide-react-native';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import { Segmented } from '@/components/ops/primitives';
import { OpsSheet } from '@/components/ops/Sheets';
import { LightThemeScope } from '@/context/ThemeContext';
import { Image as ExpoImage } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useGlobalSearchParams, useRouter, Stack } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { toast, undoable } from '@/lib/toast';
import { showSuccess } from '@/components/ops/Motion';
import { markOpened } from '@/lib/liveTickets/assigned';
import { canEditTicketContent } from '@/services/ticketService';
import { haptics } from '@/lib/haptics';
import { friendlyError } from '@/lib/errors';
import AppSheet from '@/components/ui/AppSheet';
import IconButton from '@/components/ui/IconButton';
import PageTransition from '@/components/ui/PageTransition';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';

import { Video, ResizeMode } from 'expo-av';
import { serverApi } from '@/lib/serverApi';
import { useTheme, useAuth } from '@/context';
import { useUnreadStore } from '@/stores/unreadStore';
import StatusBadge from '@/components/tickets/StatusBadge';
import TicketAttachmentsView from '@/components/tickets/TicketAttachmentsView';
import SafeBlurView from '@/components/ui/SafeBlurView';


import MediaCaptureModal, { MediaFile } from '@/components/shared/MediaCaptureModal';
import MediaActionsSheet from '@/components/shared/MediaActionsSheet';
import ImagePreviewModal from '@/components/shared/ImagePreviewModal';
import VideoPreviewModal from '@/components/shared/VideoPreviewModal';
import ProcurementCatalogModal from '@/components/procurement/ProcurementCatalogModal';
import { VendorStatusCard, VendorTagSheet } from '@/components/tickets/VendorProcurementCard';
import { compressImage, getStoragePath, getStoragePathForSlot, readFileAsArrayBuffer } from '@/utils/mediaUtils';
import { MOBILE_API_BASE, uploadTicketMedia, deleteTicketMedia, markMaterialRequestDelivered, deleteMaterialRequest, fetchUsersList, actOnMaterialRequestComparative } from '@/utils/api/mobileApi';
import MaterialRequestCard from '@/components/tickets/MaterialRequestCard';
import PopoverMenu, { usePopoverAnchor, type PopoverItem } from '@/components/ops/PopoverMenu';
import TicketTimeline, { buildTimelineEvents } from '@/components/tickets/TicketTimeline';
import TicketChat from '@/components/tickets/TicketChat';
import { isTicketStaffMember, isInternalTicket, isInternalTicketRole, NON_ASSIGNABLE_ROLES, formatTicketNumber } from '@/components/tickets/ticketAccess';
import * as ImagePicker from 'expo-image-picker';
import * as FileSystem from 'expo-file-system';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import * as MediaLibrary from 'expo-media-library';
import { useServerQuery } from '@/hooks/useServerQuery';
import { getTicketProgress } from '@/utils/ticketing/ticketProgress';
import { queryKeys } from '@/utils/queryKeys';
import { queryClient } from '@/utils/queryClient';
import {
  patchTicketEverywhere,
  patchTicketStatusCounts,
  rollbackTicketPatch,
} from '@/utils/ticketing/ticketCache';
import TicketDetailSkeleton from '@/components/tickets/TicketDetailSkeleton';
import { canUserSeePrices, ProcurementPriceVisibilitySetting } from '@/utils/procurement';
import AIClassificationCard from '@/components/tickets/detail/AIClassificationCard';
import SLABreakdownCard from '@/components/tickets/detail/SLABreakdownCard';
import AssetsWorkedOnCard from '@/components/tickets/detail/AssetsWorkedOnCard';
import LogAssetWorkModal from '@/components/tickets/detail/LogAssetWorkModal';
import TicketEscalationBadge from '@/components/escalation/TicketEscalationBadge';
import { MentionPicker, MentionText, mentionQueryFrom, stripMentionQuery } from '@/components/tickets/detail/CommentMentions';
import {
  claimTicket,
  deleteTicket,
  pauseWork,
  resumeWork,
  getMentionUsers,
  resolveWebTicketRole,
  type LinkedAssetEvent,
  type MentionUser,
} from '@/services/ticketDetailService';

import { useThemedPalette, createThemedStyles, type ThemedPalette } from '@/components/shared/themedPalette';
import { resolveStorageUrl } from '@/lib/storageUrl';
interface Ticket {
  id: string;
  title: string;
  description: string;
  status: string;
  priority: string;
  category?: { name: string; code: string } | string;
  skill_group?: { name: string; code: string } | string;
  ticket_number: string;
  created_at: string;
  updated_at: string;
  assigned_at?: string;
  work_started_at?: string;
  resolved_at?: string;
  work_paused: boolean;
  work_pause_reason?: string;
  sla_deadline?: string | null;
  sla_breached?: boolean;
  total_paused_minutes?: number;
  photo_before_url?: string | null;
  photo_after_url?: string | null;
  video_before_url?: string | null;
  video_after_url?: string | null;
  property_id: string;
  organization_id: string;
  /** Raw assigned_to field — the user's UUID (string). Used as fallback when relationship doesn't resolve. */
  assigned_to?: string | null;
  assignee: { id: string; full_name: string; user_photo_url?: string | null; property_memberships?: { role: string; property_id: string }[] } | null;
  creator:  { id: string; full_name: string; email?: string; property_memberships?: { role: string; property_id: string }[] } | null;
  creator_role?: string | null;
  assignee_role?: string | null;
  location?: string;
  internal?: boolean | null;
  is_internal?: boolean | null;
  validation_status?: 'pending' | 'approved' | 'rejected' | null;
  validation_note?: string | null;
  raised_by?: string | null;
  skill_group_id?: string | null;
  sla_hours?: number | null;
  sla_pause_reason?: string | null;
  // AI classification (columns on the ticket row, same as web)
  issue_code?: string | null;
  skill_group_code?: string | null;
  confidence?: string | null;
  confidence_score?: number | null;
  llm_reasoning?: string | null;
  classification_source?: string | null;
  risk_flag?: string | null;
  secondary_category_code?: string | null;
}

interface Comment {
  id: string;
  comment: string;
  created_at: string;
  is_internal: boolean;
  user_id?: string;
  user?: { full_name: string; user_photo_url?: string | null };
}

interface Activity {
  id: string;
  action: string;
  details?: string | null;
  created_at: string;
  performed_by?: string;
  user?: { full_name: string };
}

interface EscalationLog {
  id: string;
  from_level: number;
  to_level: number | null;
  reason: string;
  escalated_at: string;
  from_employee?: { full_name: string } | null;
  to_employee?:  { full_name: string } | null;
}

interface ProcurementActivityLog {
  id: string;
  material_request_id: string;
  action: string;
  status?: string | null;
  notes?: string | null;
  created_at: string;
  user_id?: string | null;
  user?: { full_name: string } | null;
  material_request?: {
    ticket_id?: string | null;
    ticket?: { ticket_number?: string | null; title?: string | null } | null;
  } | null;
}

const PRIORITY_CONFIG: Record<string, { bg: string; text: string; label: string }> = {
  critical: { bg: 'rgba(244,63,94,0.1)',  text: '#F43F5E', label: 'Critical' },
  high:     { bg: 'rgba(249,115,22,0.1)', text: '#F97316', label: 'High' },
  medium:   { bg: 'rgba(245,158,11,0.1)', text: '#F59E0B', label: 'Medium' },
  low:      { bg: 'rgba(148,163,184,0.1)',text: '#94A3B8', label: 'Low' },
};

const STATUS_LABELS: Record<string, string> = {
  open:               'Open',
  waitlist:           'Waitlist',
  assigned:           'Assigned',
  in_progress:        'In Progress',
  pending_validation: 'Pending Approval',
  resolved:           'Resolved',
  closed:             'Closed',
};

// Roles that raise requests rather than service them (same list the web uses).
const REQUESTER_ROLES = ['tenant', 'super_tenant', 'client', 'guest'];

/**
 * Old/new values of an activity row. The table stores them in `old_value` /
 * `new_value` (what the web writes); older mobile rows packed them into a JSON
 * `details` string, so both are read.
 */
function activityValues(act: any): { old_value?: string | null; new_value?: string | null } | null {
  if (act?.details) {
    try { return JSON.parse(act.details); } catch { return null; }
  }
  if (act?.old_value != null || act?.new_value != null) {
    return { old_value: act.old_value ?? null, new_value: act.new_value ?? null };
  }
  return null;
}

/** Pull the server's `{ error }` text out of a "Server error 400: {...}" message. */
function serverErrorText(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const jsonStart = raw.indexOf('{');
  if (jsonStart !== -1) {
    try {
      const parsed = JSON.parse(raw.slice(jsonStart));
      if (parsed?.error) return String(parsed.error);
    } catch {}
  }
  return raw || fallback;
}

function formatDuration(ms: number): string {
  const totalMins = Math.floor(ms / 60000);
  if (totalMins < 60)  return `${totalMins}m`;
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return m > 0 ? `${h}h ${m}m` : `${h}h`;
}

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('en-US', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  });
}

function timeAgo(dateStr: string): string {
  const now = Date.now();
  const then = new Date(dateStr).getTime();
  const diff = Math.floor((now - then) / 1000);
  if (diff < 60)    return 'Just now';
  if (diff < 3600)  return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}

/** Figma 01 Tickets is a light design; reused cards read useTheme(), so force the light palette here. */
export default function TicketDetailRoute() {
  return (
    <LightThemeScope>
      <TicketDetailScreen />
    </LightThemeScope>
  );
}

function TicketDetailScreen() {
  const tp = useThemedPalette();
  const styles = useStyles();
  const { propertyId, id, action: openAction } = useGlobalSearchParams<{ propertyId: string; id: string; action?: string }>();
  const router = useRouter();
  const { theme } = useTheme();
  const { user: authUser, session, membership } = useAuth();
  // (A Supabase client used to be created here on EVERY render; nothing used it —
  // all reads go through serverApi — so it was removed.)
  const isDark = theme === 'dark';
  const insets = useSafeAreaInsets();


  // Check React Query cache for pre-seeded ticket data from tickets list
  const cachedTicketRaw = id ? queryClient.getQueryData<any>(queryKeys.property.ticketDetail(id)) : null;
  const initialTicket = cachedTicketRaw?.ticket ? cachedTicketRaw.ticket : (cachedTicketRaw?.id ? cachedTicketRaw : null);

  const [ticket, setTicket] = useState<Ticket | null>(() => initialTicket ?? null);
  const [currentUserRole, setCurrentUserRole] = useState<string | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [activities, setActivities] = useState<Activity[]>([]);
  const [escalationLogs, setEscalationLogs] = useState<EscalationLog[]>([]);
  const [procurementRequests, setProcurementRequests] = useState<any[]>([]);
  const [procurementLogs, setProcurementLogs] = useState<ProcurementActivityLog[]>([]);
  const [priceVisibilitySettings, setPriceVisibilitySettings] = useState<ProcurementPriceVisibilitySetting[]>([]);
  const [loading, setLoading] = useState<boolean>(() => !initialTicket);
  const [newComment, setNewComment] = useState('');
  const [sendingComment, setSendingComment] = useState(false);
  const [showMediaModal, setShowMediaModal] = useState(false);
  const [activeTab, setActiveTab] = useState<'details' | 'timeline' | 'chat'>('details');
  const savingContentRef = useRef(false);
  // Chat: scroll to the newest message when the tab opens / a message is sent,
  // until the user drags the list themselves.
  const scrollRef = useRef<ScrollView>(null);
  const stickToBottomRef = useRef(false);
  const [keyboardUp, setKeyboardUp] = useState(false);
  useEffect(() => {
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const s1 = Keyboard.addListener(showEvt, () => {
      setKeyboardUp(true);
      if (stickToBottomRef.current || activeTabRef.current === 'chat') {
        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 50);
      }
    });
    const s2 = Keyboard.addListener(hideEvt, () => setKeyboardUp(false));
    return () => { s1.remove(); s2.remove(); };
  }, []);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;
  const [mediaUploadType, setMediaUploadType] = useState<'before' | 'after' | null>(null);
  const [isUploading, setIsUploading] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  // Web parity: delete, claim, log asset work, @mentions
  const [isDeleting, setIsDeleting] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [showLogAssetWork, setShowLogAssetWork] = useState(false);
  const [linkedAssets, setLinkedAssets] = useState<LinkedAssetEvent[]>([]);
  const [userProfile, setUserProfile] = useState<{ is_master_admin?: boolean | null; role?: string | null } | null>(null);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null);
  const [mentionUsers, setMentionUsers] = useState<MentionUser[]>([]);
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectNote, setRejectNote] = useState('');
  const [optimisticMedia, setOptimisticMedia] = useState<{before?: {uri: string, type: 'image'|'video'}, after?: {uri: string, type: 'image'|'video'}}>({});
  const [optimisticUploading, setOptimisticUploading] = useState<{before: boolean, after: boolean}>({before: false, after: false});

  const [showAssigneePicker, setShowAssigneePicker] = useState(false);
  // Live ticket alerts: opening the ticket stops its ringing; the alert's Reassign button lands here with ?action=reassign.
  useEffect(() => {
    if (id) void markOpened(String(id));
  }, [id]);
  const openActionDone = useRef(false);
  useEffect(() => {
    if (openAction === 'reassign' && !openActionDone.current && ticket) {
      openActionDone.current = true;
      setShowAssigneePicker(true);
    }
  }, [openAction, ticket]);
  const [availableMSTs, setAvailableMSTs] = useState<{ id: string; full_name: string; role?: string | null; open_count?: number }[]>([]);
  // Org-only internal members (no property membership): the server reassign route accepts
  // them (active org member, not tenant/client), but /details only lists property members.
  const [orgAssignees, setOrgAssignees] = useState<{ id: string; full_name: string; role?: string | null; open_count?: number }[] | null>(null);
  const [assigneeQuery, setAssigneeQuery] = useState('');
  const [pickedAssignee, setPickedAssignee] = useState<string | null>(null);
  const [showMaterialModal, setShowMaterialModal] = useState(false);
  const [showMore, setShowMore] = useState(false);
  // Gmail-style anchored menus (owner 2026-11-20): one for the hero ⋯, one for the bottom bar ⋯.
  const topMenu = usePopoverAnchor();
  const barMenu = usePopoverAnchor();
  const chatMenu = usePopoverAnchor();
  const [showVendorSheet, setShowVendorSheet] = useState(false);
  const [showPause, setShowPause] = useState(false);
  const [pauseReason, setPauseReason] = useState('');
  const [pausing, setPausing] = useState(false);
  const [showMaterialRequestsModal, setShowMaterialRequestsModal] = useState(false);
  // Mark Delivered: photos picked per request, and which request is being saved
  const [deliveryPhotos, setDeliveryPhotos] = useState<Record<string, string[]>>({});
  const [deliveringReqId, setDeliveringReqId] = useState<string | null>(null);
  const [deletingReqId, setDeletingReqId] = useState<string | null>(null);
  const deletingReqRef = useRef(false);
  const [validationEnabled, setValidationEnabled] = useState(false);
  const [userNameMap, setUserNameMap] = useState<Record<string, string>>({});
  const [showLoggersMenu, setShowLoggersMenu] = useState(false);
  // Share & Edit state
  const [isEditing, setIsEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [isUpdatingContent, setIsUpdatingContent] = useState(false);

  // Media actions sheet state
  const [selectedMediaSlot, setSelectedMediaSlot] = useState<'before' | 'after' | null>(null);
  const [showMediaActions, setShowMediaActions] = useState(false);
  const [showImagePreview, setShowImagePreview] = useState(false);
  const [heroSlide, setHeroSlide] = useState<number | null>(null);
  const heroScrollRef = useRef<ScrollView>(null);
  const heroPausedUntil = useRef(0);
  const [heroWidth, setHeroWidth] = useState(Dimensions.get('window').width);
  const [showVideoPreview, setShowVideoPreview] = useState(false);
  const [previewMediaUrl, setPreviewMediaUrl] = useState<string | null>(null);

  // Property segregation: verify ticket belongs to current property
  const fetchTicket = useCallback(async () => {
    if (!propertyId || !id) return;
    try {
      // Use authUser from context — this is the definitive, always-hydrated user object
      // from AuthContext, which has the session correctly loaded via onAuthStateChange.
      // The supabase client in utils/supabase/client.ts may not share session state with
      // AuthContext's client on Expo Go (separate AsyncStorage hydration), so we bypass it.
      console.log('[fetchTicket] Auth user (from context):', authUser?.id, authUser?.email);

      // ONE request for the whole screen: GET /api/tickets/[id]/details returns the
      // ticket (+ joins), comments, activity with actor names, escalation logs, the
      // caller's role/profile, the validation feature, assignable staff, procurement
      // logs, price-visibility settings and linked assets. It used to be 13
      // `/api/query` calls (each re-authenticating and re-scoping on the server).
      // Material requests stay on /api/procurement/requests (it redacts prices
      // server-side) and run in parallel.
      const [detailsRes, procurementRes] = await Promise.all([
        serverApi.get<any>(`/api/tickets/${id}/details`, { propertyId }),
        serverApi.get<any[]>('/api/procurement/requests', { propertyId, ticketId: id as string }),
      ]);

      const details = detailsRes.data;
      const ticketData = details?.ticket as Ticket | undefined;

      // Internal Ticket Security Guard: the server refuses internal tickets to
      // tenants (403 code internal_ticket); same alert and back-navigation as before.
      if (detailsRes.error && String(detailsRes.error.message ?? '').includes('internal_ticket')) {
        console.warn('[fetchTicket] Unauthorized access to internal ticket');
        Alert.alert('Access Denied', 'This is an internal maintenance ticket and is not visible to tenants.');
        router.back();
        setLoading(false);
        return null;
      }

      // A failed load (offline, timeout, 5xx) must be an error, not "no ticket": returning null here made
      // React Query cache null as fresh for 5 min, so "Request Not Found" stuck after the connection came back.
      const code = String((detailsRes.error as any)?.code ?? '');
      if (detailsRes.error && !['403', '404'].includes(code)) {
        throw new Error(detailsRes.error.message || 'Failed to load request');
      }
      if (detailsRes.error || !ticketData) {
        console.error('[fetchTicket] Server fetch returned error/empty:', detailsRes.error);
        if (!initialTicket && !ticket) {
          setTicket(null);
        }
        setLoading(false);
        return null;
      }

      const userRole = details.currentUserRole ?? null;
      setCurrentUserRole(userRole);

      // Defence in depth: the server already refuses this, keep the client guard.
      const isTenant = userRole === 'tenant' || userRole === 'super_tenant';
      if ((ticketData.internal || ticketData.is_internal) && isTenant) {
        console.warn('[fetchTicket] Unauthorized access to internal ticket');
        Alert.alert('Access Denied', 'This is an internal maintenance ticket and is not visible to tenants.');
        router.back();
        setLoading(false);
        return null;
      }

      // Property segregation guard
      if (ticketData.property_id !== propertyId) {
        console.error('[fetchTicket] Property segregation violation');
        setTicket(null);
        setLoading(false);
        return null;
      }

      const commentData = (details.comments ?? []) as Comment[];
      if (activeTab !== 'chat' && commentData.length > 0) {
        useUnreadStore.getState().setTicketChat(commentData.length);
      }

      if (procurementRes.error) console.error('[fetchTicket] Procurement error:', procurementRes.error);
      const procurementRequestsData: any[] = Array.isArray(procurementRes.data)
        ? procurementRes.data.map((r: any) => ({
            ...r,
            // The page renders `req.items`; the route already merges line items into it.
            items: Array.isArray(r.items) ? r.items : [],
          }))
        : [];

      // Procurement logs only for the requests the procurement route returned
      // (the same set the old follow-up query asked for).
      const matReqIds = new Set(procurementRequestsData.map((r: any) => r.id).filter(Boolean));
      const procurementLogsData = ((details.procurementLogs ?? []) as ProcurementActivityLog[]).filter(
        (l) => matReqIds.has(l.material_request_id)
      );

      return {
        // Web abcdbba3: real roles of who raised it / who is servicing it (property role, else org role)
        ticket: { ...ticketData, creator_role: details.creatorRole ?? null, assignee_role: details.assigneeRole ?? null } as Ticket,
        currentUserRole: userRole,
        comments: commentData,
        activities: (details.activities ?? []) as Activity[],
        escalationLogs: (details.escalationLogs ?? []) as EscalationLog[],
        validationEnabled: details.validationEnabled !== false,
        userNameMap: details.userNameMap ?? {},
        availableMSTs: details.availableMSTs ?? [],
        procurementRequests: procurementRequestsData,
        procurementLogs: procurementLogsData,
        priceVisibilitySettings: (details.priceVisibilitySettings ?? []) as ProcurementPriceVisibilitySetting[],
        userProfile: details.userProfile ?? null,
        linkedAssets: (details.linkedAssets ?? []) as LinkedAssetEvent[],
      };

    } catch (err) {
      console.error('[fetchTicket] Unexpected error:', err);
      // Rethrow so React Query keeps any data it had, retries, and refetches on reconnect.
      throw err;
    }
  }, [propertyId, id, session]);

  const { data, refetch, isLoading, isFetching, error: loadError } = useServerQuery(
    queryKeys.property.ticketDetail(id),
    fetchTicket,
    {
      staleTime: 1000 * 60 * 5,
      enabled: !!id,
      // Deliberately NOT 'always'. The list screen seeds this cache entry, and
      // 'always' plus the removed refetch() effect below meant opening a ticket
      // ran the whole multi-query fetch twice. `true` respects staleTime: cached
      // data paints instantly and only a stale entry triggers a refetch.
      refetchOnMount: true,
    }
  );

  // A failed load ends the skeleton so the retry screen (or cached data) shows.
  useEffect(() => { if (loadError) setLoading(false); }, [loadError]);

  // Pull-to-refresh: spinner only for a user pull, not background refetches.
  const { refreshing, onRefresh } = usePullToRefresh(refetch);

  useEffect(() => {
    if (data?.ticket) {
      setTicket(data.ticket);
      setCurrentUserRole(data.currentUserRole ?? null);
      setComments(data.comments ?? []);
      setActivities(data.activities ?? []);
      setEscalationLogs(data.escalationLogs ?? []);
      setProcurementRequests(data.procurementRequests || []);
      setProcurementLogs(data.procurementLogs || []);
      setPriceVisibilitySettings(data.priceVisibilitySettings || []);
      setValidationEnabled(data.validationEnabled);
      setUserNameMap(data.userNameMap ?? {});
      setAvailableMSTs(data.availableMSTs ?? []);
      setUserProfile(data.userProfile ?? null);
      setLinkedAssets(data.linkedAssets ?? []);
      setLoading(false);
    } else if (data && (data as any).id) {
      // Fallback for legacy cache entry (raw ticket object)
      setTicket(data as Ticket);
      setLoading(false);
    } else if (!isLoading) {
      setLoading(false);
    }
  }, [data, isLoading]);

  const handleSendComment = () => {
    if (!newComment.trim() || !id) return;
    
    // Save original state for rollback
    const originalComments = [...comments];
    const commentText = newComment.trim();
    setNewComment(''); // Clear input instantly
    setMentionQuery(null);

    const optimisticComment: Comment = {
      id: `temp-${Date.now()}`,
      comment: commentText,
      created_at: new Date().toISOString(),
      is_internal: false,
      user_id: authUser?.id,
      user: {
        full_name: authUser?.user_metadata?.full_name || 'You',
        user_photo_url: authUser?.user_metadata?.avatar_url,
      }
    };

    // Optimistic UI update; keep the newest message in view
    stickToBottomRef.current = true;
    setComments(prev => [...prev, optimisticComment]);
    if (activeTab !== 'chat') useUnreadStore.getState().incrementTicketChat();

    // Background sync through the mobile server's comment route (same rules as web)
    serverApi.post<{ data: Comment }>(`/api/tickets/${id}/comments`, { comment: commentText, is_internal: false })
      .then(({ data, error }) => {
        if (error) throw new Error(error.message);
        // Replace temp comment with actual server data to get real ID
        const saved = data?.data;
        if (saved) setComments(prev => prev.map(c => c.id === optimisticComment.id ? saved : c));
      })
      .catch((err) => {
        console.error('Error sending comment:', err);
        // Rollback
        setComments(originalComments);
        setNewComment(commentText); // Restore drafted text
        toast.fromError(err, "Couldn't send your message. Please try again.");
      });
  };



  const handleUpdateStatus = (newStatus: string) => {
    if (!id || !ticket) return;
    haptics.select();

    // Optimistic update: immediately update local state so UI reflects change
    const originalTicket = ticket;
    const optimisticTicket: Ticket = { ...ticket };
    optimisticTicket.status = newStatus;
    if ((newStatus === 'closed' || newStatus === 'resolved') && !ticket.resolved_at) {
      optimisticTicket.resolved_at = new Date().toISOString();
    }
    if (newStatus === 'in_progress' && !ticket.work_started_at) {
      optimisticTicket.work_started_at = new Date().toISOString();
    }
    if (newStatus === 'open' && ticket.status === 'resolved') {
      optimisticTicket.resolved_at = undefined;
    }
    setTicket(optimisticTicket);

    // Build the DB patch first so the cache and the server get the same values.
    const updates: any = { status: newStatus };
    if ((newStatus === 'closed' || newStatus === 'resolved') && !ticket.resolved_at) {
      updates.resolved_at = new Date().toISOString();
    }
    if (newStatus === 'in_progress' && !ticket.work_started_at) {
      updates.work_started_at = new Date().toISOString();
    }
    if (newStatus === 'open' && ticket.status === 'resolved') {
      updates.resolved_at = null;
    }

    // Patch EVERY cached list variant plus the detail entry, via prefix match.
    // The previous code wrote to the exact key ['tickets', propertyId] and read a
    // `.data` field; neither exists, so it silently did nothing and the list only
    // caught up after a network refetch.
    const snapshot = patchTicketEverywhere(propertyId, id, updates);
    patchTicketStatusCounts(propertyId, originalTicket.status, newStatus);

    // Through the server route (same rules as web PATCH /api/tickets/:id): it sets the
    // timestamps, clears validation on reopen, writes the activity log and sends
    // push/in-app notifications. Writing the row directly skipped all of that.
    serverApi.patch<{ ticket?: Partial<Ticket> }>(`/api/tickets/${id}`, { status: newStatus }).then((updateRes) => {
      if (updateRes.error) throw new Error(updateRes.error.message);
      const saved = updateRes.data?.ticket;
      if (saved) {
        setTicket((prev) => (prev ? { ...prev, ...saved } : prev));
        patchTicketEverywhere(propertyId, id, saved);
      }
      refetch();

      if (['resolved', 'closed', 'completed', 'pending_validation'].includes(newStatus)) showSuccess({ kind: 'closed', title: newStatus === 'pending_validation' ? 'Sent for check' : 'Ticket closed', sub: formatTicketNumber(ticket) });
      else toast.success('Status updated', `Ticket marked as ${STATUS_LABELS[newStatus] ?? newStatus}.`);
    }).catch((err) => {
      console.error('[handleUpdateStatus] Background sync failed:', err);
      // Roll back local state AND every cache entry we patched.
      setTicket(originalTicket);
      rollbackTicketPatch(snapshot);

      // Shows the server's own reason (e.g. the staff-only 403) when it is readable.
      toast.fromError(serverErrorText(err, ''), "Couldn't update the status.");
    });
  };



  // Workflow transitions (start work, complete, tenant validation) go through the
  // mobile server's dedicated routes, the same flow the web uses. Writing `status`
  // straight to the table skipped validation_status, work timestamps, the activity
  // log and gamification, and "Send for Approval" wrote `resolved`, which the web
  // treats as finished, so tenants were never asked to validate.
  const runTicketAction = async (
    endpoint: 'start-work' | 'resolve' | 'validate',
    body: Record<string, unknown>,
    optimisticStatus: string,
  ): Promise<boolean> => {
    if (!id || !ticket || updatingStatus) return false;
    haptics.select();
    const originalTicket = ticket;
    setUpdatingStatus(true);
    setTicket({ ...ticket, status: optimisticStatus });
    const snapshot = patchTicketEverywhere(propertyId, id, { status: optimisticStatus });

    try {
      const res = await serverApi.post<{ ticket?: Partial<Ticket>; message?: string }>(
        `/api/tickets/${id}/${endpoint}`,
        body
      );
      if (res.error) throw new Error(res.error.message);

      const saved = res.data?.ticket ?? {};
      const finalStatus = saved.status ?? optimisticStatus;
      // The route returns the bare row; keep the joined fields we already hold.
      setTicket({ ...originalTicket, ...saved, status: finalStatus });
      patchTicketEverywhere(propertyId, id, { ...saved, status: finalStatus });
      patchTicketStatusCounts(propertyId, originalTicket.status, finalStatus);

      if (['resolved', 'closed', 'completed', 'pending_validation'].includes(finalStatus)) showSuccess({ kind: 'closed', title: finalStatus === 'pending_validation' ? 'Done · sent for check' : 'Ticket completed', sub: formatTicketNumber(ticket) });
      else toast.success('Ticket updated', res.data?.message ?? `Ticket marked as ${STATUS_LABELS[finalStatus] ?? finalStatus}.`);
      // Pull the new activity entries and validation fields.
      refetch();
      return true;
    } catch (err) {
      console.error(`[runTicketAction:${endpoint}] failed:`, err);
      setTicket(originalTicket);
      rollbackTicketPatch(snapshot);
      toast.fromError(serverErrorText(err, ''), "Couldn't update the ticket.");
      return false;
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleStartWork = () => runTicketAction('start-work', {}, 'in_progress');

  const handleCompleteWork = () => {
    const needsApproval = validationEnabled && !ticket?.internal;
    runTicketAction('resolve', {}, needsApproval ? 'pending_validation' : 'closed');
  };

  const handleValidate = async (approved: boolean, note?: string) => {
    const ok = await runTicketAction(
      'validate',
      { approved, validation_note: note?.trim() || undefined },
      approved ? 'resolved' : 'open'
    );
    if (ok) {
      setShowRejectModal(false);
      setRejectNote('');
    }
  };

  const handleReassign = (mstId: string) => {
    const wasAssigned = !!ticket?.assigned_to;
    if (!id || !ticket) return;
    haptics.select();
    setShowAssigneePicker(false);

    let newStatus = ticket.status;
    if (mstId) {
      // Reassign is offered at any status (web parity). The server's saved row
      // (status 'assigned') replaces this optimistic guess once it answers.
      if (['open', 'closed', 'resolved', 'pending_validation'].includes(ticket.status)) {
        newStatus = 'assigned';
      }
    } else {
      newStatus = 'open';
    }

    // Optimistic UI updates
    const originalTicket = ticket;
    const optimisticTicket: Ticket = { ...ticket };
    optimisticTicket.status = newStatus;
    
    // We update the local assignee visually if possible.
    // If unassigned, clear it.
    if (!mstId) optimisticTicket.assignee = null;
    optimisticTicket.assigned_to = mstId || null;
    optimisticTicket.assigned_at = mstId ? new Date().toISOString() : undefined;

    if (['closed', 'resolved', 'pending_validation'].includes(ticket.status) && newStatus === 'assigned') {
      optimisticTicket.resolved_at = undefined;
      optimisticTicket.total_paused_minutes = 0;
    }
    
    setTicket(optimisticTicket);

    const updates: any = {
      assigned_to: mstId || null,
      status: newStatus,
      assigned_at: mstId ? new Date().toISOString() : null,
    };

    if (['closed', 'resolved', 'pending_validation'].includes(ticket.status) && newStatus === 'assigned') {
      updates.resolved_at = null;
      updates.total_paused_minutes = 0;
    }

    // Patch every cached list variant + the detail entry (prefix match). The
    // assignee object is cached separately from assigned_to, so pass both.
    const snapshot = patchTicketEverywhere(propertyId, id, {
      ...updates,
      assignee: mstId ? optimisticTicket.assignee ?? null : null,
    });
    patchTicketStatusCounts(propertyId, originalTicket.status, newStatus);

    // Same route the web Reassign modal uses: logs 'reassigned', notifies the new
    // assignee, and on unassign auto-assigns to another resolver like web.
    serverApi.post<{ ticket?: Partial<Ticket>; warning?: string | null }>('/api/tickets/reassign', {
      ticketId: id,
      newAssigneeId: mstId || null,
      forceAssign: true,
    }).then((reassignRes) => {
      if (reassignRes.error) throw new Error(reassignRes.error.message);
      const saved = reassignRes.data?.ticket;
      if (saved) {
        setTicket((prev) => (prev ? { ...prev, ...saved } : prev));
        patchTicketEverywhere(propertyId, id, saved);
      }
      // Pick up the auto-assigned resolver (on unassign) and the new activity entry.
      refetch();

      if (mstId) showSuccess({ kind: 'reassigned', title: wasAssigned ? 'Reassigned' : 'Assigned', sub: assigneeOptions.find((m) => m.id === mstId)?.full_name });
      else toast.success('Ticket unassigned');
    }).catch((err) => {
      console.error('[handleReassign] Error:', err);
      // Roll back local state AND every cache entry we patched.
      setTicket(originalTicket);
      rollbackTicketPatch(snapshot);
      
      toast.fromError(serverErrorText(err, ''), "Couldn't reassign the ticket.");
    });
  };

  // ── Web parity actions ───────────────────────────────────────────────────

  // Web handleDelete: confirm, DELETE /api/tickets/:id (server applies the delete
  // rule), then leave the page. Lists are refreshed so the row disappears.
  const handleDelete = () => {
    if (!id || isDeleting) return;
    Alert.alert(
      'Delete Request',
      'Are you sure you want to permanently delete this request? This action cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setIsDeleting(true);
            try {
              await deleteTicket(id as string);
              queryClient.removeQueries({ queryKey: queryKeys.property.ticketDetail(id as string) });
              queryClient.invalidateQueries({ queryKey: ['tickets'] });
              toast.success('Request deleted');
              router.back();
            } catch (err) {
              toast.fromError(err, "Couldn't delete this request.");
              setIsDeleting(false);
            }
          },
        },
      ],
    );
  };

  // Web handleClaim: staff self-assign on an open/waitlist unassigned ticket. The
  // is_manual_assign and resolver_stats skill checks run on the server claim route.
  const handleClaim = async () => {
    if (!id || !ticket || claiming) return;
    setClaiming(true);
    try {
      const saved = await claimTicket(id as string);
      if (saved) {
        setTicket((prev) => (prev ? { ...prev, ...saved } : prev));
        patchTicketEverywhere(propertyId, id, saved);
        patchTicketStatusCounts(propertyId, ticket.status, saved.status ?? 'assigned');
      }
      toast.success('Request claimed');
      refetch();
    } catch (err) {
      toast.fromError(err, "Couldn't claim this request.");
    } finally {
      setClaiming(false);
    }
  };

  // Web Force Close (admins): PATCH { status: 'closed' }; the server logs force_closed.
  const handleForceClose = () => {
    Alert.alert(
      'Force Close',
      'Close this request now? It will be marked closed without the normal completion steps.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Force Close', style: 'destructive', onPress: () => handleUpdateStatus('closed') },
      ],
    );
  };

  // Web handleCommentChange: a trailing "@word" opens the procurement mention list.
  const handleCommentChange = (val: string) => {
    setNewComment(val);
    setMentionQuery(mentionQueryFrom(val));
  };

  useEffect(() => {
    if (mentionQuery === null || mentionUsers.length > 0 || !propertyId) return;
    let cancelled = false;
    getMentionUsers(propertyId as string, ticket?.organization_id ?? undefined)
      .then((users) => { if (!cancelled) setMentionUsers(users); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [mentionQuery !== null, propertyId, ticket?.organization_id]);

  // Web: picking a procurement user drops the "@…" word and opens the material request modal.
  const handlePickMention = (_user: MentionUser) => {
    setMentionQuery(null);
    setNewComment((prev) => stripMentionQuery(prev));
    setShowMaterialModal(true);
  };

  const handleMediaDownload = async (url: string, mediaType: 'before' | 'after', fileType: 'photo' | 'video') => {
    if (!url) {
      toast.error('No file to download');
      return;
    }

    try {
      // ── Step 1: Strip Supabase transform params from URL ────────────────────
      const cleanUrl = resolveStorageUrl(url).split('?')[0];
      console.log('[handleMediaDownload] URL:', cleanUrl);

      // ── Step 2: Determine file extension ───────────────────────────────────
      const urlParts = cleanUrl.split('.');
      const ext = (urlParts[urlParts.length - 1] || 'jpg').split('?')[0];
      const filename = `${mediaType}_${Date.now()}.${ext}`;

      console.log('[handleMediaDownload] Downloading to cache:', filename);

      // ── Step 3: Download file using new File.downloadFileAsync API ───────────
      const destFile = new File(Paths.cache, filename);
      const downloadedFile = await File.downloadFileAsync(cleanUrl, destFile);
      console.log('[handleMediaDownload] Downloaded:', downloadedFile.uri);

      // ── Step 4: Save Directly to Library ──────────────────────────────────────
      // Requesting with writeOnly: true avoids requiring READ_MEDIA_AUDIO permission on Android 13+
      const { status } = await MediaLibrary.requestPermissionsAsync(true);
      if (status === 'granted') {
        try {
          await MediaLibrary.saveToLibraryAsync(downloadedFile.uri);
          toast.success(`${fileType === 'photo' ? 'Photo' : 'Video'} saved to your library`);
          return;
        } catch (saveErr) {
          console.warn('[handleMediaDownload] MediaLibrary save failed, falling back to Sharing:', saveErr);
        }
      }

      // ── Step 5: Fallback to Sharing ──────────────────────────────────────────
      const canShare = await Sharing.isAvailableAsync();
      if (canShare) {
        await Sharing.shareAsync(downloadedFile.uri);
      } else {
        toast.error("Couldn't save or share this file.");
      }
    } catch (err: any) {
      console.error('[handleMediaDownload] Error:', err);
      const errorMessage = err?.message || String(err);
      if (errorMessage.includes('network') || errorMessage.includes('ENOTFOUND') || errorMessage.includes('UnableToDownload')) {
        toast.error('Download failed', "Can't reach the server. Check your connection and try again.");
      } else if (errorMessage.includes('403') || errorMessage.includes('401') || errorMessage.includes('permission')) {
        toast.error('Download failed', 'The file may no longer be publicly accessible.');
      } else {
        toast.error('Download failed', friendlyError(err, `Couldn't download the ${fileType}.`));
      }
    }
  };

  const handleMediaUpload = async (media: MediaFile) => {
    if (!mediaUploadType || !id) return;
    const currentType = mediaUploadType;
    setShowMediaModal(false);

    // Step 1: Compress FIRST (especially for images — reduces file size significantly)
    const isImage = media.type === 'image';
    let finalUri = media.uri;
    if (isImage) {
      try {
        finalUri = await compressImage(media.uri);
      } catch (compressErr) {
        console.warn('[handleMediaUpload] Compression failed, using raw:', compressErr);
        finalUri = media.uri;
      }
    }

    // Step 2: Set optimistic preview
    setOptimisticMedia(prev => ({ ...prev, [currentType]: { uri: finalUri, type: media.type } }));
    setOptimisticUploading(prev => ({ ...prev, [currentType]: true }));
    setMediaUploadType(null);

    try {
      const res = await uploadTicketMedia(id as string, finalUri, currentType, media.type);
      if (!res.success) throw new Error(res.error || 'Failed to upload media');

      // refetch() writes into the query cache (and so the screen). Calling
      // fetchTicket() directly discarded its result, leaving the UI stale.
      await refetch();
    } catch (err) {
      console.error('[handleMediaUpload] Error:', err);
      // Revert optimistic state on error
      setOptimisticMedia(prev => { const n = {...prev}; delete n[currentType]; return n; });
      toast.fromError(err, "Couldn't upload the media. Please try again.");
    } finally {
      setOptimisticUploading(prev => ({ ...prev, [currentType]: false }));
    }
  };

  const handleMediaRemove = async (slot: 'before' | 'after') => {
    if (!id || !ticket) return;
    
    Alert.alert('Remove Media', 'Are you sure you want to delete this media?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          // Optimistic UI update
          const originalTicket = { ...ticket };
          const optimistic = { ...ticket };
          if (slot === 'before') { optimistic.photo_before_url = null; optimistic.video_before_url = null; }
          if (slot === 'after') { optimistic.photo_after_url = null; optimistic.video_after_url = null; }
          setTicket(optimistic);
          setOptimisticMedia(prev => { const n = {...prev}; delete n[slot]; return n; });

          try {
            const isPhoto = slot === 'before' ? !!originalTicket.photo_before_url : !!originalTicket.photo_after_url;
            const res = await deleteTicketMedia(id as string, slot, isPhoto ? 'image' : 'video');
            if (!res.success) throw new Error(res.error || 'Failed to delete media');
          } catch (err) {
            console.error('Failed to remove media:', err);
            setTicket(originalTicket);
            toast.fromError(err, "Couldn't remove the media.");
          }
        }
      }
    ]);
  };

  // Derive current media URL and type from the selected slot
  const getCurrentMedia = () => {
    if (!ticket || !selectedMediaSlot) return { url: '', fileType: 'photo' as const };
    
    // Check optimistic media first
    const opt = optimisticMedia[selectedMediaSlot];
    if (opt) return { url: opt.uri, fileType: opt.type === 'image' ? 'photo' as const : 'video' as const };

    const url = selectedMediaSlot === 'before'
      ? (ticket.photo_before_url || ticket.video_before_url || '')
      : (ticket.photo_after_url || ticket.video_after_url || '');
    const isPhoto = Boolean(
      selectedMediaSlot === 'before'
        ? ticket.photo_before_url
        : ticket.photo_after_url
    );
    return { url, fileType: isPhoto ? ('photo' as const) : ('video' as const) };
  };

  const pCfg = ticket ? (PRIORITY_CONFIG[ticket.priority?.toLowerCase()] ?? PRIORITY_CONFIG.low) : PRIORITY_CONFIG.low;

  // isAssignee: true when the current user is the ticket's assignee.
  // We check BOTH the resolved assignee relationship (ticket.assignee.id) AND the raw
  // assigned_to column. The relationship query can silently fail on mobile (PostgREST
  // FK join blocked by RLS or not resolved in time), while the raw column is always
  // returned directly from the tickets table.
  // isAssignee: true when the current user is the ticket's assignee.
  // We check BOTH the resolved assignee relationship (ticket.assignee.id) AND the raw
  // assigned_to column. The relationship query can silently fail on mobile (PostgREST
  // FK join blocked by RLS or not resolved in time), while the raw column is always
  // returned directly from the tickets table.
  // authUser comes from AuthContext and is the definitive source of truth for the
  // current session on both web and Expo Go.
  const isPropertyServiceUser = currentUserRole === 'mst' || currentUserRole === 'property_mst' || currentUserRole === 'property_admin' || currentUserRole === 'staff' || currentUserRole === 'soft_service_manager';
  // Web canManage = property admin || org admin (isOrgAdminUser); org-level admins have no property role here
  const isOrgAdminUser = ['master_admin', 'org_super_admin', 'ops_super_admin', 'org_admin', 'owner'].includes(membership?.org_role ?? '');
  const isMSTUser = isPropertyServiceUser || isOrgAdminUser;

  const canSeePrices = canUserSeePrices(
    authUser?.id ?? null,
    ticket?.organization_id ?? null,
    membership?.org_role ?? null,
    (membership?.properties ?? []).map(p => ({ property_id: p.id, role: p.role })),
    propertyId as string | undefined,
    priceVisibilitySettings
  );

  const isAssignee = Boolean(
    authUser?.id &&
    (
      ticket?.assignee?.id === authUser.id ||
      // Normalise both sides to strings for comparison (assigned_to may be stored as
      // a string or as an integer cast from a UUID)
      String(ticket?.assigned_to ?? '') === String(authUser.id) ||
      ticket?.assigned_to === authUser.id
    )
  );

  const canOperateOnTicket = isAssignee || isMSTUser;

  // DEBUG: Log isAssignee resolution every render
  if (__DEV__ && ticket) {
    console.log('[TicketDetail] isAssignee check:', {
      authUserId: authUser?.id,
      assigneeRelId: ticket.assignee?.id,
      rawAssignedTo: ticket.assigned_to,
      isAssignee,
      status: ticket.status,
    });
  }

  const isTenant = !!currentUserRole && REQUESTER_ROLES.includes(currentUserRole);
  // The validate route accepts tenant/client only (web: tenant only).
  const canValidate = currentUserRole === 'tenant' || currentUserRole === 'client';

  // Web role model for the detail page (determineUserRole → admin/procurement/mst/staff/tenant).
  const webRole = resolveWebTicketRole({
    isMasterAdmin: userProfile?.is_master_admin,
    profileRole: userProfile?.role,
    orgRole: membership?.org_role,
    propertyRole: currentUserRole,
    allPropertyRoles: (membership?.properties ?? []).map((p: any) => p.role),
  });
  const canManage = webRole === 'admin';
  // Web: Material Request + Tag Procurement show for every role except 'tenant' (determineUserRole).
  const canRequestMaterial = !!ticket && webRole !== 'tenant';
  // Live ticket alerts: the "almost late" warning's Need material lands here with ?action=material (opens the
  // request form only; nothing is sent). ?action=complete just opens the ticket: Complete is never automatic.
  const materialActionDone = useRef(false);
  useEffect(() => {
    if (openAction === 'material' && canRequestMaterial && !materialActionDone.current) {
      materialActionDone.current = true;
      setShowMaterialModal(true);
    }
  }, [openAction, canRequestMaterial]);
  // Server staff test (staffAccess.isTicketStaff): only staff change status / assignee /
  // priority or reassign. Tenants, clients and vendors keep notes, photos, rating and the
  // creator's own title/description edit; the assignee keeps Start Work (its own route).
  const isStaff = isTicketStaffMember(membership, propertyId as string, ticket?.organization_id ?? null, userProfile?.is_master_admin);
  const isOwner = Boolean(authUser?.id && (ticket?.raised_by ?? ticket?.creator?.id) === authUser.id);
  // Server DELETE /api/tickets/[id] (web saas_one route.ts:722-725 and the mobile server) lets the person who
  // raised a ticket delete it whatever their role. The web screen only showed it to MST/staff creators; owner
  // 2026-12-11: a client must be able to delete their own ticket, so the button follows the server rule.
  const canDelete = isOwner || canManage;
  // Web: Claim Request for staff on an open/waitlist ticket nobody holds yet
  const canClaim = isStaff && webRole === 'staff' && ['open', 'waitlist'].includes(ticket?.status ?? '') && !ticket?.assigned_to;
  // Web: Force Close for admins while the ticket is not closed
  const canForceClose = isStaff && canManage && !!ticket && ticket.status !== 'closed';
  // Web: Log Asset Work uses the same gate as Complete Task (assigned to me + in progress)
  const canLogAssetWork = isAssignee && ticket?.status === 'in_progress';
  // Existing mobile work-action block (start / complete)
  const showWorkActions = canOperateOnTicket && !isTenant && !['resolved', 'pending_validation'].includes(ticket?.status ?? '');
  // Web action bar: Reassign for MST / staff and for admins (canManage), at any status
  // (closed included — web has no separate Reopen there; reassigning reopens on the server).
  const canReassign = !!ticket && isStaff && (webRole === 'mst' || webRole === 'staff' || canManage);

  // Reassign picker: /details lists active property members minus requester roles. Add the
  // organisation's active internal members (org-only staff, as web / the server allow) and
  // drop tenants / clients, the roles the server refuses as assignees.
  const ticketOrgId = ticket?.organization_id ?? null;
  useEffect(() => {
    if (!showAssigneePicker || !canReassign || !ticketOrgId || orgAssignees !== null) return;
    let cancelled = false;
    fetchUsersList(ticketOrgId)
      .then((res) => {
        if (cancelled) return;
        setOrgAssignees(
          (res?.users ?? [])
            .filter((u) => u.id && u.full_name && u.is_active !== false)
            .filter((u) => isInternalTicketRole(u.orgRole) && !NON_ASSIGNABLE_ROLES.includes(String(u.orgRole ?? '').toLowerCase()))
            .map((u) => ({ id: u.id, full_name: u.full_name, role: (u as any).orgRole ?? null })),
        );
      })
      .catch(() => { if (!cancelled) setOrgAssignees([]); });
    return () => { cancelled = true; };
  }, [showAssigneePicker, canReassign, ticketOrgId, orgAssignees]);

  const assigneeOptions = useMemo(() => {
    const seen = new Set<string>();
    const out: { id: string; full_name: string; role?: string | null; open_count?: number }[] = [];
    for (const u of [...(availableMSTs ?? []), ...(orgAssignees ?? [])]) {
      if (!u?.id || !u.full_name || seen.has(u.id)) continue;
      seen.add(u.id);
      out.push(u);
    }
    // This property's staff first (they carry an open count), then org-only members; each group by name.
    return out.sort((a, b) => Number(b.open_count != null) - Number(a.open_count != null) || a.full_name.localeCompare(b.full_name));
  }, [availableMSTs, orgAssignees]);

  // Same rule as web: admins, procurement users and the requester can mark an
  // approved/ordered request as delivered (received).
  const isAdminLike =
    currentUserRole === 'property_admin' ||
    ['org_admin', 'org_super_admin', 'master_admin', 'admin'].includes(membership?.org_role ?? '');
  const isProcurementRole = currentUserRole === 'procurement' || membership?.org_role === 'procurement';
  const canMarkDelivered = (req: any) =>
    ['ordered', 'approved'].includes(req.status) && (isAdminLike || isProcurementRole || req.requested_by === authUser?.id);

  // Web ticket page: the requester can delete their own request while it is
  // pending quotation / pending approval / rejected (server DELETE enforces the same rule).
  const canDeleteMaterialRequest = (req: any) =>
    ['pending_quotation', 'pending_approval', 'rejected'].includes(req.status) &&
    !!authUser?.id && req.requested_by === authUser.id;

  // Delete with Undo (audit 2026-11-20): the request disappears at once; the server delete runs
  // after 5 s unless Undo is pressed (or it comes back if the delete fails).
  const handleDeleteMaterialRequest = (requestId: string) => {
    if (deletingReqRef.current) return;
    const before = procurementRequests;
    setProcurementRequests((prev) => prev.filter((r: any) => r.id !== requestId));
    undoable({
      message: 'Material request deleted',
      run: async () => {
        await deleteMaterialRequest(requestId);
        refetch();
      },
      onUndo: () => setProcurementRequests(before),
      failMessage: "Couldn't delete the request.",
    });
  };

  const renderDeleteMaterialRequest = (req: any) => {
    if (!canDeleteMaterialRequest(req)) return null;
    if (deletingReqId === req.id) {
      return (
        <View style={{ width: 36, height: 36, alignItems: 'center', justifyContent: 'center' }}>
          <ActivityIndicator size="small" color="#EF4444" />
        </View>
      );
    }
    return (
      <IconButton
        icon="trash-outline"
        size={18}
        color="#EF4444"
        accessibilityLabel="Delete material request"
        onPress={() => handleDeleteMaterialRequest(req.id)}
      />
    );
  };

  const pickDeliveryPhotos = async (requestId: string) => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      toast.warning('Permission needed', 'Allow photo access to attach received-item photos.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, quality: 0.7 });
    if (result.canceled) return;
    setDeliveryPhotos(prev => ({ ...prev, [requestId]: result.assets.map(a => a.uri) }));
  };

  const [actingCompId, setActingCompId] = useState<string | null>(null);
  const handleComparative = async (requestId: string, comparativeId: string, status: 'approved' | 'rejected', note: string) => {
    if (actingCompId) return;
    setActingCompId(comparativeId);
    try {
      await actOnMaterialRequestComparative(requestId, comparativeId, status, note.trim());
      if (status === 'approved') showSuccess({ kind: 'approved', title: 'Quote approved', sub: 'Procurement can place the order' });
      else toast.success('Sent back for negotiation');
      refetch();
    } catch (err) {
      toast.fromError(err, "Couldn't update the quote.");
    } finally {
      setActingCompId(null);
    }
  };

  const handleMarkDelivered = async (requestId: string) => {
    setDeliveringReqId(requestId);
    try {
      await markMaterialRequestDelivered(requestId, deliveryPhotos[requestId] ?? []);
      setDeliveryPhotos(prev => ({ ...prev, [requestId]: [] }));
      toast.success('Order delivered', 'Marked as delivered / received.');
      refetch();
    } catch (err) {
      toast.fromError(err, "Couldn't update the order.");
    } finally {
      setDeliveringReqId(null);
    }
  };
  const bg = isDark ? '#0F1521' : '#F8FAFC';
  const cardBg = isDark ? '#1E2633' : '#FFFFFF';
  const textPrimary = isDark ? '#F0F4F8' : '#1A2332';
  const textSecondary = isDark ? '#A0AEC0' : '#64748B';
  const borderColor = isDark ? 'rgba(80,100,130,0.30)' : '#E2E8F0';
  // Glass cards / blur follow the in-app theme (were hard-coded dark).
  const blurTint = isDark ? 'dark' : 'light';
  const glassCardBg = isDark ? 'rgba(15,23,42,0.65)' : 'rgba(255,255,255,0.85)';
  const { colors } = useTheme();
  const primary = colors.primary;
  const textTertiary = colors.textTertiary;

  // Chat rows are memoised: the comment input lives on this tab, so every
  // keystroke re-rendered the whole feed. They only depend on these values.
  const chatFeedRows = useMemo(() => (
    <TicketChat
      comments={comments ?? []}
      meId={authUser?.id}
      isTenant={isTenant}
      renderText={(text, mine) => (
        <MentionText text={text} style={[tv.chatText, mine && { color: '#fff' }]} mentionColor={mine ? '#E0F2FE' : OC.primaryDark} />
      )}
      onSuggest={(t) => handleCommentChange(t)}
    />
  ), [comments, isTenant, authUser?.id]);

  const heroCount = (ticket?.photo_before_url ? 1 : 0) + (ticket?.photo_after_url ? 1 : 0);
  const heroStart = heroCount > 1 && ['resolved', 'closed', 'completed', 'pending_validation'].includes(String(ticket?.status)) ? 1 : 0;
  useEffect(() => {
    if (heroCount < 2 || showImagePreview) return;
    const t = setInterval(() => {
      if (Date.now() < heroPausedUntil.current) return;
      setHeroSlide((cur) => {
        const next = ((cur ?? heroStart) + 1) % heroCount;
        heroScrollRef.current?.scrollTo({ x: next * heroWidth, animated: true });
        return next;
      });
    }, 3500);
    return () => clearInterval(t);
  }, [heroCount, heroWidth, heroStart, showImagePreview]);

  if (loading || isLoading || (!ticket && (isLoading || isFetching))) {
    return <TicketDetailSkeleton />;
  }

  if (!ticket && loadError) {
    return (
      <>
        <Stack.Screen options={{ title: 'Request' }} />
        <View style={[styles.centered, { backgroundColor: bg }]}>
          <Ionicons name="cloud-offline-outline" size={60} color={isDark ? '#4B5563' : '#CBD5E1'} />
          <Text style={[styles.notFoundTitle, { color: textPrimary }]}>Couldn't load this request</Text>
          <Text style={[styles.notFoundSubtitle, { color: textSecondary }]}>
            Check your connection. It will reload when you're back online.
          </Text>
          <TouchableOpacity style={[styles.backBtn, { backgroundColor: OC.navy }]} onPress={() => refetch()}>
            <Text style={styles.backBtnText}>{isFetching ? 'Loading…' : 'Try again'}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => router.back()} style={{ marginTop: 14 }}>
            <Text style={{ fontFamily: 'Urbanist-SemiBold', color: textSecondary }}>Go back</Text>
          </TouchableOpacity>
        </View>
      </>
    );
  }

  if (!ticket) {
    return (
      <>
        <Stack.Screen options={{ title: 'Request Not Found' }} />
        <View style={[styles.centered, { backgroundColor: bg }]}>
          <Ionicons name="alert-circle-outline" size={64} color={isDark ? '#4B5563' : '#CBD5E1'} />
          <Text style={[styles.notFoundTitle, { color: textPrimary }]}>Request Not Found</Text>
          <Text style={[styles.notFoundSubtitle, { color: textSecondary }]}>
            This request does not exist or you do not have access.
          </Text>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
            <Text style={styles.backBtnText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </>
    );
  }

  // Web 108dd94d (saas_one TicketDetail.tsx): a resolved ticket is judged at its resolve time; pending validation
  // means the work is done; 'completed' counts as resolved. Web 1758ab41: a paused SLA is not breached.
  const slaDeadline = ticket.sla_deadline ? new Date(ticket.sla_deadline) : null;
  const isResolved = ['resolved', 'closed', 'completed'].includes(ticket.status ?? '');
  const isPendingValidation = ticket.status === 'pending_validation';
  const slaPaused = Boolean((ticket as any).sla_paused) && !isResolved;
  const resolvedAtDate = ticket.resolved_at ? new Date(ticket.resolved_at) : (isResolved && (ticket as any).updated_at ? new Date((ticket as any).updated_at) : null);
  const referenceTime = isResolved && resolvedAtDate ? resolvedAtDate : isPendingValidation ? (resolvedAtDate ?? new Date()) : new Date();
  const isSLABreached = !slaPaused && (Boolean(ticket.sla_breached) || (
    slaDeadline !== null && (
      isResolved && resolvedAtDate
        ? resolvedAtDate.getTime() > slaDeadline.getTime()
        : !isPendingValidation && !isResolved && referenceTime.getTime() > slaDeadline.getTime()
    )
  ));
  const breachMs = slaDeadline && isSLABreached && referenceTime.getTime() > slaDeadline.getTime()
    ? referenceTime.getTime() - slaDeadline.getTime()
    : 0;

  // Find the user who triggered a step by matching the closest activity log entry
  const findStepUser = (
    stepTime: string | null | undefined,
    stepLabel: string
  ): string | undefined => {
    if (!stepTime || !ticket) return undefined;
    // Created: use ticket creator
    if (stepLabel === 'Created') {
      return ticket.creator?.full_name;
    }
    // Assigned: prefer the assignee (person assigned to), fallback to activity
    if (stepLabel === 'Assigned' && ticket.assignee?.full_name) {
      return ticket.assignee.full_name;
    }
    // For other steps, find the closest activity log entry at or before the step time
    const stepMs = new Date(stepTime).getTime();
    let closest: Activity | null = null;
    let closestDiff = Infinity;
    for (const act of (activities || [])) {
      if (!act?.created_at) continue;
      const actMs = new Date(act.created_at).getTime();
      if (actMs <= stepMs) {
        const diff = stepMs - actMs;
        if (diff < closestDiff) {
          closestDiff = diff;
          closest = act;
        }
      }
    }
    return closest?.user?.full_name;
  };

  const slaSteps = [
    { label: 'Created', time: ticket.created_at, done: true, color: tp.accent('#94A3B8') },
    { label: 'Assigned', time: ticket.assigned_at, done: !!ticket.assigned_at, color: '#3B82F6' },
    { label: 'Started', time: ticket.work_started_at, done: !!ticket.work_started_at, color: '#F59E0B' },
    {
      label: 'Deadline',
      time: ticket.sla_deadline ?? null,
      done: isResolved || !slaDeadline || (slaDeadline > new Date()),
      color: isSLABreached ? '#F43F5E' : '#10B981',
      isDeadline: true,
    },
    { label: 'Resolved', time: ticket.resolved_at, done: !!ticket.resolved_at, color: '#10B981' },
  ].filter(s => s.time || s.label === 'Created').map(s => ({
    ...s,
    userName: findStepUser(s.time, s.label),
  }));

  // Reassignment history: filter activity log for assignment-related events
  const reassignActivities = (activities || []).filter(a =>
    a?.action && (
      a.action.includes('assigned') ||
      a.action.includes('reassign') ||
      a.action.includes('assigned_to')
    )
  );

  // ── Figma 01 Tickets (12–24) layout ─────────────────────────────────────────────────────────
  // Look from the owner's Figma; every action, gate and label rule below comes from the web
  // ticket page / server (see mobile-studio/engineering/figma-services-flow-check-2026-11-20.md).
  const st = String(ticket.status ?? 'open');
  const { stages, index: stepIndex, needsCheck } = getTicketProgress({
    status: st,
    validationEnabled,
    isInternal: isInternalTicket(ticket),
    assigned: !!(ticket.assigned_to || ticket.assignee),
    workStartedAt: ticket.work_started_at,
  });
  const STATUS_LOOK: Record<string, { label: string; bg: string; fg: string }> = {
    open: { label: 'OPEN', bg: '#FFFFFF', fg: '#1A2332' },
    waitlist: { label: 'WAITLIST', bg: '#FFFFFF', fg: '#1A2332' },
    blocked: { label: 'BLOCKED', bg: '#FDECEC', fg: '#B91C1C' },
    assigned: { label: 'ASSIGNED', bg: '#E6EEF0', fg: OC.primaryDark },
    in_progress: { label: 'IN PROGRESS', bg: '#FEF3C7', fg: '#92400E' },
    paused: { label: 'PAUSED', bg: '#E2E8F0', fg: '#334155' },
    pending_validation: { label: 'WAITING FOR CHECK', bg: '#EDE9FE', fg: '#6D28D9' },
    resolved: { label: 'RESOLVED', bg: '#D1FAE5', fg: '#047857' },
    closed: { label: 'CLOSED', bg: '#D1FAE5', fg: '#047857' },
  };
  const statusLook = STATUS_LOOK[st] ?? { label: st.replace(/_/g, ' ').toUpperCase(), bg: '#FFFFFF', fg: '#1A2332' };
  // SLA clock starts on assignment (web): no countdown while nobody has the ticket.
  const slaChip = (() => {
    if (!slaDeadline || isResolved || !ticket.assigned_to) return null;
    // Paused (material / vendor) and waiting-for-check tickets have no running clock (web 1758ab41 / 108dd94d).
    if (slaPaused) return { text: 'SLA paused', bg: '#FFFBEB', fg: '#92400E', urgent: false };
    if (isPendingValidation) return null;
    const ms = slaDeadline.getTime() - Date.now();
    const abs = Math.abs(ms);
    const h = Math.floor(abs / 3_600_000);
    const m = Math.max(1, Math.floor((abs % 3_600_000) / 60_000));
    const span = h >= 24 ? `${Math.floor(h / 24)}d ${h % 24}h` : h > 0 ? `${h}h ${m}m` : `${m}m`;
    return ms >= 0 ? { text: `${span} left`, bg: '#E7F8F1', fg: '#047857', urgent: ms < 3_600_000 } : { text: `Breached ${span}`, bg: '#FDECEC', fg: '#B91C1C', urgent: true };
  })();
  const photoCount = [ticket.photo_before_url || ticket.video_before_url, ticket.photo_after_url || ticket.video_after_url].filter(Boolean).length;
  // Owner 2026-11-20: once the work is done the hero shows the after (closing) photo; before that, the before photo.
  const workDone = ['resolved', 'closed', 'completed', 'pending_validation'].includes(String(ticket.status));
  // Owner 2026-12-11: swipe the header photo sideways to see before and after.
  const heroPhotos = [
    ticket.photo_before_url ? { kind: 'Before' as const, uri: resolveStorageUrl(ticket.photo_before_url) } : null,
    ticket.photo_after_url ? { kind: 'After' as const, uri: resolveStorageUrl(ticket.photo_after_url) } : null,
  ].filter(Boolean) as { kind: 'Before' | 'After'; uri: string }[];
  const heroIdx = heroSlide ?? heroStart;
  const heroPhoto = heroPhotos[heroIdx]?.uri ?? heroPhotos[0]?.uri ?? null;
  const heroIsAfter = heroPhotos[heroIdx]?.kind === 'After';
  // Owner 2026-12-11: before → after plays on its own like a slideshow. A swipe by hand pauses it for a while;
  // it stops while a photo is open full screen.
  const propertyName = String((ticket as any).property?.name ?? (membership?.properties ?? []).find((p: any) => p.id === propertyId)?.name ?? '').replace(/[\s,]+$/, '');
  // Owner 2026-12-14: "Raised 1:17 pm" had no day. Today → time only, else "12 Dec, 1:17 pm".
  // Owner 2026-12-14: the header cut long requests off. Titles are stored cut at ~100 characters, so when the
  // title is just the start of the description the header shows the whole description instead, and the
  // font steps down with the length so all of it fits in the photo header.
  const heroText = (() => {
    const t = String(ticket.title ?? '').trim();
    const d = String(ticket.description ?? '').trim();
    if (!d) return t;
    const norm = (x: string) => x.replace(/\s+/g, ' ').replace(/[.…]+$/, '').toLowerCase();
    return d.length > t.length && norm(d).startsWith(norm(t).slice(0, Math.max(20, norm(t).length - 3))) ? d.split('\n')[0].trim() : t;
  })();
  const heroFit = (() => {
    const n = heroText.length;
    if (n <= 70) return { fontSize: 24, lineHeight: 30, lines: 3 };
    if (n <= 120) return { fontSize: 20, lineHeight: 25, lines: 5 };
    if (n <= 180) return { fontSize: 17, lineHeight: 22, lines: 6 };
    if (n <= 260) return { fontSize: 15, lineHeight: 19.5, lines: 7 };
    return { fontSize: 13.5, lineHeight: 18, lines: 8 };
  })();
  const raisedAt = (() => {
    if (!ticket.created_at) return '';
    const d = new Date(ticket.created_at);
    const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
    if (d.toDateString() === new Date().toDateString()) return `today ${time}`;
    return `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${time}`;
  })();
  const creatorRole = (ticket.creator_role ?? ticket.creator?.property_memberships?.find((m: any) => m.property_id === propertyId)?.role)?.replace(/_/g, ' ')?.replace(/\b\w/g, (l: string) => l.toUpperCase());
  const assigneeRole = (ticket.assignee_role ?? ticket.assignee?.property_memberships?.find((m: any) => m.property_id === propertyId)?.role)?.replace(/_/g, ' ')?.replace(/\b\w/g, (l: string) => l.toUpperCase());
  const skillName = ticket.skill_group ? (typeof ticket.skill_group === 'string' ? ticket.skill_group.replace(/_/g, ' ').replace(/\b\w/g, (l: string) => l.toUpperCase()) : (ticket.skill_group as any).name) : null;
  const initialsOf = (n?: string | null) => (n || '?').split(' ').filter(Boolean).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
  // Web PATCH rule (parity audit 2026-11-22): creator, property admin / MST / staff, org super admin, or the
  // org Tech team (services/ticketService canEditTicketContent); the assignee keeps it as before.
  const canEditContent =
    authUser?.id === ticket.creator?.id ||
    isAssignee ||
    isMSTUser ||
    canEditTicketContent(
      {
        userId: authUser?.id,
        isMasterAdmin: authUser?.user_metadata?.is_master_admin === true,
        orgId: membership?.org_id ?? null,
        orgRole: membership?.org_role ?? null,
        properties: membership?.properties ?? [],
      },
      ticket as any,
    );
  const shareTicket = async () => {
    try {
      const shareUrl = `${MOBILE_API_BASE}/tickets/${id}`;
      await Share.share({ message: `Ticket ${formatTicketNumber(ticket)}: ${ticket.title}\n${shareUrl}`, url: shareUrl });
    } catch (err) {
      console.error('Share error:', err);
    }
  };
  const chatCount = comments.filter((c) => !(isTenant && c.is_internal)).length;
  const canStart = showWorkActions && isAssignee && ['assigned', 'open', 'waitlist'].includes(st);
  // Web pause_work / resume_work: assignee only; pausing needs a reason.
  const canPause = isAssignee && st === 'in_progress';
  const canResume = isAssignee && (st === 'paused' || (ticket as any).work_paused === true);
  const doPause = async () => {
    if (!pauseReason.trim() || pausing) return;
    setPausing(true);
    try {
      await pauseWork(ticket.id, pauseReason);
      toast.success('Work paused');
      setShowPause(false);
      setPauseReason('');
      refetch();
    } catch (err) {
      toast.fromError(err, "Couldn't pause the work.");
    } finally {
      setPausing(false);
    }
  };
  const doResume = async () => {
    if (pausing) return;
    setPausing(true);
    try {
      await resumeWork(ticket.id);
      toast.success('Work resumed');
      refetch();
    } catch (err) {
      toast.fromError(err, "Couldn't resume the work.");
    } finally {
      setPausing(false);
    }
  };
  const canComplete = showWorkActions && isAssignee && st === 'in_progress';
  const tenantCheck = canValidate && st === 'pending_validation';
  type MoreItem = { key: string; label: string; sub: string; icon: any; danger?: boolean; onPress: () => void };
  const moreItems: MoreItem[] = [
    canReassign && { key: 'reassign', label: ticket.assigned_to ? 'Reassign' : 'Assign', sub: 'Pick another technician or staff member', icon: Users, onPress: () => setShowAssigneePicker(true) },
    canRequestMaterial && { key: 'material', label: 'Material request', sub: 'Ask for parts or items', icon: Package, onPress: () => setShowMaterialModal(true) },
    canRequestMaterial && (procurementRequests?.length ?? 0) > 0 && { key: 'materials', label: `Material requests · ${procurementRequests.length}`, sub: 'See requests raised on this ticket', icon: ClipboardList, onPress: () => setShowMaterialRequestsModal(true) },
    canRequestMaterial && { key: 'vendor', label: 'Tag procurement', sub: 'Vendor needed for this job', icon: Tag, onPress: () => setShowVendorSheet(true) },
    canPause && { key: 'pause', label: 'Pause work', sub: 'Waiting on parts, access or approval', icon: PauseCircle, onPress: () => setShowPause(true) },
    canLogAssetWork && { key: 'asset', label: 'Log asset work', sub: 'Scan the asset you worked on', icon: QrCode, onPress: () => setShowLogAssetWork(true) },
    canEditContent && { key: 'edit', label: 'Edit request', sub: 'Change title or description', icon: FileText, onPress: () => { setEditTitle(ticket.title); setEditDescription(ticket.description); setIsEditing(true); } },
    { key: 'share', label: 'Share ticket', sub: 'Send a link', icon: Send, onPress: shareTicket },
    canDelete && { key: 'delete', label: 'Delete request', sub: 'Removes the ticket for everyone', icon: Trash2, danger: true, onPress: handleDelete },
    canForceClose && { key: 'force', label: 'Force close', sub: 'Admin only', icon: XCircle, danger: true, onPress: handleForceClose },
  ].filter(Boolean) as MoreItem[];
  const openMore = () => topMenu.open();
  // Grouped like the Gmail menu: assign & procurement · work · share · destructive.
  const MENU_GROUPS = [['reassign', 'material', 'materials', 'vendor'], ['pause', 'asset', 'edit'], ['share'], ['delete', 'force']];
  const menuSections: PopoverItem[][] = MENU_GROUPS.map((keys) =>
    keys
      .map((k) => moreItems.find((m) => m.key === k))
      .filter(Boolean)
      .map((m: any) => ({
        key: m.key,
        label: m.key === 'materials' ? 'Material requests' : m.label,
        meta: m.key === 'materials' ? String(procurementRequests?.length ?? '') : undefined,
        icon: m.icon,
        danger: m.danger,
        onPress: m.onPress,
      })),
  );
  const runMore = (fn: () => void) => {
    setShowMore(false);
    setTimeout(fn, 250);
  };
  // GlobalBottomNav is hidden on ticket detail routes, so bottom bars dock directly above the safe area.
  const barBottom = keyboardUp ? 8 : Math.max(insets.bottom, 10) + 12;
  const hasDetailAction = canClaim || canStart || canComplete || canResume || tenantCheck || canLogAssetWork;
  const shortPhotoStamp = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';

  return (
    <View style={{ flex: 1, backgroundColor: OC.bg }}>
      <Stack.Screen options={{ headerShown: false }} />
      <StatusBar barStyle="light-content" />

      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          ref={scrollRef}
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingBottom: activeTab === 'chat' ? 14 : Math.max(insets.bottom, 14) + (hasDetailAction ? 96 : 28) }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          onContentSizeChange={() => {
            if (activeTab === 'chat' && stickToBottomRef.current) scrollRef.current?.scrollToEnd({ animated: false });
          }}
          onScrollBeginDrag={() => { stickToBottomRef.current = false; }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={OC.primary} colors={[OC.primary]} progressViewOffset={insets.top + 40} />}
        >
          {/* Hero: before photo (else the after photo, else a dark card), status, SLA, title */}
          <View
            style={[tv.hero, activeTab === 'chat' && tv.heroCompact, { paddingTop: insets.top + 8 }]}
            onLayout={(e) => setHeroWidth(e.nativeEvent.layout.width)}
          >
            {heroPhotos.length ? (
              <ScrollView
                ref={heroScrollRef}
                horizontal
                pagingEnabled
                onScrollBeginDrag={() => { heroPausedUntil.current = Date.now() + 8000; }}
                showsHorizontalScrollIndicator={false}
                style={StyleSheet.absoluteFill}
                contentOffset={{ x: heroStart * heroWidth, y: 0 }}
                scrollEnabled={heroPhotos.length > 1}
                onMomentumScrollEnd={(e) => {
                  const i = Math.round(e.nativeEvent.contentOffset.x / Math.max(1, heroWidth));
                  if (i !== heroIdx && Date.now() < heroPausedUntil.current) haptics.tap();
                  setHeroSlide(i);
                }}
              >
                {heroPhotos.map((p) => (
                  <Pressable
                    key={p.kind}
                    style={{ width: heroWidth, height: '100%' }}
                    onPress={() => { setSelectedMediaSlot(p.kind === 'Before' ? 'before' : 'after'); setPreviewMediaUrl(p.uri); setShowImagePreview(true); }}
                    accessibilityLabel={`Open ${p.kind.toLowerCase()} photo`}
                  >
                    <ExpoImage source={{ uri: p.uri }} style={StyleSheet.absoluteFill} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                  </Pressable>
                ))}
              </ScrollView>
            ) : null}
            <LinearGradient colors={heroPhoto ? ['rgba(35,56,62,0.22)', 'rgba(35,56,62,0.45)', 'rgba(35,56,62,0.92)'] : [OC.heroFrom, OC.heroTo]} style={StyleSheet.absoluteFill} pointerEvents="none" />
            <View style={tv.heroTop}>
              <Pressable onPress={() => router.back()} style={tv.glassBtn} accessibilityLabel="Back">
                <ChevronLeft size={22} color="#fff" />
              </Pressable>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                {canReassign ? (
                  <Pressable
                    onPress={() => { haptics.tap(); setShowAssigneePicker(true); }}
                    onLongPress={() => toast.info(ticket.assigned_to ? 'Reassign' : 'Assign')}
                    style={tv.glassBtn}
                    accessibilityLabel={ticket.assigned_to ? 'Reassign' : 'Assign'}
                  >
                    <UserCog size={18} color="#fff" />
                  </Pressable>
                ) : null}
                <Pressable onPress={shareTicket} style={tv.glassBtn} accessibilityLabel="Share ticket">
                  <Send size={18} color="#fff" />
                </Pressable>
                {moreItems.length ? (
                  <Pressable ref={topMenu.ref} onPress={topMenu.open} style={tv.glassBtn} accessibilityLabel="More actions">
                    <MoreHorizontal size={20} color="#fff" />
                    {((procurementRequests?.length ?? 0) > 0 || (ticket as any).needs_vendor_procurement) ? (
                      <View style={[tv.btnDot, { backgroundColor: (ticket as any).vendor_procurement_status === 'vendor_arranged' ? OC.success : OC.warning }]} />
                    ) : null}
                  </Pressable>
                ) : null}
              </View>
            </View>
            <View style={{ flex: 1 }} pointerEvents="none" />
            <View pointerEvents="box-none">
              <View style={tv.chips}>
                <View style={[tv.chip, { backgroundColor: statusLook.bg }]}>
                  <Text style={[tv.chipText, { color: statusLook.fg }]}>{statusLook.label}</Text>
                </View>
                {slaChip ? (
                  <View style={[tv.chip, { backgroundColor: slaChip.bg, flexDirection: 'row', alignItems: 'center', gap: 4 }]}>
                    <Clock size={12} color={slaChip.fg} />
                    <Text style={[tv.chipText, { color: slaChip.fg }]}>{slaChip.text}</Text>
                  </View>
                ) : null}
                {String(ticket.priority ?? '').toLowerCase() === 'critical' ? (
                  <View style={[tv.chip, { backgroundColor: '#FDECEC' }]}>
                    <Text style={[tv.chipText, { color: '#B91C1C' }]}>CRITICAL</Text>
                  </View>
                ) : null}
                {heroPhotos.length ? (
                  <View style={[tv.chip, { backgroundColor: 'rgba(255,255,255,0.18)', flexDirection: 'row', alignItems: 'center', gap: 6 }]}>
                    <Text style={[tv.chipText, { color: '#fff' }]}>{heroIsAfter ? 'AFTER' : 'BEFORE'}</Text>
                    {heroPhotos.length > 1 ? (
                      <View style={{ flexDirection: 'row', gap: 4 }}>
                        {heroPhotos.map((p, i) => (
                          <View key={p.kind} style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: i === heroIdx ? '#fff' : 'rgba(255,255,255,0.4)' }} />
                        ))}
                      </View>
                    ) : null}
                  </View>
                ) : photoCount ? (
                  <View style={[tv.chip, { backgroundColor: 'rgba(255,255,255,0.18)' }]}>
                    <Text style={[tv.chipText, { color: '#fff' }]}>{photoCount}/2 media</Text>
                  </View>
                ) : null}
              </View>
              <Text
                style={[tv.heroTitle, activeTab === 'chat' ? { fontSize: 20, lineHeight: 24 } : heroFit]}
                numberOfLines={activeTab === 'chat' ? 1 : heroFit.lines}
                adjustsFontSizeToFit={activeTab !== 'chat'}
                minimumFontScale={0.8}
              >
                {activeTab === 'chat' ? ticket.title : heroText}
              </Text>
              <Text style={tv.heroMeta} numberOfLines={1}>
                {[formatTicketNumber(ticket), propertyName, raisedAt ? `Raised ${raisedAt}` : null].filter(Boolean).join(' · ')}
              </Text>
            </View>
          </View>

          <View style={{ paddingHorizontal: 16, gap: 12, marginTop: 14 }}>
            {/* Progress: Raised → Assigned → Working → (Check) → Done; Check only when the client validates.
                Hidden while chatting so the conversation gets the screen. */}
            <View style={[tv.card, activeTab === 'chat' && { display: 'none' }]}>
              <View style={tv.stepRow}>
                {stages.map((label, i) => {
                  const done = i < stepIndex || (i === stepIndex && i === stages.length - 1);
                  const current = i === stepIndex && !done;
                  return (
                    <React.Fragment key={label}>
                      {/* Owner 2026-12-14: the line and dots fill one after another when the page opens. */}
                      {i > 0 ? <StepLineFill filled={i <= stepIndex} delay={(i - 1) * 170} runKey={`${ticket.id}:${stepIndex}`} /> : null}
                      <View style={tv.stepItem}>
                        <StepDotPop delay={i * 170} runKey={`${ticket.id}:${stepIndex}`} active={done || current} style={[tv.stepDot, done && tv.stepDone, current && tv.stepCurrent]}>
                          {done ? <Check size={14} color="#fff" /> : current ? <View style={tv.stepInner} /> : null}
                        </StepDotPop>
                        <Text style={[tv.stepLabel, (done || current) && { color: OC.text }]}>{label}</Text>
                      </View>
                    </React.Fragment>
                  );
                })}
              </View>
            </View>

            <Segmented<'details' | 'timeline' | 'chat'>
              value={activeTab}
              onChange={(tab) => {
                if (tab === activeTab) return;
                if (tab === 'chat') stickToBottomRef.current = true;
                setActiveTab(tab);
                if (tab === 'chat') useUnreadStore.getState().clearTicketChat();
              }}
              options={[
                { key: 'details', label: 'Overview' },
                { key: 'timeline', label: 'Timeline' },
                { key: 'chat', label: chatCount ? `Chat · ${chatCount}` : 'Chat' },
              ]}
            />

            <PageTransition key={activeTab} style={activeTab === 'chat' ? { flex: 1 } : { flex: 0, gap: 12 }}>
          {activeTab === 'details' && (
            <>
              {!ticket.assigned_to && !isResolved ? (
                <View style={[tv.card, tv.row]}>
                  <View style={[tv.iconTile, { backgroundColor: '#FEF6E4' }]}>
                    <Users size={20} color="#B45309" />
                  </View>
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={tv.cardTitle}>Nobody has this yet</Text>
                    <Text style={tv.cardSub}>{[`Raised ${timeAgo(ticket.created_at)}`, skillName ? `${skillName} skill group` : null].filter(Boolean).join(' · ')}</Text>
                  </View>
                </View>
              ) : null}
          {/* AI Classification — web header block (category, skill group, confidence, reasoning) */}
          <AIClassificationCard
            ticket={ticket as any}
            isDark={isDark}
            textPrimary={textPrimary}
            textSecondary={textSecondary}
          />
          {/* Tenant Validation — shown when ticket is pending client approval */}
          {/* Awaiting-approval notice for the service team */}
          {!isTenant && ticket.status === 'pending_validation' && (
            <View style={[styles.card, { backgroundColor: 'rgba(255,159,10,0.08)', borderColor: 'rgba(255,159,10,0.3)' }]}>
              <View style={styles.validationHeader}>
                <Ionicons name="hourglass-outline" size={22} color="#FF9F0A" />
                <Text style={[styles.sectionTitle, { color: '#FF9F0A' }]}>Waiting for Client Approval</Text>
              </View>
              <Text style={[styles.validationSubtext, { color: textSecondary }]}>
                Work is marked complete. The client will confirm or send it back.
              </Text>
            </View>
          )}

          {/* Rejected-by-client note, shown after a validation was rejected */}
          {ticket.validation_status === 'rejected' && !!ticket.validation_note && (
            <View style={[styles.card, { backgroundColor: 'rgba(239,68,68,0.08)', borderColor: 'rgba(239,68,68,0.3)' }]}>
              <View style={styles.validationHeader}>
                <Ionicons name="alert-circle" size={22} color="#EF4444" />
                <Text style={[styles.sectionTitle, { color: '#EF4444' }]}>Sent Back by Client</Text>
              </View>
              <Text style={[styles.validationSubtext, { color: textSecondary }]}>{ticket.validation_note}</Text>
            </View>
          )}

              {/* People: raised by / assigned to */}
              <View style={tv.card}>
                <View style={tv.row}>
                  <View style={[tv.avatar, { backgroundColor: '#94A3B8' }]}>
                    <Text style={tv.avatarText}>{initialsOf(ticket.creator?.full_name)}</Text>
                  </View>
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={tv.cardSub}>Raised by</Text>
                    <Text style={tv.cardTitle} numberOfLines={1}>{ticket.creator?.full_name || 'System'}</Text>
                    {creatorRole ? <Text style={tv.cardSub}>{creatorRole}</Text> : null}
                  </View>
                  {(ticket.creator as any)?.phone ? (
                    <Pressable onPress={() => Linking.openURL(`tel:${(ticket.creator as any).phone}`)} style={tv.roundBtn} accessibilityLabel="Call">
                      <Phone size={17} color={OC.text} />
                    </Pressable>
                  ) : null}
                  <Pressable onPress={() => { stickToBottomRef.current = true; setActiveTab('chat'); }} style={tv.roundBtn} accessibilityLabel="Open chat">
                    <MessageCircle size={17} color={OC.text} />
                  </Pressable>
                </View>
                <View style={tv.divider} />
                <Pressable onPress={canReassign ? () => setShowAssigneePicker(true) : undefined} style={tv.row}>
                  {ticket.assignee ? (
                    <View style={[tv.avatar, { backgroundColor: OC.primary }]}>
                      <Text style={tv.avatarText}>{initialsOf(ticket.assignee.full_name)}</Text>
                    </View>
                  ) : (
                    <View style={[tv.avatar, { backgroundColor: OC.hairline }]}>
                      <Text style={[tv.avatarText, { color: OC.textMuted }]}>?</Text>
                    </View>
                  )}
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={tv.cardSub}>Assigned to</Text>
                    {ticket.assignee ? (
                      <>
                        <Text style={tv.cardTitle} numberOfLines={1}>{ticket.assignee.full_name}</Text>
                        <Text style={tv.cardSub}>{[assigneeRole, skillName, ticket.assigned_at ? `assigned ${timeAgo(ticket.assigned_at)}` : null].filter(Boolean).join(' · ')}</Text>
                      </>
                    ) : (
                      <Text style={[tv.cardTitle, { color: OC.warningText }]}>Awaiting assignment</Text>
                    )}
                  </View>
                  {canReassign ? (
                    <View style={tv.reassignPill}>
                      <Text style={tv.reassignPillText}>{ticket.assignee ? 'Reassign' : 'Assign'}</Text>
                    </View>
                  ) : null}
                </Pressable>
              </View>

              {/* Media Section */}
              <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
            <Text style={[styles.sectionTitle, { color: textPrimary }]}>Photos & Videos</Text>
            {/* isUploading global overlay removed for optimistic media updates */}
            <View style={styles.mediaGrid}>
              {/* Before */}
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 12, color: textSecondary, textTransform: 'uppercase', letterSpacing: 0.5 }}>Before Photo</Text>
                <TouchableOpacity
                  style={[styles.mediaSlot, { backgroundColor: isDark ? '#1E2633' : '#F8FAFC', borderColor }]}
                  onPress={() => {
                    const hasMedia = Boolean(ticket.photo_before_url || ticket.video_before_url || optimisticMedia.before);
                    if (hasMedia) {
                      setSelectedMediaSlot('before');
                      setShowMediaActions(true);
                    } else {
                      setMediaUploadType('before');
                      setShowMediaModal(true);
                    }
                  }}
                >
                  {optimisticMedia.before ? (
                    optimisticMedia.before.type === 'image' ? (
                      <ExpoImage cachePolicy="memory-disk" transition={150} source={{ uri: optimisticMedia.before.uri }} style={styles.mediaImage} />
                    ) : (
                      <View style={{ position: 'relative', width: '100%', height: '100%' }}>
                        <Video source={{ uri: optimisticMedia.before.uri }} style={[styles.mediaImage, { width: '100%', height: '100%' }]} resizeMode={ResizeMode.COVER} isMuted shouldPlay isLooping />
                        <View style={{ position: 'absolute', bottom: 4, right: 4, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}>
                          <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 10 }}>Just now</Text>
                        </View>
                      </View>
                    )
                  ) : ticket.photo_before_url ? (
                    <View style={{ position: 'relative', width: '100%', height: '100%' }}>
                      <ExpoImage cachePolicy="memory-disk" transition={150} source={{ uri: resolveStorageUrl(ticket.photo_before_url) }} style={[styles.mediaImage, { width: '100%', height: '100%' }]} />
                      <View style={{ position: 'absolute', bottom: 4, right: 4, maxWidth: '92%', backgroundColor: 'rgba(0,0,0,0.68)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                        <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 10 }} numberOfLines={1}>
                          {shortPhotoStamp(ticket.created_at)}
                        </Text>
                      </View>
                    </View>
                  ) : ticket.video_before_url ? (
                    <View style={{ position: 'relative', width: '100%', height: '100%' }}>
                      <Video
                        source={{ uri: resolveStorageUrl(ticket.video_before_url) }}
                        style={[styles.mediaImage, { width: '100%', height: '100%' }]}
                        resizeMode={ResizeMode.COVER}
                        isMuted
                        shouldPlay
                        isLooping
                      />
                      <View style={{ position: 'absolute', top: 4, left: 4, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 5, paddingVertical: 2, borderRadius: 4, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                        <Ionicons name="videocam" size={10} color="#FFF" />
                        <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 10 }}>VIDEO</Text>
                      </View>
                      <View style={{ position: 'absolute', bottom: 4, right: 4, maxWidth: '92%', backgroundColor: 'rgba(0,0,0,0.68)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                        <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 10 }} numberOfLines={1}>
                          {shortPhotoStamp(ticket.created_at)}
                        </Text>
                      </View>
                    </View>
                  ) : (
                    <View style={styles.mediaPlaceholder}>
                      <Ionicons name="camera-outline" size={28} color={isDark ? '#4B5563' : '#CBD5E1'} />
                      <Text style={[styles.mediaSlotLabel, { color: textSecondary }]}>Add Before</Text>
                    </View>
                  )}
                  {optimisticUploading.before && (
                    <View style={styles.optimisticOverlay}>
                      <ActivityIndicator size="small" color="#FFF" />
                    </View>
                  )}
                </TouchableOpacity>
              </View>

              {/* After */}
              <View style={{ flex: 1, gap: 6 }}>
                <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 12, color: textSecondary, textTransform: 'uppercase', letterSpacing: 0.5 }}>After Photo</Text>
                <TouchableOpacity
                  style={[styles.mediaSlot, { backgroundColor: isDark ? '#1E2633' : '#F8FAFC', borderColor }]}
                  onPress={() => {
                    const hasMedia = Boolean(ticket.photo_after_url || ticket.video_after_url || optimisticMedia.after);
                    if (hasMedia) {
                      setSelectedMediaSlot('after');
                      setShowMediaActions(true);
                    } else {
                      setMediaUploadType('after');
                      setShowMediaModal(true);
                    }
                  }}
                >
                  {optimisticMedia.after ? (
                    optimisticMedia.after.type === 'image' ? (
                      <ExpoImage cachePolicy="memory-disk" transition={150} source={{ uri: optimisticMedia.after.uri }} style={styles.mediaImage} />
                    ) : (
                      <View style={{ position: 'relative', width: '100%', height: '100%' }}>
                        <Video source={{ uri: optimisticMedia.after.uri }} style={[styles.mediaImage, { width: '100%', height: '100%' }]} resizeMode={ResizeMode.COVER} isMuted shouldPlay isLooping />
                        <View style={{ position: 'absolute', bottom: 4, right: 4, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 4 }}>
                          <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 10 }}>Just now</Text>
                        </View>
                      </View>
                    )
                  ) : ticket.photo_after_url ? (
                    <View style={{ position: 'relative', width: '100%', height: '100%' }}>
                      <ExpoImage cachePolicy="memory-disk" transition={150} source={{ uri: resolveStorageUrl(ticket.photo_after_url) }} style={[styles.mediaImage, { width: '100%', height: '100%' }]} />
                      <View style={{ position: 'absolute', bottom: 4, right: 4, maxWidth: '92%', backgroundColor: 'rgba(0,0,0,0.68)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                        <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 10 }} numberOfLines={1}>
                          {shortPhotoStamp(ticket.resolved_at || ticket.updated_at)}
                        </Text>
                      </View>
                    </View>
                  ) : ticket.video_after_url ? (
                    <View style={{ position: 'relative', width: '100%', height: '100%' }}>
                      <Video
                        source={{ uri: resolveStorageUrl(ticket.video_after_url) }}
                        style={[styles.mediaImage, { width: '100%', height: '100%' }]}
                        resizeMode={ResizeMode.COVER}
                        isMuted
                        shouldPlay
                        isLooping
                      />
                      <View style={{ position: 'absolute', top: 4, left: 4, backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 5, paddingVertical: 2, borderRadius: 4, flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                        <Ionicons name="videocam" size={10} color="#FFF" />
                        <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 10 }}>VIDEO</Text>
                      </View>
                      <View style={{ position: 'absolute', bottom: 4, right: 4, maxWidth: '92%', backgroundColor: 'rgba(0,0,0,0.68)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6 }}>
                        <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 10 }} numberOfLines={1}>
                          {shortPhotoStamp(ticket.resolved_at || ticket.updated_at)}
                        </Text>
                      </View>
                    </View>
                  ) : (
                    <View style={styles.mediaPlaceholder}>
                      <Ionicons name="camera-outline" size={28} color={isDark ? '#4B5563' : '#CBD5E1'} />
                      <Text style={[styles.mediaSlotLabel, { color: textSecondary }]}>Add After</Text>
                    </View>
                  )}
                  {optimisticUploading.after && (
                    <View style={styles.optimisticOverlay}>
                      <ActivityIndicator size="small" color="#FFF" />
                    </View>
                  )}
                </TouchableOpacity>
              </View>
            </View>
          </View>
              {/* Description */}
              <View style={tv.card}>
                <Text style={tv.cardSub}>Description</Text>
                <Text style={tv.desc}>{ticket.description}</Text>
                {ticket.location ? (
                  <View style={[tv.row, { marginTop: 10, gap: 6 }]}>
                    <MapPin size={14} color={OC.textMuted} />
                    <Text style={tv.cardSub}>{ticket.location}</Text>
                  </View>
                ) : null}
              </View>
          {/* Tag Procurement (Vendor Needed) — same as web, hidden for requester roles */}
          <VendorStatusCard ticket={ticket as any} canTag={canRequestMaterial} onEdit={() => setShowVendorSheet(true)} />
              {/* Material Requests Section */}
              {(procurementRequests?.length ?? 0) > 0 && (
                <View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, paddingHorizontal: 2 }}>
                    <Text style={tv.cardTitle}>Material timeline</Text>
                    <Pressable onPress={() => setShowMaterialModal(true)} hitSlop={8} style={tv.addPill} accessibilityLabel="Request more materials">
                      <Plus size={14} color={OC.navy} />
                      <Text style={tv.addPillText}>Request</Text>
                    </Pressable>
                  </View>
                  
                  {procurementRequests.map((req) => (
                    <MaterialRequestCard
                      key={req.id}
                      req={req}
                      canSeePrices={canSeePrices}
                      canDelete={canDeleteMaterialRequest(req)}
                      deleting={deletingReqId === req.id}
                      onDelete={() => handleDeleteMaterialRequest(req.id)}
                      canMarkDelivered={canMarkDelivered(req)}
                      deliveryPhotoCount={deliveryPhotos[req.id]?.length ?? 0}
                      delivering={deliveringReqId === req.id}
                      onPickPhotos={() => pickDeliveryPhotos(req.id)}
                      onMarkDelivered={() => handleMarkDelivered(req.id)}
                      actingComparativeId={actingCompId}
                      onComparative={(cid, st, note) => handleComparative(req.id, cid, st, note)}
                    />
                  ))}

                  <Pressable onPress={() => router.push(`/property/${propertyId}/procurement/requests` as any)} style={tv.linkRow}>
                    <Text style={tv.link}>All material requests</Text>
                    <ChevronRight size={16} color={OC.navy} />
                  </Pressable>
                </View>
              )}

              {/* Asset(s) Worked On — web #section-assets, every role */}
              <AssetsWorkedOnCard
                events={linkedAssets}
                isDark={isDark}
                cardBg={cardBg}
                borderColor={borderColor}
                textPrimary={textPrimary}
                textSecondary={textSecondary}
              />
          {/* Web ticket page "SLA Timer Paused" banner (1758ab41): material request or vendor tag holds the clock. */}
          {slaPaused ? (
            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start', backgroundColor: '#FFFBEB', borderColor: '#FDE68A', borderWidth: 1, borderRadius: 18, padding: 14, marginBottom: 12 }}>
              <View style={{ backgroundColor: '#F59E0B', borderRadius: 12, padding: 8 }}>
                <PauseCircle size={18} color="#fff" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 14, color: '#78350F' }}>
                  SLA timer paused{(ticket as any).sla_pause_reason ? ` — ${(ticket as any).sla_pause_reason}` : ''}
                </Text>
                <Text style={{ fontFamily: 'Urbanist-Regular', fontSize: 13, lineHeight: 18, color: '#92400E', marginTop: 3 }}>
                  The SLA deadline extends on its own when materials are delivered or the vendor is arranged.
                </Text>
              </View>
            </View>
          ) : null}
          {/* SLA breakdown — web SLABreachDetailsCard (target, overdue, paused time + reason, clock start) */}
          <SLABreakdownCard
            ticket={ticket as any}
            isDark={isDark}
            cardBg={cardBg}
            borderColor={borderColor}
            textPrimary={textPrimary}
            textSecondary={textSecondary}
          />
          {/* Ticket Document & File Attachments */}
          <TicketAttachmentsView ticketId={ticket.id} />
            </>
          )}

          {activeTab === 'timeline' && (
            <TicketTimeline
              events={buildTimelineEvents({ ticket, activities, escalationLogs: escalationLogs ?? [], procurementLogs: procurementLogs ?? [], userNameMap, activityValues })}
              statusLabel={statusLook.label}
              statusTone={(({ resolved: 'green', closed: 'green', completed: 'green', in_progress: 'amber', paused: 'amber', pending_validation: 'purple', assigned: 'blue' } as Record<string, any>)[ticket.status] ?? 'slate')}
              raisedAt={['resolved', 'closed'].includes(ticket.status) ? null : ticket.created_at}
            />
          )}

          {activeTab === 'chat' && (
            <View style={{ paddingHorizontal: 4 }}>{chatFeedRows}</View>
          )}
            </PageTransition>
          </View>
        </ScrollView>


        {/* @mention list (web "Tag Procurement Team") */}
        {activeTab === 'chat' && mentionQuery !== null && (
          <MentionPicker
            query={mentionQuery}
            users={mentionUsers}
            onPick={handlePickMention}
            isDark={isDark}
            textPrimary={textPrimary}
            textSecondary={textSecondary}
          />
        )}

        {/* Comment Input (sticky bottom) */}
        {activeTab === 'chat' && (
          <View style={[
            styles.whatsappInputBar,
            // GlobalBottomNav is hidden on ticket detail routes, so dock cleanly above safe area / keyboard.
            tv.composer,
            { marginBottom: keyboardUp ? 8 : Math.max(insets.bottom, 10) + 10 },
          ]}>
            <Pressable ref={chatMenu.ref} onPress={chatMenu.open} style={tv.composerBtn} accessibilityLabel="Add to message">
              <Plus size={20} color={OC.text} />
            </Pressable>
            <TextInput
              style={tv.composerInput}
              placeholder={isTenant ? 'Message the team…' : 'Message · type @ to tag'}
              placeholderTextColor={OC.textSoft}
              value={newComment}
              onChangeText={handleCommentChange}
              multiline
            />
            <View style={styles.whatsappSendWrapper}>
              <TouchableOpacity
                style={[tv.composerSend, !newComment.trim() && { opacity: 0.35 }]}
                onPress={() => { haptics.tap(); handleSendComment(); }}
                disabled={!newComment.trim() || sendingComment}
              >
                {sendingComment ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Send size={17} color="#FFF" style={{ marginLeft: -2 }} />
                )}
              </TouchableOpacity>
            </View>
          </View>
        )}
      </KeyboardAvoidingView>



      {/* Bottom action bar (Figma 12/13/14/21): one primary action for this person at this status, plus More */}
      {/* Only when this person has something to do here (owner 2026-11-20: no 'With <name>' info bar; More stays in the top bar) */}
      {activeTab !== 'chat' && (canClaim || canStart || canComplete || canResume || tenantCheck || canLogAssetWork) ? (
        <View style={[tv.bar, { bottom: barBottom }]}>
          {canLogAssetWork ? (
            <Pressable onPress={() => setShowLogAssetWork(true)} style={tv.barSquare} accessibilityLabel="Log asset work">
              <QrCode size={22} color={OC.text} />
            </Pressable>
          ) : null}
          {tenantCheck ? (
            <>
              <Pressable onPress={() => setShowRejectModal(true)} disabled={updatingStatus} style={[tv.barBtn, tv.barGhost]}>
                <Text style={[tv.barText, { color: OC.errorText }]}>Not resolved</Text>
              </Pressable>
              <Pressable onPress={() => handleValidate(true)} disabled={updatingStatus} style={[tv.barBtn, { backgroundColor: OC.success }]}>
                <BusySweep busy={updatingStatus} /><Check size={18} color="#fff" />
                <Text style={tv.barText}>{updatingStatus ? 'Saving…' : 'Looks good'}</Text>
              </Pressable>
            </>
          ) : canResume ? (
            <Pressable onPress={doResume} disabled={pausing} style={[tv.barBtn, { backgroundColor: OC.navy }]}>
              <BusySweep busy={pausing} /><Play size={18} color="#fff" />
              <Text style={tv.barText}>{pausing ? 'Resuming…' : 'Resume work'}</Text>
            </Pressable>
          ) : canClaim ? (
            <Pressable onPress={handleClaim} disabled={claiming} style={[tv.barBtn, { backgroundColor: OC.navy }]}>
              <BusySweep busy={claiming} /><Plus size={18} color="#fff" />
              <Text style={tv.barText}>{claiming ? 'Claiming…' : 'Claim request'}</Text>
            </Pressable>
          ) : canStart ? (
            <Pressable onPress={handleStartWork} disabled={updatingStatus} style={[tv.barBtn, { backgroundColor: OC.navy }]}>
              <BusySweep busy={updatingStatus} /><Play size={18} color="#fff" />
              <Text style={tv.barText}>{updatingStatus ? 'Starting…' : 'Start work'}</Text>
            </Pressable>
          ) : canComplete ? (
            <Pressable onPress={handleCompleteWork} disabled={updatingStatus} style={[tv.barBtn, { backgroundColor: OC.success }]}>
              <BusySweep busy={updatingStatus} /><Check size={18} color="#fff" />
              <Text style={tv.barText}>{updatingStatus ? 'Saving…' : needsCheck ? 'Complete · send for check' : 'Complete task'}</Text>
            </Pressable>
          ) : null}
          {/* Owner 2026-12-14: keep the ⋯ for everyone, even when Share is its only item. */}
          {moreItems.length ? (
            <Pressable ref={barMenu.ref} onPress={barMenu.open} style={tv.barSquare} accessibilityLabel="More actions">
              <MoreHorizontal size={22} color={OC.text} />
            </Pressable>
          ) : null}
        </View>
      ) : null}

      {/* More actions: anchored popover (web gates decide which items exist) */}
      <PopoverMenu {...topMenu.props} sections={menuSections} />
      <PopoverMenu {...barMenu.props} sections={menuSections} />
      <PopoverMenu
        {...chatMenu.props}
        sections={[
          [{ key: 'mention', label: 'Mention someone', icon: AtSign, onPress: () => handleCommentChange(newComment ? `${newComment.replace(/\s*$/, ' ')}@` : '@') }],
          canRequestMaterial ? [{ key: 'material', label: 'Request materials', icon: Package, onPress: () => setShowMaterialModal(true) }] : [],
        ]}
      />

      {/* Pause work: web requires a reason (work_pause_reason) */}
      <OpsSheet visible={showPause} onClose={() => { setShowPause(false); setPauseReason(''); }} title="Pause work">
        <Text style={tv.cardSub}>Tell the team why the job is on hold. It shows on the ticket and in the timeline.</Text>
        <TextInput
          value={pauseReason}
          onChangeText={setPauseReason}
          placeholder="e.g. Waiting for the part to arrive"
          placeholderTextColor={OC.textSoft}
          multiline
          style={tv.reasonInput}
        />
        <Pressable onPress={doPause} disabled={!pauseReason.trim() || pausing} style={[tv.barBtn, { backgroundColor: OC.navy, flex: 0, marginTop: 14, opacity: pauseReason.trim() ? 1 : 0.5 }]}>
          {pausing ? <ActivityIndicator color="#fff" /> : <PauseCircle size={18} color="#fff" />}
          <Text style={tv.barText}>Pause work</Text>
        </Pressable>
      </OpsSheet>

      {/* Tag procurement (vendor needed): web tag-vendor flow, same card as before */}
      {canRequestMaterial ? <VendorTagSheet visible={showVendorSheet} onClose={() => setShowVendorSheet(false)} ticket={ticket as any} onChanged={() => { refetch(); }} /> : null}

      {/* Reject validation: the client says what is still wrong */}
      <AppSheet
        visible={showRejectModal}
        onClose={() => { setShowRejectModal(false); setRejectNote(''); }}
        title="Not Resolved?"
        dismissible={!updatingStatus}
        footer={
            <View style={[styles.validationActions, { marginTop: 0 }]}>
              <TouchableOpacity
                style={[styles.rejectBtn, { flex: 1 }]}
                onPress={() => { setShowRejectModal(false); setRejectNote(''); }}
                disabled={updatingStatus}
              >
                <Text style={styles.rejectBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.validateBtn, { flex: 1, backgroundColor: '#EF4444', opacity: 1 }]}
                onPress={() => handleValidate(false, rejectNote)}
                disabled={updatingStatus}
              >
                {updatingStatus ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Ionicons name="refresh-circle" size={18} color="#FFF" />
                )}
                <Text style={styles.validateBtnText}>Reopen Request</Text>
              </TouchableOpacity>
            </View>
        }
      >
            <Text style={[styles.validationSubtext, { color: textSecondary }]}>
              Tell the team what still needs fixing. The request will be reopened.
            </Text>
            <TextInput
              value={rejectNote}
              onChangeText={setRejectNote}
              placeholder="e.g. The AC is still not cooling"
              placeholderTextColor={textSecondary}
              multiline
              style={[styles.rejectNoteInput, { color: textPrimary, borderColor }]}
            />
      </AppSheet>

      {/* Log Asset Work — web LogAssetWorkModal (scan asset QR + note) */}
      <LogAssetWorkModal
        visible={showLogAssetWork}
        ticketId={id as string}
        onClose={() => setShowLogAssetWork(false)}
        onLogged={() => refetch()}
        isDark={isDark}
        textPrimary={textPrimary}
        textSecondary={textSecondary}
        borderColor={borderColor}
      />

      {/* Procurement Catalog Modal */}
      <ProcurementCatalogModal
        isOpen={showMaterialModal}
        onClose={() => setShowMaterialModal(false)}
        ticketId={id as string}
        propertyId={propertyId as string}
        organizationId={ticket?.organization_id}
        allowCustomItems={false}
        // Owner 2026-12-01: from a ticket, custom items only (the catalog tab made the sheet slow to open).
        initialMode="custom"
        showCatalog={false}
        onSuccess={() => { refetch(); }}
      />

      {/* Existing Material Requests Modal */}
      <AppSheet
        visible={showMaterialRequestsModal}
        onClose={() => setShowMaterialRequestsModal(false)}
        title="Material requests"
        maxHeight="85%"
        footer={
            <TouchableOpacity
              style={{ backgroundColor: OC.navy, paddingVertical: 15, borderRadius: 16, alignItems: 'center' }}
              onPress={() => {
                setShowMaterialRequestsModal(false);
                // iOS can't present a modal while the sheet is still sliding out.
                setTimeout(() => setShowMaterialModal(true), Platform.OS === 'ios' ? 300 : 0);
              }}
            >
              <Text style={{ color: '#FFF', fontFamily: OF.display, fontSize: 15 }}>+ Request more materials</Text>
            </TouchableOpacity>
        }
      >
              {(procurementRequests?.length ?? 0) === 0 ? (
                <View style={{ alignItems: 'center', paddingVertical: 40 }}>
                  <Ionicons name="cart-outline" size={48} color={textTertiary} />
                  <Text style={{ color: textSecondary, marginTop: 12 }}>No material requests yet</Text>
                  <TouchableOpacity
                    style={{ marginTop: 16, backgroundColor: OC.navy, paddingHorizontal: 20, paddingVertical: 12, borderRadius: 14 }}
                    onPress={() => {
                      setShowMaterialRequestsModal(false);
                      // iOS can't present a modal while the sheet is still sliding out.
                      setTimeout(() => setShowMaterialModal(true), Platform.OS === 'ios' ? 300 : 0);
                    }}
                  >
                    <Text style={{ fontFamily: 'Urbanist-Bold', color: '#FFF' }}>Add Materials</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <>{procurementRequests.map((req) => (
                    <MaterialRequestCard
                      key={req.id}
                      req={req}
                      canSeePrices={canSeePrices}
                      canDelete={canDeleteMaterialRequest(req)}
                      deleting={deletingReqId === req.id}
                      onDelete={() => handleDeleteMaterialRequest(req.id)}
                      canMarkDelivered={canMarkDelivered(req)}
                      deliveryPhotoCount={deliveryPhotos[req.id]?.length ?? 0}
                      delivering={deliveringReqId === req.id}
                      onPickPhotos={() => pickDeliveryPhotos(req.id)}
                      onMarkDelivered={() => handleMarkDelivered(req.id)}
                      actingComparativeId={actingCompId}
                      onComparative={(cid, st, note) => handleComparative(req.id, cid, st, note)}
                    />
                  ))}
                </>
              )}
      </AppSheet>

      {/* Assignee Picker Modal */}
      {/* Reassign (Figma 16): search, role and open workload, pick then confirm. Same reassign call as before. */}
      <OpsSheet
        visible={showAssigneePicker}
        onClose={() => { setShowAssigneePicker(false); setAssigneeQuery(''); setPickedAssignee(null); }}
        title={ticket.assigned_to ? 'Reassign ticket' : 'Assign ticket'}
      >
        <Text style={tv.cardSub}>Pick a technician or staff member for this ticket.</Text>
        <View style={tv.searchBox}>
          <Search size={17} color={OC.textSoft} />
          <TextInput value={assigneeQuery} onChangeText={setAssigneeQuery} placeholder="Search name or role" placeholderTextColor={OC.textSoft} style={tv.searchInput} />
        </View>
        <ScrollView style={{ maxHeight: 360 }} contentContainerStyle={{ gap: 8, paddingBottom: 4 }} keyboardShouldPersistTaps="handled">
          {(() => {
            const q = assigneeQuery.trim().toLowerCase();
            const roleLabel = (r?: string | null) => (r ? r.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : null);
            const list = assigneeOptions.filter((m) => !q || m.full_name.toLowerCase().includes(q) || String(m.role ?? '').toLowerCase().includes(q));
            if (!list.length) return <Text style={[tv.cardSub, { textAlign: 'center', paddingVertical: 20 }]}>{assigneeOptions.length ? 'Nobody matches that search.' : 'No technicians available.'}</Text>;
            return list.map((m) => {
              const on = pickedAssignee === m.id;
              const current = m.id === ticket.assigned_to;
              const n = m.open_count;
              const load = n == null ? null : n <= 2 ? { bg: '#E7F8F1', fg: OC.successText } : n <= 4 ? { bg: '#FEF6E4', fg: OC.warningText } : { bg: '#FDECEC', fg: OC.errorText };
              return (
                <Pressable key={m.id} onPress={() => { haptics.select(); setPickedAssignee(m.id); }} style={[tv.pickRow, on && tv.pickRowOn]} disabled={current}>
                  <View style={[tv.avatar, { width: 42, height: 42, borderRadius: 21, backgroundColor: OC.primary }]}>
                    <Text style={tv.avatarText}>{initialsOf(m.full_name)}</Text>
                  </View>
                  <View style={{ flex: 1, marginLeft: 12 }}>
                    <Text style={tv.cardTitle} numberOfLines={1}>{m.full_name}</Text>
                    <Text style={tv.cardSub} numberOfLines={1}>{current ? 'Has it now' : roleLabel(m.role) ?? 'Team member'}</Text>
                  </View>
                  {load ? (
                    <View style={[tv.loadPill, { backgroundColor: load.bg }]}>
                      <Text style={[tv.loadText, { color: load.fg }]}>{n} open</Text>
                    </View>
                  ) : null}
                  <View style={[tv.radio, on && tv.radioOn]}>{on ? <View style={tv.radioDot} /> : null}</View>
                </Pressable>
              );
            });
          })()}
        </ScrollView>
        <Pressable
          onPress={() => { if (pickedAssignee) { const idToUse = pickedAssignee; setPickedAssignee(null); setAssigneeQuery(''); handleReassign(idToUse); } }}
          disabled={!pickedAssignee}
          style={[tv.barBtn, { flex: 0, marginTop: 14, backgroundColor: OC.navy, opacity: pickedAssignee ? 1 : 0.45 }]}
        >
          <Text style={tv.barText}>
            {pickedAssignee ? `${ticket.assigned_to ? 'Reassign' : 'Assign'} to ${assigneeOptions.find((m) => m.id === pickedAssignee)?.full_name.split(' ')[0] ?? ''}` : 'Pick someone'}
          </Text>
        </Pressable>
      </OpsSheet>

      <MediaCaptureModal
        isOpen={showMediaModal}
        onClose={() => { setShowMediaModal(false); setMediaUploadType(null); }}
        onCapture={handleMediaUpload}
        title={`Upload ${mediaUploadType === 'before' ? 'Before' : 'After'} Media`}
      />

      {/* Loggers Modal */}
      <AppSheet
        visible={showLoggersMenu}
        onClose={() => setShowLoggersMenu(false)}
        title="Utility Loggers"
      >
            
            <TouchableOpacity 
              style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 18, gap: 14, borderBottomWidth: 1, borderBottomColor: borderColor }} 
              onPress={() => { setShowLoggersMenu(false); router.push(`/property/${propertyId}/electricity` as any); }}
            >
              <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(245,158,11,0.1)', justifyContent: 'center', alignItems: 'center' }}>
                <Ionicons name="flash" size={20} color="#F59E0B" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 16, color: textPrimary }}>Electricity Logger</Text>
                <Text style={{ fontSize: 12, color: textSecondary }}>Log power consumption & meter readings</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={textTertiary} />
            </TouchableOpacity>

            <TouchableOpacity 
              style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 18, gap: 14 }} 
              onPress={() => { setShowLoggersMenu(false); router.push(`/property/${propertyId}/diesel` as any); }}
            >
              <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: 'rgba(59,130,246,0.1)', justifyContent: 'center', alignItems: 'center' }}>
                <Ionicons name="water" size={20} color="#3B82F6" />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 16, color: textPrimary }}>Diesel</Text>
                <Text style={{ fontSize: 12, color: textSecondary }}>Log fuel refills & generator levels</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={textTertiary} />
            </TouchableOpacity>
      </AppSheet>

      {/* Media Actions Sheet — shown when tapping an existing photo/video */}
      {(() => {
        const { url, fileType } = getCurrentMedia();
        return (
          <MediaActionsSheet
            isOpen={showMediaActions}
            mediaType={selectedMediaSlot || 'before'}
            fileType={fileType}
            onClose={() => {
              setShowMediaActions(false);
            }}
            onViewFullScreen={() => {
              // Close the sheet first, then open preview
              setShowMediaActions(false);
              setTimeout(() => {
                if (fileType === 'photo' && url) {
                  setPreviewMediaUrl(url);
                  setShowImagePreview(true);
                } else if (fileType === 'video' && url) {
                  setPreviewMediaUrl(url);
                  setShowVideoPreview(true);
                }
              }, 300);
            }}
            onReplace={() => {
              // Close the sheet, then open camera after a short delay
              setShowMediaActions(false);
              setTimeout(() => {
                if (selectedMediaSlot) {
                  setMediaUploadType(selectedMediaSlot);
                  setShowMediaModal(true);
                }
              }, 300);
            }}
            onDownload={() => {
              // Handle download in parent — it has access to the URL
              setShowMediaActions(false);
              handleMediaDownload(url, selectedMediaSlot || 'before', fileType);
            }}
            onRemove={() => {
              setShowMediaActions(false);
              if (selectedMediaSlot) handleMediaRemove(selectedMediaSlot);
            }}
          />
        );
      })()}

      {/* Full Screen Image Preview */}
      <ImagePreviewModal
        isOpen={showImagePreview}
        onClose={() => setShowImagePreview(false)}
        imageUrl={previewMediaUrl}
        title={`${selectedMediaSlot === 'before' ? 'Before' : 'After'} Photo`}
      />

      <VideoPreviewModal
        visible={showVideoPreview}
        onClose={() => setShowVideoPreview(false)}
        videoUrl={previewMediaUrl}
        timestamp={selectedMediaSlot === 'before' ? ticket?.created_at : (ticket?.resolved_at || ticket?.updated_at)}
        title={`${selectedMediaSlot === 'before' ? 'Before' : 'After'} Video Proof`}
      />

      {/* Edit Ticket Modal */}
      <AppSheet
        visible={isEditing}
        onClose={() => setIsEditing(false)}
        title="Edit request"
        dismissible={!isUpdatingContent}
        showClose={!isUpdatingContent}
        footer={
            <View style={{ flexDirection: 'row', gap: 12 }}>
              <TouchableOpacity
                style={{ flex: 1, paddingVertical: 14, alignItems: 'center', backgroundColor: isDark ? '#2D3748' : '#F1F5F9', borderRadius: 14 }}
                onPress={() => setIsEditing(false)}
                disabled={isUpdatingContent}
              >
                <Text style={{ color: '#64748B', fontFamily: 'Urbanist-Bold', fontSize: 14 }}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={{ flex: 1.5, paddingVertical: 15, alignItems: 'center', backgroundColor: OC.navy, borderRadius: 16, opacity: isUpdatingContent || !editTitle.trim() ? 0.6 : 1 }}
                onPress={async () => {
                  if (savingContentRef.current) return;
                  if (!editTitle.trim()) {
                    toast.warning('Title is required');
                    return;
                  }
                  savingContentRef.current = true;
                  setIsUpdatingContent(true);
                   const originalTicket = ticket;
                   const nextTitle = editTitle.trim();
                   const nextDescription = editDescription.trim();
                   const optimisticTicket = {
                     ...ticket,
                     title: nextTitle,
                     description: nextDescription,
                     updated_at: new Date().toISOString(),
                   };
                   const cacheSnapshot = patchTicketEverywhere(propertyId, id, {
                     title: nextTitle,
                     description: nextDescription,
                     updated_at: optimisticTicket.updated_at,
                   });
                   setTicket(optimisticTicket);
                   // Close and paint the edited values immediately. The server write
                   // and detail refresh continue without blocking the sheet.
                   setIsEditing(false);
                   setIsUpdatingContent(false);
                  try {
                    // Server PATCH checks edit permission and logs 'ticket_edited', like web
                     const updateRes = await serverApi.patch(`/api/tickets/${id}`, {
                       title: nextTitle,
                       description: nextDescription,
                    });
                    if (updateRes.error) {
                      throw new Error(updateRes.error.message ?? 'Update failed');
                    }
                     void refetch();
                    toast.success('Request updated');
                  } catch (err: any) {
                    console.error('Edit error:', err);
                     setTicket(originalTicket);
                     rollbackTicketPatch(cacheSnapshot);
                    toast.fromError(err, "Couldn't update this request.");
                  } finally {
                    savingContentRef.current = false;
                    setIsUpdatingContent(false);
                  }
                }}
                disabled={isUpdatingContent || !editTitle.trim()}
              >
                {isUpdatingContent ? (
                  <ActivityIndicator size="small" color="#FFF" />
                ) : (
                  <Text style={{ color: '#FFF', fontFamily: 'Urbanist-Bold', fontSize: 14 }}>Save Changes</Text>
                )}
              </TouchableOpacity>
            </View>
        }
      >
              <View style={{ marginBottom: 16 }}>
                <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 11, color: tp.accent('#94A3B8'), marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 }}>Title</Text>
                <TextInput
                  style={{
                    borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12,
                    paddingHorizontal: 14, paddingVertical: 12,
                    color: textPrimary, backgroundColor: isDark ? '#2D3748' : '#F8FAFC', fontSize: 15
                  }}
                  value={editTitle}
                  onChangeText={setEditTitle}
                  placeholder="Request title"
                  placeholderTextColor={tp.dk('#CBD5E1', '#9CA3AF')}
                />
              </View>

              <View style={{ marginBottom: 20 }}>
                <Text style={{ fontFamily: 'Urbanist-Bold', fontSize: 11, color: tp.accent('#94A3B8'), marginBottom: 6, textTransform: 'uppercase', letterSpacing: 0.5 }}>Description</Text>
                <TextInput
                  style={{
                    borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 12,
                    paddingHorizontal: 14, paddingVertical: 12,
                    color: textPrimary, backgroundColor: isDark ? '#2D3748' : '#F8FAFC', fontSize: 15,
                    height: 120, textAlignVertical: 'top'
                  }}
                  value={editDescription}
                  onChangeText={setEditDescription}
                  placeholder="Describe the issue..."
                  placeholderTextColor={tp.dk('#CBD5E1', '#9CA3AF')}
                  multiline
                />
              </View>
      </AppSheet>

    </View>
  );
}

function textPrimaryFor(isDark: boolean) {
  return isDark ? '#FFFFFF' : '#0F172A';
}

const { width } = Dimensions.get('window');
const MEDIA_SIZE = (width - 40 - 12) / 2;

const makeStyles = (tp: ThemedPalette) => StyleSheet.create({
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollContent: {
    padding: 16,
    gap: 12,
    flexGrow: 1,
    paddingBottom: 140,
  },
  chatScrollContent: {
    padding: 0,
    gap: 0,
    paddingBottom: 16,
  },
  card: {
    backgroundColor: tp.surface('rgba(15,23,42,0.65)'),
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  sectionTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
    marginBottom: 12,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  ticketNumberLabel: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  ticketTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 22,
    marginBottom: 16,
    lineHeight: 28,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
  },
  priorityBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  priorityText: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  categoryBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  categoryText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
    textTransform: 'capitalize',
  },
  pausedBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  pausedText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    textTransform: 'uppercase',
  },
  slaCard: {
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    marginTop: 4,
  },
  slaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 4,
  },
  slaTitle: {
    fontFamily: 'Urbanist-Bold', fontSize: 15,
    flex: 1,
  },
  slaBreachTime: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
    color: '#F43F5E',
  },
  slaSubtext: {
    fontSize: 12,
  },
  description: {
    fontSize: 14,
    lineHeight: 22,
    marginBottom: 12,
  },
  divider: {
    height: 1,
    marginBottom: 12,
  },
  metaRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  metaItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  metaText: {
    fontSize: 12,
  },
  timeline: {
    gap: 0,
  },
  timelineItem: {
    flexDirection: 'row',
    gap: 12,
  },
  timelineLeft: {
    alignItems: 'center',
    width: 24,
  },
  timelineDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  timelineLine: {
    width: 2,
    flex: 1,
    minHeight: 24,
    marginVertical: 2,
  },
  timelineRight: {
    flex: 1,
    paddingBottom: 20,
  },
  timelineLabel: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 13,
    marginBottom: 2,
  },
  timelineTime: {
    fontSize: 11,
  },
  timelineUserRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginTop: 2,
  },
  timelineUserName: {
    fontFamily: 'Urbanist-Medium', fontSize: 10,
  },
  reassignLeft: {
    alignItems: 'center',
    width: 32,
  },
  reassignAvatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 2,
  },
  reassignAvatarText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    color: '#3B82F6',
  },
  reassignLine: {
    width: 1,
    flex: 1,
    marginTop: 4,
    minHeight: 16,
  },
  reassignAction: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
    marginBottom: 2,
  },
  reassignDetail: {
    fontSize: 11,
    marginBottom: 2,
  },
  reassignTime: {
    fontSize: 10,
  },
  escalationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  escalationItem: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginBottom: 8,
  },
  escLevelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 10,
    flexWrap: 'wrap',
  },
  levelBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(148,163,184,0.15)',
  },
  levelBadgeActive: {
    backgroundColor: 'rgba(244,63,94,0.15)',
  },
  levelText: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    color: tp.accent('#94A3B8'),
  },
  levelTextActive: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    color: '#F43F5E',
  },
  reasonBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  reasonText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
  },
  escTime: {
    fontSize: 10,
    marginLeft: 'auto',
  },
  escEmployeeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  escEmployee: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  escAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },
  escAvatarText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    color: '#64748B',
  },
  escEmployeeName: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 12,
    flex: 1,
  },
  // Sequence of Events (timeline)
  seqHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 16,
  },
  seqCount: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
    marginLeft: 'auto',
  },
  seqTimeline: {
    gap: 0,
  },
  seqEvent: {
    flexDirection: 'row',
    gap: 8,
  },
  seqLeft: {
    alignItems: 'center',
    width: 20,
  },
  seqDot: {
    width: 20,
    height: 20,
    borderRadius: 10,
    justifyContent: 'center',
    alignItems: 'center',
    flexShrink: 0,
  },
  seqLine: {
    width: 2,
    flex: 1,
    minHeight: 12,
    marginVertical: 2,
  },
  seqRight: {
    flex: 1,
    paddingBottom: 8,
  },
  seqCard: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 8,
  },
  seqCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
    flexWrap: 'wrap',
  },
  seqAction: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
  },
  seqTime: {
    fontSize: 10,
    marginLeft: 'auto',
  },
  seqReasonBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  seqReasonText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
  },
  seqUserRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  seqAvatar: {
    width: 18,
    height: 18,
    borderRadius: 9,
    justifyContent: 'center',
    alignItems: 'center',
  },
  seqAvatarText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
  },
  seqUserName: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
  },
  seqNote: {
    fontSize: 11,
    marginTop: 4,
  },
  seqReassignRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 4,
    paddingTop: 4,
    borderTopWidth: 1,
    flexWrap: 'wrap',
  },
  seqReassignPerson: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    flex: 1,
  },
  seqReassignLabel: {
    fontFamily: 'Urbanist-Medium', fontSize: 10,
  },
  seqReassignName: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    flex: 1,
  },
  seqChangeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
    gap: 4,
  },
  seqChangeLabel: {
    fontFamily: 'Urbanist-Medium', fontSize: 11,
  },
  seqPriorityBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
  },
  seqPriorityText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
  },
  seqLevelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  seqLevelBadge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    backgroundColor: 'rgba(148,163,184,0.12)',
  },
  seqLevelBadgeActive: {
    backgroundColor: 'rgba(244,63,94,0.12)',
  },
  seqLevelText: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    color: tp.accent('#94A3B8'),
  },
  seqLevelTextActive: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    color: '#F43F5E',
  },
  seqEscEmployeeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  seqEscEmployee: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  uploadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 12,
  },
  uploadingText: {
    fontSize: 12,
  },
  mediaGrid: {
    flexDirection: 'row',
    gap: 12,
  },
  mediaSlot: {
    flex: 1,
    height: MEDIA_SIZE,
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: 'dashed',
    overflow: 'hidden',
  },
  mediaImage: {
    width: '100%',
    height: '100%',
  },
  mediaPlaceholder: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 8,
  },
  mediaSlotLabel: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 11,
  },
  assigneeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  assigneeAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    overflow: 'hidden',
  },
  assigneeAvatarImg: {
    width: 44,
    height: 44,
    borderRadius: 22,
  },
  assigneeInitials: {
    fontFamily: 'Urbanist-Bold', fontSize: 14,
    color: '#3B82F6',
  },
  assigneeName: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 15,
    marginBottom: 2,
  },
  assigneeMeta: {
    fontSize: 11,
  },
  reassignBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(59,130,246,0.3)',
    backgroundColor: 'rgba(59,130,246,0.08)',
  },
  reassignBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    color: '#3B82F6',
  },
  noAssignee: {
    alignItems: 'center',
    paddingVertical: 16,
    gap: 8,
  },
  noAssigneeText: {
    fontSize: 13,
  },
  assignNowBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: 'rgba(59,130,246,0.12)',
  },
  assignNowBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    color: '#3B82F6',
  },
  whatsappBackground: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 16,
  },
  whatsappChatContainer: {
    display: 'flex',
    flexDirection: 'column',
    gap: 8,
  },
  systemPill: {
    alignSelf: 'center',
    backgroundColor: 'rgba(148,163,184,0.15)',
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 16,
    marginBottom: 4,
    marginTop: 4,
    alignItems: 'center',
  },
  systemPillText: {
    fontFamily: 'Urbanist-Medium', fontSize: 11,
    color: '#64748B',
    textAlign: 'center',
  },
  systemPillTime: {
    fontSize: 10,
    color: tp.accent('#94A3B8'),
    marginTop: 2,
  },
  chatRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    marginBottom: 8,
  },
  chatRowLeft: {
    alignSelf: 'flex-start',
  },
  chatRowRight: {
    alignSelf: 'flex-end',
    flexDirection: 'row-reverse',
  },
  chatAvatar: {
    width: 28,
    height: 28,
    borderRadius: 14,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 4,
    marginRight: 6,
    marginLeft: 6,
  },
  chatAvatarText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
  },
  chatAvatarImg: {
    width: 28,
    height: 28,
    borderRadius: 14,
  },
  chatBubble: {
    maxWidth: '80%',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 16,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 1,
    shadowOffset: { width: 0, height: 1 },
    elevation: 1,
  },
  chatBubbleMe: {
    borderTopRightRadius: 4,
  },
  chatBubbleOther: {
    borderTopLeftRadius: 4,
  },
  chatAuthorName: {
    fontFamily: 'Urbanist-Bold', fontSize: 11,
    marginBottom: 4,
  },
  chatMessageText: {
    fontSize: 15,
    lineHeight: 20,
  },
  chatMessageTime: {
    fontSize: 10,
    alignSelf: 'flex-end',
    marginTop: 4,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 24,
  },
  customHeader: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  customBackButton: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingRight: 16,
  },
  customBackText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 16,
    marginLeft: 4,
  },
  tabContainer: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    paddingHorizontal: 16,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 16,
    alignItems: 'center',
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
  },
  tabBtnActive: {
    borderBottomColor: '#3B82F6',
  },
  tabBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 12,
    letterSpacing: 0.5,
  },
  commentHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  commentAuthor: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
  },
  commentText: {
    fontSize: 13,
    lineHeight: 18,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 10,
    flexWrap: 'wrap',
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
  },
  actionBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
  },
  primaryActionRow: {
    flexDirection: 'row',
    gap: 12,
  },
  primaryBlockBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    borderRadius: 12,
    gap: 8,
    shadowColor: '#000',
    shadowOpacity: 0.15,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 3,
  },
  primaryBlockBtnText: {
    color: '#FFF',
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  validationHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  validationSubtext: {
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  validationActions: {
    flexDirection: 'row',
    gap: 12,
  },
  rejectNoteInput: {
    minHeight: 90,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    marginVertical: 12,
    textAlignVertical: 'top',
    fontSize: 14,
  },
  validateBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#10B981',
  },
  validateBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
    color: '#FFF',
  },
  rejectBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: 'rgba(239,68,68,0.08)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.2)',
  },
  rejectBtnText: {
    fontFamily: 'Urbanist-Bold', fontSize: 13,
    color: '#EF4444',
  },
  whatsappInputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  whatsappInput: {
    flex: 1,
    borderRadius: 24,
    paddingHorizontal: 16,
    paddingVertical: 10,
    paddingTop: 12,
    fontSize: 15,
    maxHeight: 120,
    elevation: 0,
  },
  whatsappSendWrapper: {
    justifyContent: 'flex-end',
    paddingBottom: 2,
  },
  whatsappSendBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#00A884',
    justifyContent: 'center',
    alignItems: 'center',
  },
  sendBtnDisabled: {
    opacity: 0.4,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  pickerCard: {
    width: '100%',
    borderRadius: 20,
    padding: 24,
    borderWidth: 1,
    maxHeight: 500,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 10,
  },
  pickerTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
    marginBottom: 20,
    textAlign: 'center',
  },
  pickerItem: {
    paddingVertical: 16,
    borderBottomWidth: 1,
  },
  pickerItemText: {
    fontFamily: 'Urbanist-SemiBold', fontSize: 16,
    textAlign: 'center',
  },
  noMSTText: {
    fontSize: 13,
    textAlign: 'center',
    paddingVertical: 12,
  },
  notFoundTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
    marginTop: 16,
    marginBottom: 8,
  },
  notFoundSubtitle: {
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 24,
    paddingHorizontal: 20,
  },
  backBtn: {
    paddingHorizontal: 24,
    paddingVertical: 12,
    backgroundColor: '#3B82F6',
    borderRadius: 12,
  },
  backBtnText: {
    color: '#FFF',
    fontFamily: 'Urbanist-Bold', fontSize: 14,
  },
  topNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingBottom: 16,
    borderBottomWidth: 1,
    zIndex: 10,
  },
  topNavTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 18,
    letterSpacing: -0.5,
  },
  headerActionBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: tp.fill(0.06),
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  cartBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#3B82F6',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 4,
    borderWidth: 2,
    borderColor: tp.dk('#0F1521', '#FFFFFF'),
  },
  cartBadgeText: {
    color: '#FFF',
    fontFamily: 'Urbanist-Bold', fontSize: 10,
  },
  materialRequestsSheet: {
    width: '100%',
    maxHeight: '85%',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.15,
    shadowRadius: 16,
    elevation: 12,
  },
  sheetHandleRow: {
    alignItems: 'center',
    marginBottom: 12,
  },
  sheetHandle: {
    width: 40,
    height: 5,
    borderRadius: 3,
    backgroundColor: 'rgba(148,163,184,0.4)',
  },
  sheetTitle: {
    fontFamily: 'Poppins-SemiBold', fontSize: 20,
  },
  materialRequestSheetCard: {
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
    marginBottom: 12,
  },
  bottomNav: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
  },
  navItem: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 60,
  },
  navItemCenter: {
    alignItems: 'center',
    justifyContent: 'center',
    width: 60,
    marginTop: -24,
  },
  navIconWrapper: {
    width: 44,
    height: 32,
    borderRadius: 16,
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 4,
  },
  centerFab: {
    width: 56,
    height: 56,
    borderRadius: 28,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: '#3B82F6',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.3,
    shadowRadius: 12,
    elevation: 8,
  },
  navText: {
    fontFamily: 'Urbanist-Bold', fontSize: 10,
    letterSpacing: 0.5,
  },
  optimisticOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 12,
  },
});
const useStyles = createThemedStyles(makeStyles);

/** Figma 01 Tickets styles (Ops design tokens). */
const tv = StyleSheet.create({
  hero: { height: 340, paddingHorizontal: 20, paddingBottom: 18, backgroundColor: OC.heroFrom, overflow: 'hidden' },
  heroCompact: { height: 210 },
  chatText: { fontFamily: OF.bodyRegular, fontSize: 15, lineHeight: 20, color: OC.text },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingHorizontal: 12, paddingVertical: 8, marginHorizontal: 12, borderRadius: 26, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.hairline, ...shadowCard },
  composerBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: OC.bg, alignItems: 'center', justifyContent: 'center' },
  composerInput: { flex: 1, minHeight: 40, maxHeight: 120, paddingHorizontal: 6, paddingTop: 10, paddingBottom: 10, fontFamily: OF.bodyRegular, fontSize: 15, color: OC.text },
  composerSend: { width: 40, height: 40, borderRadius: 20, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  addPill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, height: 30, borderRadius: 15, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.border },
  addPillText: { fontFamily: OF.display, fontSize: 12, color: OC.navy },
  linkRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 4, paddingVertical: 10 },
  btnBadge: { position: 'absolute', top: -3, right: -3, minWidth: 18, height: 18, borderRadius: 9, paddingHorizontal: 4, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  btnBadgeText: { fontFamily: OF.display, fontSize: 10, color: OC.navy },
  btnDot: { position: 'absolute', top: 2, right: 2, width: 10, height: 10, borderRadius: 5, borderWidth: 2, borderColor: 'rgba(30,43,51,0.9)' },
  glassBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: 'rgba(255,255,255,0.22)', alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 10 },
  chip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  chipText: { fontFamily: OF.display, fontSize: 12, letterSpacing: 0.4 },
  heroTitle: { fontFamily: OF.display, fontSize: 24, lineHeight: 30, color: '#fff' },
  heroMeta: { fontFamily: OF.body, fontSize: 13, color: 'rgba(255,255,255,0.75)', marginTop: 4 },
  card: { backgroundColor: '#fff', borderRadius: 26, padding: 16, ...shadowCard },
  row: { flexDirection: 'row', alignItems: 'center' },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start' },
  stepItem: { alignItems: 'center', width: 58 },
  stepLine: { flex: 1, height: 3, borderRadius: 2, backgroundColor: OC.border, marginTop: 13, marginHorizontal: -10 },
  stepDot: { width: 28, height: 28, borderRadius: 14, borderWidth: 2, borderColor: OC.border, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' },
  stepDone: { backgroundColor: OC.success, borderColor: OC.success },
  stepCurrent: { backgroundColor: OC.navy, borderColor: '#CBD5E1', borderWidth: 4 },
  stepInner: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#fff' },
  stepLabel: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, marginTop: 6 },
  iconTile: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  cardSub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 1 },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  avatarText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  roundBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: '#fff', borderWidth: 1, borderColor: OC.hairline, alignItems: 'center', justifyContent: 'center', marginLeft: 8, ...shadowCard },
  divider: { height: 1, backgroundColor: OC.hairline, marginVertical: 12 },
  link: { fontFamily: OF.display, fontSize: 13, color: OC.primaryDark },
  reassignPill: { backgroundColor: '#E6EEF0', borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  reassignPillText: { fontFamily: OF.display, fontSize: 12, color: OC.primaryDark },
  desc: { fontFamily: OF.body, fontSize: 15, lineHeight: 22, color: OC.text, marginTop: 6 },
  bar: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(255,255,255,0.97)', borderRadius: 26, padding: 8, ...shadowCard },
  barBtn: { flex: 1, height: 54, borderRadius: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, overflow: 'hidden' },
  barGhost: { backgroundColor: '#FDECEC' },
  barInfo: { backgroundColor: '#F4F7F8', paddingHorizontal: 12 },
  barText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  barSquare: { width: 54, height: 54, borderRadius: 18, backgroundColor: '#F4F7F8', alignItems: 'center', justifyContent: 'center' },
  moreRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 10 },
  searchBox: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 48, borderRadius: 16, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff', paddingHorizontal: 14, marginTop: 12, marginBottom: 12 },
  searchInput: { flex: 1, fontFamily: OF.body, fontSize: 14, color: OC.text, paddingVertical: 0 },
  pickRow: { flexDirection: 'row', alignItems: 'center', borderRadius: 18, borderWidth: 1, borderColor: OC.hairline, backgroundColor: '#fff', padding: 12 },
  pickRowOn: { borderColor: OC.primary, backgroundColor: '#F2F6F7' },
  loadPill: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4, marginRight: 10 },
  loadText: { fontFamily: OF.display, fontSize: 12 },
  radio: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, borderColor: OC.border, alignItems: 'center', justifyContent: 'center' },
  radioOn: { borderColor: OC.primaryDark },
  radioDot: { width: 12, height: 12, borderRadius: 6, backgroundColor: OC.primaryDark },
  reasonInput: { minHeight: 90, borderRadius: 16, borderWidth: 1, borderColor: OC.border, backgroundColor: '#fff', padding: 12, marginTop: 12, fontFamily: OF.body, fontSize: 15, color: OC.text, textAlignVertical: 'top' },
  moreIcon: { width: 48, height: 48, borderRadius: 16, backgroundColor: '#F4F7F8', alignItems: 'center', justifyContent: 'center' },
});

/** Progress line that fills green from left to right after `delay` ms (ticket progress card). */
function StepLineFill({ filled, delay, runKey }: { filled: boolean; delay: number; runKey: string }) {
  const p = useFillIn(delay, 260, runKey);
  const fill = useAnimatedStyle(() => ({ width: `${(filled ? p.value : 0) * 100}%` }));
  return (
    <View style={[tv.stepLine, { overflow: 'hidden' }]}>
      <Animated.View style={[{ height: '100%', backgroundColor: OC.success, borderRadius: 2 }, fill]} />
    </View>
  );
}

/** Step dot that pops in (scale + fade of its colour) after `delay` ms when it is done / current. */
function StepDotPop({ delay, runKey, active, style, children }: { delay: number; runKey: string; active: boolean; style: any; children?: React.ReactNode }) {
  const p = useFillIn(delay, 300, runKey);
  const pop = useAnimatedStyle(() => (active ? { opacity: 0.35 + 0.65 * p.value, transform: [{ scale: 0.7 + 0.3 * p.value }] } : {}));
  return <Animated.View style={[style, pop]}>{children}</Animated.View>;
}
