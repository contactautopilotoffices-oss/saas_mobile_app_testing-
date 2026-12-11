import { LightThemeScope } from '@/context/ThemeContext';
import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Modal,
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  Dimensions,
  Linking,
} from "react-native";
import { Image } from "expo-image";
import AppSheet from "@/components/ui/AppSheet";
import IconButton from "@/components/ui/IconButton";
import PageTransition from "@/components/ui/PageTransition";
import { LoadingState, EmptyState, CachedDataBadge } from "@/components/ui/StateViews";
import { useNetworkStatus } from "@/hooks/useNetworkStatus";
import { toast } from "@/lib/toast";
import * as haptics from "@/lib/haptics";
import { FlashList } from "@shopify/flash-list";
import { useGlobalSearchParams, useRouter, Stack } from "expo-router";
import { useModuleBack } from '@/lib/useModuleBack';
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "@/context";
import { useAuth } from "@/hooks/useAuth";
import { Colors } from "@/constants/Colors";
import { ppmService, todayIST, isPpmReadOnlyRole } from "@/services/ppmService";
import type { PPMSchedule, AMCContract, MaintenanceVendor } from "@/services/ppmService";
import SafeBlurView from "@/components/ui/SafeBlurView";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import { readFileAsArrayBuffer, compressImage } from "@/utils/mediaUtils";

import {
  Wrench,
  CalendarDays,
  FileText,
  ChevronRight,
  ChevronLeft,
  AlertTriangle,
  CheckCircle2,
  Building2,
  Plus,
  Camera,
  Trash2,
  MapPin,
  User,
  Phone,
  StickyNote,
  Upload,
  DownloadCloud,
} from "lucide-react-native";
import {
  BarChart2,
  ShieldCheck,
  SearchCheck,
  FileSpreadsheet,
  ScanLine,
} from "lucide-react-native";
import AMCContractsPanel from "@/components/ppm/mobile/AMCContractsPanel";
import PPMReportsPanel from "@/components/ppm/mobile/PPMReportsPanel";
import PPMCompliancePanel from "@/components/ppm/mobile/PPMCompliancePanel";
import PPMAuditPanel from "@/components/ppm/mobile/PPMAuditPanel";
import PPMVendorsPanel from "@/components/ppm/mobile/PPMVendorsPanel";
import PPMImportModal from "@/components/ppm/mobile/PPMImportModal";
import CompletionProofDocs from "@/components/ppm/mobile/CompletionProofDocs";
import VerificationPanel from "@/components/ppm/mobile/VerificationPanel";
import { useServerQuery } from "@/hooks/useServerQuery";
import { queryKeys } from '@/utils/queryKeys';
import { resolveStorageUrl } from '@/lib/storageUrl';
import { DateField } from '@/components/ops/Select';

// ─── Types (saas_one schema) ─────────────────────────────────────────────────

// Types imported from @/services/ppmService

// ─── Utilities ────────────────────────────────────────────────────────────────

function formatDate(dateStr: string): string {
  const normalized = normalizeDate(dateStr);
  if (!normalized) return "-";
  return new Date(normalized + "T12:00:00").toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/** Whole days from today (IST) to the given date. */
function daysUntil(dateStr: string): number {
  const normalized = normalizeDate(dateStr);
  if (!normalized) return 999;
  const target = Date.parse(normalized + "T00:00:00Z");
  const today = Date.parse(todayIST() + "T00:00:00Z");
  return Math.round((target - today) / 86400000);
}

function normalizeDate(value?: string | null): string {
  if (!value) return "";
  const raw = String(value).trim();
  // Plain DATE column value: use as-is.
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;

  // Timestamps: take the calendar day in IST.
  const parsed = new Date(raw);
  if (!Number.isNaN(parsed.getTime())) {
    return new Date(parsed.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  }
  const match = raw.match(/^(\d{4}-\d{2}-\d{2})/);
  if (match) return match[1];

  return "";
}

// Frequency is displayed exactly as stored (web getFrequencyStyle shows the
// raw value), so there is no frequency normalisation here.

function isOverdue(s: PPMSchedule): boolean {
  if (s.status === "done") return false;
  return daysUntil(s.planned_date) < 0;
}

function getDaysInMonth(year: number, month: number): number {
  return new Date(year, month + 1, 0).getDate();
}
function getFirstDayOfMonth(year: number, month: number): number {
  return new Date(year, month, 1).getDay();
}

const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

// ─── Memoized List Item Components ────────────────────────────────────────────

interface ScheduleCardProps {
  schedule: PPMSchedule;
  colors: typeof Colors.light;
  onPress: () => void;
}

const ScheduleCard = React.memo(function ScheduleCard({
  schedule,
  colors,
  onPress,
}: ScheduleCardProps) {
  const isDark = colors === Colors.dark;
  const days = daysUntil(schedule.planned_date);
  const overdue = isOverdue(schedule);
  const dueSoon = days >= 0 && days <= 3;
  return (
    <TouchableOpacity
      style={[
        styles.scheduleCard,
        {
          backgroundColor: isDark ? "rgba(255,255,255,0.08)" : "#FFFFFF",
          borderColor: isDark ? "rgba(255,255,255,0.15)" : "rgba(15,23,42,0.08)",
          borderWidth: 1,
        },
      ]}
      onPress={onPress}
    >
      <View style={styles.scheduleCardLeft}>
        <View
          style={[
            styles.scheduleIconWrap,
            {
              backgroundColor: overdue
                ? colors.errorBg
                : dueSoon
                  ? colors.warningBg
                  : colors.successBg,
            },
          ]}
        >
          <Wrench
            size={16}
            color={
              overdue ? colors.error : dueSoon ? colors.warning : colors.success
            }
          />
        </View>
      </View>
      <View style={styles.scheduleCardContent}>
        <Text
          style={[styles.scheduleName, { color: colors.text }]}
          numberOfLines={1}
        >
          {schedule.system_name}
        </Text>
        <Text
          style={[styles.scheduleMeta, { color: colors.textSecondary }]}
          numberOfLines={1}
        >
          {schedule.detail_name || schedule.scope_of_work || "No details"} ·{" "}
          {schedule.frequency}
        </Text>
        <Text style={[styles.scheduleMeta, { color: colors.textSecondary }]}>
          Due: {formatDate(schedule.planned_date)}
        </Text>
      </View>
      <View style={styles.scheduleCardRight}>
        <View
          style={[
            styles.statusBadge,
            {
              backgroundColor: overdue
                ? colors.errorBg
                : dueSoon
                  ? colors.warningBg
                  : colors.successBg,
            },
          ]}
        >
          <Text
            style={[
              styles.statusBadgeText,
              {
                color: overdue
                  ? colors.error
                  : dueSoon
                    ? colors.warning
                    : colors.success,
              },
            ]}
          >
            {overdue ? "OVERDUE" : dueSoon ? "DUE SOON" : "OK"}
          </Text>
        </View>
        <ChevronRight size={14} color={colors.textTertiary} />
      </View>
    </TouchableOpacity>
  );
});

// AMC list rendering lives in components/ppm/mobile/AMCContractsPanel.tsx.

const DAY_NAMES = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const STATUS_COLORS: Record<
  string,
  { dot: string; bg: string; text: string; label: string }
> = {
  pending: {
    dot: "#F59E0B",
    bg: "rgba(245,158,11,0.12)",
    text: "#F59E0B",
    label: "Pending",
  },
  done: {
    dot: "#22C55E",
    bg: "rgba(34,197,94,0.12)",
    text: "#22C55E",
    label: "Completed",
  },
  postponed: {
    dot: "#F43F5E",
    bg: "rgba(244,63,94,0.12)",
    text: "#F43F5E",
    label: "Postponed",
  },
  skipped: {
    dot: "#94A3B8",
    bg: "rgba(148,163,184,0.12)",
    text: "#94A3B8",
    label: "Skipped",
  },
};

const FREQ_COLORS: Record<string, string> = {
  yearly: "#6366F1",
  quarterly: "#0EA5E9",
  monthly: "#F59E0B",
  weekly: "#22C55E",
};

// ─── Custom Month Calendar ────────────────────────────────────────────────────

function MonthCalendar({
  year,
  month,
  schedules,
  selectedDate,
  onSelectDate,
}: {
  year: number;
  month: number;
  schedules: PPMSchedule[];
  selectedDate: string | null;
  onSelectDate: (dateStr: string | null) => void;
}) {
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const colors = Colors[theme];

  const daysInMonth = getDaysInMonth(year, month);
  const firstDay = getFirstDayOfMonth(year, month);
  const todayStr = todayIST();

  const days: (number | null)[] = [];
  for (let i = 0; i < firstDay; i++) days.push(null);
  for (let i = 1; i <= daysInMonth; i++) days.push(i);

  const getDots = (day: number): string[] => {
    const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
    const daySchedules = schedules.filter(
      (s) => normalizeDate(s.planned_date) === dateStr,
    );
    const dots = new Set<string>();
    daySchedules.forEach((s) => {
      if (isOverdue(s)) dots.add("#EF4444");
      else if (s.status === "pending") dots.add("#F59E0B");
      else if (s.status === "done") dots.add("#22C55E");
      else if (s.status === "postponed") dots.add("#F43F5E");
      else if (s.status === "skipped") dots.add("#94A3B8");
    });
    return Array.from(dots).slice(0, 3);
  };

  return (
    <View
      style={[
        styles.calendarCard,
        {
          backgroundColor: isDark
            ? "rgba(255,255,255,0.05)"
            : "rgba(0,0,0,0.03)",
          borderColor: isDark ? "rgba(255,255,255,0.08)" : "rgba(0,0,0,0.06)",
          borderWidth: 1,
        },
      ]}
    >
      {/* Day headers */}
      <View style={styles.calendarDayHeaderRow}>
        {DAY_NAMES.map((d) => (
          <Text
            key={d}
            style={[
              styles.calendarDayHeaderText,
              { color: colors.textTertiary },
            ]}
          >
            {d}
          </Text>
        ))}
      </View>
      {/* Grid */}
      <View style={styles.calendarGrid}>
        {days.map((day, idx) => {
          if (day === null) {
            return <View key={`empty-${idx}`} style={styles.calendarCell} />;
          }
          const dateStr = `${year}-${String(month + 1).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const isToday = dateStr === todayStr;
          const isSelected = selectedDate === dateStr;
          const dots = getDots(day);
          return (
            <TouchableOpacity
              key={dateStr}
              style={styles.calendarCell}
              onPress={() => onSelectDate(isSelected ? null : dateStr)}
              activeOpacity={0.7}
            >
              <View
                style={[
                  styles.calendarDayCircle,
                  isToday && { borderColor: "#3B82F6", borderWidth: 1.5 },
                  isSelected && { backgroundColor: "#3B82F6" },
                ]}
              >
                <Text
                  style={[
                    styles.calendarDayText,
                    {
                      color: isSelected
                        ? "#FFFFFF"
                        : isDark
                          ? "#F8FAFC"
                          : "#1A2332",
                    },
                    isToday &&
                      !isSelected && { fontFamily: 'Urbanist-Bold', color: "#3B82F6" },
                  ]}
                >
                  {day}
                </Text>
              </View>
              <View style={styles.calendarDotsRow}>
                {dots.map((color, i) => (
                  <View
                    key={i}
                    style={[styles.calendarDot, { backgroundColor: color }]}
                  />
                ))}
              </View>
            </TouchableOpacity>
          );
        })}
      </View>
    </View>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

type PPMTab =
  | "calendar"
  | "schedules"
  | "amc"
  | "reports"
  | "compliance"
  | "audit"
  | "vendors";

// Web PPMModule tabs. Read-only (tenant) roles only get the calendar on web
// (TenantDashboard -> <PPMCalendar readOnly />). Mobile now does the same (parity audit 2026-11-22:
// tenants also saw schedules and AMC contracts).
const ALL_TABS: { id: PPMTab; label: string }[] = [
  { id: "calendar", label: "Calendar" },
  { id: "schedules", label: "Schedules" },
  { id: "amc", label: "AMC" },
  { id: "reports", label: "Reports" },
  { id: "compliance", label: "Compliance" },
  { id: "audit", label: "Digital Audit" },
  { id: "vendors", label: "Vendors" },
];
const READ_ONLY_TABS: PPMTab[] = ["calendar"];

// Server lib/authorization.ts canManageProperty role sets (property level, then org level).
// Web saas_one backend/lib/ppm/scheduleGuard.ts PPM_PROPERTY_ADMIN_ROLES (181e88c1 adds ops_super_admin).
// MST and Staff use PPM but never import / clear (web MstDashboard / StaffDashboard: allowUpload={false}).
const PPM_MANAGE_PROPERTY_ROLES = [
  "property_admin", "admin", "owner", "ops_super_admin", "org_super_admin", "org_admin", "super_admin", "master_admin",
];
const PPM_MANAGE_ORG_ROLES = ["org_super_admin", "ops_super_admin", "org_admin", "admin", "owner", "master_admin", "super_admin"];

// Owner 2026-11-20: old screens render in the light Ops look like the rest of the app.
export default function PPMScreenRoute() {
  return (
    <LightThemeScope>
      <PPMScreen />
    </LightThemeScope>
  );
}

function PPMScreen() {
  const { propertyId } = useGlobalSearchParams<{ propertyId: string }>();
  const router = useRouter();
  const moduleBack = useModuleBack();
  const { theme } = useTheme();
  const isDark = theme === "dark";
  const { user, membership } = useAuth();
  const colors = Colors[theme];
  const insets = useSafeAreaInsets();
  const { isOffline } = useNetworkStatus();

  // ── State ──────────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<PPMTab>("calendar");
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Calendar state
  const todayIstStr = todayIST();
  const [calYear, setCalYear] = useState(Number(todayIstStr.slice(0, 4)));
  const [calMonth, setCalMonth] = useState(Number(todayIstStr.slice(5, 7)) - 1);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const hasPositionedCalendarRef = React.useRef(false);

  // Detail modal
  const [selectedSchedule, setSelectedSchedule] = useState<PPMSchedule | null>(
    null,
  );
  const [showDetail, setShowDetail] = useState(false);

  // Edit state inside detail modal
  const [editStatus, setEditStatus] =
    useState<PPMSchedule["status"]>("pending");
  const [editDoneDate, setEditDoneDate] = useState("");
  const [editRemark, setEditRemark] = useState("");
  const [editVendorId, setEditVendorId] = useState<string | null>(null);
  const [editVendorName, setEditVendorName] = useState("");
  const [editVendorPhone, setEditVendorPhone] = useState("");
  const [editVendorContact, setEditVendorContact] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = React.useRef(false);
  // Web PPMCalendar isEditMode: a done task opens read-only until "Edit Task Details".
  const [isEditMode, setIsEditMode] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [vendorList, setVendorList] = useState<MaintenanceVendor[]>([]);
  const [showVendorPicker, setShowVendorPicker] = useState(false);

  // Add schedule modal
  const [showAdd, setShowAdd] = useState(false);
  const [formSystemName, setFormSystemName] = useState("");
  const [formDetailName, setFormDetailName] = useState("");
  const [formScope, setFormScope] = useState("");
  const [formFreq, setFormFreq] = useState<PPMSchedule["frequency"]>("monthly");
  const [formPlannedDate, setFormPlannedDate] = useState("");
  const [formLocation, setFormLocation] = useState("");
  const [formVendorName, setFormVendorName] = useState("");
  const [formVendorPhone, setFormVendorPhone] = useState("");
  const [formVendorContact, setFormVendorContact] = useState("");

  const [showReport, setShowReport] = useState(false);
  const [showImport, setShowImport] = useState(false);

  // ── Computed ───────────────────────────────────────────────────────────────
  // Web passes readOnly to PPMCalendar for tenant roles (TenantDashboard);
  // the server enforces the same role set on every PPM write.
  const isReadOnly = useMemo(() => {
    if (!membership || !propertyId) return false;
    const prop = membership.properties.find((p) => p.id === propertyId);
    return isPpmReadOnlyRole(prop?.role ?? membership.org_role ?? null);
  }, [membership, propertyId]);

  // Web PPMCalendar shows "Upload Excel" (and the create flows) to every
  // non-read-only user. Creating a schedule only needs PPM write access on the
  // server (checkPpmWriteAccess), so any non-read-only member may add one.
  const canWrite = !!membership && !!propertyId && !isReadOnly;

  // 52-week import / clear data: server checkPpmAdminAccess = write access AND
  // canManageProperty (master admin, MST, property admin / manager, org admin).
  const isAdmin = useMemo(() => {
    if (!membership || !propertyId || isReadOnly) return false;
    if ((membership as any).is_master_admin) return true;
    const prop = membership.properties.find((p) => p.id === propertyId);
    const pr = prop?.role?.toLowerCase();
    const or = membership.org_role?.toLowerCase();
    return (
      (!!pr && PPM_MANAGE_PROPERTY_ROLES.includes(pr)) ||
      (!!or && PPM_MANAGE_ORG_ROLES.includes(or))
    );
  }, [membership, propertyId, isReadOnly]);

  const visibleTabs = useMemo(
    () => (isReadOnly ? ALL_TABS.filter((t) => READ_ONLY_TABS.includes(t.id)) : ALL_TABS),
    [isReadOnly],
  );

  useEffect(() => {
    if (!visibleTabs.some((t) => t.id === activeTab)) setActiveTab("calendar");
  }, [visibleTabs, activeTab]);

  const fetchData = useCallback(async () => {
    if (!propertyId) return { schedules: [] as PPMSchedule[], contracts: [] as AMCContract[] };
    try {
      const [schedulesRes, contractsRes] = await Promise.all([
        ppmService.fetchSchedules(propertyId as string, membership?.org_id ?? null),
        ppmService.fetchContracts(propertyId as string),
      ]);

      let s = [] as PPMSchedule[];
      if (schedulesRes.success && schedulesRes.data) {
        const byId = new Map<string, PPMSchedule>();
        schedulesRes.data
          .filter((s) => s.planned_date)
          .forEach((s) => byId.set(s.id, s));

        s = Array.from(byId.values()).sort((a, b) =>
            a.planned_date.localeCompare(b.planned_date),
        );
      }

      let c = [] as AMCContract[];
      if (contractsRes.success && contractsRes.data) {
        c = contractsRes.data;
      }
      return { schedules: s, contracts: c };
    } catch (err) {
      console.error("Error fetching PPM data:", err);
      // Throw so react-query keeps the last good data and retries, instead of caching "no data".
      throw err;
    }
  }, [propertyId, membership?.org_id]);

  const { data, isLoading, refetch } = useServerQuery(
    queryKeys.property.ppm(propertyId),
    fetchData,
    { staleTime: 1000 * 60 * 5, refetchOnMount: true }
  );

  const schedules = data?.schedules ?? [];
  const contracts = data?.contracts ?? [];

  const overdueSchedules = useMemo(() => {
    return schedules.filter((s) => isOverdue(s));
  }, [schedules]);

  const expiringContracts = useMemo(() => {
    return contracts.filter(
      (c) => c.status === "expiring_soon" || c.status === "expired",
    );
  }, [contracts]);

  const selectedDaySchedules = useMemo(() => {
    if (!selectedDate) return [];
    return schedules.filter(
      (s) => normalizeDate(s.planned_date) === selectedDate,
    );
  }, [schedules, selectedDate]);

  useEffect(() => {
    if (hasPositionedCalendarRef.current || schedules.length === 0) return;

    const monthHasTasks = schedules.some((s) => {
      const date = normalizeDate(s.planned_date);
      return date.startsWith(
        `${calYear}-${String(calMonth + 1).padStart(2, "0")}`,
      );
    });

    if (monthHasTasks) {
      hasPositionedCalendarRef.current = true;
      return;
    }

    const today = todayIST();
    const target =
      schedules.find((s) => s.planned_date >= today) ?? schedules[0];
    if (!target?.planned_date) return;

    const [year, month] = target.planned_date.split("-").map(Number);
    if (year && month) {
      setCalYear(year);
      setCalMonth(month - 1);
      setSelectedDate(target.planned_date);
      hasPositionedCalendarRef.current = true;
    }
  }, [calMonth, calYear, schedules]);

  // ── Handlers ───────────────────────────────────────────────────────────────
  const handleRefresh = async () => {
    setIsRefreshing(true);
    await refetch();
    setIsRefreshing(false);
  };

  const openDetail = (schedule: PPMSchedule) => {
    setSelectedSchedule(schedule);
    setEditStatus(schedule.status);
    setEditDoneDate(schedule.done_date || todayIST());
    setEditRemark(schedule.remark || "");
    // Initialize vendor fields from schedule
    setEditVendorId(schedule.vendor_id || null);
    setEditVendorName(schedule.maintenance_vendors?.company_name || schedule.vendor_name || "");
    setEditVendorPhone(schedule.maintenance_vendors?.phone || schedule.vendor_phone || "");
    setEditVendorContact(schedule.maintenance_vendors?.contact_person || schedule.vendor_contact_person || "");
    setIsEditMode(isReadOnly ? false : schedule.status !== "done");
    setShowDetail(true);
  };

  const handleUpdateSchedule = async () => {
    if (!selectedSchedule || !user || isReadOnly) return;
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      const res = await ppmService.updateSchedule({
        id: selectedSchedule.id,
        status: editStatus,
        // Same as web: done keeps a date (default today, IST); any other status clears it.
        done_date: editStatus === "done" ? editDoneDate || todayIST() : null,
        remark: editRemark || null,
        completed_by: editStatus === "done" ? user.id : undefined,
        vendor_id: editVendorId,
        vendor_name: editVendorName || null,
        vendor_phone: editVendorPhone || null,
        vendor_contact_person: editVendorContact || null,
      });
      if (res.success) {
        setShowDetail(false);
        await refetch();
        toast.success("PPM task updated");
      } else {
        toast.fromError(res.error, "Couldn't update the task.");
      }
    } catch (err: any) {
      toast.fromError(err, "Couldn't update the task.");
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleAddSchedule = async () => {
    if (!formSystemName.trim() || !propertyId) {
      toast.warning("System name is required");
      return;
    }
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      const res = await ppmService.createSchedule({
        property_id: propertyId,
        system_name: formSystemName.trim(),
        detail_name: formDetailName.trim() || null,
        scope_of_work: formScope.trim() || null,
        frequency: formFreq,
        planned_date: formPlannedDate || todayIST(),
        location: formLocation.trim() || null,
        vendor_name: formVendorName.trim() || null,
        vendor_phone: formVendorPhone.trim() || null,
        vendor_contact_person: formVendorContact.trim() || null,
        status: "pending",
      });
      if (!res.success) throw new Error(String(res.error || 'Failed to create'));
      setShowAdd(false);
      resetAddForm();
      await refetch();
      toast.success("PPM schedule created");
    } catch (err: any) {
      toast.fromError(err, "Couldn't create the schedule.");
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const resetAddForm = () => {
    setFormSystemName("");
    setFormDetailName("");
    setFormScope("");
    setFormFreq("monthly");
    setFormPlannedDate("");
    setFormLocation("");
    setFormVendorName("");
    setFormVendorPhone("");
    setFormVendorContact("");
  };

  // ── Vendor list fetch ─────────────────────────────────────────────────────
  const fetchVendorList = useCallback(async () => {
    const res = await ppmService.fetchVendors(membership?.org_id ?? null);
    if (res.success && res.data) {
      setVendorList(res.data);
    }
  }, [propertyId, membership?.org_id]);

  useEffect(() => {
    if (showDetail) {
      fetchVendorList();
    }
  }, [showDetail, fetchVendorList]);

  const handleSelectVendor = (vendor: MaintenanceVendor) => {
    setEditVendorId(vendor.id);
    setEditVendorName(vendor.company_name);
    setEditVendorPhone(vendor.phone || "");
    setEditVendorContact(vendor.contact_person || "");
    setShowVendorPicker(false);
  };

  // Back / backdrop / × on the detail sheet: leave the vendor list first, then close
  const closeDetailSheet = () => {
    if (showVendorPicker) {
      setShowVendorPicker(false);
      return;
    }
    setShowDetail(false);
  };

  const handleClearVendor = () => {
    setEditVendorId(null);
    setEditVendorName("");
    setEditVendorPhone("");
    setEditVendorContact("");
  };
  // Same list web shows: attachments.photos, else legacy completion_photos.
  // (The server writes every photo URL to both, so they must not be combined.)
  const selectedPhotos: string[] =
    (selectedSchedule?.attachments?.photos as string[] | undefined) ||
    selectedSchedule?.completion_photos ||
    [];

  // Web: proof upload/delete only in edit mode for a done task, and not once the
  // vendor has submitted / verified proof.
  const canEditProof =
    !isReadOnly &&
    isEditMode &&
    editStatus === "done" &&
    !["submitted", "verified"].includes(selectedSchedule?.verification_status || "");

  const pickAndUploadPhotos = async () => {
    if (!selectedSchedule || isReadOnly) return;
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: "images",
      allowsMultipleSelection: true,
      quality: 0.8,
    });
    if (result.canceled || !result.assets?.length) return;

    setUploadingPhoto(true);
    const newUrls: string[] = [];
    const failures: string[] = [];
    try {
      for (const asset of result.assets) {
        const compressedUri = await compressImage(asset.uri);
        const res = await ppmService.uploadAttachment(
          selectedSchedule.id,
          compressedUri,
          "photo",
        );
        if (!res.success || !res.data) {
          failures.push(String(res.error || "Upload failed"));
          continue;
        }
        newUrls.push(res.data);
      }

      if (newUrls.length > 0) {
        const basePhotos =
          (selectedSchedule.attachments?.photos as string[] | undefined) ||
          selectedSchedule.completion_photos ||
          [];
        setSelectedSchedule({
          ...selectedSchedule,
          attachments: {
            ...(selectedSchedule.attachments || {}),
            photos: [...basePhotos, ...newUrls],
          },
          completion_photos: [...(selectedSchedule.completion_photos || []), ...newUrls],
        });
        await refetch();
      }

      if (failures.length > 0) {
        toast.error(
          failures.length === result.assets.length
            ? "Photo upload failed"
            : `${failures.length} of ${result.assets.length} photos failed to upload`,
          "Check your connection and try again.",
        );
      }
    } catch (err: any) {
      toast.fromError(err, "Couldn't upload the photos.");
    } finally {
      setUploadingPhoto(false);
    }
  };

  const deletePhoto = async (photoUrl: string) => {
    if (!selectedSchedule || !photoUrl || isReadOnly) return;

    try {
      const res = await ppmService.deleteAttachment(
        selectedSchedule.id,
        photoUrl,
        "photo",
      );
      if (!res.success) throw new Error(String(res.error || "Failed to delete"));

      setSelectedSchedule({
        ...selectedSchedule,
        attachments: {
          ...(selectedSchedule.attachments || {}),
          photos: (selectedSchedule.attachments?.photos || []).filter((p) => p !== photoUrl),
        },
        completion_photos: (selectedSchedule.completion_photos || []).filter((p) => p !== photoUrl),
      });
      await refetch();
    } catch (err: any) {
      toast.fromError(err, "Couldn't delete the photo.");
    }
  };

  // ── Calendar Navigation ────────────────────────────────────────────────────
  const prevMonth = () => {
    if (calMonth === 0) {
      setCalMonth(11);
      setCalYear(calYear - 1);
    } else {
      setCalMonth(calMonth - 1);
    }
  };
  const nextMonth = () => {
    if (calMonth === 11) {
      setCalMonth(0);
      setCalYear(calYear + 1);
    } else {
      setCalMonth(calMonth + 1);
    }
  };

  // ─── Render ─────────────────────────────────────────────────────────────────
  if (isLoading && schedules.length === 0 && contracts.length === 0) {
    return (
      <View
        style={[
          styles.container,
          { backgroundColor: colors.background, paddingTop: insets.top, paddingBottom: insets.bottom },
        ]}
      >
        <LoadingState variant="cards" style={{ paddingTop: 16 }} />
      </View>
    );
  }

  return (
    <View
      style={[
        styles.container,
        { backgroundColor: colors.background, paddingBottom: Math.max(insets.bottom, 12) + 90 },
      ]}
    >
      <Stack.Screen options={{ headerShown: false }} />

      {/* Header */}
      <SafeBlurView
        intensity={80}
        tint={isDark ? "dark" : "light"}
        style={[
          styles.header,
          {
            paddingTop: insets.top + 16,
            borderBottomWidth: 1,
            borderBottomColor: isDark
              ? "rgba(255,255,255,0.06)"
              : "rgba(0,0,0,0.05)",
            overflow: "hidden",
          },
        ]}
      >
        <View
          style={[
            StyleSheet.absoluteFill,
            {
              backgroundColor: isDark
                ? "rgba(22, 27, 40, 0.65)"
                : "rgba(255, 255, 255, 0.7)",
            },
          ]}
        />
        <View style={styles.headerTop}>
          <TouchableOpacity
            onPress={moduleBack}
            style={[
              styles.backBtn,
              {
                backgroundColor: isDark
                  ? "rgba(255,255,255,0.1)"
                  : "rgba(0,0,0,0.05)",
              },
            ]}
          >
            <ChevronLeft size={24} color={isDark ? "#FFFFFF" : "#000000"} />
          </TouchableOpacity>
          <View style={styles.headerTitleWrap}>
            <Text style={[styles.headerTitleMain, { color: colors.text }]}>PPM</Text>
            <Text style={[styles.headerSubtitleMain, { color: isDark ? "#94A3B8" : colors.textSecondary }]}>
              Preventive Maintenance
            </Text>
          </View>
          {canWrite ? (
            <View style={{ flexDirection: "row", gap: 8 }}>
              {/* Scan an asset QR to find its schedules (anyone who can act on schedules) */}
              <TouchableOpacity
                style={[
                  styles.headerAddBtn,
                  {
                    backgroundColor: isDark
                      ? "rgba(255,255,255,0.1)"
                      : "rgba(0,0,0,0.05)",
                  },
                ]}
                onPress={() => {
                  haptics.tap();
                  router.push(`/property/${propertyId}/ppm/scan` as never);
                }}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Scan asset QR"
              >
                <ScanLine size={20} color={colors.primary} />
              </TouchableOpacity>
              {/* Web "Upload Excel" (52-week import + clear data) */}
              {isAdmin && (
              <TouchableOpacity
                style={[
                  styles.headerAddBtn,
                  {
                    backgroundColor: isDark
                      ? "rgba(255,255,255,0.1)"
                      : "rgba(0,0,0,0.05)",
                  },
                ]}
                onPress={() => setShowImport(true)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Import PPM Excel"
              >
                <FileSpreadsheet size={20} color={colors.primary} />
              </TouchableOpacity>
              )}
              <TouchableOpacity
                style={[styles.headerAddBtn, { backgroundColor: colors.primaryFill }]}
                onPress={() => setShowAdd(true)}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityLabel="Add schedule"
              >
                <Plus size={22} color="#FFFFFF" />
              </TouchableOpacity>
            </View>
          ) : (
            <View style={{ width: 44 }} />
          )}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginTop: 20, marginHorizontal: -20 }}
          contentContainerStyle={[styles.tabBar, { paddingHorizontal: 20 }]}
        >
          {visibleTabs.map(({ id: tab, label }) => (
            <TouchableOpacity
              key={tab}
              style={[
                styles.tab,
                activeTab === tab
                  ? { backgroundColor: colors.primaryFill }
                  : {
                      backgroundColor: isDark
                        ? "rgba(255,255,255,0.08)"
                        : "rgba(0,0,0,0.04)",
                    },
              ]}
              onPress={() => {
                if (tab !== activeTab) haptics.select();
                setActiveTab(tab);
              }}
            >
              {tab === "calendar" && (
                <CalendarDays
                  size={14}
                  color={activeTab === tab ? "#fff" : colors.textSecondary}
                />
              )}
              {tab === "schedules" && (
                <Wrench
                  size={14}
                  color={activeTab === tab ? "#fff" : colors.textSecondary}
                />
              )}
              {tab === "amc" && (
                <FileText
                  size={14}
                  color={activeTab === tab ? "#fff" : colors.textSecondary}
                />
              )}
              {tab === "reports" && (
                <BarChart2
                  size={14}
                  color={activeTab === tab ? "#fff" : colors.textSecondary}
                />
              )}
              {tab === "compliance" && (
                <ShieldCheck
                  size={14}
                  color={activeTab === tab ? "#fff" : colors.textSecondary}
                />
              )}
              {tab === "audit" && (
                <SearchCheck
                  size={14}
                  color={activeTab === tab ? "#fff" : colors.textSecondary}
                />
              )}
              {tab === "vendors" && (
                <Building2
                  size={14}
                  color={activeTab === tab ? "#fff" : colors.textSecondary}
                />
              )}
              <Text
                style={[
                  styles.tabText,
                  { color: activeTab === tab ? "#fff" : colors.textSecondary },
                ]}
              >
                {label}
              </Text>
              {tab === "schedules" && overdueSchedules.length > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>
                    {overdueSchedules.length}
                  </Text>
                </View>
              )}
              {tab === "amc" && expiringContracts.length > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>
                    {expiringContracts.length}
                  </Text>
                </View>
              )}
            </TouchableOpacity>
          ))}
        </ScrollView>
      </SafeBlurView>
      {isOffline && <CachedDataBadge style={{ marginHorizontal: 20, marginVertical: 8 }} />}

      <PageTransition key={activeTab}>
      {/* Calendar Tab */}
      {activeTab === "calendar" && (
        <ScrollView
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
              progressBackgroundColor={isDark ? '#1E2633' : '#FFFFFF'}
            />
          }
          contentContainerStyle={styles.calendarContent}
          showsVerticalScrollIndicator={false}
        >
          {/* Month navigator */}
          <View style={styles.monthNav}>
            <TouchableOpacity onPress={prevMonth} hitSlop={8} accessibilityLabel="Previous month" style={[styles.monthNavBtn, !isDark && { backgroundColor: "rgba(15,23,42,0.05)" }]}>
              <ChevronLeft size={20} color={colors.text} />
            </TouchableOpacity>
            <Text style={[styles.monthNavTitle, { color: colors.text }]}>
              {MONTH_NAMES[calMonth]} {calYear}
            </Text>
            <TouchableOpacity onPress={nextMonth} hitSlop={8} accessibilityLabel="Next month" style={[styles.monthNavBtn, !isDark && { backgroundColor: "rgba(15,23,42,0.05)" }]}>
              <ChevronRight size={20} color={colors.text} />
            </TouchableOpacity>
          </View>

          <MonthCalendar
            year={calYear}
            month={calMonth}
            schedules={schedules}
            selectedDate={selectedDate}
            onSelectDate={setSelectedDate}
          />

          {/* Legend */}
          <View style={styles.legendRow}>
            <View style={styles.legendItem}>
              <View
                style={[styles.legendDot, { backgroundColor: "#EF4444" }]}
              />
              <Text
                style={[styles.legendText, { color: colors.textSecondary }]}
              >
                Overdue
              </Text>
            </View>
            <View style={styles.legendItem}>
              <View
                style={[styles.legendDot, { backgroundColor: "#F59E0B" }]}
              />
              <Text
                style={[styles.legendText, { color: colors.textSecondary }]}
              >
                Pending
              </Text>
            </View>
            <View style={styles.legendItem}>
              <View
                style={[styles.legendDot, { backgroundColor: "#22C55E" }]}
              />
              <Text
                style={[styles.legendText, { color: colors.textSecondary }]}
              >
                Completed
              </Text>
            </View>
          </View>

          {/* Selected day details */}
          {selectedDate && (
            <View style={styles.dayDetailSection}>
              <Text style={[styles.dayDetailTitle, { color: colors.text }]}>
                {new Date(selectedDate + "T12:00:00").toLocaleDateString(
                  "en-US",
                  { weekday: "long", month: "long", day: "numeric" },
                )}
              </Text>
              {selectedDaySchedules.length === 0 ? (
                <EmptyState
                  icon="calendar-outline"
                  title="No Tasks Scheduled"
                  message="No preventive maintenance tasks are planned for this date."
                  compact
                  style={{ marginVertical: 12 }}
                />
              ) : (
                selectedDaySchedules.map((s) => (
                  <TouchableOpacity
                    key={s.id}
                    style={[
                      styles.scheduleCard,
                      {
                        backgroundColor: colors.card,
                        borderColor: colors.border,
                      },
                    ]}
                    onPress={() => openDetail(s)}
                  >
                    <View style={styles.scheduleCardLeft}>
                      <View
                        style={[
                          styles.scheduleIconWrap,
                          {
                            backgroundColor: isOverdue(s)
                              ? colors.errorBg
                              : colors.warningBg,
                          },
                        ]}
                      >
                        <Wrench
                          size={16}
                          color={isOverdue(s) ? colors.error : colors.warning}
                        />
                      </View>
                    </View>
                    <View style={styles.scheduleCardContent}>
                      <Text
                        style={[styles.scheduleName, { color: colors.text }]}
                      >
                        {s.system_name}
                      </Text>
                      <Text
                        style={[
                          styles.scheduleMeta,
                          { color: colors.textSecondary },
                        ]}
                      >
                        {s.detail_name || s.scope_of_work || "No details"} ·{" "}
                        {s.frequency}
                      </Text>
                    </View>
                    <View style={styles.scheduleCardRight}>
                      <View
                        style={[
                          styles.statusBadge,
                          {
                            backgroundColor: isOverdue(s)
                              ? colors.errorBg
                              : STATUS_COLORS[s.status]?.bg || colors.warningBg,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusBadgeText,
                            {
                              color: isOverdue(s)
                                ? colors.error
                                : STATUS_COLORS[s.status]?.text ||
                                  colors.warning,
                            },
                          ]}
                        >
                          {isOverdue(s)
                            ? "OVERDUE"
                            : STATUS_COLORS[s.status]?.label?.toUpperCase() ||
                              s.status.toUpperCase()}
                        </Text>
                      </View>
                      <ChevronRight size={14} color={colors.textTertiary} />
                    </View>
                  </TouchableOpacity>
                ))
              )}
            </View>
          )}

          {/* Overdue alert */}
          {overdueSchedules.length > 0 && (
            <View
              style={[
                styles.overdueAlert,
                { backgroundColor: isDark ? "rgba(239,68,68,0.1)" : "#FDEEEE" },
              ]}
            >
              <View style={styles.overdueAlertHeader}>
                <AlertTriangle size={16} color={colors.error} />
                <Text
                  style={[styles.overdueAlertTitle, { color: colors.error }]}
                >
                  {overdueSchedules.length} overdue task(s)
                </Text>
              </View>
              {overdueSchedules.slice(0, 3).map((s) => (
                <TouchableOpacity
                  key={s.id}
                  style={styles.overdueItem}
                  onPress={() => openDetail(s)}
                >
                  <Text
                    style={[styles.overdueItemText, { color: colors.text }]}
                  >
                    {s.system_name}
                    {s.detail_name ? ` — ${s.detail_name}` : ""}
                  </Text>
                  <ChevronRight size={14} color={colors.textTertiary} />
                </TouchableOpacity>
              ))}
            </View>
          )}
        </ScrollView>
      )}

      {/* Schedules Tab */}
      {activeTab === "schedules" && (
        <FlashList<PPMSchedule>
          data={schedules}
          keyExtractor={(item) => (item as any).id}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
              progressBackgroundColor={isDark ? '#1E2633' : '#FFFFFF'}
            />
          }
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
          estimatedItemSize={120}
          ListHeaderComponent={
            overdueSchedules.length > 0 ? (
              <View
                style={[
                  styles.overdueBanner,
                  { backgroundColor: colors.errorBg },
                ]}
              >
                <AlertTriangle size={14} color={colors.error} />
                <Text
                  style={[styles.overdueBannerText, { color: colors.error }]}
                >
                  {overdueSchedules.length} overdue task(s)
                </Text>
              </View>
            ) : null
          }
          ListEmptyComponent={
            <EmptyState
              icon="calendar-outline"
              title="No Maintenance Scheduled"
              message="All preventive maintenance tasks are completed or none are scheduled for this property."
              actionLabel={canWrite ? "Add PPM Schedule" : undefined}
              onAction={canWrite ? () => setShowAdd(true) : undefined}
              style={{ marginTop: 32 }}
            />
          }
          renderItem={({ item: s }) => (
            <ScheduleCard
              schedule={s as PPMSchedule}
              colors={colors}
              onPress={() => openDetail(s as PPMSchedule)}
            />
          )}
        />
      )}

      {/* AMC Tab — web AMCContracts: add / edit / delete + documents */}
      {activeTab === "amc" && propertyId && (
        <AMCContractsPanel
          propertyId={propertyId as string}
          contracts={contracts}
          colors={colors}
          readOnly={isReadOnly}
          refreshing={isRefreshing}
          onRefresh={handleRefresh}
        />
      )}

      {/* Reports / Compliance / Digital Audit / Vendors — web PPMModule tabs */}
      {activeTab === "reports" && propertyId && (
        <PPMReportsPanel propertyId={propertyId as string} colors={colors} />
      )}
      {activeTab === "compliance" && propertyId && (
        <PPMCompliancePanel propertyId={propertyId as string} colors={colors} />
      )}
      {activeTab === "audit" && propertyId && (
        <PPMAuditPanel propertyId={propertyId as string} colors={colors} />
      )}
      {activeTab === "vendors" && propertyId && (
        <PPMVendorsPanel
          propertyId={propertyId as string}
          colors={colors}
          canManage={isAdmin && !isReadOnly}
        />
      )}
      </PageTransition>

      {/* Web PPMCalendar "Upload Excel": 52-week import + clear data (admin) */}
      {isAdmin && propertyId && (
        <PPMImportModal
          visible={showImport}
          onClose={() => setShowImport(false)}
          propertyId={propertyId as string}
          colors={colors}
          onChanged={refetch}
        />
      )}

      {/* ── Task Detail Modal ── */}
      {/* One sheet: the vendor picker swaps in place of the details (no Modal inside a Modal) */}
      <AppSheet
        visible={showDetail}
        onClose={closeDetailSheet}
        title={showVendorPicker ? "Select Vendor" : undefined}
        showClose={showVendorPicker}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        {showVendorPicker ? (
          <>
          {vendorList.length === 0 ? (
            <View style={styles.emptyState}>
              <Wrench size={36} color={colors.textTertiary} />
              <Text
                style={[
                  styles.emptyTitle,
                  { color: colors.textSecondary },
                ]}
              >
                No vendors found
              </Text>
              <TouchableOpacity
                style={[
                  styles.createBtn,
                  { backgroundColor: colors.primaryFill },
                ]}
                onPress={() => {
                  setShowVendorPicker(false);
                  setEditVendorName("");
                  setEditVendorPhone("");
                  setEditVendorContact("");
                }}
              >
                <Text style={styles.createBtnText}>
                  Enter Manually
                </Text>
              </TouchableOpacity>
            </View>
          ) : (
            vendorList.map((vendor) => (
              <TouchableOpacity
                key={vendor.id}
                style={[
                  styles.vendorItem,
                  {
                    backgroundColor: colors.surface,
                    borderColor: colors.border,
                  },
                  editVendorId === vendor.id && {
                    borderColor: colors.primary,
                    borderWidth: 2,
                  },
                ]}
                onPress={() => handleSelectVendor(vendor)}
              >
                <View style={styles.vendorItemContent}>
                  <Text
                    style={[
                      styles.sectionValue,
                      { color: colors.text },
                    ]}
                  >
                    {vendor.company_name}
                  </Text>
                  {vendor.contact_person && (
                    <Text
                      style={[
                        styles.sectionSub,
                        { color: colors.textSecondary },
                      ]}
                    >
                      <User size={10} color={colors.textSecondary} />{" "}
                      {vendor.contact_person}
                    </Text>
                  )}
                  {vendor.phone && (
                    <Text
                      style={[
                        styles.sectionSub,
                        { color: colors.textSecondary },
                      ]}
                    >
                      <Phone size={10} color={colors.textSecondary} />{" "}
                      {vendor.phone}
                    </Text>
                  )}
                </View>
                {editVendorId === vendor.id && (
                  <CheckCircle2 size={18} color={colors.primary} />
                )}
              </TouchableOpacity>
            ))
          )}
          <TouchableOpacity
            style={[
              styles.createBtn,
              { backgroundColor: colors.surface, margin: 16 },
            ]}
            onPress={() => {
              setShowVendorPicker(false);
              setEditVendorId(null);
              setEditVendorName("");
              setEditVendorPhone("");
              setEditVendorContact("");
            }}
          >
            <Text style={{ color: colors.textSecondary, fontFamily: 'Urbanist-Bold' }}>
              Enter Vendor Manually
            </Text>
          </TouchableOpacity>
          </>
        ) : selectedSchedule ? (
              <>
                {/* Header */}
                <View style={styles.detailHeader}>
                  <View
                    style={[
                      styles.detailIconWrap,
                      { backgroundColor: colors.primary + "18" },
                    ]}
                  >
                    <Wrench size={24} color={colors.primary} />
                  </View>
                  <View style={styles.detailHeaderContent}>
                    <Text
                      style={[styles.detailTitle, { color: colors.text }]}
                      numberOfLines={1}
                    >
                      {selectedSchedule.system_name}
                    </Text>
                    <Text
                      style={[
                        styles.detailSubtitle,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {selectedSchedule.detail_name ||
                        selectedSchedule.scope_of_work ||
                        "PPM Task"}
                    </Text>
                  </View>
                  <IconButton
                    accessibilityLabel="Close"
                    onPress={closeDetailSheet}
                    size={20}
                    color={colors.textSecondary}
                    style={{ marginRight: -10 }}
                  />
                </View>

                {/* Stats row */}
                <View style={styles.detailStatsRow}>
                  <View
                    style={[
                      styles.detailStatCard,
                      { backgroundColor: colors.surface },
                    ]}
                  >
                    <Text
                      style={[
                        styles.detailStatLabel,
                        { color: colors.textTertiary },
                      ]}
                    >
                      Planned
                    </Text>
                    <Text
                      style={[styles.detailStatValue, { color: colors.text }]}
                    >
                      {formatDate(selectedSchedule.planned_date)}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.detailStatCard,
                      { backgroundColor: colors.surface },
                    ]}
                  >
                    <Text
                      style={[
                        styles.detailStatLabel,
                        { color: colors.textTertiary },
                      ]}
                    >
                      Status
                    </Text>
                    <Text
                      style={[
                        styles.detailStatValue,
                        {
                          color: isOverdue(selectedSchedule)
                            ? colors.error
                            : STATUS_COLORS[selectedSchedule.status]?.text ||
                              colors.success,
                        },
                      ]}
                    >
                      {isOverdue(selectedSchedule)
                        ? "OVERDUE"
                        : STATUS_COLORS[
                            selectedSchedule.status
                          ]?.label?.toUpperCase()}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.detailStatCard,
                      { backgroundColor: colors.surface },
                    ]}
                  >
                    <Text
                      style={[
                        styles.detailStatLabel,
                        { color: colors.textTertiary },
                      ]}
                    >
                      Frequency
                    </Text>
                    <Text
                      style={[
                        styles.detailStatValue,
                        {
                          color:
                            FREQ_COLORS[selectedSchedule.frequency] ||
                            colors.text,
                        },
                      ]}
                    >
                      {selectedSchedule.frequency}
                    </Text>
                  </View>
                </View>

                {/* Info cards */}
                {selectedSchedule.location && (
                  <View
                    style={[
                      styles.infoRow,
                      { backgroundColor: colors.surface },
                    ]}
                  >
                    <MapPin size={14} color={colors.textSecondary} />
                    <Text
                      style={[
                        styles.infoRowText,
                        { color: colors.textSecondary },
                      ]}
                    >
                      {selectedSchedule.location}
                    </Text>
                  </View>
                )}
                {selectedSchedule.scope_of_work && (
                  <View
                    style={[
                      styles.descBanner,
                      { backgroundColor: colors.surface },
                    ]}
                  >
                    <Text
                      style={[styles.descText, { color: colors.textSecondary }]}
                    >
                      {selectedSchedule.scope_of_work}
                    </Text>
                  </View>
                )}

                {/* Vendor */}
                <Text
                  style={[styles.inputLabel, { color: colors.textSecondary }]}
                >
                  VENDOR
                </Text>
                <TouchableOpacity
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      flexDirection: "row",
                      alignItems: "center",
                      justifyContent: "space-between",
                    },
                  ]}
                  onPress={() => isEditMode && setShowVendorPicker(true)}
                  disabled={!isEditMode}
                >
                  <View style={{ flex: 1 }}>
                    {editVendorName ? (
                      <>
                        <Text style={[styles.sectionValue, { color: colors.text }]}>
                          {editVendorName}
                        </Text>
                        {editVendorContact || editVendorPhone ? (
                          <Text
                            style={[styles.sectionSub, { color: colors.textSecondary }]}
                          >
                            {editVendorContact ? `${editVendorContact} · ` : ""}
                            {editVendorPhone}
                          </Text>
                        ) : null}
                      </>
                    ) : (
                      <Text style={{ color: colors.textTertiary, fontSize: 14 }}>
                        {isEditMode ? "Select vendor..." : "No vendor"}
                      </Text>
                    )}
                  </View>
                  {isEditMode && <Wrench size={16} color={colors.textSecondary} />}
                </TouchableOpacity>


                {/* View mode (done task / read-only): summary like web "Task Details" */}
                {!isEditMode && (
                  <>
                    {selectedSchedule.status === "done" && (
                      <View
                        style={[
                          styles.infoRow,
                          { backgroundColor: colors.surface },
                        ]}
                      >
                        <CheckCircle2 size={14} color={colors.success} />
                        <Text
                          style={[styles.infoRowText, { color: colors.success }]}
                        >
                          Done
                          {selectedSchedule.done_date
                            ? ` on ${formatDate(selectedSchedule.done_date)}`
                            : ""}
                          {selectedSchedule.attachments?.completed_by_name
                            ? ` by ${selectedSchedule.attachments.completed_by_name}`
                            : ""}
                        </Text>
                      </View>
                    )}
                    {!!selectedSchedule.remark && (
                      <View
                        style={[
                          styles.descBanner,
                          { backgroundColor: colors.surface },
                        ]}
                      >
                        <Text
                          style={[styles.descText, { color: colors.textSecondary }]}
                        >
                          Remark: {selectedSchedule.remark}
                        </Text>
                      </View>
                    )}
                  </>
                )}

                {isEditMode && (
                <>
                {/* Status picker */}
                <Text
                  style={[styles.inputLabel, { color: colors.textSecondary }]}
                >
                  STATUS
                </Text>
                <View style={styles.statusPickerRow}>
                  {(["pending", "done", "postponed", "skipped"] as const).map(
                    (st) => (
                      <TouchableOpacity
                        key={st}
                        style={[
                          styles.statusChip,
                          editStatus === st
                            ? {
                                backgroundColor: STATUS_COLORS[st].bg,
                                borderColor: STATUS_COLORS[st].text,
                              }
                            : {
                                backgroundColor: colors.surface,
                                borderColor: colors.border,
                              },
                        ]}
                        onPress={() => setEditStatus(st)}
                      >
                        <View
                          style={[
                            styles.statusChipDot,
                            { backgroundColor: STATUS_COLORS[st].dot },
                          ]}
                        />
                        <Text
                          style={[
                            styles.statusChipText,
                            {
                              color:
                                editStatus === st
                                  ? STATUS_COLORS[st].text
                                  : colors.textSecondary,
                            },
                          ]}
                        >
                          {STATUS_COLORS[st].label}
                        </Text>
                      </TouchableOpacity>
                    ),
                  )}
                </View>

                {/* Done date & remark */}
                {editStatus === "done" && (
                  <>
                    <Text
                      style={[
                        styles.inputLabel,
                        { color: colors.textSecondary },
                      ]}
                    >
                      COMPLETION DATE
                    </Text>
                    <DateField value={editDoneDate} onChange={setEditDoneDate} style={{ marginBottom: 0 }} />
                  </>
                )}
                <Text
                  style={[styles.inputLabel, { color: colors.textSecondary }]}
                >
                  REMARKS
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.textArea,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                  value={editRemark}
                  onChangeText={setEditRemark}
                  placeholder="Add notes or remarks..."
                  placeholderTextColor={colors.textTertiary}
                  multiline
                  numberOfLines={3}
                />
                </>
                )}

                {/* Attachments */}
                {(editStatus === "done" ||
                  selectedSchedule.status === "done") && (
                  <View style={{ marginTop: 16 }}>
                    <Text
                      style={[
                        styles.inputLabel,
                        { color: colors.textSecondary },
                      ]}
                    >
                      ATTACHMENTS / PHOTOS
                    </Text>
                    {/* Same source as web: attachments.photos, else completion_photos */}
                    {selectedPhotos.length > 0 ? (
                      <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={{ marginBottom: 12 }}
                      >
                        {selectedPhotos.map((url, idx) => (
                          <View key={`${url}-${idx}`} style={styles.photoThumbWrap}>
                            <Image
                              source={{ uri: resolveStorageUrl(url) }}
                              style={styles.photoThumb}
                              contentFit="cover"
                              cachePolicy="memory-disk"
                              transition={150}
                            />
                            {/* Web: delete only in edit mode */}
                            {canEditProof && (
                              <IconButton
                                accessibilityLabel="Delete photo"
                                haptic="warning"
                                onPress={() => deletePhoto(url)}
                                style={styles.photoDeleteHit}
                              >
                                <View style={styles.photoDeleteBtn}>
                                  <Trash2 size={12} color="#FFFFFF" />
                                </View>
                              </IconButton>
                            )}
                          </View>
                        ))}
                      </ScrollView>
                    ) : (
                      <Text style={{ color: colors.textTertiary, fontSize: 12, marginBottom: 12 }}>
                        No photos uploaded yet
                      </Text>
                    )}
                    {canEditProof && (
                      <TouchableOpacity
                        style={[
                          styles.uploadBtn,
                          {
                            backgroundColor: colors.surface,
                            borderColor: colors.border,
                          },
                        ]}
                        onPress={pickAndUploadPhotos}
                        disabled={uploadingPhoto}
                      >
                        {uploadingPhoto ? (
                          <ActivityIndicator
                            size="small"
                            color={colors.primary}
                          />
                        ) : (
                          <>
                            <Camera size={18} color={colors.primary} />
                            <Text
                              style={[
                                styles.uploadBtnText,
                                { color: colors.primary },
                              ]}
                            >
                              Add Photos
                            </Text>
                          </>
                        )}
                      </TouchableOpacity>
                    )}

                    {/* Web Completion Proof: certificate + invoice (PDF / DOC) */}
                    <CompletionProofDocs
                      schedule={selectedSchedule}
                      canEdit={canEditProof}
                      colors={colors}
                      onChanged={async (next) => {
                        setSelectedSchedule(next);
                        await refetch();
                      }}
                    />
                  </View>
                )}

                {/* Web: "Vendor Submitted Proof — Review Required" (Approve / Reject) */}
                {selectedSchedule.verification_status === "submitted" && (
                  <VerificationPanel
                    schedule={selectedSchedule}
                    readOnly={isReadOnly}
                    colors={colors}
                    onReviewed={async (next) => {
                      setSelectedSchedule({ ...selectedSchedule, ...next });
                      setEditStatus(next.status);
                      // Same rule as openDetail: a non-done task opens in edit mode.
                      setIsEditMode(isReadOnly ? false : next.status !== "done");
                      await refetch();
                    }}
                  />
                )}

                {/* Verification status */}
                {selectedSchedule.verification_status &&
                  selectedSchedule.verification_status !== "pending" &&
                  selectedSchedule.verification_status !== "submitted" && (
                    <View
                      style={[
                        styles.verificationBanner,
                        {
                          backgroundColor:
                            selectedSchedule.verification_status === "verified"
                              ? "rgba(34,197,94,0.1)"
                              : selectedSchedule.verification_status ===
                                  "rejected"
                                ? "rgba(239,68,68,0.1)"
                                : "rgba(245,158,11,0.1)",
                        },
                      ]}
                    >
                      <CheckCircle2
                        size={16}
                        color={
                          selectedSchedule.verification_status === "verified"
                            ? "#22C55E"
                            : selectedSchedule.verification_status ===
                                "rejected"
                              ? "#EF4444"
                              : "#F59E0B"
                        }
                      />
                      <Text
                        style={[
                          { fontSize: 13, marginLeft: 6 },
                          { color: colors.text },
                        ]}
                      >
                        Vendor proof {selectedSchedule.verification_status}
                        {selectedSchedule.verified_at
                          ? ` on ${formatDate(selectedSchedule.verified_at)}`
                          : ""}
                      </Text>
                    </View>
                  )}

                {/* Web: "Edit Task Details" on a done task (not read-only) */}
                {!isReadOnly && !isEditMode && selectedSchedule.status === "done" && (
                  <TouchableOpacity
                    style={[
                      styles.markCompleteBtn,
                      { backgroundColor: colors.primaryFill },
                    ]}
                    onPress={() => setIsEditMode(true)}
                  >
                    <Text style={styles.markCompleteBtnText}>
                      Edit Task Details
                    </Text>
                  </TouchableOpacity>
                )}

                {/* Save (edit mode) or Report (done, view mode) */}
                {!isEditMode ? (
                  selectedSchedule.status === "done" ? (
                  <TouchableOpacity
                    style={[
                      styles.markCompleteBtn,
                      { backgroundColor: colors.success },
                      {
                        flexDirection: "row",
                        justifyContent: "center",
                        gap: 8,
                      },
                    ]}
                    onPress={() => setShowReport(true)}
                  >
                    <FileText size={18} color="#FFFFFF" />
                    <Text style={styles.markCompleteBtnText}>
                      View Full Report
                    </Text>
                  </TouchableOpacity>
                  ) : null
                ) : (
                  <TouchableOpacity
                    style={[
                      styles.markCompleteBtn,
                      { backgroundColor: colors.primaryFill },
                      isSaving && { opacity: 0.6 },
                    ]}
                    onPress={handleUpdateSchedule}
                    disabled={isSaving}
                  >
                    {isSaving ? (
                      <ActivityIndicator size="small" color="#FFFFFF" />
                    ) : (
                      <Text style={styles.markCompleteBtnText}>
                        Update Task
                      </Text>
                    )}
                  </TouchableOpacity>
                )}
              </>
        ) : null}
      </AppSheet>

      {/* ── Add Schedule Modal ── */}
      <AppSheet
        visible={showAdd}
        onClose={() => {
          if (!isSaving) setShowAdd(false);
        }}
        title="Add PPM Schedule"
        footer={
          <TouchableOpacity
            style={[
              styles.submitBtn,
              { backgroundColor: colors.primaryFill, marginTop: 0 },
              isSaving && { opacity: 0.6 },
            ]}
            onPress={handleAddSchedule}
            disabled={isSaving}
          >
            {isSaving ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.submitBtnText}>Create Schedule</Text>
            )}
          </TouchableOpacity>
        }
      >
                <Text
                  style={[styles.inputLabel, { color: colors.textSecondary }]}
                >
                  System Name *
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                  placeholder="e.g. HVAC, Electrical"
                  placeholderTextColor={colors.textTertiary}
                  value={formSystemName}
                  onChangeText={setFormSystemName}
                />

                <Text
                  style={[styles.inputLabel, { color: colors.textSecondary }]}
                >
                  Detail / Equipment Name
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                  placeholder="e.g. Unit A1, Generator #2"
                  placeholderTextColor={colors.textTertiary}
                  value={formDetailName}
                  onChangeText={setFormDetailName}
                />

                <Text
                  style={[styles.inputLabel, { color: colors.textSecondary }]}
                >
                  Scope of Work
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.textArea,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                  placeholder="Describe the maintenance task..."
                  placeholderTextColor={colors.textTertiary}
                  multiline
                  numberOfLines={3}
                  value={formScope}
                  onChangeText={setFormScope}
                />

                <Text
                  style={[styles.inputLabel, { color: colors.textSecondary }]}
                >
                  Frequency
                </Text>
                <View style={styles.scheduleTypeRow}>
                  {(["yearly", "quarterly", "monthly", "weekly"] as const).map(
                    (type) => (
                      <TouchableOpacity
                        key={type}
                        style={[
                          styles.typeChip,
                          formFreq === type
                            ? {
                                backgroundColor: FREQ_COLORS[type] + "18",
                                borderColor: FREQ_COLORS[type],
                              }
                            : {
                                backgroundColor: colors.surface,
                                borderColor: colors.border,
                              },
                        ]}
                        onPress={() => setFormFreq(type)}
                      >
                        <Text
                          style={[
                            styles.typeChipText,
                            {
                              color:
                                formFreq === type
                                  ? FREQ_COLORS[type]
                                  : colors.textSecondary,
                            },
                          ]}
                        >
                          {type}
                        </Text>
                      </TouchableOpacity>
                    ),
                  )}
                </View>

                <Text
                  style={[styles.inputLabel, { color: colors.textSecondary }]}
                >
                  Planned Date (YYYY-MM-DD) *
                </Text>
                <DateField value={formPlannedDate} onChange={setFormPlannedDate} style={{ marginBottom: 0 }} />

                <Text
                  style={[styles.inputLabel, { color: colors.textSecondary }]}
                >
                  Location
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                  placeholder="e.g. Basement, Roof"
                  placeholderTextColor={colors.textTertiary}
                  value={formLocation}
                  onChangeText={setFormLocation}
                />

                <Text
                  style={[styles.inputLabel, { color: colors.textSecondary }]}
                >
                  Vendor Name
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                  placeholder="Vendor company name"
                  placeholderTextColor={colors.textTertiary}
                  value={formVendorName}
                  onChangeText={setFormVendorName}
                />

                <Text
                  style={[styles.inputLabel, { color: colors.textSecondary }]}
                >
                  Vendor Phone
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                  placeholder="Phone number"
                  placeholderTextColor={colors.textTertiary}
                  keyboardType="phone-pad"
                  value={formVendorPhone}
                  onChangeText={setFormVendorPhone}
                />

                <Text
                  style={[styles.inputLabel, { color: colors.textSecondary }]}
                >
                  Vendor Contact Person
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: colors.surface,
                      borderColor: colors.border,
                      color: colors.text,
                    },
                  ]}
                  placeholder="Contact person name"
                  placeholderTextColor={colors.textTertiary}
                  value={formVendorContact}
                  onChangeText={setFormVendorContact}
                />
      </AppSheet>

      {/* ── Report Modal ── */}
      <Modal
        visible={showReport}
        animationType="slide"
        onRequestClose={() => setShowReport(false)}
      >
        <View
          style={[
            styles.container,
            { backgroundColor: colors.background, paddingTop: insets.top },
          ]}
        >
          <LinearGradient
            colors={
              isDark
                ? ["#0f172a", "#1e1b4b", "#0f172a"]
                : ["#eef2f6", "#f8fafc", "#ffffff"]
            }
            style={StyleSheet.absoluteFill}
          />

          <SafeBlurView
            intensity={80}
            tint={isDark ? "dark" : "light"}
            style={[styles.header, { paddingTop: 16 }]}
          >
            <View style={styles.headerTop}>
              <IconButton
                accessibilityLabel="Close report"
                onPress={() => setShowReport(false)}
                style={styles.backBtn}
                size={24}
                color={colors.text}
              />
              <View style={styles.headerTitleWrap}>
                <Text style={[styles.headerTitleMain, { color: colors.text }]}>Completion Report</Text>
              </View>
            </View>
          </SafeBlurView>

          {selectedSchedule && (
            <ScrollView
              style={{ flex: 1 }}
              contentContainerStyle={{ padding: 20, paddingBottom: 60 }}
            >
              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "#FFFFFF",
                    borderColor: isDark ? "rgba(255,255,255,0.1)" : "rgba(15,23,42,0.08)",
                  },
                ]}
              >
                <Text
                  style={[styles.sectionLabel, { color: colors.textSecondary }]}
                >
                  TASK DETAILS
                </Text>
                <Text
                  style={[
                    styles.sectionValue,
                    { color: colors.text, fontSize: 18 },
                  ]}
                >
                  {selectedSchedule.system_name}
                </Text>
                <Text
                  style={[styles.sectionSub, { color: colors.textSecondary }]}
                >
                  {selectedSchedule.detail_name ||
                    selectedSchedule.scope_of_work}
                </Text>
                <View style={{ flexDirection: "row", marginTop: 12, gap: 16 }}>
                  <View>
                    <Text
                      style={[
                        styles.sectionLabel,
                        { color: colors.textTertiary },
                      ]}
                    >
                      FREQUENCY
                    </Text>
                    <Text
                      style={[
                        styles.sectionSub,
                        { color: colors.text, textTransform: "capitalize" },
                      ]}
                    >
                      {selectedSchedule.frequency}
                    </Text>
                  </View>
                  <View>
                    <Text
                      style={[
                        styles.sectionLabel,
                        { color: colors.textTertiary },
                      ]}
                    >
                      LOCATION
                    </Text>
                    <Text style={[styles.sectionSub, { color: colors.text }]}>
                      {selectedSchedule.location || "N/A"}
                    </Text>
                  </View>
                </View>
              </View>

              <View
                style={[
                  styles.sectionCard,
                  {
                    backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "#FFFFFF",
                    borderColor: isDark ? "rgba(255,255,255,0.1)" : "rgba(15,23,42,0.08)",
                  },
                ]}
              >
                <Text
                  style={[styles.sectionLabel, { color: colors.textSecondary }]}
                >
                  COMPLETION INFO
                </Text>
                <View
                  style={{ flexDirection: "row", marginBottom: 12, gap: 16 }}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.sectionLabel,
                        { color: colors.textTertiary },
                      ]}
                    >
                      PLANNED DATE
                    </Text>
                    <Text style={[styles.sectionSub, { color: colors.text }]}>
                      {formatDate(selectedSchedule.planned_date)}
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[
                        styles.sectionLabel,
                        { color: colors.textTertiary },
                      ]}
                    >
                      COMPLETED ON
                    </Text>
                    <Text
                      style={[
                        styles.sectionSub,
                        { fontFamily: 'Urbanist-Bold', color: colors.success },
                      ]}
                    >
                      {formatDate(selectedSchedule.done_date || "")}
                    </Text>
                  </View>
                </View>
                <Text
                  style={[styles.sectionLabel, { color: colors.textTertiary }]}
                >
                  COMPLETED BY / VENDOR
                </Text>
                <Text style={[styles.sectionSub, { color: colors.text }]}>
                  {selectedSchedule.maintenance_vendors?.company_name ||
                    selectedSchedule.vendor_name ||
                    selectedSchedule.maker ||
                    "System / Vendor"}
                </Text>
                {selectedSchedule.remark && (
                  <View style={{ marginTop: 12 }}>
                    <Text
                      style={[
                        styles.sectionLabel,
                        { color: colors.textTertiary },
                      ]}
                    >
                      REMARKS
                    </Text>
                    <Text style={[styles.sectionSub, { color: colors.text }]}>
                      {selectedSchedule.remark}
                    </Text>
                  </View>
                )}
              </View>

              {selectedPhotos.length > 0 ? (
                <View
                  style={[
                    styles.sectionCard,
                    {
                      backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "#FFFFFF",
                      borderColor: isDark ? "rgba(255,255,255,0.1)" : "rgba(15,23,42,0.08)",
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.sectionLabel,
                      { color: colors.textSecondary },
                    ]}
                  >
                    PHOTOS
                  </Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={{ marginTop: 8 }}
                  >
                    {selectedPhotos.map((url, idx) => (
                      <View
                        key={`${url}-${idx}`}
                        style={{
                          marginRight: 12,
                          borderRadius: 12,
                          overflow: "hidden",
                          borderWidth: 1,
                          borderColor: isDark ? "rgba(255,255,255,0.1)" : "rgba(15,23,42,0.08)",
                        }}
                      >
                        <Image
                          source={{ uri: resolveStorageUrl(url) }}
                          style={{ width: 120, height: 120 }}
                          contentFit="cover"
                          cachePolicy="memory-disk"
                          transition={150}
                        />
                      </View>
                    ))}
                  </ScrollView>
                </View>
              ) : null}

              {selectedSchedule.completion_doc_url ||
              selectedSchedule.invoice_url ||
              selectedSchedule.attachments?.certificate ||
              selectedSchedule.attachments?.invoice ? (
                <View
                  style={[
                    styles.sectionCard,
                    {
                      backgroundColor: isDark ? "rgba(255,255,255,0.06)" : "#FFFFFF",
                      borderColor: isDark ? "rgba(255,255,255,0.1)" : "rgba(15,23,42,0.08)",
                    },
                  ]}
                >
                  <Text
                    style={[
                      styles.sectionLabel,
                      { color: colors.textSecondary },
                    ]}
                  >
                    DOCUMENTS
                  </Text>
                  <View style={{ gap: 10, marginTop: 8 }}>
                    {[
                      {
                        url:
                          selectedSchedule.completion_doc_url ||
                          selectedSchedule.attachments?.certificate,
                        label: "Completion Certificate",
                      },
                      {
                        url:
                          selectedSchedule.invoice_url ||
                          selectedSchedule.attachments?.invoice,
                        label: "Invoice / Bill",
                      },
                    ].map((doc, idx) =>
                      doc.url ? (
                        <TouchableOpacity
                          key={idx}
                          style={{
                            flexDirection: "row",
                            alignItems: "center",
                            backgroundColor: isDark ? "rgba(255,255,255,0.05)" : "rgba(15,23,42,0.04)",
                            padding: 12,
                            borderRadius: 10,
                          }}
                          onPress={async () => {
                            try {
                              const WebBrowser = require('expo-web-browser');
                              await WebBrowser.openBrowserAsync(resolveStorageUrl(doc.url as string));
                            } catch (e) {
                              Linking.openURL(resolveStorageUrl(doc.url as string));
                            }
                          }}
                        >
                          <DownloadCloud size={20} color={colors.primary} />
                          <Text
                            style={{
                              marginLeft: 10,
                              color: colors.text,
                              flex: 1,
                              fontFamily: 'Urbanist-Medium',
                            }}
                          >
                            {doc.label}
                          </Text>
                          <ChevronRight size={16} color={colors.textTertiary} />
                        </TouchableOpacity>
                      ) : null,
                    )}
                  </View>
                </View>
              ) : null}
            </ScrollView>
          )}
        </View>
      </Modal>
    </View>
  );
}

// ─── Styles ───────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },
  loadingContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: 16,
  },
  loadingText: { fontSize: 14, fontFamily: 'Urbanist-Medium' },

  header: {
    paddingHorizontal: 20,
    paddingBottom: 16,
    zIndex: 10,
  },
  headerTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    width: "100%",
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  headerTitleWrap: { flex: 1, marginLeft: 16 },
  headerTitleMain: {
    fontSize: 22,
    fontFamily: 'Poppins-SemiBold',
    letterSpacing: -0.5,
    color: "#FFFFFF",
  },
  headerSubtitleMain: {
    fontSize: 12,
    fontFamily: 'Urbanist-Medium',
    marginTop: 2,
  },
  headerAddBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: "center",
    alignItems: "center",
  },

  tabBar: { flexDirection: "row", gap: 10 },
  tab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 24,
  },
  tabText: { fontSize: 13, fontFamily: 'Urbanist-Bold' },
  badge: {
    backgroundColor: "#EF6B6B",
    borderRadius: 10,
    minWidth: 18,
    height: 18,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 4,
  },
  badgeText: { color: "#FFFFFF", fontSize: 10, fontFamily: 'Urbanist-Bold' },

  // Calendar
  calendarContent: { padding: 16, paddingBottom: 100 },
  monthNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 16,
    paddingHorizontal: 4,
  },
  monthNavBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.08)",
    alignItems: "center",
    justifyContent: "center",
  },
  monthNavTitle: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },

  calendarCard: { borderRadius: 16, borderWidth: 1, padding: 12 },
  calendarDayHeaderRow: { flexDirection: "row", marginBottom: 8 },
  calendarDayHeaderText: {
    flex: 1,
    textAlign: "center",
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
  },
  calendarGrid: { flexDirection: "row", flexWrap: "wrap" },
  calendarCell: {
    width: `${100 / 7}%`,
    alignItems: "center",
    paddingVertical: 8,
  },
  calendarDayCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
  },
  calendarDayText: { fontSize: 14, fontFamily: 'Urbanist-Medium' },
  calendarDotsRow: {
    flexDirection: "row",
    gap: 3,
    marginTop: 3,
    height: 6,
    alignItems: "center",
  },
  calendarDot: { width: 5, height: 5, borderRadius: 2.5 },

  legendRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 20,
    marginTop: 16,
    marginBottom: 16,
  },
  legendItem: { flexDirection: "row", alignItems: "center", gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4 },
  legendText: { fontSize: 11, fontFamily: 'Urbanist-Medium' },

  dayDetailSection: { marginTop: 8 },
  dayDetailTitle: {
    fontSize: 16,
    fontFamily: 'Poppins-SemiBold',
    marginBottom: 12,
  },
  emptyDay: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 24,
  },
  emptyDayText: { fontSize: 13, fontFamily: 'Urbanist-Medium' },

  overdueAlert: { marginTop: 16, borderRadius: 12, padding: 12 },
  overdueAlertHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 8,
  },
  overdueAlertTitle: { fontSize: 13, fontFamily: 'Urbanist-Bold' },
  overdueItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 6,
  },
  overdueItemText: { fontSize: 13, fontFamily: 'Urbanist-Medium', flex: 1 },

  listContent: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 100 },
  overdueBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    padding: 10,
    marginBottom: 12,
  },
  overdueBannerText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },
  emptyState: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingTop: 60,
    gap: 12,
  },
  emptyTitle: { fontSize: 16, fontFamily: 'Poppins-SemiBold' },
  createBtn: { paddingHorizontal: 20, paddingVertical: 10, borderRadius: 10 },
  createBtnText: { color: "#FFFFFF", fontSize: 13, fontFamily: 'Poppins-SemiBold' },

  scheduleCard: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 14,
    borderWidth: 1,
    padding: 12,
    marginBottom: 10,
    gap: 12,
  },
  scheduleCardLeft: {},
  scheduleIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
  },
  scheduleCardContent: { flex: 1 },
  scheduleName: { fontSize: 14, fontFamily: 'Poppins-SemiBold', marginBottom: 2 },
  scheduleMeta: { fontSize: 11, fontFamily: 'Urbanist-Regular' },
  scheduleCardRight: { flexDirection: "row", alignItems: "center", gap: 8 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  statusBadgeText: {
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    letterSpacing: 0.5,
  },

  contractCard: {
    borderRadius: 14,
    borderWidth: 1,
    padding: 14,
    marginBottom: 10,
  },
  contractHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 12,
  },
  contractIcon: {
    width: 40,
    height: 40,
    borderRadius: 10,
    justifyContent: "center",
    alignItems: "center",
  },
  contractContent: { flex: 1 },
  contractAsset: { fontSize: 15, fontFamily: 'Poppins-SemiBold', marginBottom: 2 },
  contractVendor: { fontSize: 11, fontFamily: 'Urbanist-Regular' },
  contractDates: { flexDirection: "row", alignItems: "center" },
  dateItem: { flex: 1, alignItems: "center" },
  dateLabel: {
    fontSize: 10,
    fontFamily: 'Urbanist-Medium',
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  dateValue: { fontSize: 12, fontFamily: 'Poppins-SemiBold', marginTop: 2 },
  dateDivider: { width: 1, height: 24, backgroundColor: "rgba(0,0,0,0.08)" },
  expiryAlert: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginTop: 10,
  },
  expiryAlertText: { fontSize: 11, fontFamily: 'Urbanist-Bold' },
  contractDesc: {
    fontSize: 11,
    fontFamily: 'Urbanist-Regular',
    marginTop: 8,
    lineHeight: 16,
  },

  // Modals
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  modalSheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingBottom: 34,
  },
  modalHandle: {
    width: 36,
    height: 4,
    backgroundColor: "#D1D5DB",
    borderRadius: 2,
    alignSelf: "center",
    marginTop: 10,
    marginBottom: 16,
  },
  modalHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  modalTitle: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  modalBody: { maxHeight: 400 },
  inputLabel: {
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 6,
    marginTop: 12,
  },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    fontFamily: 'Urbanist-Regular',
  },
  textArea: { minHeight: 80, textAlignVertical: "top" },
  scheduleTypeRow: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  typeChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
  },
  typeChipText: {
    fontSize: 12,
    fontFamily: 'Urbanist-Medium',
    textTransform: "capitalize",
  },
  submitBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 20,
  },
  submitBtnText: { color: "#FFFFFF", fontSize: 15, fontFamily: 'Poppins-SemiBold' },

  // Detail sheet
  detailSheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingBottom: 34,
    maxHeight: "85%",
  },
  detailHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginBottom: 16,
  },
  detailIconWrap: {
    width: 48,
    height: 48,
    borderRadius: 14,
    justifyContent: "center",
    alignItems: "center",
  },
  detailHeaderContent: { flex: 1 },
  detailTitle: { fontSize: 18, fontFamily: 'Poppins-SemiBold' },
  detailSubtitle: {
    fontSize: 12,
    fontFamily: 'Urbanist-Regular',
    marginTop: 2,
  },
  detailStatsRow: { flexDirection: "row", gap: 8, marginBottom: 16 },
  detailStatCard: {
    flex: 1,
    borderRadius: 10,
    padding: 12,
    alignItems: "center",
  },
  detailStatLabel: {
    fontSize: 10,
    fontFamily: 'Urbanist-Medium',
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  detailStatValue: {
    fontSize: 13,
    fontFamily: 'Poppins-SemiBold',
    marginTop: 4,
    textAlign: "center",
  },

  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  infoRowText: { fontSize: 13, fontFamily: 'Urbanist-Regular', flex: 1 },
  descBanner: { borderRadius: 10, padding: 12, marginBottom: 10 },
  descText: { fontSize: 13, fontFamily: 'Urbanist-Regular', lineHeight: 20 },

  sectionCard: { borderRadius: 10, padding: 12, marginBottom: 12 },
  sectionLabel: {
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  sectionValue: { fontSize: 14, fontFamily: 'Poppins-SemiBold', marginBottom: 2 },
  sectionSub: { fontSize: 12, fontFamily: 'Urbanist-Regular', marginTop: 2 },

  statusPickerRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 8,
  },
  statusChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
  },
  statusChipDot: { width: 8, height: 8, borderRadius: 4 },
  statusChipText: { fontSize: 12, fontFamily: 'Urbanist-Bold' },

  photoThumbWrap: { marginRight: 10, position: "relative", paddingTop: 8, paddingRight: 8 },
  photoThumb: { width: 80, height: 80, borderRadius: 10 },
  // 44 px touch target over the thumbnail's top-right corner; the red dot stays 22 px
  photoDeleteHit: {
    position: "absolute",
    top: 0,
    right: 0,
    alignItems: "flex-end",
    justifyContent: "flex-start",
  },
  photoDeleteBtn: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: "#EF4444",
    alignItems: "center",
    justifyContent: "center",
  },
  uploadBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 12,
    borderWidth: 1,
    paddingVertical: 12,
    borderStyle: "dashed",
  },
  uploadBtnText: { fontSize: 14, fontFamily: 'Urbanist-Bold' },

  verificationBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderRadius: 10,
    padding: 12,
    marginTop: 12,
  },
  vendorItem: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginHorizontal: 16,
    marginBottom: 10,
    gap: 12,
  },
  vendorItemContent: { flex: 1, gap: 2 },

  markCompleteBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 20,
  },
  markCompleteBtnText: {
    color: "#FFFFFF",
    fontSize: 15,
    fontFamily: 'Poppins-SemiBold',
  },
});
