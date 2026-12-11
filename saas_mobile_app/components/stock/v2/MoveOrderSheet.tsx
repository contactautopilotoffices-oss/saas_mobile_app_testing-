/**
 * Figma 04 Stock 03 · Sheet "Move order" — review the cart and move it.
 *
 * Web flow (saas_one frontend/components/stock/BarcodeScannerModal.tsx handleStockUpdate):
 * one direction for the order, per-item quantity and per-item note ("Add note (optional)…"),
 * then one movement per item. Here each row goes through stockService.recordMovement
 * (POST /api/stock/movements, the mobile port of web stock/movements), one after another so a
 * failure is kept on its own row. Rules: add / remove need quantity > 0; OUT may not exceed the
 * current stock ("Cannot take more than current stock (x)"); items from the old list are refused
 * by the server (409) and stay in the cart with that message. The unit switch (litre ↔ ml) is
 * web StockMovementModal's sub-unit entry (components/stock/stockUnits).
 */
import React, { useRef, useState } from 'react';
import { View, Text, Pressable, TextInput, ScrollView, StyleSheet, ActivityIndicator, Keyboard } from 'react-native';
import { X } from 'lucide-react-native';
import { OpsSheet } from '@/components/ops/Sheets';
import { OC, OF } from '@/components/ops/theme';
import { stockService, cleanStockError } from '@/services/stockService';
import { friendlyError } from '@/lib/errors';
import { toast } from '@/lib/toast';
import { haptics } from '@/lib/haptics';
import { baseQty, hasSubUnit, toDbAction, type QueuedItem } from '@/components/stock/move/moveStockTypes';
import { getUnitConversion, entryUnitLabel, cleanUnitLabel } from '@/components/stock/stockUnits';
import { fmtQty, qtyText, Thumb } from './stockLook';
import QtyStepper from './QtyStepper';
import { cartRowError, type MoveCart } from './useMoveCart';

const errText = (e: unknown) => (typeof e === 'string' ? e : e instanceof Error ? e.message : undefined);

export default function MoveOrderSheet({
  visible,
  onClose,
  cart,
  propertyId,
  userId,
  onMoved,
}: {
  visible: boolean;
  onClose: () => void;
  cart: MoveCart;
  propertyId: string;
  userId?: string;
  /** Called after a submit that recorded at least one movement. */
  onMoved: (recorded: number) => void;
}) {
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const busy = useRef(false);
  const { items, direction } = cart;
  const errors = items.map((i) => cartRowError(i, direction));
  const blocked = errors.some(Boolean);
  const word = direction === 'IN' ? 'in' : 'out';

  const submit = async () => {
    if (busy.current || !items.length) return;
    if (blocked) {
      haptics.warning();
      toast.warning('Fix the marked items first');
      return;
    }
    busy.current = true;
    Keyboard.dismiss();
    const list = [...items];
    setProgress({ done: 0, total: list.length });
    const failed: QueuedItem[] = [];
    let ok = 0;
    for (let n = 0; n < list.length; n++) {
      const item = list[n];
      const qty = baseQty(item);
      const change = direction === 'IN' ? qty : -qty;
      const sub = item.entryUnit === 'sub' && getUnitConversion(item.unit) ? `${fmtQty(item.qty)} ${entryUnitLabel(item.unit, 'sub')}` : '';
      // Web: item.notes || default note. The typed sub-unit amount is kept like the single-item sheet did.
      const notes = [item.note?.trim(), sub].filter(Boolean).join(' · ') || `Move order · Stock ${direction}`;
      try {
        const res = await stockService.recordMovement({
          propertyId,
          itemId: item.id,
          action: toDbAction(direction),
          quantityChange: change,
          quantityBefore: item.quantity,
          quantityAfter: item.quantity + change,
          notes,
          userId,
        });
        if (!res.success) throw new Error(cleanStockError(errText(res.error), 'Failed to record movement'));
        ok += 1;
      } catch (err) {
        failed.push({ ...item, error: friendlyError(err, 'Could not record this movement') });
      }
      setProgress({ done: n + 1, total: list.length });
    }
    busy.current = false;
    setProgress(null);
    cart.replace(failed);
    if (ok > 0) onMoved(ok);
    if (failed.length === 0) {
      haptics.success();
      toast.success(`${ok} ${ok === 1 ? 'item' : 'items'} moved ${word}`);
      onClose();
    } else {
      haptics.error();
      toast.error(`${failed.length} ${failed.length === 1 ? 'item' : 'items'} not moved`, ok ? `${ok} recorded. The rest stay in the order.` : 'They stay in the order.');
    }
  };

  return (
    <OpsSheet visible={visible} onClose={() => (busy.current ? undefined : onClose())} title="Move order" maxHeight="90%">
      <View style={s.subRow}>
        <Text style={s.sub}>
          Stock {direction} · {items.length} {items.length === 1 ? 'item' : 'items'}
        </Text>
        {items.length ? (
          <Pressable onPress={cart.clear} hitSlop={8} disabled={!!progress}>
            <Text style={s.clear}>Clear all</Text>
          </Pressable>
        ) : null}
      </View>
      <ScrollView style={{ flexGrow: 0 }} contentContainerStyle={{ paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
        {items.map((item, idx) => {
          const conv = getUnitConversion(item.unit);
          const err = item.error || errors[idx];
          return (
            <View key={item.id} style={[s.row, idx > 0 && s.rowLine]}>
              <View style={s.top}>
                <Thumb item={item} size={52} plain radius={16} />
                <View style={{ flex: 1, marginHorizontal: 12 }}>
                  <Text style={s.name} numberOfLines={2}>
                    {item.name}
                  </Text>
                  <Text style={s.meta}>
                    In stock: {qtyText(item as any)}
                  </Text>
                </View>
                <QtyStepper
                  qty={item.qty}
                  qtyText={item.qtyText}
                  onStep={(d) => cart.step(item.id, d, false)}
                  onType={(t) => cart.typeQty(item.id, t)}
                  minusDisabled={item.qty - 1 <= 0}
                  height={42}
                  label={item.name}
                />
                <Pressable onPress={() => cart.remove(item.id)} hitSlop={8} style={s.remove} accessibilityLabel={`Remove ${item.name}`} disabled={!!progress}>
                  <X size={16} color={OC.textSoft} />
                </Pressable>
              </View>
              {conv && hasSubUnit(item) ? (
                <View style={s.units}>
                  {(['base', 'sub'] as const).map((u) => {
                    const on = item.entryUnit === u;
                    return (
                      <Pressable key={u} onPress={() => cart.setUnit(item.id, u)} style={[s.unit, on && s.unitOn]} accessibilityRole="radio" accessibilityState={{ checked: on }}>
                        <Text style={[s.unitText, on && s.unitTextOn]}>{u === 'base' ? conv.label : conv.subLabel}</Text>
                      </Pressable>
                    );
                  })}
                  {item.entryUnit === 'sub' && baseQty(item) > 0 ? <Text style={s.meta}>= {fmtQty(baseQty(item))} {cleanUnitLabel(item.unit)}</Text> : null}
                </View>
              ) : null}
              {err ? <Text style={s.err}>{err}</Text> : null}
              <TextInput
                value={item.note ?? ''}
                onChangeText={(t) => cart.setNote(item.id, t)}
                placeholder="Add note (optional)…"
                placeholderTextColor={OC.textSoft}
                style={s.note}
                maxLength={300}
              />
            </View>
          );
        })}
      </ScrollView>
      <Pressable onPress={submit} disabled={!!progress || !items.length} style={[s.cta, (blocked || !items.length) && { opacity: 0.5 }]} accessibilityRole="button">
        {progress ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <ActivityIndicator color="#fff" />
            <Text style={s.ctaText}>
              Moving {progress.done + 1 > progress.total ? progress.total : progress.done + 1} of {progress.total}…
            </Text>
          </View>
        ) : (
          <Text style={s.ctaText}>
            Move order · {items.length} {items.length === 1 ? 'item' : 'items'} {word}
          </Text>
        )}
      </Pressable>
    </OpsSheet>
  );
}

const s = StyleSheet.create({
  subRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: -10, marginBottom: 8 },
  sub: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  clear: { fontFamily: OF.body, fontSize: 13, color: OC.errorText },
  row: { paddingVertical: 12 },
  rowLine: { borderTopWidth: 1, borderTopColor: OC.hairline },
  top: { flexDirection: 'row', alignItems: 'center' },
  name: { fontFamily: OF.display, fontSize: 15, color: OC.text },
  meta: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted, marginTop: 1 },
  remove: { marginLeft: 6, padding: 2 },
  units: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10 },
  unit: { paddingHorizontal: 12, height: 28, borderRadius: 9, backgroundColor: '#EEF2F5', justifyContent: 'center' },
  unitOn: { backgroundColor: OC.navy },
  unitText: { fontFamily: OF.body, fontSize: 13, color: OC.textMuted },
  unitTextOn: { color: '#fff' },
  err: { fontFamily: OF.body, fontSize: 13, color: OC.errorText, marginTop: 8 },
  note: { marginTop: 10, height: 44, borderRadius: 14, backgroundColor: '#F4F6F8', paddingHorizontal: 14, fontFamily: OF.body, fontSize: 14, color: OC.text },
  cta: { height: 56, borderRadius: 20, backgroundColor: OC.navy, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  ctaText: { fontFamily: OF.display, fontSize: 16, color: '#fff' },
});
