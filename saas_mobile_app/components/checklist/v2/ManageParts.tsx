/**
 * Checklist "All runs" + "Templates" + template form, mobile Ops style (owner 2026-11-20:
 * "the UI is still boxy and web style, make it mobile style so it is easy to use").
 * Fields and flow stay the web ones (SOPCompletionHistory, SOPTemplateManager, SOPTemplateFormModal);
 * only the look changes: rounded white cards, teal selections, pill chips, native time picker.
 */
import React, { useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, TextInput, View, type StyleProp, type TextInputProps, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import DateTimePicker from '@react-native-community/datetimepicker';
import Animated, { FadeIn, FadeOut, LinearTransition, SlideInDown } from 'react-native-reanimated';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Search,
  Clock,
  ClipboardList,
  MoreHorizontal,
  Pause,
  Play,
  RotateCcw,
  ScanLine,
  Trash2,
  X,
} from 'lucide-react-native';
import { haptics } from '@/lib/haptics';
import { OC, OF, OR, TINT, shadowCard } from '@/components/ops/theme';
import type { Rect } from '@/components/ops/PopoverMenu';
import Tap from '@/components/ui/Tap';

/* ------------------------------------------------------------------ top bar */

export function ManageTopBar({ title, sub, onBack, onScan, topInset }: { title: string; sub?: string; onBack: () => void; onScan?: () => void; topInset: number }) {
  return (
    <View style={[m.top, { paddingTop: Math.max(topInset, 14) + 4 }]}>
      <Tap onPress={onBack} style={m.roundBtn} accessibilityLabel="Back" hitSlop={6}>
        <ChevronLeft size={22} color={OC.text} />
      </Tap>
      <View style={{ flex: 1, alignItems: 'center' }}>
        <Text style={m.topTitle} numberOfLines={1}>
          {title}
        </Text>
        {sub ? (
          <Text style={m.topSub} numberOfLines={1}>
            {sub}
          </Text>
        ) : null}
      </View>
      {onScan ? (
        <Tap onPress={onScan} style={m.roundBtn} accessibilityLabel="Scan a checklist QR" hitSlop={6}>
          <ScanLine size={19} color={OC.text} />
        </Tap>
      ) : (
        <View style={{ width: 42 }} />
      )}
    </View>
  );
}

/* ------------------------------------------------------------------ chips */

export function ChoiceChip({ label, active, onPress, count, tone = OC.navy, icon: Icon, small }: { label: string; active?: boolean; onPress: () => void; count?: number; tone?: string; icon?: any; small?: boolean }) {
  return (
    <Tap
      onPress={() => {
        if (!active) haptics.select();
        onPress();
      }}
      style={[m.chip, small && m.chipSm, active ? { backgroundColor: tone, borderColor: tone } : m.chipIdle]}
      accessibilityRole="button"
      accessibilityState={{ selected: !!active }}
    >
      {Icon ? <Icon size={small ? 13 : 14} color={active ? '#fff' : OC.textMuted} strokeWidth={2.2} /> : null}
      <Text style={[m.chipText, small && { fontSize: 13 }, { color: active ? '#fff' : OC.text }]} numberOfLines={1}>
        {label}
      </Text>
      {count != null ? (
        <View style={[m.chipCount, { backgroundColor: active ? 'rgba(255,255,255,0.22)' : OC.hairline }]}>
          <Text style={[m.chipCountText, { color: active ? '#fff' : OC.textMuted }]}>{count}</Text>
        </View>
      ) : null}
    </Tap>
  );
}

/** On/off option inside a step (Photo, Comment, Optional). */
export function ToggleChip({ label, on, onPress, icon: Icon, tone = OC.navy }: { label: string; on: boolean; onPress: () => void; icon?: any; tone?: string }) {
  return (
    <Tap
      onPress={() => {
        haptics.select();
        onPress();
      }}
      style={[m.toggle, on ? { backgroundColor: tone + '14', borderColor: tone } : m.chipIdle]}
      accessibilityRole="switch"
      accessibilityState={{ checked: on }}
    >
      <View style={[m.toggleBox, on ? { backgroundColor: tone, borderColor: tone } : { borderColor: OC.textSoft }]}>{on ? <Check size={11} color="#fff" strokeWidth={3} /> : null}</View>
      {Icon ? <Icon size={14} color={on ? tone : OC.textMuted} /> : null}
      <Text style={[m.toggleText, { color: on ? tone : OC.text }]}>{label}</Text>
    </Tap>
  );
}

/* ------------------------------------------------------------------ form pieces */

export function FormSection({ title, sub, right, children, style }: { title: string; sub?: string; right?: React.ReactNode; children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[m.section, style]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
        <View style={{ flex: 1 }}>
          <Text style={m.sectionTitle}>{title}</Text>
          {sub ? <Text style={m.sectionSub}>{sub}</Text> : null}
        </View>
        {right}
      </View>
      {children}
    </View>
  );
}

export function FieldLabel({ children, hint }: { children: React.ReactNode; hint?: string }) {
  return (
    <Text style={m.label}>
      {children}
      {hint ? <Text style={m.labelHint}>{`  ${hint}`}</Text> : null}
    </Text>
  );
}

export function OInput(props: TextInputProps & { multiline?: boolean }) {
  const [focus, setFocus] = useState(false);
  return (
    <TextInput
      placeholderTextColor={OC.textSoft}
      {...props}
      onFocus={(e) => {
        setFocus(true);
        props.onFocus?.(e);
      }}
      onBlur={(e) => {
        setFocus(false);
        props.onBlur?.(e);
      }}
      style={[m.input, props.multiline && m.inputMulti, focus && m.inputFocus, props.style]}
    />
  );
}

const pad = (n: number) => String(n).padStart(2, '0');
function hhmmToDate(v?: string | null) {
  const d = new Date();
  const mt = /^(\d{1,2}):(\d{2})/.exec(v || '');
  d.setHours(mt ? Number(mt[1]) : 9, mt ? Number(mt[2]) : 0, 0, 0);
  return d;
}
export function t12(v?: string | null) {
  const mt = /^(\d{1,2}):(\d{2})/.exec(v || '');
  if (!mt) return '';
  const h = Number(mt[1]);
  return `${((h + 11) % 12) + 1}:${mt[2]} ${h < 12 ? 'AM' : 'PM'}`;
}

/** A time box that opens the phone's clock picker and stores "HH:MM" (same value the web form saves). */
export function TimeField({ value, onChange, placeholder = 'Pick time', compact }: { value?: string | null; onChange: (v: string) => void; placeholder?: string; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(() => hhmmToDate(value));
  const has = !!t12(value);
  return (
    <>
      <Tap
        onPress={() => {
          setDraft(hhmmToDate(value));
          setOpen(true);
        }}
        style={[m.time, compact && { height: 42 }]}
        accessibilityRole="button"
        accessibilityLabel={has ? `Time ${t12(value)}` : placeholder}
      >
        <Clock size={15} color={has ? OC.navy : OC.textSoft} />
        <Text style={[m.timeText, !has && { color: OC.textSoft }]} numberOfLines={1}>
          {has ? t12(value) : placeholder}
        </Text>
        {has ? (
          <Tap onPress={() => onChange('')} hitSlop={10} accessibilityLabel="Clear time">
            <X size={14} color={OC.textSoft} />
          </Tap>
        ) : null}
      </Tap>
      {open && Platform.OS === 'android' ? (
        <DateTimePicker
          value={draft}
          mode="time"
          onChange={(e, d) => {
            setOpen(false);
            if (e.type === 'set' && d) onChange(`${pad(d.getHours())}:${pad(d.getMinutes())}`);
          }}
        />
      ) : null}
      {Platform.OS === 'ios' ? (
        <Modal visible={open} transparent animationType="slide" onRequestClose={() => setOpen(false)}>
          <Tap style={m.iosBackdrop} onPress={() => setOpen(false)} />
          <View style={m.iosSheet}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8 }}>
              <Tap onPress={() => setOpen(false)}>
                <Text style={[m.iosBtn, { color: OC.textMuted }]}>Cancel</Text>
              </Tap>
              <Tap
                onPress={() => {
                  setOpen(false);
                  onChange(`${pad(draft.getHours())}:${pad(draft.getMinutes())}`);
                }}
              >
                <Text style={[m.iosBtn, { color: OC.navy }]}>Done</Text>
              </Tap>
            </View>
            <DateTimePicker value={draft} mode="time" display="spinner" onChange={(_e, d) => d && setDraft(d)} themeVariant="light" />
          </View>
        </Modal>
      ) : null}
    </>
  );
}

export { SelectField, DateField, type SelectOption } from '@/components/ops/Select';

/* ------------------------------------------------------------------ step card (form) */

export function StepCard({
  index,
  title,
  typeLabel,
  tags,
  open,
  onToggle,
  onRemove,
  children,
}: {
  index: number;
  title: string;
  typeLabel: string;
  tags: string[];
  open: boolean;
  onToggle: () => void;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  return (
    // Plain Views: Reanimated entering/layout animations do not run inside an Android <Modal> (the form),
    // which left the opened step blank on the realme (2026-11-21).
    <View style={[m.step, open && m.stepOpen]}>
      <Tap onPress={onToggle} style={m.stepHead} accessibilityRole="button" accessibilityState={{ expanded: open }} accessibilityLabel={`Step ${index + 1} ${title || 'untitled'}`}>
        <View style={[m.stepNum, open && { backgroundColor: OC.navy }]}>
          <Text style={[m.stepNumText, open && { color: '#fff' }]}>{index + 1}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={[m.stepTitle, !title && { color: OC.textSoft }]} numberOfLines={1}>
            {title || 'Untitled step'}
          </Text>
          <Text style={m.stepMeta} numberOfLines={1}>
            {[typeLabel, ...tags].join(' · ')}
          </Text>
        </View>
        <ChevronDown size={18} color={OC.textMuted} style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }} />
      </Tap>
      {open ? (
        <View style={m.stepBody}>
          {children}
          <Tap onPress={onRemove} style={m.stepRemove} accessibilityLabel={`Remove step ${index + 1}`}>
            <Trash2 size={15} color={OC.error} />
            <Text style={m.stepRemoveText}>Remove step</Text>
          </Tap>
        </View>
      ) : null}
    </View>
  );
}

/* ------------------------------------------------------------------ list cards (All runs / Templates) */

const STATUS: Record<string, { label: string; fg: string; bg: string; icon: any }> = {
  due: { label: 'Due now', fg: OC.warningText, bg: TINT.amber.bg, icon: Clock },
  missed: { label: 'Missed', fg: OC.errorText, bg: TINT.red.bg, icon: AlertCircle },
  completed: { label: 'Done', fg: OC.successText, bg: TINT.green.bg, icon: Check },
  upcoming: { label: 'Upcoming', fg: '#2563EB', bg: TINT.blue.bg, icon: Clock },
  paused: { label: 'Paused', fg: OC.textMuted, bg: TINT.slate.bg, icon: Pause },
  late: { label: 'Late', fg: OC.warningText, bg: TINT.amber.bg, icon: Clock },
};

export function StatusPill({ status }: { status: string }) {
  const s = STATUS[status] || STATUS.upcoming;
  return (
    <View style={[m.pill, { backgroundColor: s.bg }]}>
      <Text style={[m.pillText, { color: s.fg }]}>{s.label}</Text>
    </View>
  );
}

function Disc({ status, icon }: { status: string; icon?: any }) {
  const s = STATUS[status] || STATUS.upcoming;
  const Icon = icon || s.icon;
  return (
    <View style={[m.disc, { backgroundColor: s.bg }]}>
      <Icon size={19} color={s.fg} strokeWidth={2.3} />
    </View>
  );
}

function ActionPill({ label, icon: Icon, onPress, tone = OC.navy }: { label: string; icon: any; onPress: () => void; tone?: string }) {
  return (
    <Tap
      onPress={() => {
        haptics.tap();
        onPress();
      }}
      style={[m.action, { backgroundColor: tone }]}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={4}
    >
      <Icon size={13} color="#fff" strokeWidth={2.4} />
      <Text style={m.actionText}>{label}</Text>
    </Tap>
  );
}

/** A finished run (tap opens the run detail). */
export function RunCard({ title, time, by, late, onPress }: { title: string; time: string; by: string; late?: boolean; onPress: () => void }) {
  return (
    <Tap scaleTo={0.985} onPress={onPress} style={({ pressed }) => [m.card, pressed && m.pressed]} accessibilityRole="button" accessibilityLabel={`${title}, done ${time} by ${by}`}>
      <Disc status={late ? 'late' : 'completed'} icon={Check} />
      <View style={{ flex: 1 }}>
        <Text style={m.cardTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={m.cardMeta} numberOfLines={1}>
          {time} · {by}
        </Text>
      </View>
      <StatusPill status={late ? 'late' : 'completed'} />
      <ChevronRight size={17} color={OC.textSoft} />
    </Tap>
  );
}

/** A checklist that is due / upcoming / paused (Start or Resume). */
export function DueCard({ title, meta, status, note, resume, onStart, onPress }: { title: string; meta: string; status: string; note?: string; resume?: boolean; onStart: () => void; onPress?: () => void }) {
  return (
    <Tap scaleTo={0.985} onPress={onPress} disabled={!onPress} style={({ pressed }) => [m.card, pressed && onPress && m.pressed]}>
      <Disc status={status} icon={ClipboardList} />
      <View style={{ flex: 1 }}>
        <Text style={m.cardTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={m.cardMeta} numberOfLines={1}>
          {meta}
        </Text>
        {note ? (
          <Text style={[m.cardMeta, { color: status === 'due' ? OC.warningText : OC.navy, marginTop: 2 }]} numberOfLines={1}>
            {note}
          </Text>
        ) : null}
      </View>
      <View style={{ alignItems: 'flex-end', gap: 6 }}>
        <StatusPill status={status} />
        <ActionPill label={resume ? 'Resume' : 'Start'} icon={Play} onPress={onStart} />
      </View>
    </Tap>
  );
}

/** A slot nobody filled (Late entry). */
export function MissedCard({ title, meta, onLateEntry }: { title: string; meta: string; onLateEntry: () => void }) {
  return (
    <View style={m.card}>
      <Disc status="missed" />
      <View style={{ flex: 1 }}>
        <Text style={m.cardTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={m.cardMeta} numberOfLines={2}>
          {meta}
        </Text>
      </View>
      <ActionPill label="Late entry" icon={RotateCcw} onPress={onLateEntry} tone={OC.error} />
    </View>
  );
}

/** "2026-11-21" → "Today · Sat 21 Nov", "Yesterday · Fri 20 Nov", "Thu 19 Nov" (other labels pass through). */
export function dayLabel(label: string) {
  const mt = /^(\d{4})-(\d{2})-(\d{2})$/.exec(label || '');
  if (!mt) return label;
  const d = new Date(Number(mt[1]), Number(mt[2]) - 1, Number(mt[3]));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const diff = Math.round((today.getTime() - d.getTime()) / 86400000);
  const txt = d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) }).replace(',', '');
  return diff === 0 ? `Today · ${txt}` : diff === 1 ? `Yesterday · ${txt}` : txt;
}

export function DayHeader({ label }: { label: string }) {
  return <Text style={m.dayHeader}>{dayLabel(label)}</Text>;
}

/** Template row in the manager: one Start button, everything else in the ⋯ menu. */
export function TemplateRow({
  title,
  meta,
  status,
  resume,
  stepCount,
  onStart,
  onMenu,
  onPress,
}: {
  title: string;
  meta: string;
  status: string;
  resume?: boolean;
  stepCount?: number;
  onStart: () => void;
  onMenu: (r: Rect) => void;
  onPress?: () => void;
}) {
  const ref = useRef<any>(null);
  return (
    <Tap scaleTo={0.985} onPress={onPress} style={({ pressed }) => [m.card, pressed && m.pressed]} accessibilityRole="button" accessibilityLabel={`Edit ${title}`}>
      <Disc status={status} icon={ClipboardList} />
      <View style={{ flex: 1 }}>
        <Text style={m.cardTitle} numberOfLines={1}>
          {title}
        </Text>
        <Text style={m.cardMeta} numberOfLines={1}>
          {meta}
          {stepCount != null ? ` · ${stepCount} step${stepCount === 1 ? '' : 's'}` : ''}
        </Text>
        <View style={{ flexDirection: 'row', marginTop: 6 }}>
          <StatusPill status={status} />
        </View>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 8 }}>
        <View ref={ref} collapsable={false}>
          <Tap
            onPress={() => {
              haptics.tap();
              ref.current?.measureInWindow((x, y, width, height) => onMenu({ x, y, width, height }));
            }}
            style={m.moreBtn}
            hitSlop={8}
            accessibilityLabel={`More actions for ${title}`}
          >
            <MoreHorizontal size={18} color={OC.text} />
          </Tap>
        </View>
        {status !== 'paused' ? <ActionPill label={resume ? 'Resume' : 'Start'} icon={Play} onPress={onStart} /> : null}
      </View>
    </Tap>
  );
}

/** Big tappable tool row (AI Layout, Daily report, Vision Lab…). */
export function ToolRow({ icon: Icon, title, sub, tone = OC.navy, bg = TINT.slate.bg, onPress, right }: { icon: any; title: string; sub?: string; tone?: string; bg?: string; onPress?: () => void; right?: React.ReactNode }) {
  return (
    <Tap scaleTo={0.985} onPress={onPress} disabled={!onPress} style={({ pressed }) => [m.card, pressed && onPress && m.pressed]} accessibilityRole="button" accessibilityLabel={title}>
      <View style={[m.disc, { backgroundColor: bg }]}>
        <Icon size={19} color={tone} />
      </View>
      <View style={{ flex: 1 }}>
        <Text style={m.cardTitle}>{title}</Text>
        {sub ? (
          <Text style={m.cardMeta} numberOfLines={2}>
            {sub}
          </Text>
        ) : null}
      </View>
      {right ?? (onPress ? <ChevronRight size={17} color={OC.textSoft} /> : null)}
    </Tap>
  );
}

export const manageStyles = StyleSheet.create({
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, paddingHorizontal: 14, borderRadius: OR.md, backgroundColor: OC.card, borderWidth: 1, borderColor: OC.border },
  searchInput: { flex: 1, fontFamily: OF.body, fontSize: 14, color: OC.text, paddingVertical: 0 },
  primaryBtn: { height: 52, borderRadius: OR.lg, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8 },
  primaryBtnText: { fontFamily: OF.display, fontSize: 15, color: '#fff' },
  newBtn: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, paddingHorizontal: 14, borderRadius: OR.pill, backgroundColor: OC.navy },
  newBtnText: { fontFamily: OF.display, fontSize: 13, color: '#fff' },
  addStep: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, height: 50, borderRadius: OR.md, borderWidth: 1.5, borderStyle: 'dashed', borderColor: OC.primary, backgroundColor: '#F6FAFA' },
  addStepText: { fontFamily: OF.display, fontSize: 14, color: OC.navy },
});

const m = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 10, backgroundColor: OC.bg },
  roundBtn: { width: 42, height: 42, borderRadius: 21, backgroundColor: OC.card, alignItems: 'center', justifyContent: 'center', ...shadowCard },
  topTitle: { fontFamily: OF.display, fontSize: 17, color: OC.text },
  topSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 1 },

  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, height: 38, paddingHorizontal: 14, borderRadius: OR.pill, borderWidth: 1 },
  chipSm: { height: 34, paddingHorizontal: 12 },
  chipIdle: { backgroundColor: OC.card, borderColor: OC.border },
  chipText: { fontFamily: OF.body, fontSize: 14 },
  chipCount: { minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  chipCountText: { fontFamily: OF.display, fontSize: 11 },

  toggle: { flexDirection: 'row', alignItems: 'center', gap: 7, height: 38, paddingHorizontal: 12, borderRadius: OR.pill, borderWidth: 1 },
  toggleBox: { width: 17, height: 17, borderRadius: 5, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  toggleText: { fontFamily: OF.body, fontSize: 13 },

  section: { backgroundColor: OC.card, borderRadius: OR.lg, padding: 16, marginBottom: 12, ...shadowCard },
  sectionTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  sectionSub: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  label: { fontFamily: 'Urbanist-Bold', fontSize: 13, color: OC.textMuted, marginBottom: 7, marginTop: 4 },
  labelHint: { fontFamily: 'Urbanist-SemiBold', color: OC.textSoft },
  input: { minHeight: 48, borderRadius: OR.md, backgroundColor: '#F7F9FA', borderWidth: 1, borderColor: OC.border, paddingHorizontal: 14, paddingVertical: 12, fontFamily: OF.body, fontSize: 15, color: OC.text, marginBottom: 12 },
  inputMulti: { minHeight: 84, textAlignVertical: 'top' },
  inputFocus: { borderColor: OC.navy, backgroundColor: OC.card },

  time: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, height: 48, borderRadius: OR.md, backgroundColor: '#F7F9FA', borderWidth: 1, borderColor: OC.border, paddingHorizontal: 12 },
  timeText: { flex: 1, fontFamily: OF.body, fontSize: 15, color: OC.text },
  iosBackdrop: { flex: 1, backgroundColor: 'rgba(13,48,54,0.25)' },
  iosSheet: { backgroundColor: OC.card, borderTopLeftRadius: OR.xl, borderTopRightRadius: OR.xl, paddingHorizontal: 16, paddingBottom: 34, paddingTop: 8 },
  iosBtn: { fontFamily: OF.display, fontSize: 15 },

  select: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, borderRadius: OR.md, backgroundColor: '#F7F9FA', borderWidth: 1, borderColor: OC.border, paddingHorizontal: 14, marginBottom: 12 },
  selectText: { flex: 1, fontFamily: OF.body, fontSize: 15, color: OC.text },
  selectCount: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  selectCountText: { fontFamily: OF.display, fontSize: 11, color: '#fff' },
  sheetBackdrop: { ...StyleSheet.absoluteFill, backgroundColor: 'rgba(13,48,54,0.32)' },
  sheetWrap: { flex: 1, justifyContent: 'flex-end' },
  sheet: { backgroundColor: OC.card, borderTopLeftRadius: OR.xl, borderTopRightRadius: OR.xl, paddingHorizontal: 16, paddingTop: 8 },
  sheetHandle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: OC.border, marginBottom: 12 },
  sheetDone: { height: 36, paddingHorizontal: 16, borderRadius: OR.pill, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  sheetDoneText: { fontFamily: OF.display, fontSize: 13, color: '#fff' },
  sheetSearch: { flexDirection: 'row', alignItems: 'center', gap: 8, height: 46, paddingHorizontal: 14, borderRadius: OR.md, backgroundColor: '#F7F9FA', borderWidth: 1, borderColor: OC.border, marginBottom: 6 },
  selRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 6, borderBottomWidth: 1, borderBottomColor: OC.hairline },
  selLabel: { fontFamily: OF.body, fontSize: 15, color: OC.text },
  step: { backgroundColor: OC.card, borderRadius: OR.md, borderWidth: 1, borderColor: OC.border, marginBottom: 10, overflow: 'hidden' },
  stepOpen: { borderColor: OC.primary },
  stepHead: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  stepNum: { width: 30, height: 30, borderRadius: 15, backgroundColor: OC.hairline, alignItems: 'center', justifyContent: 'center' },
  stepNumText: { fontFamily: OF.display, fontSize: 13, color: OC.text },
  stepTitle: { fontFamily: OF.display, fontSize: 14, color: OC.text },
  stepMeta: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 1 },
  stepRemove: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, height: 42, marginTop: 14, borderRadius: OR.md, backgroundColor: TINT.red.bg },
  stepRemoveText: { fontFamily: OF.display, fontSize: 13, color: OC.errorText },
  stepBody: { paddingHorizontal: 12, paddingBottom: 14, borderTopWidth: 1, borderTopColor: OC.hairline, paddingTop: 12 },

  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: OC.card, borderRadius: OR.lg, padding: 14, marginBottom: 10, ...shadowCard },
  pressed: { opacity: 0.85, transform: [{ scale: 0.99 }] },
  disc: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  cardMeta: { fontFamily: OF.body, fontSize: 12, color: OC.textMuted, marginTop: 2 },
  pill: { paddingHorizontal: 9, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', alignSelf: 'flex-start' },
  pillText: { fontFamily: OF.display, fontSize: 11, letterSpacing: 0.2 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, paddingHorizontal: 12, borderRadius: OR.pill },
  actionText: { fontFamily: OF.display, fontSize: 12, color: '#fff' },
  moreBtn: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: OC.hairline },
  dayHeader: { fontFamily: OF.display, fontSize: 12, color: OC.textMuted, letterSpacing: 0.6, textTransform: 'uppercase', marginTop: 14, marginBottom: 8, marginLeft: 4 },
});
