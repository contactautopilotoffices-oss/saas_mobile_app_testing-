/**
 * Navy quantity stepper from Figma 04 Stock 02 / 03 ("- 2 +"). +/- move by 1; the number can be
 * typed for any amount (web quantity input step "any"; the Figma 0.5 steps are not used).
 */
import React from 'react';
import { View, Pressable, TextInput, StyleSheet } from 'react-native';
import { Minus, Plus } from 'lucide-react-native';
import { OC, OF } from '@/components/ops/theme';
import { haptics } from '@/lib/haptics';
import { fmtQty } from './stockLook';

export default function QtyStepper({
  qty,
  qtyText,
  onStep,
  onType,
  height = 40,
  minusDisabled,
  label,
  compact,
}: {
  qty: number;
  qtyText?: string;
  onStep: (delta: number) => void;
  onType: (text: string) => void;
  height?: number;
  minusDisabled?: boolean;
  /** Accessibility name of the item. */
  label: string;
  /** Narrow version for the grid tiles (Figma 02). */
  compact?: boolean;
}) {
  return (
    <View style={[s.wrap, { height, borderRadius: height * 0.32 }, compact && s.compact]}>
      <Pressable
        onPress={() => {
          haptics.tap();
          onStep(-1);
        }}
        disabled={minusDisabled}
        hitSlop={6}
        style={[s.btn, compact && s.btnCompact, minusDisabled && { opacity: 0.35 }]}
        accessibilityLabel={`One less ${label}`}
      >
        <Minus size={15} color="#fff" strokeWidth={2.6} />
      </Pressable>
      <TextInput
        value={qtyText ?? fmtQty(qty)}
        onChangeText={onType}
        keyboardType="decimal-pad"
        selectTextOnFocus
        style={s.input}
        accessibilityLabel={`Quantity of ${label}`}
      />
      <Pressable
        onPress={() => {
          haptics.tap();
          onStep(1);
        }}
        hitSlop={6}
        style={[s.btn, compact && s.btnCompact]}
        accessibilityLabel={`One more ${label}`}
      >
        <Plus size={15} color="#fff" strokeWidth={2.6} />
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  wrap: { flexDirection: 'row', alignItems: 'center', backgroundColor: OC.navy, paddingHorizontal: 4, minWidth: 116 },
  compact: { minWidth: 0, width: 88, paddingHorizontal: 2 },
  btnCompact: { width: 24 },
  btn: { width: 32, height: '100%', alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minWidth: 36, textAlign: 'center', color: '#fff', fontFamily: OF.display, fontSize: 15, paddingVertical: 0 },
});
