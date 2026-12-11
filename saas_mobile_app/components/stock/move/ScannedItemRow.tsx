/**
 * One scanned item: thumbnail, name, code, "Stock: X units" (green; amber when low,
 * red when the OUT quantity is more than the stock), − qty + stepper with typed
 * decimals and the sub-unit switch (ml for a litre item), and a delete button.
 */
import React, { memo } from 'react';
import { View, Text, TextInput, StyleSheet } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import PressableScale from '@/components/ui/PressableScale';
import IconButton from '@/components/ui/IconButton';
import { entryUnitLabel, formatQty, getUnitConversion } from '../stockUnits';
import type { MoveStockTokens } from './moveStockTheme';
import { stockLabel, stockLevel, type Direction, type QueuedItem } from './moveStockTypes';
import { resolveStorageUrl } from '@/lib/storageUrl';

interface Props {
  t: MoveStockTokens;
  item: QueuedItem;
  direction: Direction;
  onChange: (id: string, changes: Partial<QueuedItem>) => void;
  onRemove: (item: QueuedItem) => void;
  onQtyFocus?: () => void;
  disabled?: boolean;
  last?: boolean;
}

function ScannedItemRowImpl({ t, item, direction, onChange, onRemove, onQtyFocus, disabled, last }: Props) {
  const level = stockLevel(item, direction);
  const stockColor = level === 'over' ? t.danger : level === 'low' ? t.warning : t.success;
  const conversion = getUnitConversion(item.unit);
  const imageUrl = typeof item.image_url === 'string' && item.image_url ? item.image_url : null;

  const step = (delta: number) => {
    const next = item.qty + delta;
    if (delta < 0 && item.qty <= 1) return; // stays at 1 (type a decimal for less)
    onChange(item.id, { qty: delta < 0 ? Math.max(1, next) : next, qtyText: undefined, error: undefined });
  };

  return (
    <View style={[styles.row, !last && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.divider }]}>
      <View style={[styles.thumb, { backgroundColor: t.thumbBg, borderColor: t.border }]}>
        {imageUrl ? (
          <Image source={{ uri: resolveStorageUrl(imageUrl) }} style={styles.thumbImg} contentFit="cover" cachePolicy="memory-disk" transition={150} />
        ) : (
          <Ionicons name="cube-outline" size={26} color={t.accent} />
        )}
      </View>

      <View style={styles.info}>
        <Text style={[styles.name, { color: t.text }]} numberOfLines={1}>{item.name}</Text>
        <Text style={[styles.code, { color: t.muted }]} numberOfLines={1}>{item.item_code || item.barcode || item.id.slice(0, 8)}</Text>
        <Text style={[styles.stock, { color: stockColor }]} numberOfLines={1}>
          {stockLabel(item)}
          {level === 'over' ? ' · not enough' : ''}
        </Text>
        {!!item.error && (
          <Text style={[styles.error, { color: t.danger }]} numberOfLines={2}>{item.error}</Text>
        )}
      </View>

      <View style={styles.right}>
        <View style={styles.stepper}>
          <PressableScale
            haptic="select"
            disabled={disabled || item.qty <= 1}
            accessibilityLabel={`Decrease ${item.name}`}
            onPress={() => step(-1)}
            style={[styles.stepBtn, { borderColor: t.border, backgroundColor: t.card }]}
          >
            <Ionicons name="remove" size={16} color={t.text} />
          </PressableScale>
          <TextInput
            value={item.qtyText ?? formatQty(item.qty)}
            onChangeText={v => {
              // Decimal quantities allowed, like web (parseFloat, step "any").
              const text = v.replace(',', '.');
              if (!/^\d*\.?\d*$/.test(text)) return;
              const n = parseFloat(text);
              onChange(item.id, { qtyText: text, qty: Number.isNaN(n) ? 0 : n, error: undefined });
            }}
            onBlur={() => onChange(item.id, { qtyText: undefined })}
            onFocus={onQtyFocus}
            editable={!disabled}
            keyboardType="decimal-pad"
            selectTextOnFocus
            accessibilityLabel={`Quantity of ${item.name}`}
            style={[styles.qty, { color: t.text }]}
          />
          <PressableScale
            haptic="select"
            disabled={disabled}
            accessibilityLabel={`Increase ${item.name}`}
            onPress={() => step(1)}
            style={[styles.stepBtn, { borderColor: t.border, backgroundColor: t.card }]}
          >
            <Ionicons name="add" size={16} color={t.text} />
          </PressableScale>
        </View>
        {conversion ? (
          <PressableScale
            haptic="select"
            disabled={disabled}
            accessibilityLabel={`Enter ${item.name} in ${item.entryUnit === 'sub' ? conversion.label : conversion.subLabel}`}
            onPress={() => onChange(item.id, { entryUnit: item.entryUnit === 'sub' ? 'base' : 'sub', error: undefined })}
            style={[styles.unitChip, { backgroundColor: t.accentSoft }]}
          >
            <Ionicons name="swap-horizontal" size={12} color={t.accent} />
            <Text style={[styles.unitText, { color: t.accent }]}>{entryUnitLabel(item.unit, item.entryUnit)}</Text>
          </PressableScale>
        ) : null}
      </View>

      <IconButton
        icon="trash-outline"
        size={20}
        color={t.danger}
        disabled={disabled}
        accessibilityLabel={`Remove ${item.name}`}
        onPress={() => onRemove(item)}
        style={styles.trash}
      />
    </View>
  );
}

export default memo(ScannedItemRowImpl);

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12, gap: 12 },
  thumb: {
    width: 58,
    height: 58,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    borderWidth: StyleSheet.hairlineWidth,
  },
  thumbImg: { width: '100%', height: '100%' },
  info: { flex: 1, minWidth: 0, gap: 3 },
  name: { fontFamily: 'Urbanist-Bold', fontSize: 15 },
  code: { fontFamily: 'Urbanist-Medium', fontSize: 12 },
  stock: { fontFamily: 'Urbanist-SemiBold', fontSize: 12 },
  error: { fontFamily: 'Urbanist-SemiBold', fontSize: 11 },
  right: { alignItems: 'center', gap: 6 },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  stepBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  qty: { minWidth: 34, maxWidth: 56, textAlign: 'center', fontFamily: 'Urbanist-Bold', fontSize: 15, paddingVertical: 4, paddingHorizontal: 2 },
  unitChip: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10 },
  unitText: { fontFamily: 'Urbanist-Bold', fontSize: 11 },
  trash: { minWidth: 36, marginLeft: -4 },
});
