/**
 * Shared stock look + rules for the Ops-style stock screens (app/ops/stock.tsx and
 * app/property/[propertyId]/stock, Figma 04 Stock 01–04).
 *
 * Rules are web's (saas_one frontend StockDashboard / StockItemList):
 *   low = quantity < (min_threshold || 10), out = quantity 0.
 * Photos: stock_items has no photo column, so the linked procurement_catalog photo is used
 * (stockService.getItems(pid, { withInsights: true }) → photo_url), else a category icon.
 */
import React from 'react';
import { View } from 'react-native';
import { Image } from 'expo-image';
import { Package, FlaskConical, BrushCleaning, Coffee, ScrollText, Droplet } from 'lucide-react-native';
import { OC, TINT, type TintName } from '@/components/ops/theme';
import type { StockItem } from '@/services/stockService';

export type Health = 'out' | 'low' | 'ok';

/** The fields the look helpers read (StockItem or a move-order row). */
type Qty = { quantity: number | string | null | undefined; min_threshold?: number | string | null; unit?: string | null };

export const limitOf = (i: Qty) => Number(i.min_threshold) || 10;
export const qtyOf = (i: Qty) => Number(i.quantity) || 0;
export const healthOf = (i: Qty): Health => (qtyOf(i) <= 0 ? 'out' : qtyOf(i) < limitOf(i) ? 'low' : 'ok');
/** Some rows store a number ("1") as the unit; show a unit only when it is a word (pcs, cans, L). */
export const unitOf = (i: Pick<Qty, 'unit'>) => (i.unit && /[A-Za-z]/.test(i.unit) ? i.unit.replace(/^[\d.,\s]+/, '').trim() : '');
/** Up to 3 decimals, no trailing zeros (web result preview). */
export const fmtQty = (n: number) => (Number.isFinite(n) ? (n % 1 === 0 ? String(n) : String(parseFloat(n.toFixed(3)))) : '0');
export const qtyText = (i: Qty) => `${fmtQty(qtyOf(i))}${unitOf(i) ? ` ${unitOf(i)}` : ''}`;
/** Days until it runs out at the last 30 days' pace; null when nothing was used. */
export const daysLeft = (i: StockItem) => {
  const perDay = (Number(i.used_30d) || 0) / 30;
  return perDay > 0 ? Math.floor(qtyOf(i) / perDay) : null;
};

export const HEALTH: Record<Health, { label: string; word: string; fg: string; bg: string; bar: string }> = {
  out: { label: 'OUT', word: 'Out', fg: OC.errorText, bg: '#FDECEC', bar: OC.error },
  low: { label: 'LOW', word: 'Low', fg: OC.warningText, bg: '#FEF3C7', bar: OC.warning },
  ok: { label: 'OK', word: 'In stock', fg: OC.successText, bg: '#E7F8F1', bar: OC.success },
};

/** A look per category so items without a catalog photo still read at a glance. */
export function lookOf(category?: string | null): { Icon: any; tint: TintName } {
  const c = String(category || '').toLowerCase();
  if (/chemical|clean|liquid|acid/.test(c)) return { Icon: FlaskConical, tint: 'blue' };
  if (/equipment|material|broom|mop/.test(c)) return { Icon: BrushCleaning, tint: 'purple' };
  if (/tea|coffee|pantry|sugar/.test(c)) return { Icon: Coffee, tint: 'orange' };
  if (/tissue|paper/.test(c)) return { Icon: ScrollText, tint: 'slate' };
  if (/water/.test(c)) return { Icon: Droplet, tint: 'green' };
  return { Icon: Package, tint: 'purple' };
}

/** Catalog photo, else the category icon on its tint. `plain` = Figma 01 grey tile with a muted icon. */
export function Thumb({
  item,
  size,
  width,
  height,
  plain,
  radius,
}: {
  item: { category?: string | null; photo_url?: string | null };
  size?: number;
  width?: number | `${number}%`;
  height?: number;
  plain?: boolean;
  radius?: number;
}) {
  const w = width ?? size ?? 48;
  const h = height ?? size ?? 48;
  const base = typeof h === 'number' ? h : 48;
  const r = radius ?? Math.round(Math.min(base, typeof w === 'number' ? w : base) * 0.28);
  const look = lookOf(item.category);
  if (item.photo_url) {
    return <Image source={{ uri: item.photo_url }} style={{ width: w, height: h, borderRadius: r, backgroundColor: OC.hairline }} contentFit="cover" transition={150} />;
  }
  const bg = plain ? '#F1F4F6' : TINT[look.tint].bg;
  const fg = plain ? '#8DA0B3' : TINT[look.tint].fg;
  const icon = Math.round(Math.min(base, 120) * (plain ? 0.3 : 0.45));
  return (
    <View style={{ width: w, height: h, borderRadius: r, backgroundColor: bg, alignItems: 'center', justifyContent: 'center' }}>
      <look.Icon size={icon} color={fg} strokeWidth={plain ? 1.6 : 2} />
    </View>
  );
}
