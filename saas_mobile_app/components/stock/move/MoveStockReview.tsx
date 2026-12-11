/**
 * Review screen of Move Stock: the scanned items (same rows, Clear All), a
 * "Movement Details" card with optional free-text From / To (with swap), optional
 * remarks, "Submit N items" and "Save as Draft".
 *
 * stock_movements has no location columns and there is no locations list, so From
 * and To are free text; the flow writes them into the movement notes on submit.
 */
import React, { useRef } from 'react';
import { View, Text, TextInput, StyleSheet, ScrollView, ActivityIndicator, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import * as haptics from '@/lib/haptics';
import type { MoveStockTokens } from './moveStockTheme';
import ScannedItemRow from './ScannedItemRow';
import { plural, stockLevel, type Direction, type QueuedItem } from './moveStockTypes';

interface Props {
  t: MoveStockTokens;
  items: QueuedItem[];
  direction: Direction;
  fromLocation: string;
  toLocation: string;
  remarks: string;
  onFromChange: (v: string) => void;
  onToChange: (v: string) => void;
  onRemarksChange: (v: string) => void;
  onChange: (id: string, changes: Partial<QueuedItem>) => void;
  onRemove: (item: QueuedItem) => void;
  onClearAll: () => void;
  onSubmit: () => void;
  onSaveDraft: () => void;
  onAddMore: () => void;
  submitting: boolean;
  progress: { done: number; total: number } | null;
  savingDraft: boolean;
  bottomPad: number;
}

export default function MoveStockReview({
  t, items, direction, fromLocation, toLocation, remarks, onFromChange, onToChange, onRemarksChange,
  onChange, onRemove, onClearAll, onSubmit, onSaveDraft, onAddMore, submitting, progress, savingDraft, bottomPad,
}: Props) {
  const scrollRef = useRef<ScrollView>(null);
  const detailsY = useRef(0);
  const remarksY = useRef(0);
  const itemsY = useRef(0);
  const rowY = useRef<Record<string, number>>({});
  const count = items.length;
  const overCount = items.filter(i => stockLevel(i, direction) === 'over').length;

  // Keep the focused field above the keyboard (the screen sits in a KeyboardAvoidingView).
  const reveal = (y: () => number) => {
    setTimeout(() => scrollRef.current?.scrollTo({ y: Math.max(0, y() - 12), animated: true }), Platform.OS === 'ios' ? 50 : 250);
  };

  const swap = () => {
    haptics.select();
    onFromChange(toLocation);
    onToChange(fromLocation);
  };

  const submitLabel = submitting && progress
    ? `Submitting ${progress.done}/${progress.total}…`
    : `Submit ${plural(count, 'item')}`;

  return (
    <ScrollView
      ref={scrollRef}
      style={{ flex: 1, backgroundColor: t.background }}
      contentContainerStyle={[styles.content, { paddingBottom: bottomPad + 16 }]}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      showsVerticalScrollIndicator={false}
    >
      {/* Items */}
      <View
        style={[styles.card, { backgroundColor: t.card, borderColor: t.border }]}
        onLayout={e => { itemsY.current = e.nativeEvent.layout.y; }}
      >
        <View style={styles.cardHead}>
          <Text style={[styles.cardTitle, { color: t.text }]}>Scanned Items ({count})</Text>
          <PressableScale disabled={submitting || count === 0} onPress={onClearAll} accessibilityLabel="Clear all scanned items" style={styles.linkBtn}>
            <Text style={[styles.link, { color: t.accent }]}>Clear All</Text>
          </PressableScale>
        </View>
        {count === 0 ? (
          <Text style={[styles.empty, { color: t.subtext }]}>No items yet. Go back and scan some.</Text>
        ) : (
          items.map((item, index) => (
            <View
              key={item.id}
              style={styles.rowWrap}
              onLayout={e => { rowY.current[item.id] = e.nativeEvent.layout.y; }}
            >
              <ScannedItemRow
                t={t}
                item={item}
                direction={direction}
                onChange={onChange}
                onRemove={onRemove}
                onQtyFocus={() => reveal(() => itemsY.current + (rowY.current[item.id] ?? 0) - 60)}
                disabled={submitting}
                last={index === items.length - 1}
              />
            </View>
          ))
        )}
        <PressableScale disabled={submitting} onPress={onAddMore} accessibilityLabel="Scan more items" style={[styles.addMore, { borderTopColor: t.divider }]}>
          <Ionicons name="scan-outline" size={18} color={t.accent} />
          <Text style={[styles.link, { color: t.accent }]}>Scan more items</Text>
        </PressableScale>
      </View>

      {overCount > 0 && (
        <View style={[styles.banner, { backgroundColor: t.dangerSoft }]}>
          <Ionicons name="alert-circle" size={18} color={t.danger} />
          <Text style={[styles.bannerText, { color: t.danger }]}>
            {plural(overCount, 'item')} {overCount === 1 ? 'has' : 'have'} less stock than the OUT quantity.
          </Text>
        </View>
      )}

      {/* Movement details */}
      <View
        style={[styles.card, { backgroundColor: t.card, borderColor: t.border }]}
        onLayout={e => { detailsY.current = e.nativeEvent.layout.y; }}
      >
        <View style={[styles.detailsHead, { backgroundColor: t.accentSoft }]}>
          <View style={[styles.detailsIcon, { backgroundColor: t.card }]}>
            <Ionicons name="swap-vertical" size={16} color={t.accent} />
          </View>
          <Text style={[styles.cardTitle, { color: t.text }]}>Movement Details</Text>
          <View style={[styles.dirBadge, { backgroundColor: direction === 'IN' ? t.inColor : t.outColor }]}>
            <Text style={[styles.dirBadgeText, { color: t.onDirection }]}>Stock {direction}</Text>
          </View>
        </View>

        <View style={styles.locations}>
          <View style={styles.locRow}>
            <Ionicons name="location-outline" size={22} color={t.subtext} style={styles.locIcon} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: t.subtext }]}>From Location <Text style={{ color: t.muted }}>(optional)</Text></Text>
              <TextInput
                value={fromLocation}
                onChangeText={onFromChange}
                onFocus={() => reveal(() => detailsY.current)}
                placeholder="e.g. Pantry - B Wing"
                placeholderTextColor={t.placeholder}
                editable={!submitting}
                maxLength={80}
                returnKeyType="next"
                style={[styles.input, { color: t.text, backgroundColor: t.inputBg, borderColor: t.border }]}
                accessibilityLabel="From location"
              />
            </View>
            <IconButton
              accessibilityLabel="Swap from and to"
              onPress={swap}
              haptic={false}
              disabled={submitting}
              style={[styles.swap, { backgroundColor: t.accentSoft, borderColor: t.accentBorder }]}
            >
              <Ionicons name="swap-vertical" size={20} color={t.accent} />
            </IconButton>
          </View>

          <View style={styles.locRow}>
            <Ionicons name="navigate-outline" size={20} color={t.subtext} style={styles.locIcon} />
            <View style={{ flex: 1 }}>
              <Text style={[styles.label, { color: t.subtext }]}>To Location <Text style={{ color: t.muted }}>(optional)</Text></Text>
              <TextInput
                value={toLocation}
                onChangeText={onToChange}
                onFocus={() => reveal(() => detailsY.current)}
                placeholder="e.g. Meeting Room 1"
                placeholderTextColor={t.placeholder}
                editable={!submitting}
                maxLength={80}
                style={[styles.input, { color: t.text, backgroundColor: t.inputBg, borderColor: t.border }]}
                accessibilityLabel="To location"
              />
            </View>
            <View style={styles.swapSpacer} />
          </View>
        </View>

        <View
          style={[styles.remarks, { borderTopColor: t.divider }]}
          onLayout={e => { remarksY.current = e.nativeEvent.layout.y; }}
        >
          <View style={styles.remarksHead}>
            <Ionicons name="chatbox-ellipses-outline" size={20} color={t.subtext} />
            <Text style={[styles.label, styles.remarksLabel, { color: t.subtext }]}>Remarks (Optional)</Text>
          </View>
          <TextInput
            value={remarks}
            onChangeText={onRemarksChange}
            onFocus={() => reveal(() => detailsY.current + remarksY.current)}
            placeholder="Add any remarks..."
            placeholderTextColor={t.placeholder}
            editable={!submitting}
            multiline
            maxLength={500}
            textAlignVertical="top"
            style={[styles.input, styles.multiline, { color: t.text, backgroundColor: t.inputBg, borderColor: t.border }]}
            accessibilityLabel="Remarks"
          />
          <Text style={[styles.note, { color: t.muted }]}>Locations and remarks are saved in the movement notes.</Text>
        </View>
      </View>

      {/* Actions */}
      <PressableScale
        disabled={submitting || count === 0}
        onPress={onSubmit}
        accessibilityLabel={`Submit ${plural(count, 'item')}`}
        style={[styles.primary, { backgroundColor: t.accent }]}
      >
        {submitting ? <ActivityIndicator size="small" color={t.onAccent} /> : <Ionicons name="paper-plane-outline" size={20} color={t.onAccent} />}
        <Text style={[styles.primaryText, { color: t.onAccent }]}>{submitLabel}</Text>
      </PressableScale>
      {submitting && progress ? (
        <View style={[styles.progressTrack, { backgroundColor: t.accentSoft }]}>
          <View style={[styles.progressFill, { backgroundColor: t.accent, width: `${Math.round((progress.done / Math.max(1, progress.total)) * 100)}%` }]} />
        </View>
      ) : null}
      <PressableScale
        disabled={submitting || savingDraft || count === 0}
        onPress={onSaveDraft}
        accessibilityLabel="Save as draft"
        style={[styles.secondary, { backgroundColor: t.segmentBg, borderColor: t.border }]}
      >
        {savingDraft ? <ActivityIndicator size="small" color={t.text} /> : <Ionicons name="document-outline" size={19} color={t.text} />}
        <Text style={[styles.secondaryText, { color: t.text }]}>Save as Draft</Text>
      </PressableScale>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 14 },
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingTop: 12 },
  cardTitle: { fontFamily: 'Urbanist-Bold', fontSize: 16, flexShrink: 1 },
  linkBtn: { paddingVertical: 6, paddingHorizontal: 2 },
  link: { fontFamily: 'Urbanist-Bold', fontSize: 14 },
  rowWrap: { paddingHorizontal: 16 },
  empty: { fontFamily: 'Urbanist-Regular', fontSize: 14, paddingHorizontal: 16, paddingVertical: 18 },
  addMore: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 13,
    borderTopWidth: StyleSheet.hairlineWidth,
    marginHorizontal: 16,
  },
  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 14 },
  bannerText: { flex: 1, fontFamily: 'Urbanist-SemiBold', fontSize: 13 },
  detailsHead: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 12 },
  detailsIcon: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  dirBadge: { marginLeft: 'auto', paddingHorizontal: 10, paddingVertical: 4, borderRadius: 10 },
  dirBadgeText: { fontFamily: 'Urbanist-Bold', fontSize: 11, letterSpacing: 0.3 },
  locations: { paddingHorizontal: 14, paddingTop: 12, gap: 12 },
  locRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 10 },
  locIcon: { width: 24, textAlign: 'center', marginBottom: 13 },
  label: { fontFamily: 'Urbanist-SemiBold', fontSize: 13, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: Platform.OS === 'ios' ? 13 : 10,
    fontFamily: 'Urbanist-Regular', fontSize: 15,
  },
  swap: { width: 46, height: 46, minWidth: 46, minHeight: 46, borderRadius: 12, borderWidth: 1 },
  swapSpacer: { width: 46 },
  remarks: { marginTop: 14, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 14, borderTopWidth: StyleSheet.hairlineWidth },
  remarksHead: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  remarksLabel: { marginBottom: 0 },
  multiline: { minHeight: 84 },
  note: { fontFamily: 'Urbanist-Regular', fontSize: 11, marginTop: 6 },
  primary: {
    height: 56,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    marginTop: 4,
  },
  primaryText: { fontFamily: 'Urbanist-Bold', fontSize: 16 },
  progressTrack: { height: 4, borderRadius: 2, overflow: 'hidden', marginTop: -6 },
  progressFill: { height: 4, borderRadius: 2 },
  secondary: {
    height: 52,
    borderRadius: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderWidth: StyleSheet.hairlineWidth,
  },
  secondaryText: { fontFamily: 'Urbanist-SemiBold', fontSize: 15 },
});
