/**
 * Sub-unit entry for stock movements, ported from web
 * frontend/components/stock/StockMovementModal.tsx (UNIT_CONVERSIONS,
 * getUnitConversion, cleanUnitLabel, computeBaseQuantity).
 *
 * An item counted in litres can be moved in ml (kg in grams, metres in cm, dozens
 * in pieces). The quantity sent to the server is always in the item's own unit.
 */

export interface UnitConversion {
  /** Button label for the item's own unit. */
  label: string;
  subUnit: string;
  /** Button label for the other unit. */
  subLabel: string;
  /** How many of the smaller unit make one of the larger one. */
  factor: number;
  /**
   * true when the other unit is SMALLER than the item's unit (litre -> ml): divide.
   * false when it is LARGER (ml -> litre): multiply. Web divides in both cases, which
   * turns "2 Litre" on an ml item into 0.002 ml; here the larger unit multiplies.
   */
  subIsSmaller: boolean;
}

const down = (label: string, subUnit: string, subLabel: string, factor: number): UnitConversion =>
  ({ label, subUnit, subLabel, factor, subIsSmaller: true });
const up = (label: string, subUnit: string, subLabel: string, factor: number): UnitConversion =>
  ({ label, subUnit, subLabel, factor, subIsSmaller: false });

// Same keys and labels as web UNIT_CONVERSIONS.
const UNIT_CONVERSIONS: Record<string, UnitConversion> = {
  litre: down('Litre', 'ml', 'ml', 1000),
  litres: down('Litre', 'ml', 'ml', 1000),
  liter: down('Liter', 'ml', 'ml', 1000),
  liters: down('Liter', 'ml', 'ml', 1000),
  l: down('L', 'ml', 'ml', 1000),
  kg: down('Kg', 'grams', 'Grams', 1000),
  kilogram: down('Kilogram', 'grams', 'Grams', 1000),
  kilograms: down('Kilograms', 'grams', 'Grams', 1000),
  meter: down('Meter', 'cm', 'cm', 100),
  meters: down('Meters', 'cm', 'cm', 100),
  m: down('m', 'cm', 'cm', 100),
  dozen: down('Dozen', 'pieces', 'Pieces', 12),
  dozens: down('Dozens', 'pieces', 'Pieces', 12),
  ml: up('ml', 'litre', 'Litre', 1000),
  millilitre: up('ml', 'litre', 'Litre', 1000),
  millilitres: up('ml', 'litre', 'Litre', 1000),
  grams: up('Grams', 'kg', 'Kg', 1000),
  gram: up('Gram', 'kg', 'Kg', 1000),
  g: up('g', 'kg', 'Kg', 1000),
  cm: up('cm', 'meter', 'Meter', 100),
  centimeter: up('cm', 'meter', 'Meter', 100),
  centimeters: up('cm', 'meter', 'Meter', 100),
  // Short spellings used in older item lists
  ltr: down('Ltr', 'ml', 'ml', 1000),
  ltrs: down('Ltr', 'ml', 'ml', 1000),
  lt: down('Ltr', 'ml', 'ml', 1000),
  kgs: down('Kg', 'grams', 'Grams', 1000),
  gm: up('g', 'kg', 'Kg', 1000),
  gms: up('g', 'kg', 'Kg', 1000),
  mtr: down('m', 'cm', 'cm', 100),
  mtrs: down('m', 'cm', 'cm', 100),
};

/** "5 kg" -> "kg"; empty -> "units" (web cleanUnitLabel). */
export function cleanUnitLabel(unit: string | null | undefined): string {
  if (!unit) return 'units';
  return unit.replace(/^\d+\s*/, '').trim() || unit;
}

/**
 * Only a unit that IS a measure gets a sub-unit (web getUnitConversion): matching on
 * "contains" would make Roll a litre and Bag a gram, and pack units such as "5 L Can"
 * are counted as bought.
 */
export function getUnitConversion(unit: string | null | undefined): UnitConversion | null {
  if (!unit) return null;
  const normalized = unit.toLowerCase().trim();
  if (UNIT_CONVERSIONS[normalized]) return UNIT_CONVERSIONS[normalized];
  const stripped = normalized.replace(/^[\d.,\s]+/, '').trim();
  return UNIT_CONVERSIONS[stripped] ?? null;
}

export type EntryUnit = 'base' | 'sub';

/** Quantity in the item's own unit (web computeBaseQuantity). */
export function toBaseQuantity(quantity: number, unit: string | null | undefined, entryUnit: EntryUnit): number {
  const conversion = getUnitConversion(unit);
  if (entryUnit !== 'sub' || !conversion) return quantity;
  return conversion.subIsSmaller ? quantity / conversion.factor : quantity * conversion.factor;
}

/** Label of the unit the user is typing in (web getActiveUnitLabel). */
export function entryUnitLabel(unit: string | null | undefined, entryUnit: EntryUnit): string {
  const conversion = getUnitConversion(unit);
  if (entryUnit === 'sub' && conversion) return conversion.subLabel;
  return cleanUnitLabel(unit);
}

/** 2 decimals at most, no trailing zeros (web result preview). */
export function formatQty(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return value % 1 === 0 ? String(value) : String(parseFloat(value.toFixed(3)));
}
