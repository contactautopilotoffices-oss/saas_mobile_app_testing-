/**
 * Move Stock — scan several items and record their stock movements together.
 *
 * Two screens inside one full-screen modal:
 *   scan   — Camera / Photo / Manual sources, Stock IN / OUT, and a draggable
 *            "Scanned Items" panel with "Review & Submit (N items) →"
 *   review — the same rows, Movement Details (free-text From / To), remarks,
 *            "Submit N items" and "Save as Draft"; slides in from the right.
 *
 * Server calls are unchanged: stockService.scanBarcode for lookups and one
 * stockService.recordMovement (POST /api/stock/movements) per item. From / To and
 * remarks go into that route's existing `notes` field.
 *
 * Android back: review → scan → close (asks before dropping unsaved items).
 * Drafts are kept per property on the device (components/stock/move/moveStockDraft).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Modal,
  View,
  StyleSheet,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  useWindowDimensions,
  LayoutChangeEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from 'react-native-reanimated';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { StatusBar } from 'expo-status-bar';
import { stockService, cleanStockError } from '@/services/stockService';
import { AppToast } from '@/components/ui/AppToast';
import { toast } from '@/lib/toast';
import { friendlyError } from '@/lib/errors';
import * as haptics from '@/lib/haptics';
import { cleanUnitLabel, formatQty } from './stockUnits';
import { useMoveStockTokens } from './move/moveStockTheme';
import {
  baseQty,
  buildMovementNotes,
  itemCodes,
  plural,
  toDbAction,
  type Direction,
  type MoveStockDraft,
  type MoveStockItem,
  type QueuedItem,
  type ScanSource,
} from './move/moveStockTypes';
import { clearMoveStockDraft, draftAge, loadMoveStockDraft, saveMoveStockDraft } from './move/moveStockDraft';
import { MoveStockHeader, SourceSwitch, DirectionToggle } from './move/MoveStockControls';
import ScanCameraView from './move/ScanCameraView';
import ScannedItemsPanel from './move/ScannedItemsPanel';
import ManualEntry from './move/ManualEntry';
import PhotoSource from './move/PhotoSource';
import MoveStockReview from './move/MoveStockReview';

interface StockScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  propertyId: string;
  userId?: string;
}

type Screen = 'scan' | 'review';

/** A held code is counted once; it counts again after it has been out of view this long. */
const SAME_CODE_REARM_MS = 1500;
/** Short pause between two different codes. */
const NEXT_CODE_COOLDOWN_MS = 600;
/** An unknown code is not looked up / reported again for this long. */
const UNKNOWN_CODE_MS = 4000;

/** Same default note as before the redesign ("Scanned via mobile (CAMERA)"). */
const scanModeLabel = (mode: ScanSource) => (mode === 'photo' ? 'GALLERY' : mode.toUpperCase());

/** ApiResponse.error can be a string or an Error. */
const errorText = (e: unknown): string | undefined =>
  typeof e === 'string' ? e : e instanceof Error ? e.message : undefined;

const signatureOf = (direction: Direction, items: QueuedItem[], from: string, to: string, remarks: string) =>
  JSON.stringify({
    d: direction,
    i: items.map(i => [i.id, i.qty, i.entryUnit]),
    f: from.trim(),
    t: to.trim(),
    r: remarks.trim(),
  });

export default function StockScannerModal({ isOpen, onClose, propertyId, userId }: StockScannerModalProps) {
  const insets = useSafeAreaInsets();
  const t = useMoveStockTokens();
  const { width: windowWidth } = useWindowDimensions();
  const compact = windowWidth < 380;

  const [screen, setScreen] = useState<Screen>('scan');
  const [source, setSource] = useState<ScanSource>('camera');
  const [direction, setDirection] = useState<Direction>('IN');
  const [queue, setQueue] = useState<QueuedItem[]>([]);
  const [fromLocation, setFromLocation] = useState('');
  const [toLocation, setToLocation] = useState('');
  const [remarks, setRemarks] = useState('');
  const [busyCount, setBusyCount] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [savingDraft, setSavingDraft] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  const [savedSig, setSavedSig] = useState<string | null>(null);
  const [flash, setFlash] = useState<{ text: string; kind: 'ok' | 'error' } | null>(null);
  const [bodyH, setBodyH] = useState(0);
  const [panelH, setPanelH] = useState(0);
  const [collapseKey, setCollapseKey] = useState(0);
  const [keyboardUp, setKeyboardUp] = useState(false);

  const queueRef = useRef<QueuedItem[]>([]);
  queueRef.current = queue;
  const openRef = useRef(isOpen);
  openRef.current = isOpen;
  const submittingRef = useRef(false);
  /** scanned value → item id, so repeat scans skip the lookup. */
  const codeIndexRef = useRef<Map<string, string>>(new Map());
  const pendingRef = useRef<Set<string>>(new Set());
  const unknownRef = useRef<Map<string, number>>(new Map());
  const lastScanRef = useRef<{ code: string; seenAt: number; acceptedAt: number } | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const signature = useMemo(
    () => signatureOf(direction, queue, fromLocation, toLocation, remarks),
    [direction, queue, fromLocation, toLocation, remarks],
  );
  const unsaved = queue.length > 0 && signature !== savedSig;

  // ── Screen slide (UI thread) ───────────────────────────────────────────────
  const slide = useSharedValue(0); // 0 scan, 1 review
  const goTo = useCallback(
    (next: Screen) => {
      Keyboard.dismiss();
      setScreen(next);
      slide.value = withTiming(next === 'review' ? 1 : 0, { duration: 280, easing: Easing.out(Easing.cubic) });
    },
    [slide],
  );
  const scanLayerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: -slide.value * windowWidth * 0.3 }],
    opacity: 1 - slide.value * 0.4,
  }));
  const reviewLayerStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: (1 - slide.value) * windowWidth }],
  }));

  // ── Keyboard (drop the bottom safe-area padding while it is up) ─────────────
  useEffect(() => {
    if (!isOpen) return;
    const showEvt = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvt = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const s1 = Keyboard.addListener(showEvt, () => setKeyboardUp(true));
    const s2 = Keyboard.addListener(hideEvt, () => setKeyboardUp(false));
    return () => {
      s1.remove();
      s2.remove();
    };
  }, [isOpen]);
  const bottomPad = keyboardUp ? 0 : insets.bottom;

  // ── Open: reset, then offer the saved draft ────────────────────────────────
  const applyDraft = useCallback((d: MoveStockDraft) => {
    setDirection(d.direction);
    setQueue(d.items);
    setFromLocation(d.fromLocation);
    setToLocation(d.toLocation);
    setRemarks(d.remarks);
    const index = new Map<string, string>();
    d.items.forEach(i => itemCodes(i).forEach(c => index.set(c, i.id)));
    codeIndexRef.current = index;
    setSavedSig(signatureOf(d.direction, d.items, d.fromLocation, d.toLocation, d.remarks));
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    setScreen('scan');
    slide.value = 0;
    setSource('camera');
    setDirection('IN');
    setQueue([]);
    setFromLocation('');
    setToLocation('');
    setRemarks('');
    setBusyCount(0);
    setSubmitting(false);
    setProgress(null);
    setSavedSig(null);
    setHasDraft(false);
    setFlash(null);
    setPanelH(0);
    submittingRef.current = false;
    codeIndexRef.current = new Map();
    pendingRef.current = new Set();
    unknownRef.current = new Map();
    lastScanRef.current = null;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    loadMoveStockDraft(propertyId).then(d => {
      if (cancelled || !d) return;
      if (!d.items.length) {
        clearMoveStockDraft(propertyId);
        return;
      }
      setHasDraft(true);
      // Let the modal finish sliding in before the question appears.
      timer = setTimeout(() => {
        if (cancelled) return;
        Alert.alert(
          'Resume draft?',
          `${plural(d.items.length, 'item')} for Stock ${d.direction}, saved ${draftAge(d.savedAt)}.`,
          [
            {
              text: 'Discard draft',
              style: 'destructive',
              onPress: () => {
                clearMoveStockDraft(propertyId);
                setHasDraft(false);
                setSavedSig(null);
              },
            },
            { text: 'Resume', onPress: () => applyDraft(d) },
          ],
          { cancelable: false },
        );
      }, 350);
    });
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, propertyId]);

  useEffect(() => () => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
  }, []);

  const showFlash = useCallback((text: string, kind: 'ok' | 'error') => {
    if (flashTimer.current) clearTimeout(flashTimer.current);
    setFlash({ text, kind });
    flashTimer.current = setTimeout(() => setFlash(null), 1600);
  }, []);

  // ── Queue edits ────────────────────────────────────────────────────────────
  const addItem = useCallback(
    (item: MoveStockItem, mode: ScanSource) => {
      const existing = queueRef.current.find(q => q.id === item.id);
      itemCodes(item).forEach(c => codeIndexRef.current.set(c, item.id));
      if (existing) {
        setQueue(prev => prev.map(q => (q.id === item.id ? { ...q, qty: q.qty + 1, qtyText: undefined, error: undefined } : q)));
        showFlash(`${item.name} × ${formatQty(existing.qty + 1)}`, 'ok');
      } else {
        const entry: QueuedItem = {
          id: item.id,
          name: item.name,
          item_code: item.item_code,
          category: item.category ?? null,
          quantity: Number(item.quantity) || 0,
          unit: item.unit ?? null,
          barcode: item.barcode ?? null,
          min_threshold: item.min_threshold ?? null,
          image_url: item.image_url ?? null,
          qty: 1,
          entryUnit: 'base',
          scanMode: mode,
        };
        // Two adds in one tick (a photo with the same code twice) still count twice.
        setQueue(prev =>
          prev.some(q => q.id === item.id)
            ? prev.map(q => (q.id === item.id ? { ...q, qty: q.qty + 1, qtyText: undefined } : q))
            : [...prev, entry],
        );
        showFlash(`${item.name} added`, 'ok');
      }
      haptics.success();
    },
    [showFlash],
  );

  const updateItem = useCallback((id: string, changes: Partial<QueuedItem>) => {
    setQueue(prev => prev.map(q => (q.id === id ? { ...q, ...changes } : q)));
  }, []);

  const removeItem = useCallback((item: QueuedItem) => {
    codeIndexRef.current.forEach((id, code) => {
      if (id === item.id) codeIndexRef.current.delete(code);
    });
    setQueue(prev => prev.filter(q => q.id !== item.id));
  }, []);

  const clearAll = useCallback(() => {
    const n = queueRef.current.length;
    if (!n) return;
    haptics.warning();
    Alert.alert('Clear all items?', `Remove ${plural(n, 'scanned item')} from the list?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Clear All',
        style: 'destructive',
        onPress: () => {
          setQueue([]);
          codeIndexRef.current = new Map();
          lastScanRef.current = null;
        },
      },
    ]);
  }, []);

  // ── Lookup (camera, photo and manual code all use stockService.scanBarcode) ─
  const lookupAndAdd = useCallback(
    async (raw: string, mode: ScanSource): Promise<boolean> => {
      const code = raw.trim();
      if (!code) return false;

      const knownId = codeIndexRef.current.get(code);
      const known = knownId ? queueRef.current.find(q => q.id === knownId) : undefined;
      if (known) {
        addItem(known, mode);
        return true;
      }
      if (pendingRef.current.has(code)) return false;

      pendingRef.current.add(code);
      setBusyCount(c => c + 1);
      let res: Awaited<ReturnType<typeof stockService.scanBarcode>> | null = null;
      try {
        res = await stockService.scanBarcode(propertyId, code);
      } catch {
        res = null;
      } finally {
        pendingRef.current.delete(code);
        setBusyCount(c => Math.max(0, c - 1));
      }
      if (!openRef.current) return false;

      const item = res?.success ? (res.data?.item as MoveStockItem | undefined) : undefined;
      if (item) {
        addItem(item, mode);
        return true;
      }
      if (res && res.status === 404) {
        unknownRef.current.set(code, Date.now());
        showFlash('No item for this code', 'error');
        toast.error('No item found', `"${code}" is not in this property's stock list.`);
      } else {
        showFlash('Lookup failed', 'error');
        toast.error(friendlyError(res?.error ?? new Error('Network request failed'), 'Could not look up this code'));
      }
      return false;
    },
    [propertyId, addItem, showFlash],
  );

  const onCameraScan = useCallback(
    (data: string) => {
      const code = (data || '').trim();
      if (!code || submittingRef.current) return;
      const now = Date.now();
      const last = lastScanRef.current;
      if (last && last.code === code) {
        const gap = now - last.seenAt;
        last.seenAt = now;
        if (gap < SAME_CODE_REARM_MS) return; // still in view: count once
      } else if (last && now - last.acceptedAt < NEXT_CODE_COOLDOWN_MS) {
        return;
      }
      const unknownAt = unknownRef.current.get(code);
      if (unknownAt && now - unknownAt < UNKNOWN_CODE_MS) {
        lastScanRef.current = { code, seenAt: now, acceptedAt: last?.acceptedAt ?? 0 };
        return;
      }
      lastScanRef.current = { code, seenAt: now, acceptedAt: now };
      lookupAndAdd(code, 'camera');
    },
    [lookupAndAdd],
  );

  // ── Draft ──────────────────────────────────────────────────────────────────
  const saveDraft = useCallback(async (): Promise<boolean> => {
    if (!queueRef.current.length) return false;
    setSavingDraft(true);
    try {
      await saveMoveStockDraft(propertyId, {
        direction,
        items: queueRef.current,
        fromLocation,
        toLocation,
        remarks,
      });
      setSavedSig(signatureOf(direction, queueRef.current, fromLocation, toLocation, remarks));
      setHasDraft(true);
      toast.success('Draft saved', `${plural(queueRef.current.length, 'item')} will be here next time you open Move Stock.`);
      return true;
    } catch (err) {
      toast.fromError(err, 'Could not save the draft');
      return false;
    } finally {
      setSavingDraft(false);
    }
  }, [propertyId, direction, fromLocation, toLocation, remarks]);

  // ── Close / back ───────────────────────────────────────────────────────────
  const attemptClose = useCallback(() => {
    if (submittingRef.current) return;
    if (!unsaved) {
      onClose();
      return;
    }
    haptics.warning();
    Alert.alert(
      'Discard scanned items?',
      `${plural(queueRef.current.length, 'item')} ${queueRef.current.length === 1 ? 'has' : 'have'} not been submitted${hasDraft ? ' and differ from your saved draft' : ''}.`,
      [
        { text: 'Keep scanning', style: 'cancel' },
        {
          text: 'Save draft',
          onPress: async () => {
            if (await saveDraft()) onClose();
          },
        },
        { text: 'Discard', style: 'destructive', onPress: onClose },
      ],
    );
  }, [unsaved, hasDraft, saveDraft, onClose]);

  const goBack = useCallback(() => {
    if (submittingRef.current) return;
    if (screen === 'review') goTo('scan');
    else attemptClose();
  }, [screen, goTo, attemptClose]);

  const changeSource = useCallback(
    (next: ScanSource) => {
      setSource(next);
      if (screen === 'review') goTo('scan');
    },
    [screen, goTo],
  );

  // ── Submit ─────────────────────────────────────────────────────────────────
  const submitAll = useCallback(async () => {
    if (submittingRef.current) return;
    const items = queueRef.current;
    if (!items.length) return;

    for (const item of items) {
      const qty = baseQty(item);
      if (!(qty > 0)) {
        toast.warning('Invalid quantity', `"${item.name}" needs a quantity above 0.`);
        return;
      }
      if (direction === 'OUT' && qty > item.quantity) {
        toast.warning('Not enough stock', `"${item.name}" only has ${formatQty(item.quantity)} ${cleanUnitLabel(item.unit)} in stock.`);
        return;
      }
    }

    submittingRef.current = true;
    setSubmitting(true);
    Keyboard.dismiss();
    setProgress({ done: 0, total: items.length });

    const notes = buildMovementNotes(fromLocation, toLocation, remarks, '');
    const failed = new Map<string, string>();
    const newQty = new Map<string, number>();
    let done = 0;

    try {
      for (const item of items) {
        const qty = baseQty(item);
        const quantityChange = direction === 'IN' ? qty : -qty;
        const quantityBefore = item.quantity;
        const quantityAfter = quantityBefore + quantityChange;
        try {
          const res = await stockService.recordMovement({
            propertyId,
            itemId: item.id,
            action: toDbAction(direction),
            quantityChange,
            quantityBefore,
            quantityAfter,
            // Per-item note from the move-order cart (web: item.notes || default) after the order's From/To/remarks.
            notes: [notes, item.note?.trim()].filter(Boolean).join(' | ') || `Scanned via mobile (${scanModeLabel(item.scanMode)})`,
            userId: userId || undefined,
          });
          if (!res.success) throw new Error(cleanStockError(errorText(res.error), 'Failed to record movement'));
          newQty.set(item.id, res.data?.quantityAfter ?? quantityAfter);
        } catch (err) {
          failed.set(item.id, friendlyError(err, 'Could not record this movement'));
        }
        done += 1;
        setProgress({ done, total: items.length });
      }

      const okCount = items.length - failed.size;
      if (failed.size === 0) {
        if (hasDraft) await clearMoveStockDraft(propertyId);
        toast.success(`${plural(okCount, 'stock movement')} recorded`);
        onClose();
        return;
      }

      // Keep only the failed items, each with its error.
      const remaining = items
        .filter(i => failed.has(i.id))
        .map(i => ({ ...i, error: failed.get(i.id), quantity: newQty.get(i.id) ?? i.quantity }));
      setQueue(remaining);
      // Recorded items left the list: a new scan of them starts a fresh row.
      codeIndexRef.current.forEach((id, code) => {
        if (!failed.has(id)) codeIndexRef.current.delete(code);
      });
      // A saved draft must not resend what was just recorded.
      if (hasDraft && okCount > 0) {
        try {
          await saveMoveStockDraft(propertyId, { direction, items: remaining, fromLocation, toLocation, remarks });
          setSavedSig(signatureOf(direction, remaining, fromLocation, toLocation, remarks));
        } catch {
          // the draft keeps its old content; the list on screen is right
        }
      }
      toast.error(
        okCount > 0 ? `${okCount} saved, ${failed.size} failed` : `${plural(failed.size, 'item')} failed`,
        'Failed items stay in the list with the reason. Fix them and submit again.',
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
      setProgress(null);
    }
  }, [direction, fromLocation, toLocation, remarks, propertyId, userId, hasDraft, onClose]);

  // ── Layout ─────────────────────────────────────────────────────────────────
  const onBodyLayout = (e: LayoutChangeEvent) => {
    const h = Math.round(e.nativeEvent.layout.height);
    if (h !== bodyH) setBodyH(h);
  };

  const queuedIds = useMemo(() => new Set(queue.map(q => q.id)), [queue]);
  const cameraInset = Math.min(panelH, Math.round(bodyH * 0.5));
  const cameraActive = isOpen && source === 'camera' && screen === 'scan' && !submitting;

  return (
    <Modal
      visible={isOpen}
      animationType="slide"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={goBack}
    >
      <GestureHandlerRootView style={[styles.fill, { backgroundColor: t.background }]}>
        <StatusBar style={t.isDark ? 'light' : 'dark'} />
        <MoveStockHeader
          t={t}
          topInset={insets.top}
          title="Move Stock"
          subtitle={screen === 'review' ? 'Review the items and submit together' : 'Scan multiple items and submit together'}
          onBack={goBack}
          onClose={attemptClose}
          backLabel={screen === 'review' ? 'Back to scanning' : 'Close Move Stock'}
        />

        <View style={[styles.controls, { backgroundColor: t.surface, borderBottomColor: t.divider }]}>
          <SourceSwitch
            t={t}
            value={source}
            onChange={changeSource}
            photoAvailable
            inactive={screen === 'review'}
            compact={compact}
          />
          <DirectionToggle t={t} value={direction} onChange={setDirection} compact={compact} />
        </View>

        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.fill}>
          <View style={styles.fill} onLayout={onBodyLayout}>
            {/* Scan screen */}
            <Animated.View
              style={[StyleSheet.absoluteFill, scanLayerStyle]}
              pointerEvents={screen === 'scan' ? 'box-none' : 'none'}
              importantForAccessibility={screen === 'scan' ? 'auto' : 'no-hide-descendants'}
              accessibilityElementsHidden={screen !== 'scan'}
            >
              {source === 'camera' && (
                <ScanCameraView
                  t={t}
                  active={cameraActive}
                  onScanned={onCameraScan}
                  busy={busyCount > 0}
                  bottomInset={cameraInset}
                  flash={flash}
                />
              )}
              {source === 'photo' && (
                <PhotoSource t={t} onCode={code => lookupAndAdd(code, 'photo')} bottomInset={panelH} />
              )}
              {source === 'manual' && (
                <ManualEntry
                  t={t}
                  propertyId={propertyId}
                  onLookupCode={code => lookupAndAdd(code, 'manual')}
                  onPick={item => addItem(item, 'manual')}
                  onFocus={() => setCollapseKey(k => k + 1)}
                  bottomInset={panelH}
                  queuedIds={queuedIds}
                />
              )}

              <ScannedItemsPanel
                t={t}
                items={queue}
                direction={direction}
                areaHeight={bodyH}
                bottomPad={bottomPad}
                onChange={updateItem}
                onRemove={removeItem}
                onClearAll={clearAll}
                onReview={() => goTo('review')}
                collapseKey={collapseKey}
                onSettled={setPanelH}
                disabled={submitting}
              />
            </Animated.View>

            {/* Review screen */}
            <Animated.View
              style={[StyleSheet.absoluteFill, { backgroundColor: t.background }, reviewLayerStyle]}
              pointerEvents={screen === 'review' ? 'auto' : 'none'}
              importantForAccessibility={screen === 'review' ? 'auto' : 'no-hide-descendants'}
              accessibilityElementsHidden={screen !== 'review'}
            >
              <MoveStockReview
                t={t}
                items={queue}
                direction={direction}
                fromLocation={fromLocation}
                toLocation={toLocation}
                remarks={remarks}
                onFromChange={setFromLocation}
                onToChange={setToLocation}
                onRemarksChange={setRemarks}
                onChange={updateItem}
                onRemove={removeItem}
                onClearAll={clearAll}
                onSubmit={submitAll}
                onSaveDraft={saveDraft}
                onAddMore={() => goTo('scan')}
                submitting={submitting}
                progress={progress}
                savingDraft={savingDraft}
                bottomPad={bottomPad}
              />
            </Animated.View>
          </View>
        </KeyboardAvoidingView>

        {Platform.OS === 'android' && <AppToast />}
      </GestureHandlerRootView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  controls: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
});
