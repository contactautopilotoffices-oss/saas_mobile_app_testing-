/**
 * Grid tile from Figma 04 Stock 01 / 02: picture (catalog photo or category icon) with a Low / Out pill,
 * name, item code, "In stock 6 litre", and ADD → navy stepper once the item is in the move order.
 * Low / Out follow web: low = quantity < (min_threshold || 10), out = 0.
 */
import React from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { CheckSquare, Square, Lock } from 'lucide-react-native';
import { OC, OF, shadowCard } from '@/components/ops/theme';
import type { StockItem } from '@/services/stockService';
import type { QueuedItem } from '@/components/stock/move/moveStockTypes';
import { HEALTH, healthOf, qtyOf, unitOf, fmtQty, Thumb } from './stockLook';
import QtyStepper from './QtyStepper';

function ItemTile({
  item,
  width,
  inCart,
  onOpen,
  onAdd,
  onStep,
  onType,
  readOnly,
  selecting,
  selected,
}: {
  item: StockItem;
  width: number;
  inCart?: QueuedItem;
  onOpen: (item: StockItem) => void;
  onAdd: (item: StockItem) => void;
  onStep: (id: string, delta: number) => void;
  onType: (id: string, text: string) => void;
  /** Old Stock list: locked (web 409 OLD_ITEM_LOCKED), no ADD. */
  readOnly?: boolean;
  selecting?: boolean;
  selected?: boolean;
}) {
  const h = healthOf(item);
  const unit = unitOf(item);
  return (
    <Pressable
      onPress={() => onOpen(item)}
      style={({ pressed }) => [s.card, { width }, selected && s.selected, pressed && { opacity: 0.92 }]}
      accessibilityRole="button"
      accessibilityLabel={`${item.name}, ${fmtQty(qtyOf(item))} ${unit || 'units'} in stock`}
      accessibilityState={selecting ? { selected: !!selected } : undefined}
    >
      <View>
        <Thumb item={item} width={width - 20} height={Math.round((width - 20) * 0.58)} plain radius={18} />
        {h !== 'ok' ? (
          <View style={s.pill}>
            <View style={[s.dot, { backgroundColor: HEALTH[h].bar }]} />
            <Text style={[s.pillText, { color: HEALTH[h].fg }]}>{HEALTH[h].word}</Text>
          </View>
        ) : null}
        {selecting ? (
          <View style={s.check}>{selected ? <CheckSquare size={20} color={OC.navy} /> : <Square size={20} color={OC.textSoft} />}</View>
        ) : null}
      </View>
      <Text style={s.name} numberOfLines={2}>
        {item.name}
      </Text>
      <Text style={s.code} numberOfLines={1}>
        {item.item_code || item.category || ' '}
      </Text>
      <View style={s.foot}>
        <View style={{ flexShrink: 1, marginRight: 6 }}>
          <Text style={s.inStock}>In stock</Text>
          <Text style={s.qty} numberOfLines={1}>
            {fmtQty(qtyOf(item))}
            {unit ? <Text style={s.unit}> {unit}</Text> : null}
          </Text>
        </View>
        {selecting ? null : readOnly ? (
          <Lock size={16} color={OC.textSoft} />
        ) : inCart ? (
          <QtyStepper
            qty={inCart.qty}
            qtyText={inCart.qtyText}
            onStep={(d) => onStep(item.id, d)}
            onType={(t) => onType(item.id, t)}
            height={38}
            compact
            label={item.name}
          />
        ) : (
          <Pressable onPress={() => onAdd(item)} style={s.add} hitSlop={4} accessibilityLabel={`Add ${item.name} to the move order`}>
            <Text style={s.addText}>ADD</Text>
          </Pressable>
        )}
      </View>
    </Pressable>
  );
}

export default React.memo(ItemTile);

const s = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 26, padding: 10, ...shadowCard },
  selected: { borderWidth: 2, borderColor: OC.navy, padding: 8 },
  pill: { position: 'absolute', top: 10, left: 10, flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#fff', borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  pillText: { fontFamily: OF.display, fontSize: 12 },
  check: { position: 'absolute', top: 8, right: 8, backgroundColor: '#fff', borderRadius: 6, padding: 2 },
  name: { fontFamily: OF.display, fontSize: 14, color: OC.text, marginTop: 10, marginHorizontal: 2, minHeight: 38 },
  code: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft, marginTop: 2, marginHorizontal: 2 },
  foot: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between', marginTop: 8, marginHorizontal: 2, marginBottom: 2 },
  inStock: { fontFamily: OF.body, fontSize: 12, color: OC.textSoft },
  qty: { fontFamily: OF.display, fontSize: 16, color: OC.text },
  unit: { fontFamily: OF.body, fontSize: 13, color: OC.textSoft },
  add: { height: 38, minWidth: 74, paddingHorizontal: 16, borderRadius: 13, borderWidth: 1.5, borderColor: OC.navy, alignItems: 'center', justifyContent: 'center' },
  addText: { fontFamily: OF.display, fontSize: 14, color: OC.navy, letterSpacing: 0.3 },
});
