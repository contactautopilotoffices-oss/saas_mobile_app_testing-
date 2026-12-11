/**
 * Figma 04 Stock 04 · "Record movement" — add or take one item (step 2 of 2; step 1 is picking the item).
 *
 * Web rules (saas_one frontend/components/stock/StockMovementModal.tsx + app/api/properties/[id]/stock/movements):
 *  - add / remove need a quantity above 0, any number (input step "any"; the Figma 0.5-step hint is not used);
 *  - remove may not exceed current stock: "Cannot take more than current stock (x)";
 *  - unit switch litre ↔ ml / kg ↔ grams … (UNIT_CONVERSIONS), sent in the item's own unit (computeBaseQuantity);
 *  - result preview "6 − 2.5 = 3.5 litre".
 * Saved with stockService.recordMovement (POST /api/stock/movements). Items from the old list are
 * locked (server 409), so the old list opens read-only.
 */
import React, { useEffect, useRef, useState } from 'react';
import { Modal, View, Text, Pressable, TextInput, ScrollView, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform, StatusBar } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft, MoreHorizontal, Minus, Plus, Lock, MapPin, Pencil, Trash2, QrCode, Share2 } from 'lucide-react-native';
import { Segmented } from '@/components/ops/primitives';
import { OpsSheet } from '@/components/ops/Sheets';
import { OC, OF, shadowCard, formatINR } from '@/components/ops/theme';
import { stockService, cleanStockError, type StockItem } from '@/services/stockService';
import { toast } from '@/lib/toast';
import { haptics } from '@/lib/haptics';
import { getUnitConversion, toBaseQuantity, entryUnitLabel, cleanUnitLabel, type EntryUnit } from '@/components/stock/stockUnits';
import { HEALTH, healthOf, qtyOf, limitOf, daysLeft, fmtQty, Thumb } from './stockLook';

type Kind = 'add' | 'remove';
export type ItemAction = 'edit' | 'delete' | 'qr' | 'share_qr';

const errText = (e: unknown) => (typeof e === 'string' ? e : e instanceof Error ? e.message : undefined);

export default function RecordMovement({
  item,
  initialKind,
  propertyId,
  userId,
  readOnly,
  canEdit,
  onClose,
  onRecorded,
  onAction,
}: {
  item: StockItem | null;
  initialKind: Kind;
  propertyId: string;
  userId?: string;
  /** Old Stock list (frozen). */
  readOnly?: boolean;
  /** Edit / delete: only the property's own list, never a requisition list (web StockItemList canEditItems). */
  canEdit?: boolean;
  onClose: () => void;
  onRecorded: (quantityAfter: number) => void;
  onAction: (action: ItemAction, item: StockItem) => void;
}) {
  const insets = useSafeAreaInsets();
  const [kind, setKind] = useState<Kind>(initialKind);
  const [unit, setUnit] = useState<EntryUnit>('base');
  const [text, setText] = useState('1');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [menu, setMenu] = useState(false);
  const busy = useRef(false);

  useEffect(() => {
    if (!item) return;
    setKind(initialKind);
    setUnit('base');
    setText('1');
    setNotes('');
    setMenu(false);
  }, [item?.id, initialKind]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!item) return null;
  const conv = getUnitConversion(item.unit);
  const cur = qtyOf(item);
  const baseUnit = cleanUnitLabel(item.unit);
  const entered = parseFloat(text.replace(',', '.'));
  const valid = Number.isFinite(entered) && entered > 0;
  const base = valid ? toBaseQuantity(entered, item.unit, unit) : 0;
  const tooMuch = kind === 'remove' && base > cur;
  const after = kind === 'add' ? cur + base : cur - base;
  const h = healthOf(item);
  const d = daysLeft(item);
  const typedUnit = entryUnitLabel(item.unit, unit);

  const step = (delta: number) => {
    haptics.tap();
    const n = (Number.isFinite(entered) ? entered : 0) + delta;
    setText(fmtQty(Math.max(0, Math.round(n * 1000) / 1000)));
  };

  const save = async () => {
    if (busy.current) return;
    if (!valid) {
      toast.warning('Quantity must be more than 0');
      return;
    }
    if (tooMuch) {
      toast.warning(`Cannot take more than current stock (${fmtQty(cur)} ${baseUnit})`);
      return;
    }
    busy.current = true;
    setSaving(true);
    try {
      const change = kind === 'add' ? base : -base;
      const res = await stockService.recordMovement({
        propertyId,
        itemId: item.id,
        action: kind,
        quantityChange: change,
        quantityBefore: cur,
        quantityAfter: cur + change,
        // Same default notes as the old single-item sheet (typed sub-unit amount, else Stock In / Out).
        notes: notes.trim() || (unit === 'sub' && conv ? `${fmtQty(entered)} ${typedUnit}` : `Stock ${kind === 'add' ? 'In' : 'Out'}`),
        userId,
      });
      if (!res.success) throw new Error(cleanStockError(errText(res.error), 'Failed to record movement'));
      haptics.success();
      toast.success(kind === 'add' ? `Added ${fmtQty(base)} ${baseUnit}` : `Took ${fmtQty(base)} ${baseUnit}`, item.name);
      onRecorded(res.data?.quantityAfter ?? cur + change);
    } catch (err) {
      haptics.error();
      toast.fromError(err, "Couldn't record the movement.");
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const act = (a: ItemAction) => {
    setMenu(false);
    onAction(a, item);
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <StatusBar barStyle="dark-content" />
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1, backgroundColor: OC.bg }}>
        <ScrollView contentContainerStyle={{ paddingTop: insets.top + 12, paddingHorizontal: 20, paddingBottom: 24 }} keyboardShouldPersistTaps="handled">
          <View style={s.head}>
            <Pressable onPress={onClose} style={s.round} accessibilityLabel="Back">
              <ChevronLeft size={22} color={OC.text} />
            </Pressable>
            <Pressable onPress={() => setMenu(true)} style={s.round} accessibilityLabel="Item options">
              <MoreHorizontal size={20} color={OC.text} />
            </Pressable>
          </View>
          <Text style={s.eyebrow}>{readOnly ? 'OLD STOCK · READ ONLY' : 'STEP 2 OF 2'}</Text>
          <Text style={s.title}>{readOnly ? 'Stock item' : 'Record movement'}</Text>

          <View style={s.card}>
            <View style={{ flexDirection: 'row', alignItems: 'center' }}>
              <Thumb item={item} size={56} plain radius={16} />
              <View style={{ flex: 1, marginHorizontal: 12 }}>
                <Text style={s.name} numberOfLines={2}>
                  {item.name}
                </Text>
                <Text style={s.meta} numberOfLines={1}>
                  {[item.item_code, item.category].filter(Boolean).join(' · ')}
                </Text>
              </View>
              {h !== 'ok' ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
                  <View style={[s.dot, { backgroundColor: HEALTH[h].bar }]} />
                  <Text style={[s.health, { color: HEALTH[h].fg }]}>{HEALTH[h].word}</Text>
                </View>
              ) : null}
            </View>
            <View style={s.cardLine} />
            <View style={s.curRow}>
              <Text style={s.curLabel}>Current stock</Text>
              <Text style={s.curValue}>
                {fmtQty(cur)} {baseUnit}
              </Text>
            </View>
            <Text style={s.foot} numberOfLines={2}>
              Min {limitOf(item)}
              {item.used_30d !== undefined ? (Number(item.used_30d) ? ` · used ${fmtQty(Number(item.used_30d))} in 30d` : ' · no use in 30d') : ''}
              {d != null && cur > 0 ? ` · ~${d}d left` : ''}
              {Number(item.per_unit_cost) >= 0.5 ? ` · ${formatINR(Number(item.per_unit_cost), { compact: false })}/unit` : ''}
            </Text>
            {item.location ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 6 }}>
                <MapPin size={13} color={OC.textMuted} />
                <Text style={s.foot}>{item.location}</Text>
              </View>
            ) : null}
          </View>

          {readOnly ? (
            <View style={s.locked}>
              <Lock size={16} color={OC.warningText} />
              <Text style={s.lockedText}>This item is on the old stock list. It is kept with its history and cannot be changed.</Text>
            </View>
          ) : (
            <>
              <View style={{ marginTop: 16 }}>
                <Segmented<Kind>
                  value={kind}
                  onChange={setKind}
                  options={[
                    { key: 'add', label: '+ Add stock' },
                    { key: 'remove', label: '− Take stock' },
                  ]}
                />
              </View>

              {conv ? (
                <>
                  <Text style={s.label}>UNIT</Text>
                  <Segmented<EntryUnit>
                    value={unit}
                    onChange={(u) => {
                      setUnit(u);
                      setText('1');
                    }}
                    options={[
                      { key: 'base', label: conv.label },
                      { key: 'sub', label: conv.subLabel },
                    ]}
                  />
                </>
              ) : null}

              <Text style={s.label}>QUANTITY ({typedUnit.toUpperCase()})</Text>
              <View style={s.qty}>
                <Pressable onPress={() => step(-1)} hitSlop={8} style={s.qtyBtn} accessibilityLabel="One less">
                  <Minus size={20} color={OC.text} strokeWidth={2.6} />
                </Pressable>
                <View style={{ flex: 1, flexDirection: 'row', alignItems: 'baseline', justifyContent: 'center' }}>
                  <TextInput
                    value={text}
                    onChangeText={(t) => setText(t.replace(',', '.').replace(/[^0-9.]/g, ''))}
                    keyboardType="decimal-pad"
                    selectTextOnFocus
                    style={s.qtyInput}
                    accessibilityLabel={`Quantity in ${typedUnit}`}
                  />
                  <Text style={s.qtyUnit}>{typedUnit}</Text>
                </View>
                <Pressable onPress={() => step(1)} hitSlop={8} style={s.qtyBtn} accessibilityLabel="One more">
                  <Plus size={20} color={OC.text} strokeWidth={2.6} />
                </Pressable>
              </View>
              <Text style={s.hint}>
                Type any amount{conv && unit === 'base' ? ` · switch to ${conv.subLabel} for small amounts` : ''}
              </Text>

              <View style={s.box}>
                <Text style={s.boxLabel}>Notes (optional)</Text>
                <TextInput
                  value={notes}
                  onChangeText={setNotes}
                  placeholder="Reason for the movement…"
                  placeholderTextColor={OC.textSoft}
                  style={s.notes}
                  multiline
                  maxLength={500}
                />
              </View>

              <View style={[s.box, s.resultBox]}>
                <Text style={s.boxLabel}>Result</Text>
                <Text style={[s.result, tooMuch && { color: OC.errorText, fontSize: 14 }]} numberOfLines={2}>
                  {!valid
                    ? '—'
                    : tooMuch
                      ? `Cannot take more than current stock (${fmtQty(cur)} ${baseUnit})`
                      : `${fmtQty(cur)} ${kind === 'add' ? '+' : '−'} ${fmtQty(base)} = ${fmtQty(after)} ${baseUnit}`}
                </Text>
              </View>
            </>
          )}
        </ScrollView>

        {readOnly ? null : (
          <View style={[s.footer, { paddingBottom: Math.max(insets.bottom, 12) + 4 }]}>
            <Pressable onPress={save} disabled={saving} style={[s.cta, (!valid || tooMuch) && { opacity: 0.5 }]} accessibilityRole="button">
              {saving ? (
                <ActivityIndicator color="#fff" />
              ) : (
                <Text style={s.ctaText}>
                  {kind === 'add' ? '+ Add' : '− Take'} {valid ? `${fmtQty(entered)} ${typedUnit}` : ''}
                </Text>
              )}
            </Pressable>
          </View>
        )}
      </KeyboardAvoidingView>

      <OpsSheet visible={menu} onClose={() => setMenu(false)} title={item.name}>
        <View style={{ gap: 8, paddingBottom: 4 }}>
          <MenuRow icon={QrCode} label="Barcode / QR" sub={readOnly ? 'Show the code' : 'Show or regenerate the code'} onPress={() => act('qr')} />
          <MenuRow icon={Share2} label="Share QR label" sub="One-page PDF to print" onPress={() => act('share_qr')} />
          {canEdit && !readOnly ? <MenuRow icon={Pencil} label="Edit item" sub="Name, category, unit, minimum, location" onPress={() => act('edit')} /> : null}
          {canEdit && !readOnly ? <MenuRow icon={Trash2} label="Delete item" sub="History is kept" danger onPress={() => act('delete')} /> : null}
        </View>
      </OpsSheet>
    </Modal>
  );
}

function MenuRow({ icon: Icon, label, sub, onPress, danger }: { icon: any; label: string; sub: string; onPress: () => void; danger?: boolean }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.menuRow, pressed && { opacity: 0.8 }]} accessibilityRole="button">
      <View style={[s.menuIcon, danger && { backgroundColor: '#FDECEC' }]}>
        <Icon size={18} color={danger ? OC.errorText : OC.text} />
      </View>
      <View style={{ flex: 1, marginLeft: 12 }}>
        <Text style={[s.menuLabel, danger && { color: OC.errorText }]}>{label}</Text>
        <Text style={s.meta}>{sub}</Text>
      </View>
    </Pressable>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  round: { width: 48, height: 48, borderRadius: 24, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', ...shadowCard },
  eyebrow: { fontFamily: OF.display, fontSize: 13, letterSpacing: 1.2, color: OC.textSoft, marginTop: 18 },
  title: { fontFamily: OF.display, fontSize: 28, lineHeight: 36, color: OC.text, marginTop: 2 },
  card: { backgroundColor: '#fff', borderRadius: 24, padding: 16, marginTop: 16, ...shadowCard },
  name: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  meta: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 2 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  health: { fontFamily: OF.display, fontSize: 13 },
  cardLine: { height: 1, backgroundColor: OC.hairline, marginVertical: 14 },
  curRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  curLabel: { fontFamily: OF.body, fontSize: 14, color: OC.textMuted },
  curValue: { fontFamily: OF.display, fontSize: 20, color: OC.text },
  foot: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, marginTop: 6 },
  locked: { flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: '#FEF6E4', borderRadius: 16, padding: 14, marginTop: 16 },
  lockedText: { flex: 1, fontFamily: OF.body, fontSize: 13, color: OC.warningText },
  label: { fontFamily: OF.display, fontSize: 12, letterSpacing: 1.1, color: OC.textSoft, marginTop: 18, marginBottom: 8 },
  qty: { flexDirection: 'row', alignItems: 'center', height: 58, borderRadius: 18, backgroundColor: '#E9EEF1', paddingHorizontal: 8 },
  qtyBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  qtyInput: { fontFamily: OF.display, fontSize: 22, color: OC.text, minWidth: 40, textAlign: 'center', paddingVertical: 0 },
  qtyUnit: { fontFamily: OF.body, fontSize: 14, color: OC.textSoft, marginLeft: 4 },
  hint: { fontFamily: OF.body, fontSize: 13, color: OC.textSoft, marginTop: 8 },
  box: { backgroundColor: '#fff', borderRadius: 20, paddingHorizontal: 16, paddingVertical: 12, marginTop: 14 },
  boxLabel: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  notes: { fontFamily: OF.body, fontSize: 16, color: OC.text, minHeight: 34, paddingVertical: 4 },
  resultBox: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 16, gap: 12 },
  result: { flexShrink: 1, textAlign: 'right', fontFamily: OF.display, fontSize: 17, color: OC.text },
  footer: { paddingHorizontal: 20, paddingTop: 10, backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: OC.hairline },
  cta: { height: 56, borderRadius: 20, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  ctaText: { fontFamily: OF.display, fontSize: 16, color: '#fff' },
  menuRow: { flexDirection: 'row', alignItems: 'center', padding: 12, borderRadius: 16, borderWidth: 1, borderColor: OC.border },
  menuIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: '#EEF2F5', alignItems: 'center', justifyContent: 'center' },
  menuLabel: { fontFamily: OF.display, fontSize: 14, color: OC.text },
});
