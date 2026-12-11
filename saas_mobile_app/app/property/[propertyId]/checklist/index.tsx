// @ts-nocheck
import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
} from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  Modal,
  Alert,
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Image,
  Dimensions,
  BackHandler,
  Pressable,
} from "react-native";
import { Image as ExpoImage } from "expo-image";
import { FlashList } from "@shopify/flash-list";
import { useGlobalSearchParams, useRouter, Stack, useFocusEffect } from "expo-router";
import { queryClient } from "@/utils/queryClient";
import { useModuleBack } from '@/lib/useModuleBack';
import ChecklistToday from "@/components/checklist/v2/ChecklistToday";
import { ManageTopBar, ChoiceChip, ToggleChip, FormSection, FieldLabel, OInput, TimeField, StepCard, RunCard, DueCard, MissedCard, DayHeader, TemplateRow, ToolRow, SelectField, manageStyles, t12 } from "@/components/checklist/v2/ManageParts";
import PopoverMenu from "@/components/ops/PopoverMenu";
import { Segmented, EmptyState } from "@/components/ops/primitives";
import { AnimatedRing, AnimatedBar, CountUpText } from "@/components/ops/Motion";
import ChecklistSubmitted, { type SubmittedInfo } from "@/components/checklist/v2/ChecklistSubmitted";
import { OpsSheet } from "@/components/ops/Sheets";
import { OC, OF, shadowCard } from "@/components/ops/theme";
import { LightThemeScope } from "@/context/ThemeContext";
import { Ionicons } from "@expo/vector-icons";
import Animated, { FadeIn } from "react-native-reanimated";
import { requestCameraPermissionWithSettings, requestMediaLibraryPermissionWithSettings } from '@/utils/permissions';
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useTheme } from "@/context";
import { useAuth } from "@/hooks/useAuth";
import { Colors } from "@/constants/Colors";
import SwipeableCard, { SwipeAction } from "@/components/ui/SwipeableCard";

import { LoggersMenu } from "@/components/shared/LoggersMenu";
import { checklistService } from "@/services/checklistService";
import { isDue, getCompletionSlot, computeSlotTime, getNextHourlySlotStart, parseHourlyInterval as getHourlyInterval, isWithinTimeWindow, fmt12h, fmtRemaining, getISTDateParts } from "@/utils/checklistTime";
import { processAndStampImage } from "@/utils/mediaProcessor";

import {
  CheckSquare,
  Check,
  Plus,
  ClipboardList,
  Play,
  Clock,
  User,
  Users,
  ChevronRight,
  X,
  Camera,
  CheckCircle2,
  Circle,
  ArrowLeft,
  AlertCircle,
  FileText,
  ListChecks,
  Trash2,
  Edit3,
  Pause,
  PlayCircle,
  History,
  MessageSquare,
  ChevronDown,
  RotateCcw,
  Calendar,
  Repeat,
  Lock,
  Eye,
  Film,
  Download,
  LayoutGrid,
  Square,
  Loader2,
  Paperclip,
  Maximize2,
  Star,
  QrCode,
  Settings as SettingsIcon,
  ShieldCheck,
  ThumbsUp,
  ThumbsDown,
  Minus,
  XCircle,
  Search,
  Image as ImageIcon,
  Sparkles,
  Brain,
  ChevronLeft,
} from "lucide-react-native";
import * as ImagePicker from "expo-image-picker";
import * as FileSystem from "expo-file-system";
import { File, Paths } from "expo-file-system";
import * as MediaLibrary from "expo-media-library";
import Svg, { Circle as SvgCircle } from "react-native-svg";
import * as ExpoAV from "expo-av";
import MediaViewerModal from "@/components/shared/MediaViewerModal";
import * as Sharing from "expo-sharing";
import ChecklistQRModal from "@/components/checklist/ChecklistQRModal";
import ChecklistDateField from "@/components/checklist/ChecklistDateField";
import ChecklistSettingsPanel from "@/components/checklist/ChecklistSettingsPanel";
import AIScoreCard from "@/components/checklist/AIScoreCard";
import AIParameterReview from "@/components/checklist/AIParameterReview";
import BenchmarkComparison from "@/components/checklist/BenchmarkComparison";
import AILearningLoopPanel from "@/components/checklist/AILearningLoopPanel";
import VisionLabModal from "@/components/checklist/VisionLabModal";
import LayoutAnalyzerModal from "@/components/checklist/LayoutAnalyzerModal";
import { toast } from "@/lib/toast";
import * as haptics from "@/lib/haptics";
import IconButton from "@/components/ui/IconButton";
import PressableScale from "@/components/ui/PressableScale";
import PageTransition from "@/components/ui/PageTransition";
import { AppToast } from "@/components/ui/AppToast";
import ChecklistSkeleton from "@/components/checklist/ChecklistSkeleton";
import { useServerQuery } from "@/hooks/useServerQuery";
import { queryKeys } from "@/utils/queryKeys";
import { resolveStorageUrl } from '@/lib/storageUrl';

const { width: SCREEN_W } = Dimensions.get("window");

// ─── Types ─────────────────────────────────────────────────────────────────────

type Frequency =
  | "daily"
  | "weekly"
  | "monthly"
  | "on_demand"
  | "every_1_hour"
  | "every_2_hours"
  | "every_3_hours"
  | "every_4_hours"
  | "every_6_hours"
  | "every_8_hours"
  | "every_12_hours";

type ItemType = "checkbox" | "text" | "number" | "yes_no";

interface ChecklistItem {
  id: string;
  title: string;
  description?: string;
  type: ItemType;
  order_index: number;
  section_title?: string;
  requires_photo: boolean;
  requires_comment: boolean;
  is_optional: boolean;
  start_time?: string;
  end_time?: string;
  // Step checkpoints (yes_no / checkbox / number / text)
  parameters?: StepParam[] | null;
  // Clean-standard reference photos (sop_checklist_items.reference_photos, primary in reference_photo_url)
  reference_photos?: RefPhoto[] | null;
  reference_photo_url?: string | null;
}

type ParamType = "yes_no" | "checkbox" | "number" | "text";
interface StepParam { id: string; name: string; type?: ParamType | string; is_required?: boolean }
interface RefPhoto { id: string; label?: string; url: string; source?: string; created_at?: string }
// sop_completion_items.photos entries (web stores { id, url, captured_at }; older rows may be strings)
interface ItemPhoto { id: string; url: string; captured_at?: string | null }

type ParamValues = Record<string, { value: any; checked: boolean }>;

interface SOPCompletionItem {
  id: string;
  is_checked: boolean;
  photo_url?: string;
  video_url?: string;
  comment?: string;
  value?: string;
  checked_at?: string;
  checked_by?: string;
  checklist_item_id: string;
  checked_by_user?: { full_name: string } | { full_name: string }[];
  parameter_values?: ParamValues | null;
  // AI cleanliness audit (score-photo; same columns as web)
  ai_cleanliness_score?: number | null;
  ai_cleanliness_reason?: string | null;
  ai_parameter_scores?: any[] | string | null;
  ai_reference_used?: "cad" | "uploaded" | null;
  ai_photo_matches?: any[] | string | null;
  ai_analyzed_at?: string | null;
  // Scorer verdicts (web 7708bdb2): rule-based pass, and "a checker must look at this step"
  ai_pass?: boolean | null;
  ai_needs_review?: boolean | null;
  // Admin rating 1-3 (sop_completion_items.satisfaction_rating)
  satisfaction_rating?: number | null;
  satisfaction_at?: string | null;
  photos?: (ItemPhoto | string)[] | null;
  // Checker sign-off per step
  step_approval_status?: "pending" | "approved" | "rejected" | "not_required" | null;
  step_approval_notes?: string | null;
  step_approved_at?: string | null;
}

interface SOPCompletion {
  id: string;
  template_id: string;
  status: "in_progress" | "completed" | "partial" | "missed";
  completion_date?: string;
  slot_time?: string;
  completed_at?: string;
  completed_by?: string;
  notes?: string;
  is_late?: boolean;
  created_at: string;
  items: SOPCompletionItem[];
  user?: { id: string; full_name: string };
  approval_status?: "pending" | "approved" | "rejected" | "not_required" | null;
  approved_at?: string | null;
}

interface SOPTemplate {
  id: string;
  title: string;
  description?: string;
  category?: string;
  frequency: Frequency;
  is_running: boolean;
  is_active: boolean;
  start_time?: string;
  end_time?: string;
  assigned_to?: string[];
  property_id: string;
  organization_id?: string;
  created_by?: string;
  created_at: string;
  // Set by the server each time the schedule is resumed; missed slots are counted from here
  started_at?: string | null;
  items: ChecklistItem[];
  completions: SOPCompletion[];
}

interface PropertyMember {
  id: string;
  full_name: string;
  role: string;
}

interface MissedOccurrence {
  template: SOPTemplate;
  date: string;
  slotTime: string | null;
  label: string;
}

// ─── Utility Functions ──────────────────────────────────────────────────────────

const FREQUENCY_OPTIONS: { value: Frequency; label: string }[] = [
  { value: "daily", label: "Daily" },
  { value: "weekly", label: "Weekly" },
  { value: "monthly", label: "Monthly" },
  { value: "on_demand", label: "On Demand" },
  { value: "every_1_hour", label: "Every 1 Hour" },
  { value: "every_2_hours", label: "Every 2 Hours" },
  { value: "every_3_hours", label: "Every 3 Hours" },
  { value: "every_4_hours", label: "Every 4 Hours" },
  { value: "every_6_hours", label: "Every 6 Hours" },
  { value: "every_8_hours", label: "Every 8 Hours" },
  { value: "every_12_hours", label: "Every 12 Hours" },
];

function getFrequencyLabel(freq: Frequency | undefined | null): string {
  return (
    FREQUENCY_OPTIONS.find((f) => f.value === freq)?.label ?? freq ?? "Daily"
  );
}

function parseHourlyInterval(freq: string): number | null {
  if (!freq || typeof freq !== 'string') return null;
  const match = freq.match(/^every_(\d+)_hours?$/);
  if (!match) return null;
  const val = parseInt(match[1], 10);
  return isNaN(val) ? null : val;
}

function isHourlyFreq(freq: Frequency | undefined | null): boolean {
  return parseHourlyInterval(freq || "") !== null;
}

type DueStatus = "due" | "missed" | "completed" | "upcoming" | "paused" | "";

function computeDueStatus(
  frequency: Frequency | undefined | null,
  lastCompletionDate: string | null | undefined,
  startTime: string | undefined,
  endTime: string | undefined,
  lastCompletedAt: string | null | undefined,
  template: SOPTemplate,
  completions: SOPCompletion[],
  refDate: Date,
): { due: boolean; label: string; status: DueStatus } {
  const result = isDue(
    frequency || "",
    lastCompletionDate || null,
    startTime || null,
    endTime || null,
    lastCompletedAt || null,
    completions.find((c) => c.status === "in_progress")?.created_at,
    refDate,
    completions
  );
  return result as { due: boolean; label: string; status: DueStatus };
}

// Port of web SOPCompletionHistory "historicalMissed": only running templates with a time window,
// counted from started_at; looks back 3 days (hourly), 7 (daily) or 28 (weekly, same weekday).
// Note: like web, an hourly day with any completed run counts as covered.
function getTemplateGaps(
  template: SOPTemplate,
  completions: SOPCompletion[],
  refDate: Date,
): MissedOccurrence[] {
  const isHourly = /^every_\d+_hours?$/.test(template.frequency);
  const isWeekly = template.frequency === "weekly";
  if (!isHourly && !isWeekly && template.frequency !== "daily") return [];
  if (!template.start_time || !template.end_time || !template.is_running) return [];

  const gaps: MissedOccurrence[] = [];
  const daysToCheck = isHourly ? 3 : isWeekly ? 28 : 7;
  const refIst = getISTDateParts(refDate);
  const [sh, sm] = template.start_time.slice(0, 5).split(":").map(Number);
  const [eh, em] = template.end_time.slice(0, 5).split(":").map(Number);
  const isOvernight = eh * 60 + em <= sh * 60 + sm;
  const intervalHours = getHourlyInterval(template.frequency);

  let currentShiftStart = new Date(`${refIst.isoDate}T${template.start_time.slice(0, 5)}:00+05:30`);
  if (isOvernight && refIst.totalMins < eh * 60 + em) {
    currentShiftStart = new Date(currentShiftStart.getTime() - 24 * 3600000);
  }
  const startedAt = template.started_at ? new Date(template.started_at) : null;

  for (let i = 0; i <= daysToCheck; i++) {
    if (isWeekly && i % 7 !== 0) continue; // same weekday only

    const pastShiftStart = new Date(currentShiftStart.getTime() - i * 24 * 3600000);
    const pastDate = getISTDateParts(pastShiftStart).isoDate;
    const pastShiftEnd = new Date(`${pastDate}T${template.end_time.slice(0, 5)}:00+05:30`);
    if (isOvernight) pastShiftEnd.setTime(pastShiftEnd.getTime() + 24 * 3600000);
    if (refDate < pastShiftEnd) continue; // shift not over yet

    if (isHourly && intervalHours) {
      const windowMins = isOvernight ? 1440 - (sh * 60 + sm) + (eh * 60 + em) : eh * 60 + em - (sh * 60 + sm);
      const numSlots = Math.floor(windowMins / (intervalHours * 60));
      const dayCovered = completions.some((c) => c.completion_date === pastDate && c.status === "completed");
      for (let slot = 0; slot < numSlots; slot++) {
        const slotStart = new Date(pastShiftStart.getTime() + slot * intervalHours * 3600000);
        const slotEnd = new Date(slotStart.getTime() + intervalHours * 3600000);
        if (slotEnd > refDate) continue;
        if (startedAt && slotStart < startedAt) continue;
        if (dayCovered) continue;
        const slotIst = getISTDateParts(slotStart);
        const slotTime = `${String(slotIst.hour).padStart(2, "0")}:${String(slotIst.minute).padStart(2, "0")}`;
        gaps.push({
          template,
          date: pastDate,
          slotTime,
          label: `${formatRelative(pastDate)} slot at ${fmt12h(slotTime)}`,
        });
      }
    } else {
      if (startedAt && pastShiftStart < startedAt) continue;
      const record = completions.find((c) => c.completion_date === pastDate);
      const isMissed = !record || record.status === "missed" || (record.status as string) === "pending";
      if (isMissed) {
        gaps.push({ template, date: pastDate, slotTime: null, label: `Missed: ${formatRelative(pastDate)}` });
      }
    }
  }
  return gaps;
}

function formatRelative(dateStr: string): string {
  if (!dateStr) return "";
  const d = new Date(
    dateStr.endsWith("Z") || dateStr.includes("T")
      ? dateStr
      : dateStr + "T00:00:00",
  );
  if (isNaN(d.getTime())) return dateStr;
  const now = new Date();
  const diff = now.getTime() - d.getTime();
  const diffDays = Math.floor(diff / 86400000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  if (diffDays < 7) return `${diffDays}d ago`;
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

function getSlotWindow(
  slotTime: string | null | undefined,
  frequency: string | undefined | null,
): string | null {
  const intervalH = parseHourlyInterval(frequency || "");
  if (!intervalH || !slotTime || typeof slotTime !== 'string') return null;
  const timeParts = slotTime.slice(0, 5).split(":").map(Number);
  if (timeParts.some(isNaN)) return null;
  const [sH, sM] = timeParts;
  if (isNaN(sH) || isNaN(sM)) return null;
  const endH = (sH + intervalH) % 24;
  const endSlot = `${String(endH).padStart(2, "0")}:${String(sM).padStart(2, "0")}:00`;
  return `${fmt12h(slotTime)} – ${fmt12h(endSlot)}`;
}

// photos[] is the source of truth (web), photo_url its first entry; older rows only have photo_url
function normalizeItemPhotos(ci?: { photos?: (ItemPhoto | string)[] | null; photo_url?: string | null; checked_at?: string | null } | null): ItemPhoto[] {
  if (!ci) return [];
  if (Array.isArray(ci.photos) && ci.photos.length > 0) {
    return ci.photos
      .map((p, i) => (typeof p === "string" ? { id: `p${i}`, url: p } : { ...p, id: p.id || `p${i}` }))
      .filter((p) => !!p.url);
  }
  return ci.photo_url ? [{ id: "p0", url: ci.photo_url, captured_at: ci.checked_at ?? null }] : [];
}

// Same fallback as web runner/form: reference_photos, else the single reference_photo_url
function getRefPhotos(item?: { reference_photos?: RefPhoto[] | null; reference_photo_url?: string | null } | null): RefPhoto[] {
  if (!item) return [];
  if (Array.isArray(item.reference_photos) && item.reference_photos.length > 0) return item.reference_photos;
  return item.reference_photo_url ? [{ id: "ref_1", label: "Clean Standard Benchmark", url: item.reference_photo_url }] : [];
}

// Port of web SOPChecklistRunner windowStatus: the run's window on its own completion date, in IST
function getRunnerWindowStatus(
  template: { start_time?: string | null; end_time?: string | null } | null | undefined,
  completion: { completion_date?: string | null } | null | undefined,
  now: Date,
): { isWindowClosed: boolean; isLate: boolean; isUpcoming: boolean } {
  if (!template?.end_time || !completion?.completion_date) return { isWindowClosed: false, isLate: false, isUpcoming: false };
  const dateStr = String(completion.completion_date).slice(0, 10);
  const startStr = (template.start_time ?? "00:00").slice(0, 5);
  const endStr = template.end_time.slice(0, 5);
  const windowStart = new Date(`${dateStr}T${startStr}:00+05:30`);
  const windowEnd = new Date(`${dateStr}T${endStr}:00+05:30`);
  const [sH, sM] = startStr.split(":").map(Number);
  const [eH, eM] = endStr.split(":").map(Number);
  if (eH < sH || (eH === sH && eM < sM)) windowEnd.setTime(windowEnd.getTime() + 24 * 3600000); // overnight
  const isUpcoming = now < windowStart;
  const isLate = now > windowEnd;
  return { isWindowClosed: isUpcoming || isLate, isLate, isUpcoming };
}

const RATINGS = [
  { value: 1 as const, label: "Needs Work", color: "#EF4444", bg: "#FEE2E2", Icon: ThumbsDown },
  { value: 2 as const, label: "Acceptable", color: "#F59E0B", bg: "#FEF3C7", Icon: Minus },
  { value: 3 as const, label: "Excellent", color: "#10B981", bg: "#DCFCE7", Icon: ThumbsUp },
];

const PARAM_TYPES: { value: ParamType; label: string }[] = [
  { value: "yes_no", label: "Yes/No" },
  { value: "checkbox", label: "Check" },
  { value: "number", label: "Number" },
  { value: "text", label: "Text" },
];

// Same quick labels as web SOPTemplateFormModal COMMON_BENCHMARK_TAGS
const BENCHMARK_TAGS = ["Washbasin", "Commode / Toilet", "Floor & Drain", "Mirror & Counter", "Soap Dispenser", "Urinal", "Dustbin / Trash", "Overall View"];

// ─── Circular Progress Component ───────────────────────────────────────────────

function CircularProgress({
  progress,
  size = 40,
  strokeWidth = 4,
  color = "#718f96",
  bgColor = "#f1f5f9",
}: {
  progress: number;
  size?: number;
  strokeWidth?: number;
  color?: string;
  bgColor?: string;
}) {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clampedProgress = Math.min(Math.max(progress, 0), 1);
  const strokeDashoffset = circumference * (1 - clampedProgress);

  return (
    <View style={{ width: size, height: size }}>
      <Svg width={size} height={size} style={{ position: "absolute" }}>
        {/* Background circle */}
        <SvgCircle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={bgColor}
          strokeWidth={strokeWidth}
          fill="none"
        />
        {/* Progress circle */}
        <SvgCircle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          stroke={color}
          strokeWidth={strokeWidth}
          fill="none"
          strokeDasharray={[circumference, circumference]}
          strokeDashoffset={strokeDashoffset}
          strokeLinecap="round"
          rotation={-90}
          origin={`${size / 2}, ${size / 2}`}
        />
      </Svg>
      <View
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          justifyContent: "center",
          alignItems: "center",
        }}
      >
        <Text
          style={{
            fontFamily: 'Urbanist-Bold', fontSize: Math.max(8, size * 0.22),
            color: "#1A2332",
          }}
        >
          {Math.round(clampedProgress * 100)}%
        </Text>
      </View>
    </View>
  );
}

// ─── Main Screen ───────────────────────────────────────────────────────────────

type SubView = "today" | "history" | "templates" | "settings" | "learning" | "runner" | "detail";
type HistoryFilter = "all" | "due" | "missed" | "completed";
type DueStatusEntry = { due: boolean; label: string; status: DueStatus };
type HistoryItem =
  | { type: "date_header"; date: string }
  | { type: "template"; data: SOPTemplate }
  | { type: "completion"; data: SOPCompletion }
  | { type: "missed_occurrence"; data: MissedOccurrence };

// ─── Status Badge Component ────────────────────────────────────────────────────

function StatusBadge({ status, label }: { status: DueStatus; label: string }) {
  const { theme } = useTheme();
  const sysColors = Colors[theme];
  const badgeColors: Record<string, { bg: string; text: string }> = {
    due: { bg: "#F59E0B20", text: "#F59E0B" },
    missed: { bg: "#EF444420", text: sysColors.error || sysColors.warning },
    completed: { bg: "#10B98120", text: sysColors.success },
    upcoming: { bg: "#3B82F620", text: "#3B82F6" },
    paused: { bg: "#6B728020", text: "#6B7280" },
  };
  const c = badgeColors[status] || badgeColors.upcoming;
  return (
    <View
      style={{
        alignSelf: "flex-start",
        paddingHorizontal: 8,
        paddingVertical: 3,
        borderRadius: 6,
        backgroundColor: c.bg,
        marginTop: 6,
      }}
    >
      <Text
        style={{
          fontSize: 10,
          fontFamily: 'Urbanist-Bold',
          letterSpacing: 0.5,
          color: c.text,
          textTransform: "uppercase",
        }}
      >
        {(status || "UPCOMING").toUpperCase()}
      </Text>
    </View>
  );
}

const TemplateCard = ({
  template,
  ds,
  lastDone,
  inProgress,
  liveNow,
  onPress,
  onStart,
}: {
  template: SOPTemplate;
  ds: DueStatusEntry;
  lastDone?: SOPCompletion;
  inProgress?: SOPCompletion;
  liveNow: Date;
  onPress: () => void;
  onStart: () => void;
}) => {
  const isPaused = !template.is_running;
  const displayStatus: DueStatus = isPaused ? "paused" : (ds.status || (inProgress ? "due" : "upcoming"));
  const intervalH = getHourlyInterval(template.frequency);
  const showCountdown =
    displayStatus === "upcoming" &&
    intervalH !== null &&
    !!template.start_time &&
    !!template.end_time;
  const nextSlot = showCountdown
    ? getNextHourlySlotStart(template.frequency, template.start_time, template.end_time, liveNow)
    : null;
  const countdownMs = nextSlot ? nextSlot.getTime() - liveNow.getTime() : 0;
  const note =
    showCountdown && countdownMs > 0
      ? `Starts in ${fmtRemaining(countdownMs)}`
      : !!ds.label && !isPaused
      ? ds.label
      : lastDone?.completion_date
      ? `Last done ${formatRelative(lastDone.completion_date)}`
      : undefined;
  return (
    <DueCard
      title={template.title}
      meta={`${getFrequencyLabel(template.frequency)}${template.start_time ? ` · ${fmt12h(template.start_time)}` : ""}`}
      status={displayStatus}
      note={note}
      resume={!!inProgress}
      onStart={onStart}
      onPress={inProgress ? onPress : undefined}
    />
  );
}

const HistoryListCard = ({
  item,
  templates,
  dueStatusMap,
  liveNow,
  onStart,
  onView,
}: {
  item: HistoryItem;
  templates: SOPTemplate[];
  dueStatusMap: Record<string, DueStatusEntry>;
  liveNow: Date;
  onStart: (
    template: SOPTemplate,
    inProgress?: SOPCompletion,
    backfillDate?: string,
    backfillSlot?: string,
  ) => void;
  onView: (comp: SOPCompletion) => void;
}) => {
  if (item.type === "template") {
    const template = item.data;
    const inProgress = template.completions.find((comp: SOPCompletion) => comp.status === "in_progress");
    return (
      <TemplateCard
        template={template}
        ds={dueStatusMap[template.id] ?? { due: false, label: "", status: "" }}
        lastDone={template.completions
          .filter((comp: SOPCompletion) => comp.status === "completed")
          .sort(
            (a: SOPCompletion, b: SOPCompletion) =>
              new Date(b.completed_at || b.completion_date || 0).getTime() -
              new Date(a.completed_at || a.completion_date || 0).getTime()
          )[0]}
        inProgress={inProgress}
        liveNow={liveNow}
        onPress={() => {
          if (inProgress) onView(inProgress);
        }}
        onStart={() => onStart(template, inProgress)}
      />
    );
  }

  if (item.type === "completion") {
    const completion = item.data;
    const template = templates.find((entry) => entry.id === completion.template_id);
    const completedTime = completion.completed_at
      ? new Date(completion.completed_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", hour12: true })
      : completion.slot_time
      ? getSlotWindow(completion.slot_time, template?.frequency) || fmt12h(completion.slot_time)
      : "—";
    const userName =
      completion.user?.full_name ||
      (completion as any).completed_by_user?.full_name ||
      "Unknown";
    return (
      <RunCard
        title={template?.title || "Checklist run"}
        time={completedTime}
        by={userName}
        late={completion.is_late === true}
        onPress={() => onView(completion)}
      />
    );
  }

  if (item.type === "date_header") return null;
  const missed = item.data;
  return (
    <MissedCard
      title={missed.template.title}
      meta={`${missed.slotTime ? `${fmt12h(missed.slotTime)} slot · ` : ""}not filled · ${formatRelative(missed.date)}`}
      onLateEntry={() => onStart(missed.template, undefined, missed.date, missed.slotTime || undefined)}
    />
  );
}

// Owner 2026-11-20: the redesigned checklist screens use the light Ops look.
export default function ChecklistRoute() {
  return (
    <LightThemeScope>
      <ChecklistScreen />
    </LightThemeScope>
  );
}

function ChecklistScreen() {
  const { propertyId, startTemplateId } = useGlobalSearchParams<{
    propertyId: string;
    startTemplateId?: string;
  }>();
  const { theme } = useTheme();
  const { user, membership } = useAuth();
  const router = useRouter();
  const moduleBack = useModuleBack();
  const colors = Colors[theme];
  const isDark = theme === "dark";
  const insets = useSafeAreaInsets();

  // ── State ────────────────────────────────────────────────────────────────────
  // Owner 2026-11-20 (Figma 08-01): the day timeline is the landing view; "All runs" is the old history list.
  const [view, setView] = useState<SubView>("today");
  const [homeView, setHomeView] = useState<"today" | "history">("today");
  // Figma 08-13 / 08-14: mandatory-missing sheet and the submitted screen
  const [missingItems, setMissingItems] = useState<any[] | null>(null);
  const [submittedRun, setSubmittedRun] = useState<SubmittedInfo | null>(null);
  const runnerListRef = useRef<any>(null);
  const detailListRef = useRef<any>(null);

  const [isRefreshing, setIsRefreshing] = useState(false);
  const [showCreateTemplate, setShowCreateTemplate] = useState(false);
  const [tplMenu, setTplMenu] = useState<any>(null);
  const [openStep, setOpenStep] = useState<number | null>(0);
  const [editingTemplate, setEditingTemplate] = useState<SOPTemplate | null>(
    null,
  );

  // Runner state
  const [activeTemplate, setActiveTemplate] = useState<SOPTemplate | null>(
    null,
  );
  const [activeCompletion, setActiveCompletion] =
    useState<SOPCompletion | null>(null);
  const [itemStates, setItemStates] = useState<
    Record<
      string,
      {
        checked: boolean;
        photos?: ItemPhoto[];
        video?: string;
        value?: string;
        comment?: string;
        params?: ParamValues;
        photoUploading?: boolean;
        videoUploading?: boolean;
        fileUploading?: boolean;
      }
    >
  >({});
  const [isSaving, setIsSaving] = useState(false);
  const savingRef = useRef(false);
  const [isStarting, setIsStarting] = useState(false);
  const [liveNow, setLiveNow] = useState(() => new Date());
  const [adminUnlocked, setAdminUnlocked] = useState(false);
  // Template QR (web SOPTemplateManager QR button)
  const [qrTemplate, setQrTemplate] = useState<SOPTemplate | null>(null);
  // History filters (web SOPCompletionHistory: date picker, All time, search). All time is web's default.
  const [historyAllTime, setHistoryAllTime] = useState(true);
  const [historyDate, setHistoryDate] = useState(() => getISTDateParts(new Date()).isoDate);
  const [historySearch, setHistorySearch] = useState("");
  const [historyRemote, setHistoryRemote] = useState<{ key: string; completions: SOPCompletion[] }>({ key: "", completions: [] });
  // Property checklist settings (approver for step sign-off)
  const [checklistSettings, setChecklistSettings] = useState<any>(null);
  // Detail view actions
  const [ratingLoading, setRatingLoading] = useState<string | null>(null);
  const [approvingItemId, setApprovingItemId] = useState<string | null>(null);
  const [stepNotes, setStepNotes] = useState<Record<string, string>>({});
  // AI checklist features (web score-photo / test-vision / analyze-layout)
  const [aiScoring, setAiScoring] = useState<Record<string, boolean>>({});
  const [showVisionLab, setShowVisionLab] = useState(false);
  const [visionLabAllowed, setVisionLabAllowed] = useState(false);
  const [showLayoutAnalyzer, setShowLayoutAnalyzer] = useState(false);
  const detailAutoEvaluatedRef = useRef<Set<string>>(new Set());
  // Reports (web sop/report CSV)
  const [reportDate, setReportDate] = useState(() => getISTDateParts(new Date()).isoDate);
  const [reportBusy, setReportBusy] = useState<string | null>(null);

  // History detail
  const [historyCompletion, setHistoryCompletion] =
    useState<SOPCompletion | null>(null);
  const [mediaViewer, setMediaViewer] = useState<{
    uri: string;
    type: "photo" | "video";
    timestamp?: string | null;
    title?: string;
  } | null>(null);

  const handleDownloadMedia = async (uri: string, type: "photo" | "video") => {
    try {
      const { status } = await MediaLibrary.requestPermissionsAsync();
      if (status !== "granted") {
        toast.warning("Permission needed", "Allow media library access to save files.");
        return;
      }
      const ext = type === "video" ? "mp4" : "jpg";
      const mimeType = type === "video" ? "video/mp4" : "image/jpeg";
      const fileName = `autopilot_${type}_${Date.now()}.${ext}`;
      const destFile = Paths.cache.createFile(fileName, mimeType);
      await File.downloadFileAsync(resolveStorageUrl(uri), destFile, { idempotent: true });
      await MediaLibrary.saveToLibraryAsync(destFile.uri);
      toast.success(`${type === "video" ? "Video" : "Photo"} saved to gallery`);
    } catch (err: any) {
      console.error("[checklist] download media error:", err);
      toast.fromError(err, "Couldn't save the file.");
    }
  };

  // Template form state
  const [tplTitle, setTplTitle] = useState("");
  const [tplDesc, setTplDesc] = useState("");
  const [tplCategory, setTplCategory] = useState("general");
  const [tplFrequency, setTplFrequency] = useState<Frequency>("daily");
  const [tplStartTime, setTplStartTime] = useState("");
  const [tplEndTime, setTplEndTime] = useState("");
  const [showStartTimePicker, setShowStartTimePicker] = useState(false);
  const [showEndTimePicker, setShowEndTimePicker] = useState(false);
  const [tplAssignedTo, setTplAssignedTo] = useState<string[]>([]);
  const [tplItems, setTplItems] = useState<
    {
      // Existing item id when editing; lets the server update in place instead of re-creating
      id?: string;
      title: string;
      description: string;
      type: ItemType;
      requires_photo: boolean;
      requires_comment: boolean;
      is_optional: boolean;
      section_title: string;
      start_time: string;
      end_time: string;
      parameters: StepParam[];
      reference_photos: RefPhoto[];
    }[]
  >([]);
  // Template form: checkpoint drafts and reference photo label/upload per item index
  const [paramDrafts, setParamDrafts] = useState<Record<number, { name: string; type: ParamType }>>({});
  const [refLabelDrafts, setRefLabelDrafts] = useState<Record<number, string>>({});
  const [refUploading, setRefUploading] = useState<Record<number, boolean>>({});

  // UI state
  const [historyFilter, setHistoryFilter] = useState<HistoryFilter>("all");
  const [expandedTemplateId, setExpandedTemplateId] = useState<string | null>(
    null,
  );
  const [expandedCompletions, setExpandedCompletions] = useState<
    Record<string, SOPCompletion[]>
  >({});
  const [showLoggersMenu] = useState(false);
  const realtimeChannel = useRef<any>(null);

  // ── Derived time picker values ──────────────────────────────────────────────
  const startTimeDate = useMemo(() => {
    if (!tplStartTime) return new Date();
    const [h, m] = tplStartTime.split(":").map(Number);
    const d = new Date();
    d.setHours(h || 0, m || 0, 0, 0);
    return d;
  }, [tplStartTime]);

  const endTimeDate = useMemo(() => {
    if (!tplEndTime) return new Date();
    const [h, m] = tplEndTime.split(":").map(Number);
    const d = new Date();
    d.setHours(h || 23, m || 59, 0, 0);
    return d;
  }, [tplEndTime]);

  // ── Permissions ──────────────────────────────────────────────────────────────
  // Web SOPDashboard: property role, else org role, else 'staff'; then the same admin role list.
  const isAdmin = useMemo(() => {
    if (!membership || !propertyId) return false;
    const prop = membership.properties?.find((p) => p.id === propertyId);
    // Same as the server (web rate / report / checklistAiReview): property role OR org role, incl. ops_super_admin.
    const ADMIN = ["property_admin", "org_admin", "org_super_admin", "master_admin", "ops_super_admin"];
    return [prop?.role, membership.org_role].some((r) => !!r && ADMIN.includes(String(r).toLowerCase()));
  }, [membership, propertyId]);

  // Step sign-off: admins, or the approver set in checklist settings (same rule as the server route)
  const canApproveSteps = isAdmin || (!!user?.id && checklistSettings?.approver_user_id === user.id);

  // Web SOPCompletionDetail canReview (7708bdb2): the server says whether this user may sign off steps
  // and correct the AI on the open completion (admins or the assigned checker).
  const [detailCanReview, setDetailCanReview] = useState(false);
  const detailCompletionId = view === "detail" ? historyCompletion?.id : undefined;
  useEffect(() => {
    if (!detailCompletionId) {
      setDetailCanReview(false);
      return;
    }
    let cancelled = false;
    checklistService
      .getAiFeedback(detailCompletionId)
      .then((data) => {
        if (!cancelled) setDetailCanReview(Boolean(data?.can_review));
      })
      .catch(() => {
        if (!cancelled) setDetailCanReview(false);
      });
    return () => {
      cancelled = true;
    };
  }, [detailCompletionId]);

  useEffect(() => {
    if (!propertyId) return;
    let cancelled = false;
    checklistService
      .getSettings(propertyId as string)
      .then(({ settings }) => {
        if (!cancelled) setChecklistSettings(settings);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [propertyId]);

  // AI gate, same as web: basic mode = no AI. (Web client: advanced || ai_scoring_enabled; the server
  // skips basic mode either way and re-checks ai_scoring_enabled, so advanced is the effective rule.)
  const aiEnabled = checklistSettings?.checklist_mode === "advanced";
  const aiThreshold: number = checklistSettings?.ai_scoring_threshold ?? 70;

  // Vision Lab entry: org super admins only (server decides, same RBAC as web test-vision)
  useEffect(() => {
    if (!isAdmin) return;
    let cancelled = false;
    checklistService
      .getVisionLabAccess()
      .then((allowed) => {
        if (!cancelled) setVisionLabAllowed(allowed);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isAdmin]);

  // Port of web triggerAIScoring (runner + completion detail): score one step's photos and
  // merge the result into whichever view holds that completion.
  const runAIScoring = useCallback(
    async (completionId: string, completionItemId: string, opts: { notify?: boolean } = {}) => {
      setAiScoring((prev) => ({ ...prev, [completionItemId]: true }));
      try {
        const data = await checklistService.scorePhoto(completionId, completionItemId);
        if (data?.skipped || typeof data?.score !== "number") return;
        const patch = {
          ai_cleanliness_score: data.score,
          ai_cleanliness_reason: data.reason ?? null,
          ai_parameter_scores: data.parameters || data.parameterScores || [],
          ai_reference_used: data.referenceUsed ?? null,
          ai_photo_matches: data.matches ?? null,
          ai_analyzed_at: new Date().toISOString(),
          ...(typeof data.needs_review === "boolean" ? { ai_needs_review: data.needs_review } : {}),
          ...(typeof data.pass === "boolean" ? { ai_pass: data.pass } : {}),
        };
        const apply = (prev: SOPCompletion | null) =>
          prev && prev.id === completionId
            ? { ...prev, items: (prev.items || []).map((ci) => (ci.id === completionItemId ? { ...ci, ...patch } : ci)) }
            : prev;
        setActiveCompletion(apply);
        setHistoryCompletion(apply);

        if (opts.notify && (data.pass === false || data.score < aiThreshold)) {
          toast.error(
            "AI Audit",
            data.is_stale_image
              ? data.timestamp_detected
                ? `Outdated photo detected (${data.timestamp_detected}). Please capture a fresh photo for today's inspection.`
                : "Outdated photo detected. Please tap Retake to capture a fresh photo for today."
              : "Action needed: Please review AI feedback and tap Retake.",
          );
        }
      } catch (err: any) {
        console.warn("[AI Score] Scoring skipped:", err?.message || err);
      } finally {
        setAiScoring((prev) => ({ ...prev, [completionItemId]: false }));
      }
    },
    [aiThreshold],
  );

  // Web SOPCompletionDetail auto-evaluation: with AI on, a not-yet-completed run's photo steps that
  // were never scored are evaluated once each, one at a time. Completed runs were scored on submit.
  useEffect(() => {
    if (view !== "detail" || !aiEnabled || !historyCompletion?.items) return;
    if (historyCompletion.status === "completed") return;
    const unscored = historyCompletion.items.filter(
      (it) =>
        normalizeItemPhotos(it).length > 0 &&
        (it.ai_cleanliness_score === null || it.ai_cleanliness_score === undefined) &&
        !it.ai_analyzed_at &&
        !detailAutoEvaluatedRef.current.has(it.id),
    );
    if (unscored.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const it of unscored) {
        if (cancelled) break;
        detailAutoEvaluatedRef.current.add(it.id);
        await runAIScoring(historyCompletion.id, it.id);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [view, aiEnabled, historyCompletion?.id, historyCompletion?.status, historyCompletion?.items, runAIScoring]);

  // History beyond the ~8 days the list endpoint returns: all completed runs (All time)
  // or every run on the picked date.
  const historyKey = historyAllTime ? "all" : `date:${historyDate}`;
  const loadHistoryRemote = useCallback(async () => {
    if (!propertyId) return;
    try {
      const res = await checklistService.fetchHistory(
        propertyId as string,
        historyAllTime ? { limit: 200 } : { date: historyDate },
      );
      setHistoryRemote({ key: historyKey, completions: (res.completions || []) as SOPCompletion[] });
    } catch (err) {
      console.warn("[checklist] history fetch failed:", err);
    }
  }, [propertyId, historyAllTime, historyDate, historyKey]);

  useEffect(() => {
    loadHistoryRemote();
  }, [loadHistoryRemote]);

  // ── Fetch ───────────────────────────────────────────────────────────────────
  const fetchData = useCallback(async () => {
    if (!propertyId) return { templates: [] as SOPTemplate[], propertyMembers: [] as PropertyMember[], orgId: null as string | null, completions: [] as SOPCompletion[] };
    const res = await checklistService.fetchChecklistData(propertyId);
    if (res.error) throw new Error(res.error);

    const typed = (res.templates || []) as SOPTemplate[];

    // Build flat completions list
    const allComps: SOPCompletion[] = [];
    typed.forEach((t) => {
      if (t.completions) allComps.push(...t.completions);
    });
    allComps.sort(
      (a, b) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );
    
    return {
      templates: typed,
      propertyMembers: res.propertyMembers || [],
      orgId: res.organizationId || null,
      completions: allComps,
    };
  }, [propertyId]);

  const { data, isLoading, refetch, error: checklistError, isRefetching: checklistRefetching } = useServerQuery(
    queryKeys.property.checklist(propertyId),
    fetchData,
    { staleTime: 1000 * 60 * 5, refetchOnMount: true }
  );

  const templates = data?.templates ?? [];
  const propertyMembers = data?.propertyMembers ?? [];
  const orgId = data?.orgId ?? null;
  const completions = data?.completions ?? [];

  // ── Computed ────────────────────────────────────────────────────────────────
  const filteredTemplates = useMemo(() => {
    if (!templates.length) return [];
    if (isAdmin) return templates;
    return templates.filter(
      (t) => 
        !t.assigned_to ||
        t.assigned_to.length === 0 ||
        (Array.isArray(t.assigned_to) ? t.assigned_to.includes(user?.id ?? "") : false),
    );
  }, [templates, isAdmin, user]);

  const filteredCompletions = useMemo(() => {
    if (isAdmin) return completions;
    return completions.filter((c) => c.completed_by === user?.id);
  }, [completions, isAdmin, user]);

  const dueStatusMap = useMemo(() => {
    const map: Record<
      string,
      { due: boolean; label: string; status: DueStatus }
    > = {};
    for (const t of filteredTemplates) {
      if (!t.is_running) {
        map[t.id] = { due: false, label: "Paused", status: "paused" };
        continue;
      }
      const lastDone = t.completions
        .filter((c) => c.status === "completed")
        .sort(
          (a, b) =>
            new Date(b.completed_at || b.completion_date || 0).getTime() -
            new Date(a.completed_at || a.completion_date || 0).getTime(),
        )[0];
      map[t.id] = computeDueStatus(
        t.frequency,
        lastDone?.completion_date ?? null,
        t.start_time,
        t.end_time,
        lastDone?.completed_at ?? null,
        t,
        t.completions,
        liveNow,
      );
    }
    return map;
  }, [filteredTemplates, liveNow]);

  const historyStats = useMemo(() => {
    const {
      dueTemplates,
      upcomingTemplates,
      pausedTemplates,
      missedOccurrences,
      todayCompletedCompletions,
    } = getHistoryGroups();
    return {
      total: filteredCompletions.length,
      completed: todayCompletedCompletions.length,
      due: dueTemplates.length,
      missed: missedOccurrences.length,
      upcoming: upcomingTemplates.length,
      paused: pausedTemplates.length,
    };
  }, [filteredCompletions, liveNow, filteredTemplates]);

  function getHistoryGroups() {
    const todayIso = getISTDateParts(liveNow).isoDate;
    const isHistoryToday = historyDate === todayIso;
    // Runs fetched for the history filter (all time / picked date), same visibility as filteredCompletions
    const remote = (historyRemote.key === historyKey ? historyRemote.completions : []).filter(
      (c) => isAdmin || c.completed_by === user?.id,
    );
    const remoteByTemplate: Record<string, SOPCompletion[]> = {};
    remote.forEach((c) => {
      (remoteByTemplate[c.template_id] ??= []).push(c);
    });
    // Web filterBySearch: template title / description
    const q = historySearch.trim().toLowerCase();
    const matchesSearch = (t?: SOPTemplate | null) =>
      !q || (!!t && ((t.title || "").toLowerCase().includes(q) || (t.description || "").toLowerCase().includes(q)));

    const dueTemplates: SOPTemplate[] = [];
    const upcomingTemplates: SOPTemplate[] = [];
    const pausedTemplates: SOPTemplate[] = [];
    const missedOccurrences: MissedOccurrence[] = [];
    const todayCompletedCompletions: SOPCompletion[] = [];
    const allCompletedCompletions: SOPCompletion[] = [];

    for (const t of filteredTemplates) {
      if (!t.is_running) {
        pausedTemplates.push(t);
        continue;
      }
      const lastDone = t.completions
        .filter((c) => c.status === "completed")
        .sort(
          (a, b) =>
            new Date(b.completed_at || b.completion_date || 0).getTime() -
            new Date(a.completed_at || a.completion_date || 0).getTime(),
        )[0];
      const ds = computeDueStatus(
        t.frequency,
        lastDone?.completion_date ?? null,
        t.start_time,
        t.end_time,
        lastDone?.completed_at ?? null,
        t,
        t.completions,
        liveNow,
      );
      // Like web, due/upcoming only exist for today
      if (historyAllTime || isHistoryToday) {
        if (ds.due) dueTemplates.push(t);
        else if (ds.status === "upcoming") upcomingTemplates.push(t);
      }

      // Calculate specific gaps (web historicalMissed); a picked date shows only that day's gaps
      if (historyAllTime || isHistoryToday) {
        const gaps = getTemplateGaps(t, t.completions || [], liveNow);
        missedOccurrences.push(...(historyAllTime ? gaps : gaps.filter((g) => g.date === historyDate)));
      } else {
        const endOfDay = new Date(`${historyDate}T23:59:59+05:30`);
        const ref = endOfDay < liveNow ? endOfDay : liveNow;
        const known = [...(t.completions || []), ...(remoteByTemplate[t.id] || [])];
        missedOccurrences.push(...getTemplateGaps(t, known, ref).filter((g) => g.date === historyDate));
      }
    }

    // All completed completions + today's completed
    const liveIst = getISTDateParts(liveNow);
    const todayStr = liveIst.isoDate;
    const yesterdayDate = new Date(liveNow.getTime() - 24 * 60 * 60 * 1000);
    const yesterdayIst = getISTDateParts(yesterdayDate);
    const yesterdayStr = yesterdayIst.isoDate;

    filteredCompletions.forEach((c) => {
      if (c.status === "completed") {
        allCompletedCompletions.push(c);

        // Find template for this completion
        const template = filteredTemplates.find((t) => t.id === c.template_id);
        if (template && template.start_time && template.end_time) {
          const [sh] = template.start_time.slice(0, 5).split(":").map(Number);
          const [eh] = template.end_time.slice(0, 5).split(":").map(Number);
          const isOvernight =
            eh * 60 + (parseInt(template.end_time.slice(3, 5)) || 0) <=
            sh * 60 + (parseInt(template.start_time.slice(3, 5)) || 0);

          if (isOvernight) {
            // For overnight shifts, if completed_at is in early morning, its logical date is yesterday
            const compAt = new Date(c.completed_at || c.created_at);
            const compMins = getISTDateParts(compAt).totalMins;
            const ehMins =
              eh * 60 + (parseInt(template.end_time.slice(3, 5)) || 0);

            const logicalDate =
              compMins < ehMins ? yesterdayStr : c.completion_date;
            const currentLogicalToday =
              getISTDateParts(liveNow).totalMins < ehMins
                ? yesterdayStr
                : todayStr;

            if (logicalDate === currentLogicalToday) {
              todayCompletedCompletions.push(c);
            }
          } else {
            if (c.completion_date === todayStr) {
              todayCompletedCompletions.push(c);
            }
          }
        } else if (c.completion_date === todayStr) {
          todayCompletedCompletions.push(c);
        }
      }
    });

    // Older completed runs from the history endpoint (All time list / picked date)
    const seen = new Set(allCompletedCompletions.map((c) => c.id));
    remote.forEach((c) => {
      if (c.status === "completed" && !seen.has(c.id)) {
        seen.add(c.id);
        allCompletedCompletions.push(c);
      }
    });

    // Picked date: only that day's runs (web doneList uses completion_date)
    if (!historyAllTime) {
      const kept = allCompletedCompletions.filter((c) => c.completion_date === historyDate);
      allCompletedCompletions.length = 0;
      allCompletedCompletions.push(...kept);
    }

    // Search
    if (q) {
      const byId = (id: string) => templates.find((t) => t.id === id);
      const keep = <T,>(arr: T[], pick: (x: T) => SOPTemplate | null | undefined) => {
        const kept = arr.filter((x) => matchesSearch(pick(x)));
        arr.length = 0;
        arr.push(...kept);
      };
      keep(dueTemplates, (t) => t);
      keep(upcomingTemplates, (t) => t);
      keep(pausedTemplates, (t) => t);
      keep(missedOccurrences, (m) => m.template);
      keep(allCompletedCompletions, (c) => byId(c.template_id));
    }

    // Sort completed by most recent first
    allCompletedCompletions.sort(
      (a, b) =>
        new Date(b.completed_at || b.created_at).getTime() -
        new Date(a.completed_at || a.created_at).getTime(),
    );

    return {
      dueTemplates,
      upcomingTemplates,
      pausedTemplates,
      missedOccurrences,
      todayCompletedCompletions,
      allCompletedCompletions,
    };
  }

  const historyCounts = useMemo(() => {
    const { dueTemplates, missedOccurrences, allCompletedCompletions } = getHistoryGroups();
    return {
      all: dueTemplates.length + missedOccurrences.length + allCompletedCompletions.length,
      due: dueTemplates.length,
      missed: missedOccurrences.length,
      completed: allCompletedCompletions.length,
    };
  }, [filteredCompletions, liveNow, filteredTemplates, templates, historyAllTime, historyDate, historySearch, historyRemote, historyKey]);

  const filteredHistoryList = useMemo((): HistoryItem[] => {
    const {
      dueTemplates,
      upcomingTemplates,
      pausedTemplates,
      missedOccurrences,
      allCompletedCompletions,
    } = getHistoryGroups();
    const liveIst = getISTDateParts(liveNow);
    const todayStr = liveIst.isoDate;

    const getCompletionDate = (c: SOPCompletion) => {
      const template = templates.find((t) => t.id === c.template_id);
      if (!template || !template.start_time || !template.end_time) return c.completion_date || "";
      const [sh] = template.start_time.split(":").map(Number);
      const [eh] = template.end_time.split(":").map(Number);
      const isOvernight = eh * 60 + (parseInt(template.end_time.slice(3,5))||0) <= sh * 60 + (parseInt(template.start_time.slice(3,5))||0);
      if (isOvernight) {
         const compAt = new Date(c.completed_at || c.created_at);
         const compMins = getISTDateParts(compAt).totalMins;
         const ehMins = eh * 60 + (parseInt(template.end_time.slice(3,5))||0);
         if (compMins < ehMins) {
           const yesterday = new Date(compAt.getTime() - 24 * 60 * 60 * 1000);
           return getISTDateParts(yesterday).isoDate;
         }
      }
      return c.completion_date || "";
    };

    const getTemplateLogicalToday = (t: SOPTemplate) => {
      if (!t.start_time || !t.end_time) return todayStr;
      const [sh] = t.start_time.split(":").map(Number);
      const [eh] = t.end_time.split(":").map(Number);
      const isOvernight = eh * 60 + (parseInt(t.end_time.slice(3,5))||0) <= sh * 60 + (parseInt(t.start_time.slice(3,5))||0);
      if (isOvernight) {
         const nowMins = getISTDateParts(liveNow).totalMins;
         const ehMins = eh * 60 + (parseInt(t.end_time.slice(3,5))||0);
         if (nowMins < ehMins) {
           const yesterday = new Date(liveNow.getTime() - 24 * 60 * 60 * 1000);
           return getISTDateParts(yesterday).isoDate;
         }
      }
      return todayStr;
    };

    const rawItems: { item: HistoryItem; date: string; ts: number }[] = [];

    if (historyFilter === "due" || historyFilter === "all") {
      dueTemplates.forEach((t) => {
        rawItems.push({ item: { type: "template", data: t }, date: getTemplateLogicalToday(t), ts: liveNow.getTime() });
      });
    }
    if (historyFilter === "missed" || historyFilter === "all") {
      missedOccurrences.forEach((m) => {
        rawItems.push({ item: { type: "missed_occurrence", data: m }, date: m.date, ts: new Date(m.date).getTime() });
      });
    }
    if (historyFilter === "completed" || historyFilter === "all") {
      allCompletedCompletions.forEach((c) => {
        rawItems.push({ item: { type: "completion", data: c }, date: getCompletionDate(c), ts: new Date(c.completed_at || c.created_at).getTime() });
      });
    }

    rawItems.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return b.ts - a.ts;
    });

    const items: HistoryItem[] = [];
    let lastDate = "";
    rawItems.forEach((r) => {
      if (r.date !== lastDate) {
        items.push({ type: "date_header", date: r.date });
        lastDate = r.date;
      }
      items.push(r.item);
    });

    return items;
  }, [
    historyFilter,
    filteredCompletions,
    liveNow,
    filteredTemplates,
    templates,
    historyAllTime,
    historyDate,
    historySearch,
    historyRemote,
    historyKey,
  ]);

  // ── Live clock ──────────────────────────────────────────────────────────────
  useEffect(() => {
    // 30 s (was 5 s): the countdowns show minutes, and every tick re-renders this whole screen (speed pass 2026-11-24).
    const id = setInterval(() => setLiveNow(new Date()), 30_000);
    return () => clearInterval(id);
  }, []);

  // ── Handlers ────────────────────────────────────────────────────────────────

  const fetchAll = useCallback(async () => {
    await refetch();
  }, [refetch]);

  // On return to this screen, refresh only when the data is older than 30 s, and never cancel a fetch that is
  // already running (the unconditional refetch cancelled the first load and hit the server on every visit).
  useFocusEffect(
    useCallback(() => {
      const state = queryClient.getQueryState(queryKeys.property.checklist(propertyId));
      if (!state?.dataUpdatedAt || Date.now() - state.dataUpdatedAt > 30_000) {
        void refetch({ cancelRefetch: false });
      }
    }, [refetch, propertyId])
  );

  const fetchTemplates = fetchAll;

  // ── Realtime setup stub ────────────────────────────────────────────────────
  const setupRealtime = (_completionId: string) => {
    // Realtime subscriptions disabled for preview build
    realtimeChannel.current = null;
  };

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await Promise.all([refetch(), loadHistoryRemote()]);
    setIsRefreshing(false);
  };

  const handleCancelRunner = () => {
    realtimeChannel.current = null;
    setActiveTemplate(null);
    setActiveCompletion(null);
    setItemStates({});
    setAdminUnlocked(false);
    setView(homeView);
    refetch();
  };

  const handleToggleExpand = async (template: SOPTemplate) => {
    if (expandedTemplateId === template.id) {
      setExpandedTemplateId(null);
      return;
    }
    setExpandedTemplateId(template.id);
    if (expandedCompletions[template.id]) return;
    try {
      const res = await checklistService.fetchTemplateCompletions(propertyId as string, template.id, 20);
      setExpandedCompletions((prev) => ({
        ...prev,
        [template.id]: (res.completions || []) as SOPCompletion[],
      }));
    } catch {}
  };

  const openRunDetail = async (comp: SOPCompletion) => {
    try {
      const res = await checklistService.fetchTemplateCompletions(propertyId as string, comp.template_id, 50);
      const withItems = res.completions.find((c) => c.id === comp.id);
      setHistoryCompletion(
        withItems
          ? {
              ...comp,
              ...withItems,
              items: withItems.items?.length ? withItems.items : comp.items,
              user: withItems.user || (comp as any).user || (comp as any).completed_by_user,
              slot_time: withItems.slot_time ?? comp.slot_time ?? null,
            }
          : comp,
      );
    } catch {
      setHistoryCompletion(comp);
    }
    setView("detail");
  };

  const handleStartChecklist = async (
    template: SOPTemplate,
    existingCompletion?: SOPCompletion,
    backfillDate?: string,
    backfillSlot?: string,
  ) => {
    const now = new Date();
    if (existingCompletion && existingCompletion.status !== "completed") {
      // Resume
      setActiveTemplate(template);
      setActiveCompletion(existingCompletion);
      initItemStates(template, existingCompletion);
      setupRealtime(existingCompletion.id);
      setView("runner");
      return;
    }

    // Time window check (only for non-backfill)
    if (!backfillDate) {
      const nowMins = getISTDateParts(now).totalMins;
      if (!isAdmin && template.start_time && template.end_time) {
        if (
          !isWithinTimeWindow(nowMins, template.start_time, template.end_time)
        ) {
          toast.info("Window closed", "This checklist is not available right now.");
          return;
        }
      }
    }

    try {
      const isOvernight =
        template.start_time &&
        template.end_time &&
        parseInt(template.end_time.split(":")[0]) * 60 +
          parseInt(template.end_time.split(":")[1]) <=
          parseInt(template.start_time.split(":")[0]) * 60 +
            parseInt(template.start_time.split(":")[1]);

      const nowIst = getISTDateParts(now);
      let logicalDateStr = backfillDate || nowIst.isoDate;
      if (!backfillDate && isOvernight) {
        const nowMins = getISTDateParts(now).totalMins;
        const endMins =
          parseInt(template.end_time!.split(":")[0]) * 60 +
          parseInt(template.end_time!.split(":")[1]);
        if (nowMins < endMins) {
          // If starting in the morning portion of an overnight shift, it belongs to logically "yesterday"
          const yesterday = new Date(now.getTime() - 24 * 60 * 60 * 1000);
          const yesterdayIst = getISTDateParts(yesterday);
          logicalDateStr = yesterdayIst.isoDate;
        }
      }

      const slotTime =
        backfillSlot ||
        computeSlotTime(
          template.frequency,
          template.start_time,
          template.end_time,
          now,
        );

      let fullCompletion: SOPCompletion;
      try {
        const res = await checklistService.startCompletion({
          template_id: template.id,
          property_id: propertyId,
          organization_id: template.organization_id || orgId,
          completed_by: user?.id,
          status: "in_progress",
          completion_date: logicalDateStr,
          slot_time: slotTime || null,
        });
        fullCompletion = (res.completion || {}) as SOPCompletion;
      } catch (err: any) {
        toast.fromError(err, "Couldn't start the checklist.");
        setIsStarting(false);
        return;
      }

      setActiveTemplate(template);
      setActiveCompletion(fullCompletion);
      initItemStates(template, fullCompletion);
      setupRealtime(fullCompletion.id);
      setView("runner");
    } catch (err: any) {
      toast.fromError(err, "Couldn't start the checklist.");
    } finally {
      setIsStarting(false);
    }
  };

  // Auto-start a checklist scanned from the QR scanner
  useEffect(() => {
    if (!startTemplateId || !templates.length || isStarting) return;
    const template = templates.find((t) => t.id === startTemplateId);
    if (!template) return;
    // Clear the deep-link param so it doesn't re-trigger
    router.setParams({ startTemplateId: undefined });
    handleStartChecklist(template);
  }, [startTemplateId, templates, isStarting]);

  const initItemStates = (template: SOPTemplate, completion: SOPCompletion) => {
    const states: Record<
      string,
      {
        checked: boolean;
        photos?: ItemPhoto[];
        video?: string;
        value?: string;
        comment?: string;
        params?: ParamValues;
      }
    > = {};
    template.items.forEach((item) => {
      const compItem = completion.items?.find(
        (ci) => ci.checklist_item_id === item.id,
      );
      states[item.id] = {
        checked: compItem?.is_checked || false,
        photos: normalizeItemPhotos(compItem),
        video: compItem?.video_url,
        value: compItem?.value,
        comment: compItem?.comment,
        params: compItem?.parameter_values || {},
      };
    });
    setItemStates(states);
  };

  const toggleItem = async (item: ChecklistItem) => {
    haptics.select();
    const current = itemStates[item.id]?.checked || false;
    const newChecked = !current;
    setItemStates((prev) => ({
      ...prev,
      [item.id]: { ...prev[item.id], checked: newChecked },
    }));
    try {
      if (!activeCompletion) return;
      const compItem = activeCompletion.items?.find(
        (ci) => ci.checklist_item_id === item.id,
      );
      if (compItem) {
        const updates: any = {
          is_checked: newChecked,
          ...(newChecked
            ? { checked_at: new Date().toISOString(), checked_by: user?.id }
            : {}),
        };
        await checklistService.updateCompletion(activeCompletion.id, {
          item: {
            completionItemId: compItem.id,
            checklist_item_id: item.id,
            ...updates,
          },
        });
      }
    } catch {
      setItemStates((prev) => ({
        ...prev,
        [item.id]: { ...prev[item.id], checked: current },
      }));
      notifyStepSaveFailed();
    }
  };

  // The completion PATCH returns an error when a step isn't stored; say so instead of looking saved.
  const notifyStepSaveFailed = () => {
    toast.error("Not saved", "This step couldn't be saved. Check your connection and try again.");
  };

  const handleItemComment = async (item: ChecklistItem, comment: string) => {
    if (!activeCompletion) return;
    const compItem = activeCompletion.items?.find(
      (ci) => ci.checklist_item_id === item.id,
    );
    if (!compItem) return;
    setItemStates((prev) => ({
      ...prev,
      [item.id]: { ...prev[item.id], comment },
    }));
    try {
      await checklistService.updateCompletion(activeCompletion.id, {
        item: { completionItemId: compItem.id, checklist_item_id: item.id, comment },
      });
    } catch {
      notifyStepSaveFailed();
    }
  };

  const handleItemValue = async (item: ChecklistItem, value: string) => {
    if (!activeCompletion) return;
    const compItem = activeCompletion.items?.find(
      (ci) => ci.checklist_item_id === item.id,
    );
    if (!compItem) return;
    setItemStates((prev) => ({
      ...prev,
      [item.id]: { ...prev[item.id], value },
    }));
    try {
      await checklistService.updateCompletion(activeCompletion.id, {
        item: { completionItemId: compItem.id, checklist_item_id: item.id, value },
      });
    } catch {
      notifyStepSaveFailed();
    }
  };

  // Same rule as web handleParameterToggle: the step counts as done once every checkpoint has an answer.
  // `persist` is false while typing in number/text checkpoints; they save when editing ends.
  const handleParameter = async (item: ChecklistItem, paramId: string, val: any, persist = true) => {
    if (!activeCompletion) return;
    const compItem = activeCompletion.items?.find((ci) => ci.checklist_item_id === item.id);
    if (!compItem) return;
    const current = itemStates[item.id]?.params || {};
    const updated: ParamValues = { ...current, [paramId]: { value: val, checked: val === "yes" || val === true } };
    const stepParams = item.parameters || [];
    const allAnswered = stepParams.length > 0 && stepParams.every((p) => updated[p.id]?.value !== undefined && updated[p.id]?.value !== "");
    setItemStates((prev) => ({ ...prev, [item.id]: { ...prev[item.id], params: updated, checked: allAnswered } }));
    if (!persist) return;
    try {
      await checklistService.updateCompletion(activeCompletion.id, {
        item: { completionItemId: compItem.id, checklist_item_id: item.id, parameter_values: updated, is_checked: allAnswered },
      });
    } catch {
      setItemStates((prev) => ({ ...prev, [item.id]: { ...prev[item.id], params: current, checked: itemStates[item.id]?.checked || false } }));
      notifyStepSaveFailed();
    }
  };

  const handlePhotoCapture = async (item: ChecklistItem) => {
    const isGranted = await requestCameraPermissionWithSettings();
    if (!isGranted) return;
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      quality: 0.8,
      allowsEditing: false,
    });
    if (!result.canceled && result.assets[0]) {
      await uploadMedia(item, result.assets[0].uri, "photo");
    }
  };

  const handleVideoCapture = async (item: ChecklistItem) => {
    const isGranted = await requestCameraPermissionWithSettings();
    if (!isGranted) return;
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["videos"],
      quality: 0.8,
      videoMaxDuration: 15,
      allowsEditing: false,
    });
    if (!result.canceled && result.assets[0]) {
      await uploadMedia(item, result.assets[0].uri, "video");
    }
  };

  const handleGallerySelect = async (item: ChecklistItem) => {
    const isGranted = await requestMediaLibraryPermissionWithSettings();
    if (!isGranted) return;
    // Web runner: gallery = images only, and gallery photos are NOT stamped with the current time,
    // so the server's outdated-photo check (imageTimestampHelper / score-photo) sees their real date.
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.8,
      allowsEditing: false,
    });
    if (!result.canceled && result.assets[0]) {
      await uploadMedia(item, result.assets[0].uri, "photo", { fromGallery: true });
    }
  };

  const uploadMedia = async (
    item: ChecklistItem,
    uri: string,
    type: "photo" | "video",
    opts?: { fromGallery?: boolean },
  ) => {
    const stateKey = type === "photo" ? "photoUploading" : "videoUploading";

    if (!activeCompletion || !propertyId) {
      toast.error("Couldn't upload", "This checklist run isn't loaded yet. Try again.");
      return;
    }

    const compItem = activeCompletion?.items?.find(
      (ci) => ci.checklist_item_id === item.id,
    );
    if (!compItem) {
      toast.error("Couldn't upload", "This step isn't part of the current run.");
      return;
    }

    setItemStates((prev) => ({
      ...prev,
      [item.id]: { ...prev[item.id], [stateKey]: true },
    }));

    try {
      const isPhoto = type === "photo";
      let uploadUri = uri;
      let finalType = isPhoto ? "image/jpeg" : "video/mp4";
      const ext = isPhoto ? "jpg" : "mp4";
      let fileName = `${item.id}-${Date.now()}.${ext}`;

      if (isPhoto && !opts?.fromGallery) {
        try {
          uploadUri = await processAndStampImage(uri);
          finalType = "image/webp";
          fileName = fileName.replace(".jpg", ".webp");
        } catch (e) {
          console.error("Failed to stamp image:", e);
        }
      }

      const formData = new FormData();
      formData.append("file", {
        uri: uploadUri,
        name: fileName,
        type: finalType,
      } as any);
      formData.append("propertyId", propertyId as string);
      formData.append("completionId", activeCompletion.id);
      formData.append("itemId", item.id);
      formData.append("type", type);

      const res = await checklistService.uploadMedia(formData);
      const publicUrl = res.url;
      const checkedAt = new Date().toISOString();

      const updateData: any = { checked_at: checkedAt };
      let updatedPhotos: ItemPhoto[] | null = null;
      if (type === "photo") {
        // Same as web: append to photos[] (several photos per step), photo_url stays the first one
        const existing = normalizeItemPhotos(
          activeCompletion.items?.find((ci) => ci.id === compItem.id) || compItem,
        );
        updatedPhotos = [...existing, { id: `photo-${Date.now()}`, url: publicUrl, captured_at: checkedAt }];
        updateData.photos = updatedPhotos;
        updateData.photo_url = updatedPhotos[0].url;
      } else updateData.video_url = publicUrl;

      await checklistService.updateCompletion(activeCompletion.id, {
        item: {
          completionItemId: compItem.id,
          checklist_item_id: item.id,
          ...updateData,
        } as any,
      });

      setItemStates((prev) => ({
        ...prev,
        [item.id]: {
          ...prev[item.id],
          ...(type === "photo" ? { photos: updatedPhotos || [] } : { video: publicUrl }),
          [stateKey]: false,
        },
      }));

      setActiveCompletion((prev) => {
        if (!prev) return prev;
        const newItems = prev.items.map((ci) => {
          if (ci.id === compItem.id) return { ...ci, ...updateData };
          return ci;
        });
        return { ...prev, items: newItems };
      });

      // Web runner: score the step right after a photo is saved (fire-and-forget)
      if (type === "photo" && aiEnabled) {
        runAIScoring(activeCompletion.id, compItem.id, { notify: true });
      }
    } catch (err: any) {
      setItemStates((prev) => ({
        ...prev,
        [item.id]: { ...prev[item.id], [stateKey]: false },
      }));
      toast.fromError(err, "Couldn't upload the media.");
    }
  };

  const handleRemoveMedia = async (
    item: ChecklistItem,
    type: "photo" | "video",
    photoIndex?: number,
  ) => {
    Alert.alert("Remove Media", `Delete this ${type}?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: async () => {
          try {
            const compItem = activeCompletion?.items?.find(
              (ci) => ci.checklist_item_id === item.id,
            );
            if (!compItem || !activeCompletion) return;

            // Same as web handleRemoveMedia: drop one entry from photos[], photo_url follows the first
            let updateData: any = {};
            let removedUrl: string | null | undefined = null;
            let remainingPhotos: ItemPhoto[] = [];
            if (type === "video") {
              updateData = { video_url: null };
              removedUrl = compItem.video_url;
            } else {
              const current = itemStates[item.id]?.photos ?? normalizeItemPhotos(compItem);
              if (photoIndex !== undefined && photoIndex >= 0 && photoIndex < current.length) {
                removedUrl = current[photoIndex]?.url;
                remainingPhotos = current.filter((_, i) => i !== photoIndex);
              } else {
                removedUrl = current[0]?.url;
              }
              updateData = { photos: remainingPhotos, photo_url: remainingPhotos[0]?.url ?? null };
            }

            await checklistService.updateCompletion(activeCompletion.id, {
              item: { completionItemId: compItem.id, ...updateData },
            });

            // Delete from storage via server API
            if (removedUrl) {
              await checklistService.deleteMedia(type, removedUrl, activeCompletion.id).catch(() => {});
            }

            setItemStates((prev) => ({
              ...prev,
              [item.id]: {
                ...prev[item.id],
                ...(type === "photo" ? { photos: remainingPhotos } : { video: undefined }),
              },
            }));
            setActiveCompletion((prev) =>
              prev ? { ...prev, items: prev.items.map((ci) => (ci.id === compItem.id ? { ...ci, ...updateData } : ci)) } : prev,
            );
          } catch (err: any) {
            toast.fromError(err, "Couldn't remove the media.");
          }
        },
      },
    ]);
  };

  const handleCompleteChecklist = async () => {
    if (!activeCompletion || !activeTemplate) return;
    const mandatoryItems = activeTemplate.items.filter(
      (item) => !item.is_optional,
    );
    const unchecked = mandatoryItems.filter((item) => {
      if ((item.parameters?.length ?? 0) > 0) return !itemStates[item.id]?.checked;
      const type = item.type as ItemType;
      if (type === "text" || type === "number")
        return !itemStates[item.id]?.value?.trim();
      if (type === "yes_no") return !itemStates[item.id]?.value;
      return !itemStates[item.id]?.checked;
    });
    if (unchecked.length > 0) {
      haptics.warning?.();
      setMissingItems(unchecked);
      return;
    }
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      const now = new Date();
      const nowMins = getISTDateParts(now).totalMins;
      let isLate = false;
      if (activeTemplate.start_time && activeTemplate.end_time) {
        isLate = !isWithinTimeWindow(
          nowMins,
          activeTemplate.start_time,
          activeTemplate.end_time,
        );
      }
      if (!isLate) {
        const hourlyMatch = activeTemplate.frequency.match(/^every_(\d+)_hours?$/);
        if (hourlyMatch) {
          const intervalH = parseInt(hourlyMatch[1]);
          const slotStart = activeCompletion.slot_time || activeCompletion.created_at;
          if (slotStart) {
            // slot_time is an IST wall-clock time on the completion's IST date
            const d = activeCompletion.slot_time
              ? new Date(
                  `${activeCompletion.completion_date || getISTDateParts(now).isoDate}T${activeCompletion.slot_time.slice(0, 5)}:00+05:30`,
                )
              : new Date(activeCompletion.created_at);
            const slotEnd = new Date(d.getTime() + intervalH * 3_600_000);
            if (now.getTime() > slotEnd.getTime()) isLate = true;
          }
        }
      }

      // Past the window on the run's own date (backfills, late entries) is late too, like web's
      // server-side check on submit
      if (getRunnerWindowStatus(activeTemplate, activeCompletion, now).isLate) isLate = true;

      await checklistService.updateCompletion(activeCompletion!.id, {
        status: "completed",
        completed_at: now.toISOString(),
        is_late: isLate,
      });
      const photosTaken = activeTemplate.items.reduce((n, it) => n + (itemStates[it.id]?.photos?.length ?? 0), 0);
      setSubmittedRun({
        completion: { ...activeCompletion, status: "completed", completed_at: now.toISOString(), is_late: isLate },
        title: activeTemplate.title,
        slotLabel: activeCompletion.slot_time
          ? getSlotWindow(activeCompletion.slot_time, activeTemplate.frequency) || fmt12h(activeCompletion.slot_time)
          : activeTemplate.start_time && activeTemplate.end_time
            ? `${fmt12h(activeTemplate.start_time)} to ${fmt12h(activeTemplate.end_time)}`
            : null,
        isLate,
        at: now,
        stepsDone: runnerCheckedCount,
        stepsTotal: activeTemplate.items.length,
        photos: photosTaken,
        aiEnabled,
      });
      realtimeChannel.current = null;
      setActiveTemplate(null);
      setActiveCompletion(null);
      setItemStates({});
      setAdminUnlocked(false);
      setView(homeView);
      fetchAll();
    } catch (err: any) {
      toast.fromError(err, "Couldn't submit the checklist.");
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  // ── Template CRUD ───────────────────────────────────────────────────────────
  const closeTemplateForm = () => {
    if (savingRef.current) return;
    const wasEditing = !!editingTemplate;
    setShowCreateTemplate(false);
    resetTemplateForm();
    // Reference photos are saved on upload, so refresh even when the form is discarded
    if (wasEditing) fetchTemplates();
  };

  const resetTemplateForm = () => {
    setTplTitle("");
    setTplDesc("");
    setTplCategory("general");
    setTplFrequency("daily");
    setTplStartTime("");
    setTplEndTime("");
    setTplAssignedTo([]);
    setTplItems([]);
    setParamDrafts({});
    setRefLabelDrafts({});
    setRefUploading({});
    setEditingTemplate(null);
  };

  const openEditTemplate = (template: SOPTemplate) => {
    setTplTitle(template.title);
    setTplDesc(template.description || "");
    setTplCategory(template.category || "general");
    setTplFrequency(template.frequency as Frequency);
    setTplStartTime(template.start_time || "");
    setTplEndTime(template.end_time || "");
    setTplAssignedTo(template.assigned_to || []);
    setTplItems(
      template.items.map((item) => ({
        id: item.id,
        title: item.title,
        description: item.description || "",
        type: (item.type || "checkbox") as ItemType,
        requires_photo: item.requires_photo,
        requires_comment: item.requires_comment,
        is_optional: item.is_optional,
        section_title: item.section_title || "",
        start_time: item.start_time || "",
        end_time: item.end_time || "",
        parameters: Array.isArray(item.parameters)
          ? item.parameters.map((p, pIdx) => ({
              id: p.id || `param_${pIdx}_${Date.now()}`,
              name: p.name,
              type: (p.type as ParamType) || "yes_no",
              is_required: p.is_required !== false,
            }))
          : [],
        reference_photos: getRefPhotos(item),
      })),
    );
    setParamDrafts({});
    setRefLabelDrafts({});
    setEditingTemplate(template);
    setShowCreateTemplate(true);
  };

  // Web SOPTemplateManager handleSelectAITemplate → SOPTemplateFormModal initialData: the AI suggestion
  // opens the normal create form prefilled (09:00-17:00 window like web) for review before saving.
  const handleLayoutTemplateSelected = (t: { title: string; description: string; category: string; frequency: string; items: { title: string; type: string }[] }) => {
    resetTemplateForm();
    setTplTitle(t.title || "");
    setTplDesc(t.description || "");
    setTplCategory(t.category || "general");
    setTplFrequency((FREQUENCY_OPTIONS.some((f) => f.value === t.frequency) ? t.frequency : "daily") as Frequency);
    setTplStartTime("09:00");
    setTplEndTime("17:00");
    setTplItems(
      (t.items || [])
        .filter((it) => it && typeof it.title === "string" && it.title.trim())
        .map((it) => ({
          title: it.title.trim(),
          description: "",
          type: (["checkbox", "text", "number", "yes_no"].includes(it.type) ? it.type : "checkbox") as ItemType,
          requires_photo: false,
          requires_comment: false,
          is_optional: false,
          section_title: "",
          start_time: "",
          end_time: "",
          parameters: [],
          reference_photos: [],
        })),
    );
    setShowLayoutAnalyzer(false);
    // iOS cannot present a modal while another is still dismissing
    setTimeout(() => setShowCreateTemplate(true), Platform.OS === "ios" ? 450 : 0);
  };

  const handleCreateTemplate = async () => {
    if (!tplTitle.trim() || !propertyId) {
      toast.warning("Template name is required");
      return;
    }
    if (tplItems.length === 0) {
      toast.warning("Add at least one checklist item");
      return;
    }
    if (!orgId) {
      toast.error("Organization not found", "Reopen the property and try again.");
      return;
    }
    if (savingRef.current) return;
    savingRef.current = true;
    setIsSaving(true);
    try {
      const sectionIndexMap: Record<string, number> = {};
      let sectionOrder = 0;
      const items = tplItems.map((item, idx) => {
        if (item.section_title && !sectionIndexMap[item.section_title])
          sectionIndexMap[item.section_title] = sectionOrder++;
        return {
          ...(item.id ? { id: item.id } : {}),
          title: item.title.trim(),
          description: item.description.trim() || null,
          type: item.type,
          requires_photo: item.requires_photo,
          requires_comment: item.requires_comment,
          is_optional: item.is_optional,
          order_index: item.section_title
            ? sectionIndexMap[item.section_title] * 100 + idx
            : idx,
          start_time: item.start_time || null,
          end_time: item.end_time || null,
          // Step checkpoints (web SOPTemplateFormModal parameters); server sanitizes like web
          parameters: item.parameters || [],
        };
      });

      if (editingTemplate) {
        // Update existing template via API
        await checklistService.updateTemplate(editingTemplate.id, {
          title: tplTitle.trim(),
          description: tplDesc.trim() || null,
          category: tplCategory,
          frequency: tplFrequency,
          assigned_to: tplAssignedTo.length > 0 ? tplAssignedTo : [],
          start_time: tplStartTime || null,
          end_time: tplEndTime || null,
          items,
        });
      } else {
        // Create new template via API
        await checklistService.createTemplate({
          property_id: propertyId,
          organization_id: orgId,
          title: tplTitle.trim(),
          description: tplDesc.trim() || null,
          category: tplCategory,
          frequency: tplFrequency,
          assigned_to: tplAssignedTo.length > 0 ? tplAssignedTo : [],
          is_running: true,
          is_active: true,
          start_time: tplStartTime || null,
          end_time: tplEndTime || null,
          items,
        });
      }

      setShowCreateTemplate(false);
      resetTemplateForm();
      await fetchTemplates();
      toast.success(editingTemplate ? "Template updated" : "Template created");
    } catch (err: any) {
      toast.fromError(err, "Couldn't save the template.");
    } finally {
      savingRef.current = false;
      setIsSaving(false);
    }
  };

  const handleDeleteTemplate = async (template: SOPTemplate) => {
    Alert.alert(
      "Delete Template",
      `Delete "${template.title}"? This cannot be undone.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              await checklistService.updateTemplate(template.id, {
                is_active: false,
              });
              await fetchTemplates();
              toast.success("Template deleted");
            } catch (err: any) {
              toast.fromError(err, "Couldn't delete the template.");
            }
          },
        },
      ],
    );
  };

  const handleToggleRunning = async (template: SOPTemplate) => {
    if (!template.is_running) {
      Alert.alert("Start Schedule", "Resume this checklist schedule?", [
        { text: "Cancel", style: "cancel" },
        {
          text: "Start",
          onPress: async () => {
            try {
              await checklistService.updateTemplate(template.id, {
                is_running: true,
              });
              await fetchTemplates();
            } catch (err: any) {
              toast.fromError(err, "Couldn't start the schedule.");
            }
          },
        },
      ]);
    } else {
      Alert.alert(
        "Pause Schedule",
        "Pause this checklist schedule? It will remain saved but recurring will stop.",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Pause",
            onPress: async () => {
              try {
                await checklistService.updateTemplate(template.id, {
                  is_running: false,
                });
                await fetchTemplates();
              } catch (err: any) {
                toast.fromError(err, "Couldn't pause the schedule.");
              }
            },
          },
        ],
      );
    }
  };

  const addTemplateItem = () => {
    setTplItems((prev) => [
      ...prev,
      {
        title: "",
        description: "",
        type: "checkbox",
        requires_photo: false,
        requires_comment: false,
        is_optional: false,
        section_title: "",
        start_time: "",
        end_time: "",
        parameters: [],
        reference_photos: [],
      },
    ]);
  };

  const removeTemplateItem = (idx: number) => {
    setTplItems((prev) => prev.filter((_, i) => i !== idx));
    const shift = <T,>(rec: Record<number, T>) => {
      const next: Record<number, T> = {};
      Object.keys(rec).forEach((k) => {
        const i = Number(k);
        if (i < idx) next[i] = rec[i];
        else if (i > idx) next[i - 1] = rec[i];
      });
      return next;
    };
    setParamDrafts((prev) => shift(prev));
    setRefLabelDrafts((prev) => shift(prev));
    setRefUploading((prev) => shift(prev));
  };

  // ── Step checkpoints (web handleAddParam / handleRemoveParam) ─────────────
  const addTplParam = (idx: number) => {
    const draft = paramDrafts[idx] || { name: "", type: "yes_no" as ParamType };
    if (!draft.name.trim()) {
      toast.warning("Checkpoint name is required");
      return;
    }
    const newParam: StepParam = {
      id: `param_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      name: draft.name.trim(),
      type: draft.type,
      is_required: true,
    };
    setTplItems((prev) => prev.map((it, i) => (i === idx ? { ...it, parameters: [...(it.parameters || []), newParam] } : it)));
    setParamDrafts((prev) => ({ ...prev, [idx]: { name: "", type: draft.type } }));
  };

  const removeTplParam = (idx: number, paramId: string) => {
    setTplItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, parameters: (it.parameters || []).filter((p) => p.id !== paramId) } : it)),
    );
  };

  // ── Reference photos per step (web checklist-items/[itemId]/reference-photo) ──
  const uploadRefPhoto = async (idx: number, source: "camera" | "gallery") => {
    const item = tplItems[idx];
    if (!item?.id) {
      toast.info("Save the template first", "Then add clean benchmark photos to this new step.");
      return;
    }
    const granted = source === "camera" ? await requestCameraPermissionWithSettings() : await requestMediaLibraryPermissionWithSettings();
    if (!granted) return;
    const result =
      source === "camera"
        ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.7, allowsEditing: false })
        : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.7, allowsEditing: false, allowsMultipleSelection: true, selectionLimit: 6 });
    if (result.canceled || !result.assets?.length) return;

    setRefUploading((prev) => ({ ...prev, [idx]: true }));
    try {
      const baseLabel = (refLabelDrafts[idx] || "").trim();
      let latest: RefPhoto[] | null = null;
      for (let a = 0; a < result.assets.length; a++) {
        const asset = result.assets[a];
        const existingCount = (latest ?? item.reference_photos ?? []).length;
        const label =
          baseLabel && result.assets.length > 1 ? `${baseLabel} ${a + 1}` : baseLabel || `Clean Benchmark ${existingCount + 1}`;
        const res = await checklistService.uploadReferencePhoto(item.id, asset.uri, {
          label,
          fileName: asset.fileName || `reference-${Date.now()}.jpg`,
          contentType: asset.mimeType || "image/jpeg",
        });
        latest = res.referencePhotos || latest;
      }
      if (latest) {
        const photos = latest;
        setTplItems((prev) => prev.map((it, i) => (i === idx ? { ...it, reference_photos: photos } : it)));
      }
      setRefLabelDrafts((prev) => ({ ...prev, [idx]: "" }));
    } catch (err: any) {
      toast.fromError(err, "Couldn't upload the reference photo.");
    } finally {
      setRefUploading((prev) => ({ ...prev, [idx]: false }));
    }
  };

  const removeRefPhoto = (idx: number, photo: RefPhoto) => {
    const item = tplItems[idx];
    if (!item?.id) return;
    Alert.alert("Remove Photo", `Remove "${photo.label || "reference photo"}"?`, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Remove",
        style: "destructive",
        onPress: async () => {
          try {
            const res = await checklistService.deleteReferencePhoto(item.id!, photo.id || photo.url);
            setTplItems((prev) => prev.map((it, i) => (i === idx ? { ...it, reference_photos: res.referencePhotos || [] } : it)));
          } catch (err: any) {
            toast.fromError(err, "Couldn't remove the reference photo.");
          }
        },
      },
    ]);
  };

  const updateTplItem = (idx: number, field: string, value: any) => {
    setTplItems((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, [field]: value } : item)),
    );
  };

  // ── Completion detail actions ─────────────────────────────────────────────
  const patchHistoryItem = (completionItemId: string, patch: Partial<SOPCompletionItem>) => {
    setHistoryCompletion((prev) =>
      prev ? { ...prev, items: (prev.items || []).map((ci) => (ci.id === completionItemId ? { ...ci, ...patch } : ci)) } : prev,
    );
  };

  // Web SOPCompletionDetail handleRate (admin satisfaction rating 1-3)
  const handleRate = async (completionItemId: string, rating: 1 | 2 | 3) => {
    if (!historyCompletion) return;
    setRatingLoading(completionItemId);
    try {
      await checklistService.rateItem(historyCompletion.id, completionItemId, rating);
      patchHistoryItem(completionItemId, { satisfaction_rating: rating, satisfaction_at: new Date().toISOString() });
    } catch (err: any) {
      toast.fromError(err, "Couldn't save the rating.");
    } finally {
      setRatingLoading(null);
    }
  };

  // Web SOPCompletionDetail handleStepApproval (checker sign-off per step)
  const handleStepApproval = async (completionItemId: string, status: "approved" | "rejected") => {
    if (!historyCompletion) return;
    const ci = historyCompletion.items?.find((c) => c.id === completionItemId);
    const notes = stepNotes[completionItemId] !== undefined ? stepNotes[completionItemId] : ci?.step_approval_notes || "";
    setApprovingItemId(completionItemId);
    try {
      const res = await checklistService.approveStep(historyCompletion.id, completionItemId, status, notes);
      patchHistoryItem(completionItemId, {
        step_approval_status: res.item?.step_approval_status ?? status,
        step_approval_notes: res.item?.step_approval_notes ?? notes,
        step_approved_at: res.item?.step_approved_at ?? new Date().toISOString(),
        ...(typeof (res as any).ai_needs_review === "boolean" ? { ai_needs_review: (res as any).ai_needs_review } : {}),
      });
      setHistoryCompletion((prev) =>
        prev ? { ...prev, approval_status: (res.overallApprovalStatus as any) || prev.approval_status, approved_at: res.approved_at ?? prev.approved_at } : prev,
      );
    } catch (err: any) {
      toast.fromError(err, "Couldn't update the approval.");
    } finally {
      setApprovingItemId(null);
    }
  };

  // Edit after submit: open the saved run in the runner (web runner is never read-only)
  const handleEditCompletion = (completion: SOPCompletion) => {
    const template = templates.find((t) => t.id === completion.template_id);
    if (!template) {
      toast.info("Unavailable", "This checklist template is no longer active.");
      return;
    }
    setHistoryCompletion(null);
    setActiveTemplate(template);
    setActiveCompletion(completion);
    initItemStates(template, completion);
    setView("runner");
  };

  // ── Reports (web sop/report CSV, saved and shared) ─────────────────────────
  const handleDownloadReport = async (templateId?: string) => {
    if (!propertyId) return;
    setReportBusy(templateId || "all");
    try {
      const { filename, csv } = await checklistService.fetchReport(propertyId as string, reportDate, templateId);
      if (!csv) throw new Error("Empty report");
      const file = new File(Paths.cache, filename || `Checklist_Report_${reportDate}.csv`);
      if (file.exists) file.delete();
      file.create();
      file.write(csv);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, { mimeType: "text/csv", dialogTitle: filename, UTI: "public.comma-separated-values-text" });
      } else {
        toast.success("Report saved", `Saved as ${filename}`);
      }
    } catch (err: any) {
      const msg = String(err?.message || "");
      if (msg.includes("No active templates")) toast.info("No active templates for this property.");
      else toast.fromError(err, "Couldn't create the report.");
    } finally {
      setReportBusy(null);
    }
  };

  // ── Runner computed ──────────────────────────────────────────────────────────
  const runnerWindowClosed = useMemo(() => {
    if (!activeTemplate?.end_time) return false;
    const nowMins = getISTDateParts(liveNow).totalMins;
    return !isWithinTimeWindow(
      nowMins,
      activeTemplate.start_time || "00:00",
      activeTemplate.end_time,
    );
  }, [activeTemplate, liveNow]);

  const runnerSlotOverdue = useMemo(() => {
    if (!activeTemplate || runnerWindowClosed) return false;
    const hourlyMatch = activeTemplate.frequency.match(/^every_(\d+)_hours?$/);
    if (!hourlyMatch) return false;
    const intervalH = parseInt(hourlyMatch[1]);
    const slotStart =
      activeCompletion?.slot_time || activeCompletion?.created_at;
    if (!slotStart) return false;
    const d = activeCompletion?.slot_time
      ? new Date(
          liveNow.getFullYear(),
          liveNow.getMonth(),
          liveNow.getDate(),
          parseInt(activeCompletion.slot_time.split(":")[0]),
          parseInt(activeCompletion.slot_time.split(":")[1]),
          0,
          0,
        )
      : new Date(activeCompletion?.created_at || Date.now());
    const slotEnd = new Date(d.getTime() + intervalH * 3_600_000);
    return liveNow.getTime() > slotEnd.getTime();
  }, [activeTemplate, activeCompletion, liveNow, runnerWindowClosed]);

  // Same as web runner (SOPChecklistRunner isReadOnly = false): a run stays editable after submit;
  // the server PATCH lets the completer and admins edit it
  const runnerIsReadOnly = false;

  // Web windowStatus on the run's completion date (IST): drives the Not Started / Late Entry banners
  const runnerWindowStatus = useMemo(
    () => getRunnerWindowStatus(activeTemplate, activeCompletion, liveNow),
    [activeTemplate, activeCompletion, liveNow],
  );

  const runnerCheckedCount = useMemo(() => {
    if (!activeCompletion || !activeTemplate) return 0;
    return activeTemplate.items.filter((item) => {
      const state = itemStates[item.id];
      if (item.type === "text" || item.type === "number")
        return !!state?.value?.trim();
      if (item.type === "yes_no") return !!state?.value;
      return !!state?.checked;
    }).length;
  }, [activeCompletion, activeTemplate, itemStates]);

  // ── Back navigation inside the screen ─────────────────────────────────────
  // Steps save as they are answered, so leaving a run only loses an upload still in flight;
  // a started run still asks first so it is never left by accident.
  const requestLeaveRunner = () => {
    const uploading = Object.values(itemStates).some(
      (s: any) => s?.photoUploading || s?.videoUploading || s?.fileUploading,
    );
    const started = activeCompletion?.status !== "completed" && runnerCheckedCount > 0;
    if (!uploading && !started) {
      handleCancelRunner();
      return;
    }
    Alert.alert(
      uploading ? "Upload in progress" : "Leave checklist?",
      uploading
        ? "A photo or video is still uploading. Leaving now may lose it."
        : "Your answered steps are saved. You can resume this checklist from History.",
      [
        { text: "Stay", style: "cancel" },
        { text: "Leave", style: "destructive", onPress: handleCancelRunner },
      ],
    );
  };

  const hardwareBackRef = useRef<() => boolean>(() => false);
  hardwareBackRef.current = () => {
    if (view === "runner" && activeTemplate) {
      requestLeaveRunner();
      return true;
    }
    if (view === "detail") {
      setHistoryCompletion(null);
      setView(homeView);
      return true;
    }
    if (view === "learning") {
      setView("settings");
      return true;
    }
    if (view === "templates" || view === "settings") {
      setView(homeView);
      return true;
    }
    if (view === "history") {
      setHomeView("today");
      setView("today");
      return true;
    }
    return false;
  };
  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => hardwareBackRef.current());
      return () => sub.remove();
    }, []),
  );

  const switchView = (next: SubView) => {
    if (next === view) return;
    haptics.select();
    setView(next);
  };

  // ─── Render ─────────────────────────────────────────────────────────────────

  // ── Runner View ──
  if (view === "runner" && activeTemplate) {
    const totalItems = activeTemplate.items.length;
    const progress = totalItems > 0 ? runnerCheckedCount / totalItems : 0;

    // Group by section
    const sections: Record<string, ChecklistItem[]> = {};
    [...activeTemplate.items]
      .sort((a, b) => {
        const aSection = a.section_title || "zzz";
        const bSection = b.section_title || "zzz";
        if (aSection !== bSection) return aSection.localeCompare(bSection);
        return (a.order_index || 0) - (b.order_index || 0);
      })
      .forEach((item) => {
        const sec = item.section_title || "General";
        if (!sections[sec]) sections[sec] = [];
        sections[sec].push(item);
      });
    const sectionKeys = Object.keys(sections);

    return (
      <Animated.View entering={FadeIn.duration(200)} style={[styles.container, { backgroundColor: colors.background }]}>
        {/* iOS swipe-back would leave the screen mid-run; the header arrow asks first instead */}
        <Stack.Screen options={{ headerShown: false, gestureEnabled: false }} />
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          style={{ flex: 1 }}
          keyboardVerticalOffset={Platform.OS === "ios" ? 0 : 20}
        >
          {/* Items */}
          <FlashList
            ref={runnerListRef}
            ListHeaderComponent={
              <View style={{ marginHorizontal: -16, marginTop: -16, marginBottom: 12 }}>
          {/* Header (Figma 08-04): light, chips, completion card */}
          {(() => {
            const photosTaken = activeTemplate.items.reduce((n, it) => n + (itemStates[it.id]?.photos?.length ?? 0), 0);
            const runDate = activeCompletion?.completion_date || getISTDateParts(liveNow).isoDate;
            const isBackfill = runDate !== getISTDateParts(liveNow).isoDate;
            const windowLabel = parseHourlyInterval(activeTemplate.frequency)
              ? getCompletionSlot(activeCompletion?.created_at || new Date().toISOString(), activeTemplate.frequency, activeTemplate.start_time, activeCompletion?.slot_time)
              : activeTemplate.start_time && activeTemplate.end_time
                ? `${fmt12h(activeTemplate.start_time)} to ${fmt12h(activeTemplate.end_time)}`
                : null;
            const freq = (() => {
              const m = String(activeTemplate.frequency).match(/^every_(\d+)_hours?$/);
              return m ? `Every ${m[1]} hr${m[1] === "1" ? "" : "s"}` : ({ daily: "Daily", weekly: "Weekly", monthly: "Monthly", on_demand: "On demand" } as any)[activeTemplate.frequency] ?? activeTemplate.frequency;
            })();
            let windowLeft = "—";
            if (activeTemplate.end_time && !isBackfill) {
              const end = new Date(`${runDate}T${activeTemplate.end_time.slice(0, 5)}:00+05:30`);
              const ms = end.getTime() - liveNow.getTime();
              windowLeft = runnerWindowStatus.isLate ? "Late" : ms > 0 ? fmtRemaining(ms) : "—";
            } else if (isBackfill) windowLeft = "Late";
            return (
              <View style={{ paddingTop: Math.max(insets.top, 16) + 4, paddingHorizontal: 20, paddingBottom: 6, backgroundColor: OC.bg }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                  <Pressable onPress={requestLeaveRunner} style={rv.round} accessibilityLabel="Leave checklist" hitSlop={6}>
                    <ChevronLeft size={22} color={OC.text} />
                  </Pressable>
                </View>
                <Text style={rv.eyebrow} numberOfLines={1}>
                  {[`${sectionKeys.length} section${sectionKeys.length === 1 ? "" : "s"}`, `${totalItems} steps`].join(" · ")}
                </Text>
                <Text style={rv.title} numberOfLines={2}>{activeTemplate.title}</Text>
                <View style={rv.chips}>
                  <View style={rv.chip}>
                    <Calendar size={14} color={OC.textMuted} />
                    <Text style={rv.chipText}>{new Date(`${runDate}T12:00:00+05:30`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</Text>
                  </View>
                  {windowLabel ? (
                    <View style={rv.chip}>
                      <Clock size={14} color={OC.textMuted} />
                      <Text style={rv.chipText}>{windowLabel}</Text>
                    </View>
                  ) : null}
                  {freq ? (
                    <View style={rv.chip}>
                      <Text style={rv.chipText}>{freq}</Text>
                    </View>
                  ) : null}
                  {isBackfill ? (
                    <View style={[rv.chip, { backgroundColor: "#FEF6E4", borderColor: "#FDE7B0" }]}>
                      <Text style={[rv.chipText, { color: OC.warningText }]}>Late entry</Text>
                    </View>
                  ) : null}
                </View>
                <View style={rv.card}>
                  <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" }}>
                    <Text style={rv.cardLabel}>Completion</Text>
                    <Text style={rv.cardRight}>{Math.round(progress * 100)}% · {runnerCheckedCount}/{totalItems}</Text>
                  </View>
                  <View style={rv.track}>
                    <AnimatedBar value={progress * 100} color={OC.primary} track="transparent" height={8} />
                  </View>
                  <View style={{ flexDirection: "row", marginTop: 12 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={rv.statNum}>{photosTaken}</Text>
                      <Text style={rv.statLabel}>Photos</Text>
                    </View>
                    <View style={[{ flex: 1 }, rv.divider]}>
                      <Text style={rv.statNum}>{runnerCheckedCount} of {totalItems}</Text>
                      <Text style={rv.statLabel}>Steps</Text>
                    </View>
                    <View style={[{ flex: 1 }, rv.divider]}>
                      <Text style={[rv.statNum, windowLeft === "Late" && { color: OC.warningText }]}>{windowLeft}</Text>
                      <Text style={rv.statLabel}>Window left</Text>
                    </View>
                  </View>
                </View>
              </View>
            );
          })()}

          {/* Status Banner (web SOPChecklistRunner BANNERS) */}
          {runnerWindowStatus.isUpcoming && activeCompletion?.status !== "completed" ? (
            <View style={[runnerStyles.bannerAmber, { backgroundColor: "#EFF6FF" }]}>
              <Clock size={12} color="#2563EB" />
              <View style={{ flex: 1 }}>
                <Text style={[runnerStyles.bannerAmberText, { color: "#1D4ED8" }]}>CHECKLIST NOT STARTED</Text>
                <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: "#2563EB" }}>Please wait for the start time.</Text>
              </View>
            </View>
          ) : runnerWindowStatus.isLate && activeCompletion?.status !== "completed" ? (
            <View style={runnerStyles.bannerRed}>
              <Clock size={12} color="#B91C1C" />
              <View style={{ flex: 1 }}>
                <Text style={runnerStyles.bannerRedText}>LATE ENTRY MODE</Text>
                <Text style={{ fontSize: 11, fontFamily: 'Urbanist-Medium', color: "#DC2626" }}>The time for this checklist has passed.</Text>
              </View>
            </View>
          ) : null}
          {activeCompletion?.status === "completed" && (
            <View
              style={[
                runnerStyles.bannerGreen,
                {
                  backgroundColor: (activeCompletion as any).is_late
                    ? "#FEF3C7"
                    : "#D1FAE5",
                },
              ]}
            >
              <CheckCircle2
                size={12}
                color={
                  (activeCompletion as any).is_late ? "#D97706" : "#059669"
                }
              />
              <Text
                style={[
                  runnerStyles.bannerGreenText,
                  {
                    color: (activeCompletion as any).is_late
                      ? "#B45309"
                      : "#065F46",
                  },
                ]}
              >
                {(activeCompletion as any).is_late
                  ? "Completed Late"
                  : "Checklist Completed"}
              </Text>
            </View>
          )}

              </View>
            }
            style={{ flex: 1 }}
            data={sectionKeys}
            keyExtractor={(s) => s}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 16,
              paddingBottom: 120,
            }}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            estimatedItemSize={180}
            ListFooterComponent={
              <View style={{ marginTop: 16, marginBottom: 32, gap: 12 }}>
                <TouchableOpacity
                  style={{
                    backgroundColor: OC.navy,
                    borderRadius: 18,
                    minHeight: 54,
                    opacity: runnerIsReadOnly || runnerCheckedCount === 0 ? 0.5 : 1,
                    flexDirection: "row",
                    justifyContent: "center",
                    alignItems: "center",
                    paddingVertical: 14,
                  }}
                  onPress={handleCompleteChecklist}
                  disabled={runnerIsReadOnly || runnerCheckedCount === 0 || isSaving}
                >
                  {isSaving ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Text style={{ fontSize: 15, fontFamily: OF.display, color: "#FFFFFF", marginRight: 8 }}>
                        {runnerIsReadOnly ? "Read only" : activeCompletion?.status === "completed" ? "Update checklist" : `Submit checklist · ${runnerCheckedCount}/${totalItems}`}
                      </Text>
                      {!runnerIsReadOnly && <ChevronRight size={14} color="#FFFFFF" strokeWidth={3} />}
                    </>
                  )}
                </TouchableOpacity>
                
                {!runnerIsReadOnly && (
                  <TouchableOpacity
                    style={{
                      backgroundColor: "#F1F5F9",
                      borderRadius: 18,
                      minHeight: 50,
                      borderWidth: 0,
                      borderColor: colors.border,
                      flexDirection: "row",
                      justifyContent: "center",
                      alignItems: "center",
                      paddingVertical: 14,
                    }}
                    onPress={() => setView(homeView)}
                  >
                    <Text style={{ fontSize: 14, fontFamily: OF.display, color: OC.text }}>
                      Save for later
                    </Text>
                  </TouchableOpacity>
                )}
              </View>
            }
            renderItem={({ item: section }) => (
              <View style={{ marginBottom: 16 }}>
                {(() => {
                  const its = sections[section];
                  const doneN = its.filter((it) => {
                    const st = itemStates[it.id];
                    if (it.type === "text" || it.type === "number") return !!st?.value?.trim();
                    if (it.type === "yes_no") return !!st?.value;
                    return !!st?.checked;
                  }).length;
                  const all = doneN === its.length;
                  return (
                    <View style={rv.section}>
                      <View style={[rv.secDot, all ? rv.secDotDone : doneN > 0 ? rv.secDotCur : null]}>
                        {all ? <Check size={14} color="#fff" strokeWidth={3} /> : null}
                      </View>
                      <Text style={rv.secTitle} numberOfLines={1}>{section}</Text>
                      <Text style={rv.secCount}>{doneN}/{its.length}</Text>
                    </View>
                  );
                })()}
                {sections[section].map((checkItem, index) => {
                  const state = itemStates[checkItem.id] || { checked: false };
                  const itemType = checkItem.type as ItemType;
                  const isOptional = checkItem.is_optional;

                  return (
                    <View
                      key={checkItem.id}
                      style={{
                        backgroundColor: "#FFFFFF",
                        borderRadius: 22,
                        padding: 16,
                        marginBottom: 10,
                        borderWidth: 1,
                        borderColor: OC.hairline,
                      }}
                    >
                      {/* Item row */}
                      <TouchableOpacity
                        style={{ flexDirection: 'row', alignItems: 'flex-start' }}
                        onPress={() =>
                          itemType === "checkbox" && !(checkItem.parameters?.length)
                            ? toggleItem(checkItem)
                            : null
                        }
                        disabled={runnerIsReadOnly}
                        activeOpacity={0.7}
                      >
                        {itemType === "checkbox" ? (
                          <View
                            style={{
                              width: 24,
                              height: 24,
                              borderRadius: 12,
                              borderWidth: state.checked ? 0 : 1,
                              borderColor: colors.border,
                              justifyContent: 'center',
                              alignItems: 'center',
                              marginTop: 2,
                            }}
                          >
                            {state.checked ? (
                              <CheckCircle2 size={24} color={colors.success} strokeWidth={2.5} />
                            ) : (
                              <Circle size={24} color={colors.border} strokeWidth={1.5} />
                            )}
                          </View>
                        ) : (
                          <View
                            style={{
                              width: 24,
                              height: 24,
                              borderRadius: 12,
                              borderWidth: 1,
                              borderColor: colors.border,
                              justifyContent: 'center',
                              alignItems: 'center',
                              marginTop: 2,
                            }}
                          >
                            <Text
                              style={{
                                fontSize: 10,
                                fontFamily: 'Urbanist-Bold',
                                color: colors.textTertiary,
                              }}
                            >
                              {index + 1}
                            </Text>
                          </View>
                        )}
                        <View style={{ marginLeft: 12, flex: 1 }}>
                          <Text
                            style={{
                              fontSize: 16,
                              fontFamily: 'Urbanist-Bold',
                              color: state.checked ? colors.textSecondary : colors.text,
                              lineHeight: 22,
                              marginTop: 2,
                            }}
                          >
                            {checkItem.title}
                            {isOptional && (
                              <Text style={{ color: colors.textTertiary, fontSize: 12, fontFamily: 'Urbanist-Medium' }}>
                                {" "}
                                (Optional)
                              </Text>
                            )}
                          </Text>
                        </View>
                      </TouchableOpacity>

                      {/* Step checkpoints (web SOPChecklistRunner "Step Checkpoints") */}
                      {(checkItem.parameters?.length ?? 0) > 0 && (
                        <View style={{ marginTop: 12, gap: 8 }}>
                          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: "#64748B", textTransform: "uppercase", letterSpacing: 1 }}>
                            Step Checkpoints ({checkItem.parameters!.length})
                          </Text>
                          {checkItem.parameters!.map((param) => {
                            const paramVal = state.params?.[param.id]?.value;
                            const type = param.type || "yes_no";
                            return (
                              <View key={param.id} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10, padding: 10, borderRadius: 10, backgroundColor: colors.surface }}>
                                <Text style={{ flex: 1, fontSize: 14, fontFamily: 'Urbanist-SemiBold', color: colors.text }}>{param.name}</Text>
                                {type === "yes_no" ? (
                                  <View style={{ flexDirection: "row", gap: 6 }}>
                                    {["yes", "no"].map((opt) => (
                                      <TouchableOpacity
                                        key={opt}
                                        disabled={runnerIsReadOnly}
                                        onPress={() => handleParameter(checkItem, param.id, opt)}
                                        style={{
                                          paddingHorizontal: 18,
                                          paddingVertical: 9,
                                          borderRadius: 14,
                                          borderWidth: 0,
                                          backgroundColor: paramVal === opt ? OC.navy : "#EEF2F4",
                                        }}
                                      >
                                        <Text style={{ fontSize: 14, fontFamily: OF.display, color: paramVal === opt ? "#FFFFFF" : OC.text }}>
                                          {opt === "yes" ? "Yes" : "No"}
                                        </Text>
                                      </TouchableOpacity>
                                    ))}
                                  </View>
                                ) : type === "checkbox" ? (
                                  <TouchableOpacity disabled={runnerIsReadOnly} onPress={() => handleParameter(checkItem, param.id, !paramVal)}>
                                    {paramVal ? (
                                      <CheckCircle2 size={24} color={colors.success} strokeWidth={2.5} />
                                    ) : (
                                      <Circle size={24} color={colors.border} strokeWidth={1.5} />
                                    )}
                                  </TouchableOpacity>
                                ) : (
                                  <TextInput
                                    editable={!runnerIsReadOnly}
                                    value={paramVal != null ? String(paramVal) : ""}
                                    keyboardType={type === "number" ? "decimal-pad" : "default"}
                                    placeholder={type === "number" ? "Value" : "Note"}
                                    placeholderTextColor={colors.textTertiary}
                                    onChangeText={(t) => handleParameter(checkItem, param.id, t, false)}
                                    onEndEditing={(e) => handleParameter(checkItem, param.id, e.nativeEvent.text)}
                                    style={{ minWidth: 90, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, borderWidth: 1, borderColor: colors.border, color: colors.text, textAlign: "right" }}
                                  />
                                )}
                              </View>
                            );
                          })}
                        </View>
                      )}

                      {/* Subtitles: MEDIA DOCUMENTATION etc */}
                      <View style={{ marginTop: 12 }}>
                        <Text
                          style={{
                            fontSize: 10,
                            fontFamily: 'Urbanist-Bold',
                            color: "#64748B",
                            textTransform: "uppercase",
                            letterSpacing: 1,
                          }}
                        >
                          MEDIA DOCUMENTATION
                        </Text>
                        {checkItem.description ? (
                          <Text style={{ fontSize: 13, color: colors.textTertiary, marginTop: 4, fontFamily: 'Urbanist-Medium' }}>
                            {checkItem.description}
                          </Text>
                        ) : null}
                      </View>

                      {/* Value input */}
                      {(itemType === "text" || itemType === "number") && (
                        <View style={{ marginTop: 12 }}>
                          <TextInput
                            style={{
                              backgroundColor: colors.surface,
                              borderColor: colors.border,
                              borderWidth: 1,
                              borderRadius: 8,
                              paddingHorizontal: 12,
                              paddingVertical: 10,
                              color: colors.text,
                              fontFamily: 'Urbanist-Medium',
                              fontSize: 14,
                            }}
                            placeholder={
                              itemType === "number"
                                ? "Enter number..."
                                : "Enter observation..."
                            }
                            placeholderTextColor={colors.textTertiary}
                            keyboardType={
                              itemType === "number" ? "numeric" : "default"
                            }
                            value={state.value || ""}
                            onChangeText={(v) => handleItemValue(checkItem, v)}
                            editable={!runnerIsReadOnly}
                          />
                        </View>
                      )}

                      {/* Yes/No */}
                      {itemType === "yes_no" && (
                        <View style={{ marginTop: 12, flexDirection: 'row', gap: 12 }}>
                          {(["yes", "no"] as const).map((opt) => {
                            const isSelected = state.value === opt;
                            const optLabel = opt === "yes" ? "Yes" : "No";
                            return (
                              <TouchableOpacity
                                key={opt}
                                style={{
                                  flex: 1,
                                  paddingVertical: 13,
                                  alignItems: 'center',
                                  borderRadius: 16,
                                  borderWidth: 0,
                                  backgroundColor: isSelected ? OC.navy : "#F1F5F9",
                                }}
                                onPress={() => {
                                  if (runnerIsReadOnly) return;
                                  const newValue = opt;
                                  setItemStates((prev) => ({
                                    ...prev,
                                    [checkItem.id]: {
                                      ...prev[checkItem.id],
                                      value: newValue,
                                      checked: true,
                                    },
                                  }));
                                  const compItem =
                                    activeCompletion?.items?.find(
                                      (ci) => ci.checklist_item_id === checkItem.id,
                                    );
                                  if (compItem) {
                                    checklistService.updateCompletion(activeCompletion!.id, {
                                      item: {
                                        completionItemId: compItem.id,
                                        value: newValue,
                                        is_checked: true,
                                        checked_at: new Date().toISOString(),
                                        checked_by: user?.id,
                                      },
                                    }).catch(notifyStepSaveFailed);
                                  }
                                }}
                                disabled={runnerIsReadOnly}
                              >
                                <Text
                                  style={{
                                    fontSize: 12,
                                    fontFamily: 'Urbanist-Bold',
                                    color: isSelected
                                      ? opt === "yes"
                                        ? colors.success
                                        : colors.error
                                      : colors.textSecondary,
                                  }}
                                >
                                  {optLabel.toUpperCase()}
                                </Text>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                      )}

                      {/* Comment */}
                      {checkItem.requires_comment && (
                        <View style={{ marginTop: 12 }}>
                          <TextInput
                            style={{
                              backgroundColor: colors.surface,
                              borderColor: colors.border,
                              borderWidth: 1,
                              borderRadius: 8,
                              paddingHorizontal: 12,
                              paddingVertical: 10,
                              color: colors.text,
                              fontFamily: 'Urbanist-Medium',
                              fontSize: 14,
                              minHeight: 60,
                            }}
                            placeholder="Add observation..."
                            placeholderTextColor={colors.textTertiary}
                            value={state.comment || ""}
                            onChangeText={(v) => handleItemComment(checkItem, v)}
                            editable={!runnerIsReadOnly}
                            multiline
                          />
                        </View>
                      )}

                      {/* Clean standard targets (web runner "Benchmark Clean Standards Targets Guide") */}
                      {(() => {
                        const refPhotos = getRefPhotos(checkItem);
                        if (refPhotos.length === 0) return null;
                        const captured = (state.photos || []).length;
                        return (
                          <View style={{ marginTop: 12, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, gap: 8 }}>
                            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
                              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.text, textTransform: "uppercase", letterSpacing: 0.5 }}>
                                Clean Standard Targets ({Math.min(captured, refPhotos.length)}/{refPhotos.length})
                              </Text>
                              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: captured >= refPhotos.length ? colors.success : colors.textTertiary }}>
                                {captured >= refPhotos.length ? "✓ All areas covered" : `${refPhotos.length - captured} more needed`}
                              </Text>
                            </View>
                            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                              {refPhotos.map((ref, rIdx) => {
                                const done = rIdx < captured;
                                return (
                                  <TouchableOpacity
                                    key={ref.id || rIdx}
                                    activeOpacity={0.85}
                                    onPress={() => ref.url && setMediaViewer({ uri: ref.url, type: "photo", title: ref.label || "Reference Benchmark" })}
                                    style={{ width: 96, borderRadius: 10, overflow: "hidden", borderWidth: 1, borderColor: done ? colors.success : colors.border, backgroundColor: colors.card }}
                                  >
                                    <ExpoImage source={{ uri: resolveStorageUrl(ref.url) }} style={{ width: "100%", height: 64 }} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                                    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, paddingHorizontal: 6, paddingVertical: 4 }}>
                                      <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: done ? colors.success : colors.textTertiary }} />
                                      <Text style={{ flex: 1, fontSize: 10, fontFamily: 'Urbanist-Bold', color: done ? colors.success : colors.textSecondary }} numberOfLines={1}>
                                        {ref.label || `Area #${rIdx + 1}`}
                                      </Text>
                                    </View>
                                  </TouchableOpacity>
                                );
                              })}
                            </ScrollView>
                          </View>
                        );
                      })()}

                      {/* Media Thumbnails and Actions */}
                      <View style={{ marginTop: 16 }}>
                        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: (state.photos?.length ?? 0) > 0 || state.video ? 10 : 0 }}>
                          {(state.photos || []).map((photo, pIdx) => (
                            <TouchableOpacity
                              key={photo.id || pIdx}
                              activeOpacity={0.9}
                              onPress={() => setMediaViewer({ uri: photo.url, type: "photo", timestamp: photo.captured_at, title: checkItem.title })}
                              style={{ width: 100, height: 75, borderRadius: 12, overflow: "hidden", backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}
                            >
                              <ExpoImage source={{ uri: resolveStorageUrl(photo.url) }} style={{ width: "100%", height: "100%" }} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                              <View style={{ position: "absolute", bottom: 4, left: 4, paddingHorizontal: 4, paddingVertical: 2, backgroundColor: "rgba(0,0,0,0.6)", borderRadius: 4 }}>
                                <Text style={{ color: "white", fontFamily: 'Urbanist-Bold', fontSize: 10 }}>
                                  {(state.photos?.length ?? 0) > 1 ? `PHOTO ${pIdx + 1}` : "PHOTO"}
                                </Text>
                              </View>
                              <TouchableOpacity
                                onPress={() => handleRemoveMedia(checkItem, "photo", pIdx)}
                                hitSlop={12}
                                accessibilityLabel="Remove photo"
                                style={{ position: "absolute", top: 4, right: 4, width: 20, height: 20, borderRadius: 10, backgroundColor: "rgba(239, 68, 68, 0.9)", justifyContent: "center", alignItems: "center" }}
                              >
                                <X size={12} color="white" />
                              </TouchableOpacity>
                            </TouchableOpacity>
                          ))}
                          {state.video && (
                            <View style={{ width: 100, height: 75, borderRadius: 12, overflow: "hidden", backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, justifyContent: "center", alignItems: "center" }}>
                              <Play size={20} color="white" fill="rgba(255,255,255,0.4)" />
                              <View style={{ position: "absolute", bottom: 4, left: 4, paddingHorizontal: 4, paddingVertical: 2, backgroundColor: colors.primaryFill, borderRadius: 4 }}>
                                <Text style={{ color: "white", fontFamily: 'Urbanist-Bold', fontSize: 10 }}>VIDEO</Text>
                              </View>
                              <View style={{ position: "absolute", bottom: 4, right: 4, paddingHorizontal: 4, paddingVertical: 2, backgroundColor: "rgba(0,0,0,0.6)", borderRadius: 4 }}>
                                <Text style={{ color: "white", fontFamily: 'Urbanist-SemiBold', fontSize: 10 }}>Just now</Text>
                              </View>
                              <TouchableOpacity
                                onPress={() => handleRemoveMedia(checkItem, "video")}
                                hitSlop={12}
                                accessibilityLabel="Remove video"
                                style={{ position: "absolute", top: 4, right: 4, width: 20, height: 20, borderRadius: 10, backgroundColor: "rgba(239, 68, 68, 0.9)", justifyContent: "center", alignItems: "center" }}
                              >
                                <X size={12} color="white" />
                              </TouchableOpacity>
                            </View>
                          )}
                        </View>

                        {/* Media Action Buttons */}
                        <View style={{ flexDirection: "row", justifyContent: "space-between", gap: 8 }}>
                          <TouchableOpacity
                            onPress={() => !runnerIsReadOnly && handlePhotoCapture(checkItem)}
                            disabled={runnerIsReadOnly || state.photoUploading}
                            style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 14, backgroundColor: 'transparent', borderRadius: 12, borderWidth: 1, borderColor: colors.border }}
                          >
                            {state.photoUploading ? <ActivityIndicator size="small" color={colors.textTertiary} /> : <Camera size={18} color={colors.textTertiary} />}
                            <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: "uppercase", letterSpacing: 1, marginTop: 8 }}>
                              {state.photoUploading ? "UPLOADING..." : (state.photos?.length ?? 0) > 0 ? "+ ADD PHOTO" : "CAPTURE"}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => !runnerIsReadOnly && handleGallerySelect(checkItem)}
                            disabled={runnerIsReadOnly || state.photoUploading || state.videoUploading}
                            style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 14, backgroundColor: 'transparent', borderRadius: 12, borderWidth: 1, borderColor: colors.border }}
                          >
                            {(state.photoUploading || state.videoUploading) ? <ActivityIndicator size="small" color={colors.textTertiary} /> : <Paperclip size={18} color={colors.textTertiary} />}
                            <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: "uppercase", letterSpacing: 1, marginTop: 8 }}>
                              {(state.photoUploading || state.videoUploading) ? "UPLOADING..." : "GALLERY"}
                            </Text>
                          </TouchableOpacity>
                          <TouchableOpacity
                            onPress={() => !runnerIsReadOnly && handleVideoCapture(checkItem)}
                            disabled={runnerIsReadOnly || state.videoUploading}
                            style={{ flex: 1, alignItems: "center", justifyContent: "center", paddingVertical: 14, backgroundColor: 'transparent', borderRadius: 12, borderWidth: 1, borderColor: colors.border }}
                          >
                            {state.videoUploading ? <ActivityIndicator size="small" color={colors.textTertiary} /> : <Film size={18} color={colors.textTertiary} />}
                            <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textTertiary, textTransform: "uppercase", letterSpacing: 1, marginTop: 8 }}>
                              {state.videoUploading ? "UPLOADING..." : "15S VIDEO"}
                            </Text>
                          </TouchableOpacity>
                        </View>
                      </View>

                      {/* AI Cleanliness & Timestamp Audit Card (web SOPChecklistRunner) */}
                      {(() => {
                        const aiItem = activeCompletion?.items?.find((ci) => ci.checklist_item_id === checkItem.id);
                        if (!aiItem || (state.photos?.length ?? 0) === 0) return null;
                        const scoring = !!aiScoring[aiItem.id];
                        const hasScore = typeof aiItem.ai_cleanliness_score === "number";
                        if (!scoring && !hasScore) return null;
                        return (
                          <View style={{ marginTop: 12 }}>
                            <AIScoreCard
                              variant="runner"
                              isScoring={scoring}
                              score={aiItem.ai_cleanliness_score}
                              reason={aiItem.ai_cleanliness_reason}
                              parameterScores={aiItem.ai_parameter_scores}
                              referenceUsed={aiItem.ai_reference_used}
                              threshold={aiThreshold}
                              onRetake={runnerIsReadOnly ? undefined : () => handlePhotoCapture(checkItem)}
                            />
                          </View>
                        );
                      })()}
                    </View>
                  );
                })}
              </View>
            )}
          />
        </KeyboardAvoidingView>
        {/* Figma 08-13: what still blocks submit, jump to the first one */}
        <OpsSheet visible={!!missingItems} onClose={() => setMissingItems(null)} title="Mandatory items missing">
          <Text style={rv.sheetSub}>Finish these before you submit.</Text>
          <View style={{ marginTop: 8 }}>
            {(missingItems ?? []).map((it: any) => (
              <Pressable
                key={it.id}
                onPress={() => {
                  const idx = sectionKeys.indexOf(it.section_title || "General");
                  setMissingItems(null);
                  if (idx >= 0) setTimeout(() => runnerListRef.current?.scrollToIndex({ index: idx, animated: true }), 250);
                }}
                style={({ pressed }) => [rv.missRow, pressed && { backgroundColor: OC.bg }]}
              >
                <View style={rv.missDot} />
                <View style={{ flex: 1 }}>
                  <Text style={rv.missTitle} numberOfLines={2}>{it.title}</Text>
                  <Text style={rv.missSub}>
                    {[it.section_title || "General", ({ yes_no: "Yes / No", number: "Number", text: "Text", checkbox: "Check" } as any)[it.type] ?? ""].filter(Boolean).join(" · ")}
                  </Text>
                </View>
                <ChevronRight size={16} color={OC.textSoft} />
              </Pressable>
            ))}
          </View>
          <Text style={[rv.sheetSub, { marginTop: 10 }]}>Optional steps do not block submit.</Text>
          <Pressable
            onPress={() => {
              const first = (missingItems ?? [])[0];
              const idx = first ? sectionKeys.indexOf(first.section_title || "General") : -1;
              setMissingItems(null);
              if (idx >= 0) setTimeout(() => runnerListRef.current?.scrollToIndex({ index: idx, animated: true }), 250);
            }}
            style={rv.sheetBtn}
          >
            <Text style={rv.sheetBtnText}>Go to first missing step</Text>
          </Pressable>
        </OpsSheet>

        <MediaViewerModal
          visible={!!mediaViewer}
          uri={mediaViewer?.uri || null}
          type={mediaViewer?.type || 'photo'}
          timestamp={mediaViewer?.timestamp}
          title={mediaViewer?.title}
          onClose={() => setMediaViewer(null)}
        />
      </Animated.View>
    );
  }

  // ── History Detail View ──
  if (view === "detail" && historyCompletion) {
    const template = templates.find(
      (t) => t.id === historyCompletion.template_id,
    );
    const completedAuditItems = (template?.items || []).filter((it) => {
      const ci = historyCompletion.items?.find(
        (c) => c.checklist_item_id === it.id,
      );
      if (!ci) return false;
      if (it.type === "text" || it.type === "number")
        return !!ci.value?.trim();
      if (it.type === "yes_no") return !!ci.value;
      return !!ci.is_checked;
    });
    const auditScore = Math.round(
      (completedAuditItems.length /
        Math.max(template?.items?.length || 1, 1)) *
        100,
    );
    return (
      <Animated.View entering={FadeIn.duration(200)} style={[styles.container, { backgroundColor: OC.bg }]}>
        <FlashList
          ref={detailListRef}
          style={{ flex: 1 }}
          data={(template?.items || []) as any[]}
          keyExtractor={(item) => (item as any).id}
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 16,
            paddingBottom: 200,
          }}
          estimatedItemSize={180}
          ListHeaderComponent={(() => {
            const items = historyCompletion.items || [];
            const approvedCount = items.filter((i) => i.step_approval_status === "approved").length;
            const st = historyCompletion.approval_status;
            const photoItems = items.filter((it) => normalizeItemPhotos(it).length > 0);
            const evaluated = photoItems.filter((it) => typeof it.ai_cleanliness_score === "number");
            const avg = evaluated.length ? Math.round(evaluated.reduce((a, it) => a + Number(it.ai_cleanliness_score || 0), 0) / evaluated.length) : null;
            const evaluating = photoItems.some((it) => aiScoring[it.id]);
            const showAi = aiEnabled && photoItems.length > 0;
            const ringVal = showAi ? avg : auditScore;
            const R = 34;
            const C = 2 * Math.PI * R;
            const who = (historyCompletion as any).user?.full_name || (historyCompletion as any).completed_by_user?.full_name || null;
            const doneAt = historyCompletion.completed_at ? new Date(historyCompletion.completed_at) : null;
            const slotRange = getCompletionSlot(historyCompletion.completed_at || historyCompletion.created_at, template?.frequency, template?.start_time, historyCompletion.slot_time);
            const dateLabel = historyCompletion.completion_date
              ? new Date(`${historyCompletion.completion_date}T12:00:00+05:30`).toLocaleDateString("en-GB", { day: "numeric", month: "short" })
              : "";
            const isLate = !!(historyCompletion as any).is_late;
            const tone =
              st === "approved"
                ? { bg: "#E7F8F1", fg: OC.successText, title: "Checklist approved", icon: ShieldCheck }
                : st === "rejected"
                  ? { bg: "#FDECEC", fg: OC.errorText, title: "Needs rework", icon: XCircle }
                  : { bg: "#E6EEF0", fg: OC.primaryDark, title: "Checker review pending", icon: Users };
            const firstToReview = (template?.items || []).findIndex((it) => {
              const ci = items.find((c) => c.checklist_item_id === it.id);
              return ci && ci.step_approval_status !== "approved";
            });
            const canEditRun = isAdmin || historyCompletion.completed_by === user?.id;
            return (
              <View style={{ paddingHorizontal: 4, marginBottom: 8 }}>
                <View style={{ flexDirection: "row", justifyContent: "space-between", paddingTop: Math.max(insets.top, 16) - 8 }}>
                  <Pressable onPress={() => { setHistoryCompletion(null); setView(homeView); }} style={rv.round} accessibilityLabel="Back" hitSlop={6}>
                    <ChevronLeft size={22} color={OC.text} />
                  </Pressable>
                  {canEditRun ? (
                    <Pressable
                      onPress={() => handleEditCompletion(historyCompletion)}
                      style={[rv.round, { width: "auto", paddingHorizontal: 14, flexDirection: "row", gap: 6 }]}
                      accessibilityLabel={historyCompletion.status === "completed" ? "Edit checklist" : "Resume checklist"}
                    >
                      {historyCompletion.status === "completed" ? <Edit3 size={15} color={OC.text} /> : <Play size={15} color={OC.text} />}
                      <Text style={{ fontFamily: OF.display, fontSize: 13, color: OC.text }}>{historyCompletion.status === "completed" ? "Edit" : "Resume"}</Text>
                    </Pressable>
                  ) : null}
                </View>
                <Text style={rv.eyebrow} numberOfLines={1}>{["Completion", dateLabel, slotRange].filter(Boolean).join(" · ")}</Text>
                <Text style={rv.title} numberOfLines={2}>{template?.title || "Checklist"}</Text>
                <View style={[rv.chips, { marginTop: 8 }]}>
                  <View style={[rv.chip, { backgroundColor: historyCompletion.status === "completed" ? (isLate ? "#FEF6E4" : "#E7F8F1") : "#EAF1FE", borderColor: "transparent" }]}>
                    <Text style={[rv.chipText, { color: historyCompletion.status === "completed" ? (isLate ? OC.warningText : OC.successText) : "#1D4ED8" }]}>
                      {historyCompletion.status === "completed" ? (isLate ? "Completed late" : "Completed") : String(historyCompletion.status || "").replace(/_/g, " ")}
                    </Text>
                  </View>
                  {who ? (
                    <View style={rv.chip}>
                      <User size={13} color={OC.textMuted} />
                      <Text style={rv.chipText}>{who}{doneAt ? ` · ${doneAt.toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }).toLowerCase()}` : ""}</Text>
                    </View>
                  ) : null}
                </View>

                {/* AI vision inspection (or the audit score when AI is off) */}
                <View style={[rv.card, { flexDirection: "row", alignItems: "center" }]}>
                  <AnimatedRing size={84} stroke={9} value={ringVal ?? 0}>
                    {evaluating && ringVal == null ? <ActivityIndicator color={OC.primary} /> : <CountUpText style={{ fontFamily: OF.display, fontSize: 20, color: OC.text }} text={ringVal ?? "–"} />}
                    <Text style={{ fontFamily: OF.body, fontSize: 11, color: OC.textMuted }}>{showAi ? "AI score" : "Audit"}</Text>
                  </AnimatedRing>
                  <View style={{ flex: 1, marginLeft: 14 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                      <Text style={rv.cardLabel}>{showAi ? "AI vision inspection" : "Audit score"}</Text>
                      {showAi ? (
                        <View style={{ backgroundColor: "#E6EEF0", borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
                          <Text style={{ fontFamily: OF.display, fontSize: 11, color: OC.primaryDark }}>AI on</Text>
                        </View>
                      ) : null}
                    </View>
                    <Text style={{ fontFamily: OF.display, fontSize: 16, color: OC.text, marginTop: 4 }}>
                      {showAi ? `${evaluated.length}/${photoItems.length} photos inspected` : `${completedAuditItems.length}/${template?.items?.length || 0} steps done`}
                    </Text>
                    <Text style={{ fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 2 }}>
                      {showAi
                        ? `Avg cleanliness ${avg ?? "–"}/100 · Audit ${auditScore}%${evaluating ? " · checking…" : ""}`
                        : `${auditScore}% of steps complete`}
                    </Text>
                  </View>
                </View>

                {/* Checker review */}
                <Pressable
                  onPress={() => {
                    if (firstToReview >= 0) detailListRef.current?.scrollToIndex({ index: firstToReview, animated: true });
                  }}
                  disabled={firstToReview < 0}
                  style={({ pressed }) => [rv.reviewCard, { backgroundColor: tone.bg }, pressed && { opacity: 0.85 }]}
                  accessibilityRole="button"
                >
                  <View style={[rv.reviewIcon]}>
                    <tone.icon size={18} color={tone.fg} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[rv.reviewTitle, { color: tone.fg }]}>{tone.title}</Text>
                    <Text style={rv.reviewSub}>{approvedCount} of {items.length} steps approved</Text>
                  </View>
                  {firstToReview >= 0 ? (
                    <Text style={[rv.reviewAction, { color: tone.fg }]}>Review ›</Text>
                  ) : null}
                </Pressable>

                <Text style={[rv.eyebrow, { marginTop: 22, marginBottom: 4 }]}>Audit breakdown</Text>
              </View>
            );
          })()}
          renderItem={({ item }) => {
            const compItem = historyCompletion.items?.find(
              (ci) => ci.checklist_item_id === item.id,
            );
            const itemCompleted = (() => {
              if (!compItem) return false;
              if (item.type === "text" || item.type === "number")
                return !!compItem.value?.trim();
              if (item.type === "yes_no") return !!compItem.value;
              return !!compItem.is_checked;
            })();
            const itemTimestamp = compItem?.checked_at || (historyCompletion as any).completed_at || (historyCompletion as any).created_at;
            return (
              <View
                style={[
                  runnerStyles.itemCard,
                  {
                    backgroundColor: "#FFFFFF",
                    borderColor: OC.hairline,
                    marginBottom: 12,
                    borderRadius: 24,
                  },
                ]}
              >
                <View style={{ padding: 16 }}>
                  {/* Top row with Check and Title */}
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                    <View style={{ flexDirection: 'row', flex: 1, paddingRight: 12 }}>
                      <View
                        style={{
                          width: 24,
                          height: 24,
                          borderRadius: 12,
                          borderWidth: itemCompleted ? 2 : 1,
                          borderColor: itemCompleted ? colors.success : colors.border,
                          justifyContent: 'center',
                          alignItems: 'center',
                          marginTop: 2,
                        }}
                      >
                        {itemCompleted ? (
                          <CheckCircle2 size={16} color={colors.success} strokeWidth={3} />
                        ) : (
                          <Circle size={14} color={colors.textTertiary} />
                        )}
                      </View>
                      <View style={{ marginLeft: 12, flex: 1 }}>
                        <Text style={{ color: colors.text, fontSize: 16, fontFamily: 'Poppins-SemiBold', lineHeight: 22 }}>
                          {item.title}
                        </Text>
                        
                        {(item.type === "text" || item.type === "number" || item.type === "yes_no") && compItem?.value && (
                          <Text style={{ color: colors.textSecondary, fontSize: 13, marginTop: 2, fontFamily: 'Urbanist-Medium' }}>
                            {compItem.value}
                          </Text>
                        )}
                        {compItem?.comment && (
                          <Text style={{ color: colors.textSecondary, fontSize: 13, marginTop: 2, fontFamily: 'Urbanist-Medium' }}>
                            {compItem.comment}
                          </Text>
                        )}
                        
                        {/* User info inline */}
                        {(compItem?.checked_by_user || compItem?.checked_at) && (
                          <View style={{ flexDirection: "row", alignItems: "center", marginTop: 8, gap: 12, flexWrap: "wrap" }}>
                            {compItem?.checked_by_user && (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                                <User size={10} color={colors.textSecondary} />
                                <Text style={{ fontSize: 10, color: colors.textSecondary, fontFamily: 'Urbanist-Bold', textTransform: "uppercase" }}>
                                  {Array.isArray(compItem.checked_by_user) ? compItem.checked_by_user[0]?.full_name : compItem.checked_by_user?.full_name}
                                </Text>
                              </View>
                            )}
                            {itemTimestamp && (
                              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                                <Clock size={10} color={colors.textSecondary} />
                                <Text style={{ fontSize: 10, color: colors.textSecondary, fontFamily: 'Urbanist-Bold', textTransform: "uppercase" }}>
                                  {new Date(itemTimestamp).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                                </Text>
                              </View>
                            )}
                          </View>
                        )}
                      </View>
                    </View>

                    {!item.is_optional && (
                      <View style={{ backgroundColor: "#FEE2E2", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 12 }}>
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: "#EF4444" }}>REQUIRED</Text>
                      </View>
                    )}
                  </View>

                  {/* Photo Proof */}
                  {normalizeItemPhotos(compItem).map((photo, pIdx, allPhotos) => (
                    <View key={photo.id || pIdx} style={{ marginTop: 16, marginLeft: 36 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                        <Eye size={12} color={colors.textSecondary} />
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, letterSpacing: 0.5 }}>
                          {allPhotos.length > 1 ? `VISUAL PROOF ${pIdx + 1}/${allPhotos.length}` : "VISUAL PROOF"}
                        </Text>
                      </View>

                      <TouchableOpacity
                        activeOpacity={0.92}
                        onPress={() => setMediaViewer({ uri: photo.url, type: 'photo', timestamp: photo.captured_at || itemTimestamp, title: 'Photo Proof' })}
                      >
                        <View style={{ borderRadius: 12, overflow: 'hidden', height: 180 }}>
                          <ExpoImage source={{ uri: resolveStorageUrl(photo.url) }} style={{ width: "100%", height: "100%" }} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                          <View style={{ position: "absolute", bottom: 8, left: 8, backgroundColor: "rgba(0,0,0,0.6)", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Camera size={10} color="#FFF" />
                            <Text style={{ color: "#FFF", fontSize: 10, fontFamily: 'Urbanist-Bold' }}>Photo</Text>
                          </View>
                          {(photo.captured_at || itemTimestamp) && (
                            <View style={{ position: "absolute", bottom: 8, right: 8, backgroundColor: "rgba(0,0,0,0.6)", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }}>
                              <Text style={{ color: "#FFF", fontSize: 10, fontFamily: 'Urbanist-Medium' }}>
                                {new Date(photo.captured_at || itemTimestamp).toLocaleString("en-US", { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
                              </Text>
                            </View>
                          )}
                          <View style={{ position: "absolute", top: 8, right: 8, flexDirection: 'row', gap: 6 }}>
                            <TouchableOpacity
                              onPress={() => setMediaViewer({ uri: photo.url, type: 'photo' })}
                              style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: 'center', alignItems: 'center' }}
                              activeOpacity={0.7}
                            >
                              <Maximize2 size={14} color="#FFF" />
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => handleDownloadMedia(photo.url, 'photo')}
                              style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: 'center', alignItems: 'center' }}
                              activeOpacity={0.7}
                            >
                              <Download size={14} color="#FFF" />
                            </TouchableOpacity>
                          </View>
                        </View>
                      </TouchableOpacity>
                    </View>
                  ))}

                  {/* Clean standard vs uploaded photo per reference angle, with the photo switcher
                      (web SOPCompletionDetail "Photo Comparison", 7708bdb2 + 87d4355d) */}
                  {compItem && normalizeItemPhotos(compItem).length > 0 && getRefPhotos(item as any).length > 0 && (
                    <View style={{ marginTop: 12, marginLeft: 36 }}>
                      <BenchmarkComparison
                        benchmarks={getRefPhotos(item as any)}
                        photos={normalizeItemPhotos(compItem)}
                        matches={compItem.ai_photo_matches}
                        itemScore={compItem.ai_cleanliness_score}
                        checkedAt={compItem.checked_at}
                        onPreview={(url) => setMediaViewer({ uri: url, type: "photo", title: item.title })}
                      />
                    </View>
                  )}

                  {/* AI Cleanliness Score & Parameter Evaluation (web SOPCompletionDetail) */}
                  {compItem && normalizeItemPhotos(compItem).length > 0 &&
                    (aiEnabled || typeof compItem.ai_cleanliness_score === "number") && (
                    <View style={{ marginTop: 12, marginLeft: 36 }}>
                      <AIScoreCard
                        variant="detail"
                        isScoring={!!aiScoring[compItem.id]}
                        score={compItem.ai_cleanliness_score}
                        reason={compItem.ai_cleanliness_reason}
                        parameterScores={compItem.ai_parameter_scores}
                        referenceUsed={compItem.ai_reference_used}
                        onEvaluateNow={aiEnabled ? () => runAIScoring(historyCompletion.id, compItem.id) : undefined}
                        breakdown={
                          <AIParameterReview
                            item={compItem}
                            completionId={historyCompletion.id}
                            stepTitle={item.title}
                            canReview={detailCanReview && historyCompletion.status === "completed"}
                            onPreviewImage={(url) => setMediaViewer({ uri: url, type: "photo", title: item.title })}
                            onUpdated={(itemId, parameters, needsReview) =>
                              patchHistoryItem(itemId, { ai_parameter_scores: parameters, ai_needs_review: needsReview })
                            }
                          />
                        }
                      />
                    </View>
                  )}

                  {/* Video Proof */}
                  {compItem?.video_url && (
                    <View style={{ marginTop: 16, marginLeft: 36 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                        <Eye size={12} color={colors.textSecondary} />
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, letterSpacing: 0.5 }}>VIDEO PROOF</Text>
                      </View>

                      <TouchableOpacity
                        activeOpacity={0.92}
                        onPress={() => compItem.video_url && setMediaViewer({ uri: compItem.video_url, type: 'video', timestamp: itemTimestamp, title: 'Video Proof' })}
                      >
                        <View style={{ borderRadius: 12, overflow: 'hidden', height: 180, backgroundColor: colors.surface, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: colors.border }}>
                          <ExpoAV.Video
                            source={{ uri: resolveStorageUrl(compItem.video_url) }}
                            style={{ position: "absolute", width: "100%", height: "100%" }}
                            resizeMode={ExpoAV.ResizeMode.COVER}
                            shouldPlay={false}
                            isLooping={false}
                            useNativeControls={false}
                          />
                          <View style={{ width: 54, height: 54, borderRadius: 27, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: 'center', alignItems: 'center' }}>
                            <Play size={26} color="#FFF" fill="#FFF" />
                          </View>
                          <View style={{ position: "absolute", bottom: 8, left: 8, backgroundColor: "rgba(0,0,0,0.6)", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                            <Film size={10} color="#FFF" />
                            <Text style={{ color: "#FFF", fontSize: 10, fontFamily: 'Urbanist-Bold' }}>Video</Text>
                          </View>
                          {itemTimestamp && (
                            <View style={{ position: "absolute", bottom: 8, right: 8, backgroundColor: "rgba(0,0,0,0.6)", paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 }}>
                              <Text style={{ color: "#FFF", fontSize: 10, fontFamily: 'Urbanist-Medium' }}>
                                {new Date(itemTimestamp).toLocaleString("en-US", { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })}
                              </Text>
                            </View>
                          )}
                          <View style={{ position: "absolute", top: 8, right: 8, flexDirection: 'row', gap: 6 }}>
                            <TouchableOpacity
                              onPress={() => compItem.video_url && setMediaViewer({ uri: compItem.video_url, type: 'video' })}
                              style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: 'center', alignItems: 'center' }}
                              activeOpacity={0.7}
                            >
                              <Maximize2 size={14} color="#FFF" />
                            </TouchableOpacity>
                            <TouchableOpacity
                              onPress={() => compItem.video_url && handleDownloadMedia(compItem.video_url, 'video')}
                              style={{ width: 30, height: 30, borderRadius: 15, backgroundColor: "rgba(0,0,0,0.6)", justifyContent: 'center', alignItems: 'center' }}
                              activeOpacity={0.7}
                            >
                              <Download size={14} color="#FFF" />
                            </TouchableOpacity>
                          </View>
                        </View>
                      </TouchableOpacity>
                    </View>
                  )}

                  {/* Satisfaction rating (web SOPCompletionDetail): admins rate completed steps 1-3 */}
                  {compItem && itemCompleted && (isAdmin || !!compItem.satisfaction_rating) && (
                    <View style={{ marginTop: 16, marginLeft: 36, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 8 }}>
                        <Star size={12} color={colors.textSecondary} />
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, letterSpacing: 0.5 }}>RATING</Text>
                        {ratingLoading === compItem.id && <ActivityIndicator size="small" color={colors.textSecondary} />}
                      </View>
                      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 6 }}>
                        {RATINGS.filter((r) => isAdmin || r.value === compItem.satisfaction_rating).map(({ value, label, color, bg, Icon }) => {
                          const active = compItem.satisfaction_rating === value;
                          return (
                            <TouchableOpacity
                              key={value}
                              disabled={!isAdmin || ratingLoading === compItem.id}
                              onPress={() => handleRate(compItem.id, value)}
                              style={{
                                flexDirection: "row", alignItems: "center", gap: 4,
                                paddingHorizontal: 10, paddingVertical: 6, borderRadius: 16, borderWidth: 1,
                                backgroundColor: active ? color : bg,
                                borderColor: active ? color : bg,
                                opacity: ratingLoading === compItem.id ? 0.5 : 1,
                              }}
                            >
                              <Icon size={11} color={active ? "#FFF" : color} />
                              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: active ? "#FFF" : color, textTransform: "uppercase" }}>{label}</Text>
                            </TouchableOpacity>
                          );
                        })}
                        {!!compItem.satisfaction_rating && !!compItem.satisfaction_at && (
                          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: colors.textTertiary }}>
                            {new Date(compItem.satisfaction_at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                          </Text>
                        )}
                      </View>
                    </View>
                  )}

                  {/* Checker / approver step sign-off (web SOPCompletionDetail) */}
                  {compItem && itemCompleted && (
                    <View style={{ marginTop: 16, marginLeft: 36, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                        <ShieldCheck size={12} color={colors.primary} />
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.textSecondary, letterSpacing: 0.5 }}>CHECKER SIGN-OFF</Text>
                        {(() => {
                          const st = compItem.step_approval_status;
                          const tone = st === "approved" ? ["#DCFCE7", "#15803D"] : st === "rejected" ? ["#FFE4E6", "#BE123C"] : ["#FEF3C7", "#B45309"];
                          return (
                            <View style={{ backgroundColor: tone[0], paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 }}>
                              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: tone[1], textTransform: "uppercase" }}>
                                {st === "approved" ? "Approved" : st === "rejected" ? "Rejected" : "Pending Review"}
                              </Text>
                            </View>
                          );
                        })()}
                      </View>
                      {!!compItem.step_approved_at && (
                        <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Medium', color: colors.textTertiary, marginTop: 4 }}>
                          Reviewed {new Date(compItem.step_approved_at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                        </Text>
                      )}
                      {!!compItem.step_approval_notes && (
                        <View style={{ marginTop: 8, padding: 8, borderRadius: 8, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border }}>
                          <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: colors.text, textTransform: "uppercase" }}>Checker Note:</Text>
                          <Text style={{ fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.textSecondary, marginTop: 2 }}>{compItem.step_approval_notes}</Text>
                        </View>
                      )}
                      {(canApproveSteps || detailCanReview) && (
                        <View style={{ marginTop: 8, gap: 8 }}>
                          <TextInput
                            value={stepNotes[compItem.id] !== undefined ? stepNotes[compItem.id] : compItem.step_approval_notes || ""}
                            onChangeText={(t) => setStepNotes((prev) => ({ ...prev, [compItem.id]: t }))}
                            placeholder="Add checker feedback or rejection reason..."
                            placeholderTextColor={colors.textTertiary}
                            style={{ borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, fontSize: 12, fontFamily: 'Urbanist-Medium', color: colors.text, backgroundColor: colors.surface }}
                          />
                          <View style={{ flexDirection: "row", gap: 8 }}>
                            <TouchableOpacity
                              disabled={approvingItemId === compItem.id || compItem.step_approval_status === "approved"}
                              onPress={() => handleStepApproval(compItem.id, "approved")}
                              style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingVertical: 9, borderRadius: 8, backgroundColor: "#059669", opacity: approvingItemId === compItem.id || compItem.step_approval_status === "approved" ? 0.4 : 1 }}
                            >
                              {approvingItemId === compItem.id ? <ActivityIndicator size="small" color="#FFF" /> : <Check size={12} color="#FFF" />}
                              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: "#FFF", textTransform: "uppercase" }}>Approve Step</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              disabled={approvingItemId === compItem.id || compItem.step_approval_status === "rejected"}
                              onPress={() => handleStepApproval(compItem.id, "rejected")}
                              style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 4, paddingVertical: 9, borderRadius: 8, borderWidth: 1, borderColor: "#FECDD3", backgroundColor: "#FFF1F2", opacity: approvingItemId === compItem.id || compItem.step_approval_status === "rejected" ? 0.4 : 1 }}
                            >
                              {approvingItemId === compItem.id ? <ActivityIndicator size="small" color="#BE123C" /> : <XCircle size={12} color="#BE123C" />}
                              <Text style={{ fontSize: 10, fontFamily: 'Urbanist-Bold', color: "#BE123C", textTransform: "uppercase" }}>Reject Step</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      )}
                    </View>
                  )}
                </View>
              </View>
            );
          }}
        />
        <MediaViewerModal
          visible={!!mediaViewer}
          uri={mediaViewer?.uri || null}
          type={mediaViewer?.type || 'photo'}
          timestamp={mediaViewer?.timestamp}
          title={mediaViewer?.title}
          onClose={() => setMediaViewer(null)}
        />
      </Animated.View>
    );
  }

  // ── Submitted (Figma 08-14) ──
  if (submittedRun && view === homeView) {
    return (
      <ChecklistSubmitted
        info={submittedRun}
        onDone={() => setSubmittedRun(null)}
        onView={() => {
          const c = submittedRun.completion;
          setSubmittedRun(null);
          openRunDetail(c);
        }}
      />
    );
  }

  // ── Today (day timeline, Figma 08-01) ──
  if (view === "today") {
    return (
      <LightThemeScope>
        <Stack.Screen options={{ headerShown: false }} />
        <ChecklistToday
          propertyId={propertyId as string}
          propertyName={String(membership?.properties?.find((p: any) => p.id === propertyId)?.name ?? "").replace(/[\s,]+$/, "")}
          templates={filteredTemplates}
          recentRuns={filteredCompletions}
          now={liveNow}
          isAdmin={isAdmin}
          loading={isLoading}
          error={!!checklistError}
          refreshing={checklistRefetching}
          onRefresh={() => { refetch(); }}
          onStart={(t: any, run?: any) => handleStartChecklist(t, run)}
          onLateEntry={(t: any, date: string, slot: string) => handleStartChecklist(t, undefined, date, slot)}
          onOpenRun={(run: any) => openRunDetail(run)}
          onHistory={() => { setHomeView("history"); setView("history"); }}
          onTemplates={() => setView("templates")}
          onSettings={() => setView("settings")}
          onLearning={() => setView("learning")}
          onBack={moduleBack}
        />
      </LightThemeScope>
    );
  }

  // ── Main View (All runs · Templates · Settings), mobile Ops style ──
  const todayIstIso = getISTDateParts(liveNow).isoDate;
  const propName = String(membership?.properties?.find((p: any) => p.id === propertyId)?.name ?? "").replace(/[\s,]+$/, "");
  const goBack = () => {
    if (!hardwareBackRef.current()) moduleBack();
  };
  const openNewTemplate = () => {
    resetTemplateForm();
    setOpenStep(0);
    setShowCreateTemplate(true);
  };
  const tabs = isAdmin ? (
    <View style={{ marginBottom: 14 }}>
      <Segmented
        options={[
          { key: "history", label: "All runs" },
          { key: "templates", label: "Templates" },
          { key: "settings", label: "Settings" },
        ]}
        value={view === "templates" || view === "settings" ? view : "history"}
        onChange={(k) => switchView(k as SubView)}
      />
    </View>
  ) : null;

  const FILTERS: { key: HistoryFilter; label: string }[] = [
    { key: "all", label: "All" },
    { key: "due", label: "Due" },
    { key: "missed", label: "Missed" },
    { key: "completed", label: "Done" },
  ];
  const historyHeader = (
    <View style={{ marginBottom: 6 }}>
      {tabs}
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 10 }}>
        <ChecklistDateField
          value={historyDate}
          onChange={setHistoryDate}
          maxDate={todayIstIso}
          disabled={historyAllTime}
          style={{ flex: 1, height: 46, borderRadius: 14, backgroundColor: OC.card, borderColor: OC.border }}
        />
        <ChoiceChip label="All time" active={historyAllTime} onPress={() => setHistoryAllTime((v) => !v)} />
        {!historyAllTime && historyDate !== todayIstIso ? (
          <ChoiceChip label="Today" onPress={() => setHistoryDate(todayIstIso)} />
        ) : null}
      </View>
      <View style={[manageStyles.search, { marginBottom: 12 }]}>
        <Search size={16} color={OC.textSoft} />
        <TextInput
          value={historySearch}
          onChangeText={setHistorySearch}
          placeholder="Search checklists"
          placeholderTextColor={OC.textSoft}
          style={manageStyles.searchInput}
          returnKeyType="search"
        />
        {!!historySearch && (
          <Pressable onPress={() => setHistorySearch("")} hitSlop={10} accessibilityLabel="Clear search">
            <X size={16} color={OC.textSoft} />
          </Pressable>
        )}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }} style={{ flexGrow: 0, marginBottom: 4 }}>
        {FILTERS.map((f) => (
          <ChoiceChip key={f.key} label={f.label} count={historyCounts[f.key] || 0} active={historyFilter === f.key} onPress={() => setHistoryFilter(f.key)} />
        ))}
      </ScrollView>
    </View>
  );

  const templatesHeader = (
    <View style={{ marginBottom: 6 }}>
      {tabs}
      <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 10 }}>
        <Text style={{ flex: 1, fontFamily: OF.display, fontSize: 15, color: OC.text }}>
          {filteredTemplates.length} checklist{filteredTemplates.length === 1 ? "" : "s"}
        </Text>
        <Pressable onPress={openNewTemplate} style={manageStyles.newBtn} accessibilityLabel="New checklist">
          <Plus size={16} color="#fff" />
          <Text style={manageStyles.newBtnText}>New</Text>
        </Pressable>
      </View>
      <ToolRow icon={Sparkles} title="AI Layout" sub="Make checklists from a floor plan photo" tone="#7C3AED" bg="#F1ECFE" onPress={() => setShowLayoutAnalyzer(true)} />
      <View style={[{ backgroundColor: OC.card, borderRadius: 18, padding: 14, marginBottom: 10 }, shadowCard]}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, marginBottom: 10 }}>
          <View style={{ width: 42, height: 42, borderRadius: 21, backgroundColor: "#EAF1FE", alignItems: "center", justifyContent: "center" }}>
            <FileText size={19} color="#3B82F6" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontFamily: OF.display, fontSize: 15, color: OC.text }}>Daily report</Text>
            <Text style={{ fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 }}>CSV of every step and slot, all checklists</Text>
          </View>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <ChecklistDateField value={reportDate} onChange={setReportDate} maxDate={todayIstIso} style={{ flex: 1, height: 44, borderRadius: 14, backgroundColor: "#F7F9FA", borderColor: OC.border }} />
          <Pressable
            onPress={() => handleDownloadReport()}
            disabled={!!reportBusy}
            style={[manageStyles.newBtn, { height: 44, opacity: reportBusy ? 0.6 : 1 }]}
            accessibilityLabel="Download daily report"
          >
            {reportBusy === "all" ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Download size={15} color="#FFFFFF" />}
            <Text style={manageStyles.newBtnText}>Download</Text>
          </Pressable>
        </View>
      </View>
      <Text style={{ fontFamily: OF.display, fontSize: 12, color: OC.textMuted, letterSpacing: 0.6, textTransform: "uppercase", marginTop: 10, marginBottom: 8, marginLeft: 4 }}>
        Your checklists
      </Text>
    </View>
  );

  const menuTpl = tplMenu?.t as SOPTemplate | undefined;
  const menuSections = menuTpl
    ? [
        [
          { key: "edit", label: "Edit checklist", icon: Edit3, onPress: () => { setTplMenu(null); setOpenStep(null); openEditTemplate(menuTpl); } },
          { key: "qr", label: "QR code to print", icon: QrCode, onPress: () => { setTplMenu(null); setQrTemplate(menuTpl); } },
          { key: "csv", label: "Download report", icon: Download, onPress: () => { setTplMenu(null); handleDownloadReport(menuTpl.id); } },
          menuTpl.is_running
            ? { key: "pause", label: "Pause schedule", icon: Pause, onPress: () => { setTplMenu(null); handleToggleRunning(menuTpl); } }
            : { key: "resume", label: "Resume schedule", icon: PlayCircle, onPress: () => { setTplMenu(null); handleToggleRunning(menuTpl); } },
        ],
        [{ key: "delete", label: "Delete checklist", icon: Trash2, danger: true, onPress: () => { setTplMenu(null); handleDeleteTemplate(menuTpl); } }],
      ]
    : [];

  const topTitle = view === "templates" ? "Templates" : view === "settings" || view === "learning" ? "Checklist settings" : "All runs";

  return (
    <View style={[styles.container, { backgroundColor: OC.bg }]}>
      <Stack.Screen options={{ headerShown: false, gestureEnabled: true }} />

      <ManageTopBar
        title={topTitle}
        sub={propName || undefined}
        topInset={insets.top}
        onBack={goBack}
        onScan={() => router.push(`/property/${propertyId}/checklist/scan` as any)}
      />

      <PageTransition key={isLoading ? "loading" : view}>
      {isLoading ? (
        <ChecklistSkeleton />
      ) : view === "settings" && isAdmin ? (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 120 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {tabs}
          {visionLabAllowed && (
            <ToolRow icon={Eye} title="Vision Lab" sub="Try the AI cleanliness and time-stamp scoring on sample photos" tone="#7C3AED" bg="#F1ECFE" onPress={() => setShowVisionLab(true)} />
          )}
          {/* Web SOPDashboard "AI Learning Loop" view (eb57a9c9) */}
          <ToolRow icon={Brain} title="AI Learning Loop" sub="What the AI learned from checker corrections, and steps waiting for review" tone="#059669" bg="#E7F8F1" onPress={() => switchView("learning")} />
          <ChecklistSettingsPanel
            propertyId={propertyId as string}
            members={propertyMembers}
            onSaved={(saved) => setChecklistSettings(saved)}
          />
        </ScrollView>
      ) : view === "learning" && isAdmin ? (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 120, gap: 12 }}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          <AILearningLoopPanel propertyId={propertyId as string} />
        </ScrollView>
      ) : view === "templates" && isAdmin ? (
        <FlashList
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 200 }}
          data={filteredTemplates as SOPTemplate[]}
          keyExtractor={(item) => (item as SOPTemplate).id}
          estimatedItemSize={96}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} tintColor={OC.navy} />}
          ListHeaderComponent={templatesHeader}
          ListEmptyComponent={
            <View style={{ alignItems: "center", paddingTop: 40, gap: 12 }}>
              <EmptyState icon={ClipboardList} title="No checklists yet" sub="Make one by hand, or let AI suggest them from a floor plan." />
              <Pressable onPress={openNewTemplate} style={manageStyles.newBtn}>
                <Plus size={16} color="#fff" />
                <Text style={manageStyles.newBtnText}>New checklist</Text>
              </Pressable>
            </View>
          }
          renderItem={({ item: template, index }) => {
            const ds = dueStatusMap[template.id];
            const inProgress = template.completions.find((c) => c.status === "in_progress");
            return (
              <View>
              <TemplateRow
                title={template.title}
                meta={`${getFrequencyLabel(template.frequency)}${template.start_time ? ` · ${fmt12h(template.start_time)}` : ""}`}
                status={!template.is_running ? "paused" : (ds?.status || "upcoming")}
                resume={!!inProgress}
                stepCount={(template as any).items?.length}
                onStart={() => handleStartChecklist(template, inProgress)}
                onMenu={(r) => setTplMenu({ anchor: r, t: template })}
                onPress={() => { setOpenStep(null); openEditTemplate(template); }}
              />
              </View>
            );
          }}
        />
      ) : (
        <FlashList
          style={{ flex: 1 }}
          contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 200 }}
          data={filteredHistoryList}
          refreshControl={<RefreshControl refreshing={isRefreshing} onRefresh={handleRefresh} tintColor={OC.navy} />}
          keyExtractor={(item, idx) =>
            item.type === "date_header"
              ? `header-${item.date}`
              : item.type === "missed_occurrence"
              ? `missed-${idx}`
              : item.type === "template"
              ? `tmpl-${item.data.id}`
              : `comp-${item.data.id}`
          }
          estimatedItemSize={80}
          ListHeaderComponent={historyHeader}
          ListEmptyComponent={
            historySearch.trim() || historyFilter !== "all" ? (
              <View style={{ alignItems: "center", paddingTop: 30, gap: 12 }}>
                <EmptyState icon={Search} title={historySearch.trim() ? `No results for "${historySearch.trim()}"` : "Nothing here"} sub="Try another filter or date." />
                <Pressable onPress={() => { setHistorySearch(""); setHistoryFilter("all"); }} style={manageStyles.newBtn}>
                  <Text style={manageStyles.newBtnText}>Clear filters</Text>
                </Pressable>
              </View>
            ) : (
              <View style={{ paddingTop: 30 }}>
                <EmptyState icon={History} title="No runs yet" sub={isAdmin ? "Runs show here once someone fills a checklist." : "No checklists are assigned to you."} />
              </View>
            )
          }
          renderItem={({ item, index }) => {
            if (item.type === "date_header") return <DayHeader label={item.date} />;
            return (
              <View>
              <HistoryListCard
                item={item}
                templates={templates}
                dueStatusMap={dueStatusMap}
                liveNow={liveNow}
                onStart={handleStartChecklist}
                onView={async (comp) => {
                  // Fetch completion with items for detail view
                  try {
                    const res = await checklistService.fetchTemplateCompletions(propertyId as string, comp.template_id, 50);
                    const completionWithItems = res.completions.find((c) => c.id === comp.id);
                    if (completionWithItems) {
                      // Merge with original comp so we keep any fields the server query may miss
                      setHistoryCompletion({
                        ...comp,
                        ...completionWithItems,
                        items: completionWithItems.items?.length ? completionWithItems.items : comp.items,
                        user: completionWithItems.user || (comp as any).user || (comp as any).completed_by_user,
                        slot_time: completionWithItems.slot_time ?? comp.slot_time ?? null,
                      });
                    } else {
                      setHistoryCompletion(comp); // fallback
                    }
                  } catch {
                    setHistoryCompletion(comp); // fallback
                  }
                  setView("detail");
                }}
              />
              </View>
            );
          }}
        />
      )}
      </PageTransition>

      <PopoverMenu anchor={tplMenu?.anchor ?? null} onClose={() => setTplMenu(null)} sections={menuSections} />

      <VisionLabModal visible={showVisionLab} onClose={() => setShowVisionLab(false)} />
      <LayoutAnalyzerModal
        visible={showLayoutAnalyzer}
        propertyId={propertyId as string}
        onClose={() => setShowLayoutAnalyzer(false)}
        onSelectTemplate={handleLayoutTemplateSelected}
      />

      {/* Create / edit checklist template (web SOPTemplateFormModal fields, mobile layout) */}
      <Modal visible={showCreateTemplate} animationType="slide" onRequestClose={closeTemplateForm} statusBarTranslucent>
        <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1, backgroundColor: OC.bg }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 16, paddingTop: Math.max(insets.top, 14) + 4, paddingBottom: 10 }}>
            <Pressable onPress={closeTemplateForm} style={[{ width: 42, height: 42, borderRadius: 21, backgroundColor: OC.card, alignItems: "center", justifyContent: "center" }, shadowCard]} accessibilityLabel="Close" hitSlop={6}>
              <X size={20} color={OC.text} />
            </Pressable>
            <View style={{ flex: 1 }}>
              <Text style={{ fontFamily: OF.display, fontSize: 17, color: OC.text }}>{editingTemplate ? "Edit checklist" : "New checklist"}</Text>
              <Text style={{ fontFamily: OF.body, fontSize: 12, color: OC.textMuted }} numberOfLines={1}>
                {tplItems.length} step{tplItems.length === 1 ? "" : "s"}{tplTitle.trim() ? ` · ${tplTitle.trim()}` : ""}
              </Text>
            </View>
          </View>

          <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: 24 }} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <FormSection title="Basics" sub="What is this checklist for?">
              <FieldLabel>Name *</FieldLabel>
              <OInput placeholder="e.g. Morning washroom check" value={tplTitle} onChangeText={setTplTitle} />
              <FieldLabel hint="optional">Description</FieldLabel>
              <OInput placeholder="A line for the person doing it" value={tplDesc} onChangeText={setTplDesc} multiline />
              <SelectField
                label="Category"
                title="Category"
                value={tplCategory || "general"}
                onChange={setTplCategory}
                allowCustom
                options={Array.from(new Set(["general", ...(templates || []).map((t) => String(t.category || "").trim()).filter(Boolean), ...(tplCategory ? [tplCategory] : [])])).map((c) => ({ value: c, label: c }))}
                style={{ marginBottom: 0 }}
              />
            </FormSection>

            <FormSection title="When" sub="How often it repeats, and the time window">
              <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
                {FREQUENCY_OPTIONS.filter((f) => !isHourlyFreq(f.value)).map((freq) => (
                  <ChoiceChip key={freq.value} small label={freq.label} active={tplFrequency === freq.value} onPress={() => setTplFrequency(freq.value)} />
                ))}
                <ChoiceChip small label="Hourly" icon={Clock} active={isHourlyFreq(tplFrequency)} onPress={() => { if (!isHourlyFreq(tplFrequency)) setTplFrequency("every_1_hour"); }} />
              </View>
              {isHourlyFreq(tplFrequency) ? (
                <>
                  <FieldLabel>Repeat every</FieldLabel>
                  <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
                    {FREQUENCY_OPTIONS.filter((f) => isHourlyFreq(f.value)).map((freq) => (
                      <ChoiceChip key={freq.value} small label={freq.label.replace("Every ", "").replace(" Hours", " h").replace(" Hour", " h")} active={tplFrequency === freq.value} onPress={() => setTplFrequency(freq.value)} />
                    ))}
                  </View>
                </>
              ) : null}
              <FieldLabel hint={isHourlyFreq(tplFrequency) ? "needed for hourly" : "optional"}>Time window</FieldLabel>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                <TimeField value={tplStartTime} onChange={setTplStartTime} placeholder="Start" />
                <Text style={{ fontFamily: OF.body, color: OC.textMuted }}>to</Text>
                <TimeField value={tplEndTime} onChange={setTplEndTime} placeholder="End" />
              </View>
            </FormSection>

            <FormSection title="Who does it" sub="Leave as Everyone, or pick the people who fill it">
              <SelectField
                title="Who does it"
                values={tplAssignedTo}
                onChangeMulti={setTplAssignedTo}
                emptyLabel="Everyone at this property"
                options={[...propertyMembers].sort((x, y) => (/tenant/i.test(String(x.role)) ? 1 : 0) - (/tenant/i.test(String(y.role)) ? 1 : 0) || String(x.full_name || "").localeCompare(String(y.full_name || ""))).map((mm) => ({ value: mm.id, label: mm.full_name || "Unnamed", sub: mm.role ? String(mm.role).replace(/_/g, " ") : undefined }))}
                style={{ marginBottom: 0 }}
              />
            </FormSection>

            <FormSection title={`Steps (${tplItems.length})`} sub="Tap a step to edit it" style={{ paddingBottom: 12 }}>
              {tplItems.map((item, idx) => {
                const typeLabel = item.type === "checkbox" ? "Tick" : item.type === "yes_no" ? "Yes / No" : item.type === "number" ? "Number" : "Text";
                const nParams = (item.parameters || []).length;
                const tags = [
                  item.requires_photo ? "Photo" : "",
                  item.requires_comment ? "Comment" : "",
                  item.is_optional ? "Optional" : "",
                  nParams ? `${nParams} checkpoint${nParams === 1 ? "" : "s"}` : "",
                  item.start_time ? `${t12(item.start_time)}${item.end_time ? `–${t12(item.end_time)}` : ""}` : "",
                ].filter(Boolean);
                return (
                  <StepCard
                    key={idx}
                    index={idx}
                    title={item.title}
                    typeLabel={typeLabel}
                    tags={tags}
                    open={openStep === idx}
                    onToggle={() => setOpenStep(openStep === idx ? null : idx)}
                    onRemove={() => { removeTemplateItem(idx); setOpenStep(null); }}
                  >
                    <FieldLabel>Step</FieldLabel>
                    <OInput placeholder="e.g. Wipe the wash basin" value={item.title} onChangeText={(v) => updateTplItem(idx, "title", v)} />
                    <FieldLabel hint="optional">How to do it</FieldLabel>
                    <OInput placeholder="Instructions for the person" value={item.description || ""} onChangeText={(v) => updateTplItem(idx, "description", v)} multiline />

                    <FieldLabel>Answer</FieldLabel>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
                      {([["checkbox", "Tick"], ["yes_no", "Yes / No"], ["number", "Number"], ["text", "Text"]] as [ItemType, string][]).map(([type, label]) => (
                        <ChoiceChip key={type} small label={label} active={item.type === type} onPress={() => updateTplItem(idx, "type", type)} />
                      ))}
                    </View>

                    <FieldLabel>Needs</FieldLabel>
                    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
                      <ToggleChip label="Photo" icon={Camera} on={!!item.requires_photo} onPress={() => updateTplItem(idx, "requires_photo", !item.requires_photo)} />
                      <ToggleChip label="Comment" icon={MessageSquare} on={!!item.requires_comment} onPress={() => updateTplItem(idx, "requires_comment", !item.requires_comment)} />
                      <ToggleChip label="Optional" on={!!item.is_optional} onPress={() => updateTplItem(idx, "is_optional", !item.is_optional)} tone={OC.textMuted} />
                    </View>

                    <FieldLabel hint="optional">Step time</FieldLabel>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 14 }}>
                      <TimeField compact value={item.start_time} onChange={(v) => updateTplItem(idx, "start_time", v)} placeholder="Start" />
                      <Text style={{ fontFamily: OF.body, color: OC.textMuted }}>to</Text>
                      <TimeField compact value={item.end_time} onChange={(v) => updateTplItem(idx, "end_time", v)} placeholder="End" />
                    </View>

                    {/* Step checkpoints (web SOPTemplateFormModal "Step Parameters") */}
                    <FieldLabel hint={`${nParams}`}>Checkpoints</FieldLabel>
                    {(item.parameters || []).map((param) => (
                      <View key={param.id} style={{ flexDirection: "row", alignItems: "center", gap: 8, height: 42, paddingHorizontal: 12, borderRadius: 12, backgroundColor: "#F7F9FA", marginBottom: 6 }}>
                        <Check size={14} color={OC.navy} />
                        <Text style={{ flex: 1, fontFamily: OF.body, fontSize: 14, color: OC.text }} numberOfLines={1}>{param.name}</Text>
                        <Text style={{ fontFamily: OF.display, fontSize: 11, color: OC.textMuted }}>{PARAM_TYPES.find((t) => t.value === param.type)?.label || "Yes/No"}</Text>
                        <Pressable onPress={() => removeTplParam(idx, param.id)} hitSlop={10} accessibilityLabel={`Remove ${param.name}`}>
                          <X size={15} color={OC.error} />
                        </Pressable>
                      </View>
                    ))}
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginTop: 2, marginBottom: 14 }}>
                      <OInput
                        style={{ flex: 1, marginBottom: 0, minHeight: 44, paddingVertical: 8 }}
                        placeholder="New checkpoint"
                        value={paramDrafts[idx]?.name || ""}
                        onChangeText={(v) => setParamDrafts((prev) => ({ ...prev, [idx]: { name: v, type: prev[idx]?.type || "yes_no" } }))}
                        onSubmitEditing={() => addTplParam(idx)}
                        returnKeyType="done"
                      />
                      <View style={{ width: 112 }}>
                        <SelectField
                          title="Checkpoint answer"
                          value={paramDrafts[idx]?.type || "yes_no"}
                          onChange={(v) => setParamDrafts((prev) => ({ ...prev, [idx]: { name: prev[idx]?.name || "", type: v as ParamType } }))}
                          options={PARAM_TYPES.map((pt) => ({ value: pt.value, label: pt.label }))}
                          style={{ marginBottom: 0, minHeight: 44, paddingHorizontal: 10 }}
                        />
                      </View>
                      <Pressable onPress={() => addTplParam(idx)} style={[manageStyles.newBtn, { height: 44, paddingHorizontal: 12 }]} accessibilityLabel="Add checkpoint">
                        <Plus size={18} color="#fff" />
                      </Pressable>
                    </View>

                    {/* Clean standard benchmark photos (web reference-photo upload per step) */}
                    <FieldLabel hint={`${(item.reference_photos || []).length}`}>Clean photos (what good looks like)</FieldLabel>
                    {!item.id ? (
                      <Text style={{ fontFamily: OF.body, fontSize: 12, color: OC.textMuted }}>Save the checklist first, then add clean photos to this new step.</Text>
                    ) : (
                      <>
                        {(item.reference_photos || []).length > 0 && (
                          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} style={{ marginBottom: 10 }}>
                            {(item.reference_photos || []).map((ref, rIdx) => (
                              <View key={ref.id || rIdx} style={{ width: 96, borderRadius: 12, overflow: "hidden", backgroundColor: OC.hairline }}>
                                <ExpoImage source={{ uri: resolveStorageUrl(ref.url) }} style={{ width: "100%", height: 66 }} contentFit="cover" cachePolicy="memory-disk" transition={150} />
                                <Text style={{ fontFamily: OF.body, fontSize: 11, color: OC.textMuted, paddingHorizontal: 6, paddingVertical: 4 }} numberOfLines={1}>{ref.label || `Photo ${rIdx + 1}`}</Text>
                                <Pressable onPress={() => removeRefPhoto(idx, ref)} hitSlop={12} accessibilityLabel="Remove reference photo" style={{ position: "absolute", top: 4, right: 4, width: 22, height: 22, borderRadius: 11, backgroundColor: "rgba(239,68,68,0.92)", justifyContent: "center", alignItems: "center" }}>
                                  <X size={12} color="#fff" />
                                </Pressable>
                              </View>
                            ))}
                          </ScrollView>
                        )}
                        <SelectField
                          title="Which area is in the photo?"
                          value={refLabelDrafts[idx] || ""}
                          placeholder="Pick the area (e.g. Washbasin)"
                          onChange={(v) => setRefLabelDrafts((prev) => ({ ...prev, [idx]: v }))}
                          allowCustom
                          options={BENCHMARK_TAGS.map((t) => ({ value: t, label: t }))}
                          style={{ marginBottom: 10 }}
                        />
                        <View style={{ flexDirection: "row", gap: 8 }}>
                          <Pressable disabled={!!refUploading[idx]} onPress={() => uploadRefPhoto(idx, "camera")} style={[manageStyles.addStep, { flex: 1, height: 44 }]}>
                            {refUploading[idx] ? <ActivityIndicator size="small" color={OC.navy} /> : <Camera size={16} color={OC.navy} />}
                            <Text style={[manageStyles.addStepText, { fontSize: 13 }]}>{refUploading[idx] ? "Uploading…" : "Camera"}</Text>
                          </Pressable>
                          <Pressable disabled={!!refUploading[idx]} onPress={() => uploadRefPhoto(idx, "gallery")} style={[manageStyles.addStep, { flex: 1, height: 44 }]}>
                            <ImageIcon size={16} color={OC.navy} />
                            <Text style={[manageStyles.addStepText, { fontSize: 13 }]}>Gallery</Text>
                          </Pressable>
                        </View>
                      </>
                    )}
                  </StepCard>
                );
              })}
              <Pressable
                onPress={() => {
                  haptics.tap();
                  addTemplateItem();
                  setOpenStep(tplItems.length);
                }}
                style={manageStyles.addStep}
                accessibilityLabel="Add step"
              >
                <Plus size={18} color={OC.navy} />
                <Text style={manageStyles.addStepText}>{tplItems.length === 0 ? "Add the first step" : "Add step"}</Text>
              </Pressable>
            </FormSection>
          </ScrollView>

          <View style={{ paddingHorizontal: 16, paddingTop: 10, paddingBottom: Math.max(insets.bottom, 12) + 4, backgroundColor: OC.card, borderTopWidth: 1, borderTopColor: OC.hairline }}>
            <Pressable onPress={handleCreateTemplate} disabled={isSaving} style={[manageStyles.primaryBtn, isSaving && { opacity: 0.6 }]} accessibilityLabel={editingTemplate ? "Save changes" : "Create checklist"}>
              {isSaving ? <ActivityIndicator size="small" color="#FFFFFF" /> : <Text style={manageStyles.primaryBtnText}>{editingTemplate ? "Save changes" : "Create checklist"}</Text>}
            </Pressable>
          </View>
        </KeyboardAvoidingView>
        <AppToast />
      </Modal>

      <MediaViewerModal
        visible={!!mediaViewer}
        uri={mediaViewer?.uri || null}
        type={mediaViewer?.type || 'photo'}
        timestamp={mediaViewer?.timestamp}
        title={mediaViewer?.title}
        onClose={() => setMediaViewer(null)}
      />

      <ChecklistQRModal
        visible={!!qrTemplate}
        templateId={qrTemplate?.id || null}
        title={qrTemplate?.title}
        subtitle="Print and place at the location. Scan with the app or web scanner to open this checklist."
        onClose={() => setQrTemplate(null)}
      />
    </View>
  );
}

// ─── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1 },
  topNav: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingBottom: 16,
  },
  topNavTitle: {
    fontSize: 18,
    fontFamily: 'Poppins-SemiBold',
    letterSpacing: -0.5,
  },
  navIconBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    justifyContent: "center",
    alignItems: "center",
  },

  headerCard: {
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    borderWidth: 1,
  },
  headerTop: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 16,
  },
  headerLeft: { flexDirection: "row", alignItems: "center", gap: 10 },
  headerIconWrap: {
    width: 32,
    height: 32,
    borderRadius: 8,
    justifyContent: "center",
    alignItems: "center",
  },
  headerTitle: {
    fontSize: 20,
    fontFamily: 'Poppins-SemiBold',
    letterSpacing: -0.3,
  },
  addBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    justifyContent: "center",
    alignItems: "center",
  },

  viewToggle: { flexDirection: "row", gap: 10 },
  toggleTab: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 8,
  },
  toggleTabActive: {
    borderWidth: 1,
  },
  toggleTabText: {
    fontSize: 12,
    fontFamily: 'Urbanist-Bold',
  },

  statsGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginBottom: 16,
    justifyContent: "space-between",
  },
  statCard: { width: "48%", padding: 16, borderRadius: 12, borderWidth: 1 },
  statLabel: {
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    letterSpacing: 1,
    marginBottom: 6,
  },
  statValue: { fontSize: 32, fontFamily: 'Poppins-Bold' },

  filterRow: {
    flexDirection: "row",
    gap: 8,
    marginBottom: 16,
    paddingHorizontal: 4,
  },
  filterChip: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  filterChipActive: {
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 12,
    fontFamily: 'Urbanist-Medium',
  },

  historyCard: {
    borderRadius: 12,
    borderWidth: 1,
    padding: 14,
    marginBottom: 10,
  },
  historyCardRow: { flexDirection: "row", alignItems: "center", gap: 14 },
  iconCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    justifyContent: "center",
    alignItems: "center",
  },
  historyCardContent: { flex: 1 },
  historyTitle: {
    fontSize: 14,
    fontFamily: 'Poppins-SemiBold',
    marginBottom: 2,
  },
  historyMeta: {
    fontSize: 11,
    fontFamily: 'Urbanist-Medium',
  },

  historyCardRight: { alignItems: "flex-end", gap: 8 },
  statusBadge: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10 },
  statusBadgeText: {
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    letterSpacing: 0.5,
  },
  startBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    minWidth: 90,
  },
  startBtnText: {
    color: "#FFFFFF",
    fontSize: 12,
    fontFamily: 'Poppins-SemiBold',
    lineHeight: 16,
    includeFontPadding: false,
  },
});

const runnerStyles = StyleSheet.create({
  header: { paddingHorizontal: 16, paddingBottom: 16 },
  headerRow: { flexDirection: "row", alignItems: "center", gap: 12 },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: "rgba(255,255,255,0.2)",
    justifyContent: "center",
    alignItems: "center",
  },
  headerTitle: { flex: 1 },
  headerTitleText: {
    fontSize: 18,
    fontFamily: 'Poppins-SemiBold',
    color: "#FFFFFF",
  },
  headerSubtitle: {
    fontSize: 11,
    fontFamily: 'Urbanist-Medium',
    color: "rgba(255,255,255,0.7)",
    marginTop: 2,
  },
  adminBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(255,255,255,0.2)",
    justifyContent: "center",
    alignItems: "center",
  },
  metaBar: { flexDirection: "row", flexWrap: "wrap", gap: 12, marginTop: 10 },
  metaItem: { flexDirection: "row", alignItems: "center", gap: 4 },
  metaText: {
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
    letterSpacing: 1,
    color: "rgba(255,255,255,0.7)",
  },
  progressSection: { marginTop: 12 },
  progressHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 6,
  },
  progressLabel: {
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
    letterSpacing: 1,
    color: "rgba(255,255,255,0.7)",
  },
  progressCount: { fontSize: 13, fontFamily: 'Poppins-SemiBold', color: "#FFFFFF" },
  progressTrack: {
    height: 5,
    backgroundColor: "rgba(255,255,255,0.25)",
    borderRadius: 3,
  },
  progressFill: { height: "100%", backgroundColor: "#FFFFFF", borderRadius: 3 },

  bannerAmber: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#FEF3C7",
    borderRadius: 12,
  },
  bannerAmberText: {
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
    color: "#B45309",
  },
  bannerRed: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#FEE2E2",
    borderRadius: 12,
  },
  bannerRedText: {
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
    color: "#B91C1C",
  },
  bannerGreen: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
  },
  bannerGreenText: { fontSize: 11, fontFamily: 'Urbanist-Bold' },

  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 8,
  },
  sectionAccent: {
    width: 3,
    height: 12,
    borderRadius: 2,
    backgroundColor: "#718f96",
  },
  sectionTitle: {
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
    letterSpacing: 1.5,
    color: "#64748B",
  },

  itemCard: {
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 8,
    overflow: "hidden",
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    padding: 12,
    gap: 12,
  },
  checkCircle: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 2,
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 0,
  },
  stepNumber: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
    justifyContent: "center",
    alignItems: "center",
    flexShrink: 0,
  },
  itemContent: { flex: 1 },
  itemTitle: { fontSize: 14, fontFamily: 'Poppins-SemiBold', lineHeight: 20 },
  slotBadge: {
    alignSelf: "flex-start",
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    marginTop: 4,
  },
  slotBadgeText: {
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  valueRow: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
  },
  valueInput: {
    flex: 1,
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
  },
  yesNoRow: {
    flexDirection: "row",
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
    borderTopWidth: 1,
  },
  yesNoBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: "center",
  },
  yesNoBtnText: { fontSize: 12, fontFamily: 'Poppins-SemiBold', letterSpacing: 1 },
  commentRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
  },
  commentInput: {
    flex: 1,
    fontSize: 12,
    fontFamily: 'Urbanist-Medium',
    minHeight: 28,
  },
  photoRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
  },
  completeBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 14,
    paddingVertical: 14,
    marginTop: 8,
  },
  completeBtnText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontFamily: 'Poppins-SemiBold',
  },
  statusBadge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 8 },
  statusBadgeText: { fontSize: 10, fontFamily: 'Urbanist-Bold' },
});

const modalStyles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.5)",
    justifyContent: "flex-end",
  },
  sheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingBottom: 34,
    maxHeight: "92%",
  },
  handle: {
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
  modalBody: { maxHeight: 480 },
  label: {
    fontSize: 10,
    fontFamily: 'Urbanist-Bold',
    textTransform: "uppercase",
    letterSpacing: 1,
    color: "#64748B",
    marginBottom: 6,
    marginTop: 10,
  },
  subLabel: { fontSize: 10, fontFamily: 'Urbanist-Medium', marginBottom: 4 },
  input: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    fontFamily: 'Urbanist-Medium',
  },
  textArea: { minHeight: 72, textAlignVertical: "top" },
  freqGrid: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  freqChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
    borderWidth: 1,
  },
  freqChipText: { fontSize: 11, fontFamily: 'Urbanist-Medium' },
  timeRow: { flexDirection: "row", gap: 12, alignItems: "center" },
  timePickerBtn: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 12,
    borderWidth: 1,
  },
  timePickerText: {
    fontSize: 14,
    fontFamily: 'Urbanist-Medium',
  },
  assigneeSection: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 8,
  },
  assigneeChip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
    borderWidth: 1,
  },
  assigneeChipText: { fontSize: 12, fontFamily: 'Urbanist-Medium' },
  itemsSectionHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 16,
  },
  addItemBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 16,
  },
  addItemBtnText: {
    color: "#FFFFFF",
    fontSize: 11,
    fontFamily: 'Urbanist-Bold',
  },
  itemRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    borderRadius: 10,
    borderWidth: 1,
    padding: 10,
    marginBottom: 8,
    gap: 8,
  },
  itemInputs: { flex: 1, gap: 6 },
  typeRow: { flexDirection: "row", gap: 4 },
  typeChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
    borderWidth: 1,
  },
  typeChipText: { fontSize: 10, fontFamily: 'Urbanist-Medium' },
  itemOptionsRow: { flexDirection: "row", gap: 6 },
  optionToggle: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
    borderWidth: 1,
  },
  optionToggleText: { fontSize: 10, fontFamily: 'Urbanist-Medium' },
  addFirstItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderStyle: "dashed",
    paddingVertical: 24,
    marginTop: 8,
  },
  addFirstItemText: { fontSize: 13, fontFamily: 'Urbanist-Medium' },
  submitBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 20,
  },
  submitBtnText: { color: "#FFFFFF", fontSize: 14, fontFamily: 'Poppins-SemiBold' },
});

/** Runner (Figma 08-04 / 05 / 13) in the Ops look. */
const rv = StyleSheet.create({
  round: { width: 44, height: 44, borderRadius: 22, backgroundColor: "#FFFFFF", alignItems: "center", justifyContent: "center", ...shadowCard },
  eyebrow: { fontFamily: OF.display, fontSize: 12, letterSpacing: 0.8, textTransform: "uppercase", color: OC.textSoft, marginTop: 14 },
  title: { fontFamily: OF.display, fontSize: 26, lineHeight: 33, color: OC.text, marginTop: 2 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, height: 36, paddingHorizontal: 12, borderRadius: 999, backgroundColor: "#FFFFFF", borderWidth: 1, borderColor: OC.border },
  chipText: { fontFamily: 'Urbanist-Bold', fontSize: 13, color: OC.text },
  card: { backgroundColor: "#FFFFFF", borderRadius: 24, padding: 16, marginTop: 14, ...shadowCard },
  cardLabel: { fontFamily: OF.display, fontSize: 12, letterSpacing: 0.8, textTransform: "uppercase", color: OC.textSoft },
  cardRight: { fontFamily: OF.display, fontSize: 13, color: OC.text },
  track: { height: 8, borderRadius: 4, backgroundColor: "#E6EEF0", marginTop: 10, overflow: "hidden" },
  fill: { height: "100%", borderRadius: 4, backgroundColor: OC.primary },
  divider: { borderLeftWidth: 1, borderLeftColor: OC.hairline, paddingLeft: 12 },
  statNum: { fontFamily: OF.display, fontSize: 17, color: OC.text },
  statLabel: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 1 },
  section: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 8, marginBottom: 10 },
  secDot: { width: 26, height: 26, borderRadius: 13, borderWidth: 2.5, borderColor: "#CBD8DB", alignItems: "center", justifyContent: "center" },
  secDotDone: { backgroundColor: OC.primary, borderColor: OC.primary },
  secDotCur: { borderColor: OC.navy, borderWidth: 6 },
  secTitle: { flex: 1, fontFamily: OF.display, fontSize: 16, color: OC.text },
  secCount: { fontFamily: OF.display, fontSize: 13, color: OC.textMuted },
  sheetSub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  missRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 12, paddingHorizontal: 6, borderRadius: 14, borderBottomWidth: 1, borderBottomColor: OC.hairline },
  missDot: { width: 22, height: 22, borderRadius: 11, borderWidth: 2.5, borderColor: "#CBD8DB" },
  missTitle: { fontFamily: 'Urbanist-Bold', fontSize: 15, color: OC.text },
  missSub: { fontFamily: OF.body, fontSize: 12, color: OC.primaryDark, marginTop: 1 },
  sheetBtn: { height: 52, borderRadius: 18, backgroundColor: OC.navy, alignItems: "center", justifyContent: "center", marginTop: 14 },
  sheetBtnText: { fontFamily: OF.display, fontSize: 15, color: "#FFFFFF" },
  reviewCard: { flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 22, padding: 14, marginTop: 12 },
  reviewIcon: { width: 40, height: 40, borderRadius: 14, backgroundColor: "rgba(255,255,255,0.7)", alignItems: "center", justifyContent: "center" },
  reviewTitle: { fontFamily: OF.display, fontSize: 15 },
  reviewSub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 1 },
  reviewAction: { fontFamily: OF.display, fontSize: 14 },
});
